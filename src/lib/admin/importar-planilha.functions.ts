// Importa usuários de uma planilha (Google Sheets ou células coladas) no plano escolhido (Básico ou Premium).
// Quem já tem plano registrado (ativo, cancelado ou expirado) continua exatamente como está.
import { createServerFn } from "@tanstack/react-start";
import { z } from "zod";

import { assertAdmin, requireSupabaseAuth } from "./shared";

export type PessoaPlanilha = { email: string; nome: string | null; telefone: string | null };

const EMAIL = /^[^\s@,;]+@[^\s@,;]+\.[^\s@,;]+$/;

/* ---------------- leitura da planilha ---------------- */

function linkParaCsv(link: string): string | null {
  const id = link.match(/\/spreadsheets\/d\/([a-zA-Z0-9_-]+)/)?.[1];
  if (!id) return null;
  const gid = link.match(/[#&?]gid=(\d+)/)?.[1];
  return `https://docs.google.com/spreadsheets/d/${id}/export?format=csv${gid ? `&gid=${gid}` : ""}`;
}

function separarLinhas(texto: string): string[][] {
  const primeira = texto.split(/\r?\n/).find((l) => l.trim()) ?? "";
  const sep = primeira.includes("\t") ? "\t" : (primeira.split(";").length > primeira.split(",").length ? ";" : ",");
  const linhas: string[][] = [];
  let linha: string[] = [];
  let campo = "";
  let aspas = false;
  for (let i = 0; i < texto.length; i++) {
    const c = texto[i];
    if (aspas) {
      if (c === '"' && texto[i + 1] === '"') { campo += '"'; i++; }
      else if (c === '"') aspas = false;
      else campo += c;
    } else if (c === '"' && campo === "") aspas = true;
    else if (c === sep) { linha.push(campo); campo = ""; }
    else if (c === "\n" || c === "\r") {
      if (c === "\r" && texto[i + 1] === "\n") i++;
      linha.push(campo); campo = "";
      if (linha.some((v) => v.trim())) linhas.push(linha);
      linha = [];
    } else campo += c;
  }
  linha.push(campo);
  if (linha.some((v) => v.trim())) linhas.push(linha);
  return linhas.map((l) => l.map((v) => v.trim()));
}

function extrairPessoas(linhas: string[][]) {
  if (!linhas.length) return { pessoas: [] as PessoaPlanilha[], invalidas: 0, colunas: null as null | Record<string, string> };
  const cab = linhas[0].map((v) => v.toLowerCase());
  const achar = (re: RegExp) => cab.findIndex((v) => re.test(v));
  let iEmail = achar(/e-?mail/);
  let iNome = achar(/nome|name|cliente/);
  let iTel = achar(/telefone|whats|celular|phone|fone|contato/);
  let corpo = linhas.slice(1);
  if (iEmail < 0) {
    // sem cabeçalho: a coluna de e-mail é a que tem e-mails
    const conta = (i: number) => linhas.filter((l) => EMAIL.test(l[i] ?? "")).length;
    const largura = Math.max(...linhas.map((l) => l.length));
    iEmail = Array.from({ length: largura }, (_, i) => i).sort((a, b) => conta(b) - conta(a))[0];
    if (EMAIL.test(linhas[0][iEmail] ?? "")) corpo = linhas;
    if (iNome < 0) iNome = Array.from({ length: largura }, (_, i) => i).find((i) => i !== iEmail && linhas.some((l) => /[a-zà-ú]{2,}\s/i.test(l[i] ?? ""))) ?? -1;
  }
  const vistos = new Set<string>();
  const pessoas: PessoaPlanilha[] = [];
  let invalidas = 0;
  for (const l of corpo) {
    const email = (l[iEmail] ?? "").toLowerCase().replace(/\s/g, "");
    if (!EMAIL.test(email)) { invalidas++; continue; }
    if (vistos.has(email)) continue;
    vistos.add(email);
    const tel = iTel >= 0 ? (l[iTel] ?? "").replace(/\D/g, "") : "";
    pessoas.push({ email, nome: iNome >= 0 ? (l[iNome] || null) : null, telefone: tel || null });
  }
  const temCabecalho = corpo !== linhas;
  const nomeCol = (i: number) => (i < 0 ? "—" : (temCabecalho && linhas[0][i]) || `coluna ${i + 1}`);
  return { pessoas, invalidas, colunas: { email: nomeCol(iEmail), nome: nomeCol(iNome), telefone: nomeCol(iTel) } };
}

export const lerPlanilhaUsuarios = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .validator((input: { link?: string; texto?: string }) =>
    z.object({ link: z.string().max(2000).optional(), texto: z.string().max(5_000_000).optional() }).parse(input),
  )
  .handler(async ({ data, context }) => {
    await assertAdmin(context);
    let texto = data.texto ?? "";
    if (data.link?.trim()) {
      const url = linkParaCsv(data.link.trim());
      if (!url) throw new Error("Esse link não parece ser de uma planilha do Google Sheets.");
      const r = await fetch(url, { redirect: "follow", signal: AbortSignal.timeout(20_000) }).catch(() => null);
      const tipo = r?.headers.get("content-type") ?? "";
      if (!r?.ok || tipo.includes("text/html")) {
        throw new Error("Não consegui abrir a planilha. No Sheets: Compartilhar › Acesso geral › \"Qualquer pessoa com o link\" (Leitor). Ou copie as células e cole aqui.");
      }
      texto = await r.text();
    }
    if (!texto.trim()) throw new Error("A planilha está vazia.");
    const { pessoas, invalidas, colunas } = extrairPessoas(separarLinhas(texto));
    if (!pessoas.length) throw new Error("Não encontrei nenhum e-mail válido na planilha.");

    // quem já tem conta
    const { supabaseAdmin } = await import("@/integrations/supabase/client.server");
    const existentes = new Set<string>();
    for (let i = 0; i < pessoas.length; i += 300) {
      const { data: achados } = await (supabaseAdmin as any)
        .from("profiles").select("email").in("email", pessoas.slice(i, i + 300).map((p) => p.email));
      for (const a of achados ?? []) existentes.add(String(a.email).toLowerCase());
    }
    return { pessoas, invalidas, colunas, jaTemConta: existentes.size };
  });

/* ---------------- criação das contas ---------------- */

type Resultado = { email: string; situacao: "criada" | "plano_liberado" | "mantido" | "erro"; detalhe?: string };

export const importarUsuariosBasico = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .validator((input: { plano: "basico" | "premium"; pessoas: PessoaPlanilha[]; ultimoLote?: boolean; totalCriadas?: number }) =>
    z.object({
      plano: z.enum(["basico", "premium"]),
      pessoas: z.array(z.object({
        email: z.string().email().max(254),
        nome: z.string().max(200).nullable(),
        telefone: z.string().max(30).nullable(),
      })).min(1).max(25),
      ultimoLote: z.boolean().optional(),
      totalCriadas: z.number().int().min(0).optional(),
    }).parse(input),
  )
  .handler(async ({ data, context }) => {
    await assertAdmin(context);
    const { supabaseAdmin } = await import("@/integrations/supabase/client.server");
    const sb = supabaseAdmin as any;

    const senha = process.env.DEFAULT_USER_PASSWORD?.trim();
    if (!senha || senha.length < 8) throw new Error("A senha padrão (DEFAULT_USER_PASSWORD) não está configurada na Vercel.");

    const { data: planos } = await sb.from("plans").select("id,slug").in("slug", ["basico", "premium"]);
    const plano = planos?.find((p: { slug: string }) => p.slug === data.plano);
    const nomePlano = data.plano === "premium" ? "Premium" : "Básico";
    if (!plano) throw new Error(`Plano ${nomePlano} não encontrado.`);

    const agora = new Date().toISOString();
    const resultados: Resultado[] = [];

    for (const p of data.pessoas) {
      const email = p.email.toLowerCase();
      try {
        let userId: string | null = null;
        let criada = false;
        const { data: perfil } = await sb.from("profiles").select("id").eq("email", email).maybeSingle();
        if (perfil) {
          userId = perfil.id;
        } else {
          const r = await sb.auth.admin.createUser({
            email,
            password: senha,
            email_confirm: true,
            user_metadata: { full_name: p.nome ?? email.split("@")[0], source: "planilha", must_change_password: true },
          });
          if (r.error || !r.data?.user) throw new Error(r.error?.message ?? "não foi possível criar o login");
          userId = r.data.user.id;
          criada = true;
        }

        if (p.nome || p.telefone) {
          const dados: Record<string, string> = { updated_at: agora };
          if (p.nome) dados.full_name = p.nome;
          if (p.telefone) dados.phone = p.telefone;
          await sb.from("profiles").update(dados).eq("id", userId).then(() => {}, () => {});
        }

        const { data: papel } = await sb.from("user_roles").select("id").eq("user_id", userId).limit(1);
        if (!papel?.length) await sb.from("user_roles").insert({ user_id: userId, role: "user" }).then(() => {}, () => {});

        const { data: sub } = await sb.from("subscriptions").select("id,plan_id,status").eq("user_id", userId).maybeSingle();
        if (sub) {
          // já tem plano registrado (ativo, cancelado ou expirado): fica exatamente como está
          resultados.push({ email, situacao: "mantido" });
          continue;
        }
        const { error } = await sb.from("subscriptions").upsert(
          { user_id: userId, plan_id: plano.id, status: "active", started_at: agora, expires_at: null, cancelled_at: null, gateway: "planilha", updated_at: agora },
          { onConflict: "user_id" },
        );
        if (error) throw new Error(error.message);
        resultados.push({ email, situacao: criada ? "criada" : "plano_liberado" });
      } catch (e) {
        resultados.push({ email, situacao: "erro", detalhe: String((e as Error)?.message ?? e).slice(0, 200) });
      }
    }

    // um único aviso no fim (as contas da planilha não geram um aviso por pessoa)
    if (data.ultimoLote) {
      const total = (data.totalCriadas ?? 0) + resultados.filter((r) => r.situacao === "criada").length;
      if (total > 0) {
        const { enviarParaAdmins } = await import("@/lib/push.server");
        await enviarParaAdmins({
          title: "📥 Usuários importados da planilha",
          body: `${total} conta${total === 1 ? "" : "s"} criada${total === 1 ? "" : "s"} no plano ${nomePlano}`,
          url: "/admin/usuarios",
          tag: "importacao-planilha",
        }).catch(() => {});
      }
    }

    return { resultados };
  });
