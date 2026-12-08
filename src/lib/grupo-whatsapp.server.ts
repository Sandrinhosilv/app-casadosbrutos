// Grupo do WhatsApp: quem pode ver o link.
// - Administrador e quem é Premium (registrado ou que comprou uma oferta do Premium).
// - Quem tem uma compra aprovada (inclusive antiga) com um ID de app_settings.grupo_whatsapp_ids.
// - Quem comprou o order bump do grupo: o webhook da Coyote Pay grava em acessos_extras quando
//   a compra tem um item com o ID cadastrado em app_settings.grupo_whatsapp_ids
//   (ou, sem ID cadastrado, um item de order bump com "whatsapp" no nome).
// - Reembolso/chargeback da compra tira a liberação.

export const RECURSO_GRUPO = "grupo_whatsapp";

export type ItemDaCompra = { product_id?: string | null; offer_id?: string | null; name?: string | null; type?: string | null };

async function admin() {
  const { supabaseAdmin } = await import("@/integrations/supabase/client.server");
  return supabaseAdmin as any;
}

function separarIds(valor: string | null | undefined) {
  return String(valor ?? "")
    .split(/[\s,;]+/)
    .map((v) => v.trim())
    .filter(Boolean);
}

export async function configGrupoWhatsapp(): Promise<{ link: string; ids: string[] }> {
  const sb = await admin();
  const { data } = await sb.from("app_settings").select("key,value").in("key", ["grupo_whatsapp_link", "grupo_whatsapp_ids"]);
  const valor = (k: string) => (data ?? []).find((r: { key: string }) => r.key === k)?.value ?? "";
  return { link: String(valor("grupo_whatsapp_link")).trim(), ids: separarIds(valor("grupo_whatsapp_ids")) };
}

export async function salvarConfigGrupoWhatsapp(link: string, ids: string) {
  const sb = await admin();
  const agora = new Date().toISOString();
  const { error } = await sb.from("app_settings").upsert(
    [
      { key: "grupo_whatsapp_link", value: link.trim(), updated_at: agora },
      { key: "grupo_whatsapp_ids", value: separarIds(ids).join(","), updated_at: agora },
    ],
    { onConflict: "key" },
  );
  if (error) throw new Error(`Não foi possível salvar: ${error.message}`);
}

/** A compra inclui o grupo do WhatsApp (order bump)? */
export function compraIncluiGrupo(itens: ItemDaCompra[], ids: string[]) {
  return itens.some((item) => {
    const doItem = [item.product_id, item.offer_id].filter(Boolean).map((v) => String(v).trim());
    if (ids.length) return doItem.some((id) => ids.includes(id));
    const nome = String(item.name ?? "").normalize("NFD").replace(/[̀-ͯ]/g, "").toLowerCase();
    return item.type === "bump" && /whats\s*app|zap/.test(nome);
  });
}

/** Chamado pelo webhook: libera ou revoga o grupo conforme a compra. */
export async function atualizarGrupoPelaCompra(opts: {
  userId: string;
  itens: ItemDaCompra[];
  transactionId: string | null;
  ativar: boolean;
  revogar: boolean;
}) {
  if (!opts.itens.length || (!opts.ativar && !opts.revogar)) return;
  const { ids } = await configGrupoWhatsapp();
  if (!compraIncluiGrupo(opts.itens, ids)) return;
  const sb = await admin();
  if (opts.ativar) {
    await sb.from("acessos_extras").upsert(
      {
        user_id: opts.userId,
        recurso: RECURSO_GRUPO,
        origem: "order-bump",
        transaction_id: opts.transactionId,
        liberado_em: new Date().toISOString(),
        revogado_em: null,
      },
      { onConflict: "user_id,recurso" },
    );
  } else {
    // só revoga se foi esta compra que liberou
    let q = sb.from("acessos_extras").update({ revogado_em: new Date().toISOString() })
      .eq("user_id", opts.userId).eq("recurso", RECURSO_GRUPO);
    if (opts.transactionId) q = q.eq("transaction_id", opts.transactionId);
    await q;
  }
}

export type AcessoGrupo = { liberado: boolean; motivo: "admin" | "premium" | "order-bump" | null };

export async function acessoAoGrupo(userId: string): Promise<AcessoGrupo> {
  const sb = await admin();
  const { planoDoUsuario, comprasPagas } = await import("@/lib/planos.server");
  const [papel, assinatura, extra] = await Promise.all([
    sb.from("user_roles").select("role").eq("user_id", userId).maybeSingle(),
    sb.from("subscriptions").select("status").eq("user_id", userId).maybeSingle(),
    sb.from("acessos_extras").select("revogado_em").eq("user_id", userId).eq("recurso", RECURSO_GRUPO).maybeSingle(),
  ]);
  if (papel.data?.role === "admin") return { liberado: true, motivo: "admin" };
  if (assinatura.data?.status !== "active") return { liberado: false, motivo: null };
  // Premium de verdade (registrado ou comprado por uma oferta do Premium); contas sem plano valem como Básico
  const plano = await planoDoUsuario(userId);
  if (!plano.marcasPermitidas) return { liberado: true, motivo: "premium" };
  if (extra.data && !extra.data.revogado_em) return { liberado: true, motivo: "order-bump" };
  // compra (inclusive antiga) com um dos IDs cadastrados em app_settings.grupo_whatsapp_ids
  const { ids } = await configGrupoWhatsapp();
  if (ids.length) {
    const compras = await comprasPagas(userId);
    if (compras.some((c) => c.ids.some((id) => ids.includes(id)))) return { liberado: true, motivo: "order-bump" };
  }
  return { liberado: false, motivo: null };
}

/* ---------------- reembolso: aviso para remover do grupo ---------------- */

export type RemocaoGrupo = {
  id: string;
  nome: string | null;
  email: string | null;
  telefone: string | null;
  motivo: string;
  criado_em: string;
};

/**
 * Chamado pelo webhook no reembolso/chargeback. Se a compra dava acesso ao grupo
 * (oferta do Premium, ID cadastrado em grupo_whatsapp_ids ou order bump liberado),
 * registra a pessoa para remoção e avisa os administradores no celular.
 */
export async function registrarRemocaoDoGrupo(opts: {
  userId: string;
  nome: string | null;
  email: string | null;
  telefone: string | null;
  motivo: "reembolso" | "chargeback";
  transactionId: string | null;
  offerId: string | null;
  productId: string | null;
  itens: ItemDaCompra[];
}) {
  const sb = await admin();
  const { planoDaCompra } = await import("@/lib/planos.server");
  const [{ ids }, planos, extra] = await Promise.all([
    configGrupoWhatsapp(),
    sb.from("plans").select("*").then((r: any) => r.data ?? []),
    opts.transactionId
      ? sb.from("acessos_extras").select("user_id").eq("recurso", RECURSO_GRUPO).eq("transaction_id", opts.transactionId).maybeSingle()
      : Promise.resolve({ data: null }),
  ]);
  const plano = planoDaCompra(planos, opts.offerId, opts.productId);
  const eraPremium = !!plano && !(Array.isArray(plano.allowed_brands) && plano.allowed_brands.filter(Boolean).length);
  const tinhaGrupo = eraPremium || !!extra.data || compraIncluiGrupo(opts.itens, ids);
  if (!tinhaGrupo) return;

  let telefone = opts.telefone?.trim() || null;
  if (!telefone) {
    const { data: perfil } = await sb.from("profiles").select("phone").eq("id", opts.userId).maybeSingle();
    telefone = perfil?.phone ?? null;
  }

  const { data: criada, error } = await sb
    .from("grupo_remocoes")
    .upsert(
      {
        user_id: opts.userId,
        nome: opts.nome,
        email: opts.email,
        telefone,
        motivo: opts.motivo,
        transaction_id: opts.transactionId,
      },
      { onConflict: "transaction_id", ignoreDuplicates: true },
    )
    .select("id");
  if (error) {
    console.error("[grupo] erro ao registrar remoção:", error);
    return;
  }
  if (opts.transactionId && !criada?.length) return; // aviso já tinha sido dado para esta compra

  const { enviarParaAdmins } = await import("@/lib/push.server");
  await enviarParaAdmins({
    title: "🚫 Remover do grupo do WhatsApp",
    body: `${opts.nome || opts.email || "Cliente"}${telefone ? ` · ${telefone}` : ""} pediu ${opts.motivo}.`,
    url: "/grupo-whatsapp",
    tag: `grupo-remocao-${opts.transactionId ?? opts.userId}`,
  });
}

export async function listarRemocoesPendentes(): Promise<RemocaoGrupo[]> {
  const sb = await admin();
  const { data } = await sb
    .from("grupo_remocoes")
    .select("id,nome,email,telefone,motivo,criado_em")
    .is("removido_em", null)
    .order("criado_em", { ascending: false })
    .limit(200);
  return data ?? [];
}

export async function marcarRemovidoDoGrupo(id: string) {
  const sb = await admin();
  const { error } = await sb.from("grupo_remocoes").update({ removido_em: new Date().toISOString() }).eq("id", id);
  if (error) throw new Error(`Não foi possível marcar: ${error.message}`);
}
