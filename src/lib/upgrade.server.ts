// Upgrade para o Premium dentro do app: a cobrança é criada na Coyote Pay pela API
// (Pix pela Efí, cartão pela Asaas) e o Premium é liberado quando o pagamento é aprovado.
// A chave de API da Coyote fica só no Supabase (app_settings.coyote_api_key), lida pelo servidor.

const COYOTE = "https://pay.coyotepay.app";
// produto Casa dos Brutos na Coyote (app_settings.coyote_product_id): o webhook dela para o app só recebe vendas desse produto
const PRODUTO_PADRAO = "";

async function admin() {
  const { supabaseAdmin } = await import("@/integrations/supabase/client.server");
  return supabaseAdmin as any;
}

async function config() {
  const sb = await admin();
  const { data } = await sb.from("app_settings").select("key,value").in("key", ["coyote_api_key", "coyote_product_id"]);
  const v = Object.fromEntries((data ?? []).map((r: { key: string; value: string }) => [r.key, r.value]));
  return { chave: (v.coyote_api_key as string | undefined)?.trim() || null, produto: (v.coyote_product_id as string | undefined)?.trim() || PRODUTO_PADRAO };
}

class ErroUpgrade extends Error {}

async function coyote(method: string, caminho: string, body?: unknown, idem?: string) {
  const { chave } = await config();
  if (!chave) throw new ErroUpgrade("O pagamento dentro do app ainda não foi configurado. Fale com o suporte.");
  let r: Response;
  try {
    r = await fetch(COYOTE + caminho, {
      method,
      headers: { Authorization: `Bearer ${chave}`, "Content-Type": "application/json", ...(idem ? { "Idempotency-Key": idem } : {}) },
      body: body === undefined ? undefined : JSON.stringify(body),
      signal: AbortSignal.timeout(30_000),
    });
  } catch {
    throw new ErroUpgrade("Não foi possível falar com o sistema de pagamento agora. Tente de novo em instantes.");
  }
  const j = (await r.json().catch(() => ({}))) as any;
  if (!r.ok) {
    const msg = j?.error?.message || `Erro ${r.status}`;
    console.error("[upgrade] Coyote recusou:", r.status, msg);
    throw new ErroUpgrade(r.status === 401 || r.status === 403 ? "O pagamento dentro do app está indisponível. Fale com o suporte." : msg);
  }
  return j;
}

async function planos() {
  const sb = await admin();
  const { data } = await sb.from("plans").select("id,slug,price").in("slug", ["premium", "basico"]);
  const premium = data?.find((p: { slug: string }) => p.slug === "premium");
  const basico = data?.find((p: { slug: string }) => p.slug === "basico");
  if (!premium) throw new ErroUpgrade("Plano Premium não encontrado.");
  return { premium, basico };
}

async function perfil(userId: string) {
  const sb = await admin();
  const { data } = await sb.from("profiles").select("email,full_name,phone").eq("id", userId).maybeSingle();
  if (!data?.email) throw new ErroUpgrade("Não encontramos o e-mail da sua conta.");
  return data as { email: string; full_name: string | null; phone: string | null };
}

export type DadosCartao = {
  cpf: string;
  telefone: string;
  nascimento: string; // AAAA-MM-DD
  cartao: { numero: string; nome: string; mes: string; ano: string; cvv: string };
  endereco: { cep: string; rua: string; numero: string; bairro: string; cidade: string; uf: string; complemento?: string };
};

/** Cria a cobrança do upgrade (Pix ou cartão) e devolve o que a tela precisa mostrar. */
export async function criarCobrancaUpgrade(userId: string, metodo: "pix" | "credit_card", cartao?: DadosCartao) {
  const sb = await admin();
  const [{ premium }, eu, { produto, chave }] = await Promise.all([planos(), perfil(userId), config()]);
  if (!chave || !produto) throw new ErroUpgrade("O pagamento dentro do app ainda não foi configurado. Fale com o suporte.");
  const valor = Math.round(Number(premium.price) * 100);

  // registro local (é por ele que a liberação nunca acontece duas vezes)
  const { data: reg, error } = await sb
    .from("upgrade_payments")
    .insert({ user_id: userId, method: metodo, amount_cents: valor, status: "pending" })
    .select("id")
    .single();
  if (error) throw new ErroUpgrade("Não foi possível iniciar o pagamento. Tente de novo.");

  const cliente: Record<string, string> = { name: eu.full_name || eu.email.split("@")[0], email: eu.email };
  const corpo: Record<string, unknown> = {
    amount: valor,
    method: metodo,
    description: "Casa dos Brutos - Upgrade Premium",
    product_id: produto,
    metadata: { manualstock_upgrade_user: userId, manualstock_upgrade_id: reg.id },
  };
  if (metodo === "pix") corpo.pix = { expires_in: 3600 };
  if (metodo === "credit_card") {
    if (!cartao) throw new ErroUpgrade("Informe os dados do cartão.");
    cliente.document = cartao.cpf.replace(/\D/g, "");
    cliente.phone = cartao.telefone.replace(/\D/g, "");
    cliente.birth_date = cartao.nascimento;
    corpo.installments = 1;
    corpo.card = {
      card_data: {
        number: cartao.cartao.numero.replace(/\D/g, ""),
        holder_name: cartao.cartao.nome.trim(),
        exp_month: cartao.cartao.mes,
        exp_year: cartao.cartao.ano,
        cvv: cartao.cartao.cvv,
      },
      billing_address: {
        zipcode: cartao.endereco.cep.replace(/\D/g, ""),
        street: cartao.endereco.rua,
        number: cartao.endereco.numero,
        neighborhood: cartao.endereco.bairro,
        city: cartao.endereco.cidade,
        state: cartao.endereco.uf.toUpperCase(),
        ...(cartao.endereco.complemento ? { complement: cartao.endereco.complemento } : {}),
      },
    };
  }
  corpo.customer = cliente;

  let cobranca: any;
  try {
    cobranca = await coyote("POST", "/v1/charges", corpo, `ms-upgrade-${reg.id}`);
  } catch (e) {
    await sb.from("upgrade_payments").update({ status: "failed", error: String((e as Error).message).slice(0, 300) }).eq("id", reg.id);
    throw e;
  }
  await sb.from("upgrade_payments").update({ charge_id: cobranca.id }).eq("id", reg.id);

  if (cobranca.status === "paid") await liberarPremium(userId, cobranca.id, valor, metodo);
  if (cobranca.status === "failed" || cobranca.status === "canceled") {
    await sb.from("upgrade_payments").update({ status: "failed", error: cobranca.failure_reason ?? null }).eq("id", reg.id);
    throw new ErroUpgrade(cobranca.failure_reason ? `Pagamento não aprovado: ${cobranca.failure_reason}` : "Pagamento não aprovado. Confira os dados ou use outro cartão.");
  }
  return {
    id: reg.id as string,
    status: cobranca.status as string,
    valor: valor / 100,
    pix: cobranca.pix ? { copiaECola: cobranca.pix.qr_code as string, qrCode: cobranca.pix.qr_code_image as string | null, expiraEm: cobranca.pix.expires_at as string | null } : null,
  };
}

/** Confere na Coyote se o pagamento do upgrade foi aprovado (a tela pergunta a cada poucos segundos). */
export async function conferirUpgrade(userId: string, id: string) {
  const sb = await admin();
  const { data: reg } = await sb.from("upgrade_payments").select("*").eq("id", id).eq("user_id", userId).maybeSingle();
  if (!reg) throw new ErroUpgrade("Pagamento não encontrado.");
  if (reg.status !== "pending" || !reg.charge_id) return { status: reg.status as string };
  const c = await coyote("GET", `/v1/charges/${encodeURIComponent(reg.charge_id)}`);
  if (c.status === "paid") {
    await liberarPremium(userId, reg.charge_id, reg.amount_cents, reg.method);
    return { status: "paid" };
  }
  if (["failed", "canceled", "expired"].includes(c.status)) {
    await sb.from("upgrade_payments").update({ status: c.status === "expired" ? "expired" : "failed" }).eq("id", id);
    return { status: c.status as string };
  }
  return { status: "pending" };
}

/** Ao abrir a tela: confere o último Pix pendente (caso a pessoa tenha pago e fechado o app). */
export async function conferirPendentes(userId: string) {
  const sb = await admin();
  const { data } = await sb
    .from("upgrade_payments")
    .select("id")
    .eq("user_id", userId)
    .eq("status", "pending")
    .not("charge_id", "is", null)
    .gte("created_at", new Date(Date.now() - 2 * 864e5).toISOString())
    .order("created_at", { ascending: false })
    .limit(3);
  for (const r of data ?? []) await conferirUpgrade(userId, r.id).catch(() => {});
}

/** Muda o plano para Premium uma única vez por cobrança (idempotente). */
export async function liberarPremium(userId: string, chargeId: string, valorCentavos: number, metodo: string) {
  const sb = await admin();
  const { data: marcado } = await sb
    .from("upgrade_payments")
    .update({ status: "paid", paid_at: new Date().toISOString() })
    .eq("charge_id", chargeId)
    .eq("status", "pending")
    .select("id");
  if (!marcado?.length) return false; // já liberado antes (tela + webhook chegam juntos)
  const { premium } = await planos();
  const { data: sub } = await sb.from("subscriptions").select("id").eq("user_id", userId).maybeSingle();
  if (sub) {
    await sb.from("subscriptions").update({ plan_id: premium.id, status: "active" }).eq("id", sub.id);
  } else {
    await sb.from("subscriptions").insert({ user_id: userId, plan_id: premium.id, status: "active", started_at: new Date().toISOString(), gateway: "coyote" });
  }
  // histórico de pagamentos (mesma tabela das outras vendas)
  await sb
    .from("payments")
    .insert({ user_id: userId, subscription_id: sub?.id ?? null, gateway: "coyote", transaction_id: chargeId, amount: valorCentavos / 100, status: "paid", payment_method: metodo === "pix" ? "pix" : "credit_card", paid_at: new Date().toISOString() })
    .then(() => {}, () => {});
  // o aviso "Upgrade para o Premium" sai pelo gatilho do banco (mudança de plano)
  return true;
}

/** Webhook da Coyote com a cobrança do upgrade: confere na própria API antes de liberar. */
export async function tratarWebhookUpgrade(tipo: string, obj: any) {
  const userId = obj?.metadata?.manualstock_upgrade_user;
  if (!userId || !obj?.id) return;
  if (tipo === "charge.paid") {
    const c = await coyote("GET", `/v1/charges/${encodeURIComponent(obj.id)}`);
    if (c.status === "paid" && c.metadata?.manualstock_upgrade_user === userId) await liberarPremium(userId, obj.id, c.amount, c.method);
  }
  if (tipo === "charge.refunded" || tipo === "charge.chargeback") {
    // estorno do upgrade: volta para o Básico
    const sb = await admin();
    const { basico } = await planos();
    if (basico) await sb.from("subscriptions").update({ plan_id: basico.id }).eq("user_id", userId);
    await sb.from("upgrade_payments").update({ status: "refunded" }).eq("charge_id", obj.id);
  }
}

export { ErroUpgrade };
