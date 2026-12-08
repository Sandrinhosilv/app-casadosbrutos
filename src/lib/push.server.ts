// Notificações push (Web Push com VAPID, RFC 8291/8292), sem bibliotecas externas.
// Chegam no celular/computador mesmo com o app fechado. As chaves VAPID são geradas
// uma vez e guardadas na tabela app_settings do Supabase (não precisa configurar nada na Vercel).
import crypto from "node:crypto";

export type MensagemPush = {
  title: string;
  body?: string;
  url?: string; // página aberta ao tocar na notificação
  tag?: string; // mesmo tag: a notificação nova substitui a anterior
};

type LinhaInscricao = { id: string; endpoint: string; p256dh: string; auth: string };

const b64u = (b: Buffer | string) => Buffer.from(b).toString("base64url");
const hmac = (key: Buffer, data: Buffer) => crypto.createHmac("sha256", key).update(data).digest();

async function admin() {
  const { supabaseAdmin } = await import("@/integrations/supabase/client.server");
  return supabaseAdmin as any;
}

let chavesP: Promise<{ privada: crypto.KeyObject; publica: string }> | null = null;

/** Chaves VAPID (geradas na primeira vez e guardadas no Supabase). */
function chaves() {
  chavesP ??= (async () => {
    const sb = await admin();
    let { data } = await sb.from("app_settings").select("value").eq("key", "vapid").maybeSingle();
    if (!data) {
      const { privateKey } = crypto.generateKeyPairSync("ec", { namedCurve: "prime256v1" });
      const jwk = privateKey.export({ format: "jwk" });
      // dois servidores ao mesmo tempo: fica a primeira gravada
      await sb.from("app_settings").upsert({ key: "vapid", value: JSON.stringify({ x: jwk.x, y: jwk.y, d: jwk.d }) }, { onConflict: "key", ignoreDuplicates: true });
      ({ data } = await sb.from("app_settings").select("value").eq("key", "vapid").single());
    }
    const k = JSON.parse(data.value) as { x: string; y: string; d: string };
    const privada = crypto.createPrivateKey({ key: { kty: "EC", crv: "P-256", ...k }, format: "jwk" });
    const publica = b64u(Buffer.concat([Buffer.from([4]), Buffer.from(k.x, "base64url"), Buffer.from(k.y, "base64url")]));
    return { privada, publica };
  })().catch((e) => {
    chavesP = null;
    throw e;
  });
  return chavesP;
}

export async function chavePublicaPush() {
  return (await chaves()).publica;
}

async function vapid(endpoint: string) {
  const { privada, publica } = await chaves();
  const contato = `mailto:${process.env.ADMIN_EMAIL || "casadosbrutosmotors@gmail.com"}`;
  const header = b64u(JSON.stringify({ typ: "JWT", alg: "ES256" }));
  const claims = b64u(JSON.stringify({ aud: new URL(endpoint).origin, exp: Math.floor(Date.now() / 1000) + 12 * 3600, sub: contato }));
  const dados = `${header}.${claims}`;
  const sig = crypto.sign("sha256", Buffer.from(dados), { key: privada, dsaEncoding: "ieee-p1363" });
  return `vapid t=${dados}.${b64u(sig)}, k=${publica}`;
}

/** Criptografia aes128gcm (RFC 8188/8291) do conteúdo da notificação. */
function criptografar(texto: Buffer, p256dh: string, authB64: string) {
  const uaPublic = Buffer.from(p256dh, "base64url");
  const authSecret = Buffer.from(authB64, "base64url");
  const ecdh = crypto.createECDH("prime256v1");
  const asPublic = ecdh.generateKeys();
  const shared = ecdh.computeSecret(uaPublic);
  const prkKey = hmac(authSecret, shared);
  const ikm = hmac(prkKey, Buffer.concat([Buffer.from("WebPush: info\0"), uaPublic, asPublic, Buffer.from([1])]));
  const salt = crypto.randomBytes(16);
  const prk = hmac(salt, ikm);
  const cek = hmac(prk, Buffer.from("Content-Encoding: aes128gcm\0\x01")).subarray(0, 16);
  const nonce = hmac(prk, Buffer.from("Content-Encoding: nonce\0\x01")).subarray(0, 12);
  const cipher = crypto.createCipheriv("aes-128-gcm", cek, nonce);
  const corpo = Buffer.concat([cipher.update(Buffer.concat([texto, Buffer.from([2])])), cipher.final(), cipher.getAuthTag()]);
  const cab = Buffer.alloc(21);
  salt.copy(cab, 0);
  cab.writeUInt32BE(4096, 16);
  cab.writeUInt8(asPublic.length, 20);
  return Buffer.concat([cab, asPublic, corpo]);
}

/** Guarda (ou atualiza) o aparelho do usuário. */
export async function salvarInscricao(userId: string, sub: unknown, userAgent: string | null) {
  const s = sub as { endpoint?: unknown; keys?: { p256dh?: unknown; auth?: unknown } } | null;
  const endpoint = s?.endpoint, p256dh = s?.keys?.p256dh, auth = s?.keys?.auth;
  if (typeof endpoint !== "string" || typeof p256dh !== "string" || typeof auth !== "string") throw new Error("Inscrição de notificação inválida.");
  if (!endpoint.startsWith("https://")) throw new Error("Endereço de notificação inválido.");
  if (Buffer.from(p256dh, "base64url").length !== 65 || Buffer.from(auth, "base64url").length !== 16) throw new Error("Chaves de notificação inválidas.");
  const sb = await admin();
  const { error } = await sb
    .from("push_subscriptions")
    .upsert({ user_id: userId, endpoint, p256dh, auth, user_agent: userAgent?.slice(0, 300) ?? null }, { onConflict: "endpoint" });
  if (error) throw new Error(error.message);
}

export async function removerInscricao(userId: string, endpoint: string) {
  const sb = await admin();
  await sb.from("push_subscriptions").delete().eq("user_id", userId).eq("endpoint", endpoint);
}

/**
 * Envia para uma lista de aparelhos. Nunca lança erro (notificação não pode travar o fluxo).
 * Aparelho que desinstalou/desativou (404/410) é apagado.
 */
async function enviarPara(linhas: LinhaInscricao[], msg: MensagemPush) {
  if (!linhas.length) return { enviados: 0, falhas: 0 };
  const sb = await admin();
  const conteudo = Buffer.from(JSON.stringify(msg));
  let enviados = 0;
  let falhas = 0;
  const mortos: string[] = [];
  // em lotes, para não abrir conexões demais de uma vez
  for (let i = 0; i < linhas.length; i += 50) {
    await Promise.all(
      linhas.slice(i, i + 50).map(async (s) => {
        try {
          const r = await fetch(s.endpoint, {
            method: "POST",
            headers: {
              "Content-Type": "application/octet-stream",
              "Content-Encoding": "aes128gcm",
              TTL: String(24 * 3600),
              Urgency: "normal",
              Authorization: await vapid(s.endpoint),
            },
            body: new Uint8Array(criptografar(conteudo, s.p256dh, s.auth)),
            signal: AbortSignal.timeout(10_000),
          });
          if (r.status === 404 || r.status === 410) mortos.push(s.id);
          if (r.ok) enviados++;
          else falhas++;
        } catch {
          falhas++;
        }
      }),
    );
  }
  if (mortos.length) await sb.from("push_subscriptions").delete().in("id", mortos);
  return { enviados, falhas };
}

/** Todos os aparelhos de uma lista de usuários. */
export async function enviarParaUsuarios(userIds: string[], msg: MensagemPush) {
  try {
    if (!userIds.length) return { enviados: 0, falhas: 0 };
    const sb = await admin();
    const { data } = await sb.from("push_subscriptions").select("id,endpoint,p256dh,auth").in("user_id", userIds);
    return await enviarPara(data ?? [], msg);
  } catch (e) {
    console.error("[push] falha ao enviar:", e);
    return { enviados: 0, falhas: 0 };
  }
}

/** Todos os aparelhos cadastrados (ex.: material novo para todos os usuários). */
export async function enviarParaTodos(msg: MensagemPush) {
  try {
    const sb = await admin();
    const linhas: LinhaInscricao[] = [];
    for (let de = 0; ; de += 1000) {
      const { data } = await sb.from("push_subscriptions").select("id,endpoint,p256dh,auth").range(de, de + 999);
      linhas.push(...(data ?? []));
      if (!data || data.length < 1000) break;
    }
    return await enviarPara(linhas, msg);
  } catch (e) {
    console.error("[push] falha ao enviar para todos:", e);
    return { enviados: 0, falhas: 0 };
  }
}

/** Aparelhos dos administradores (você, o dono). */
export async function enviarParaAdmins(msg: MensagemPush) {
  try {
    const sb = await admin();
    const { data } = await sb.from("user_roles").select("user_id").eq("role", "admin");
    return await enviarParaUsuarios((data ?? []).map((r: { user_id: string }) => r.user_id), msg);
  } catch (e) {
    console.error("[push] falha ao avisar admins:", e);
    return { enviados: 0, falhas: 0 };
  }
}

/** Aparelhos de um usuário só (teste). */
export async function enviarParaAparelho(userId: string, endpoint: string, msg: MensagemPush) {
  const sb = await admin();
  const { data } = await sb.from("push_subscriptions").select("id,endpoint,p256dh,auth").eq("user_id", userId).eq("endpoint", endpoint);
  return enviarPara(data ?? [], msg);
}
