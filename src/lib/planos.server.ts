// Planos e montadoras liberadas.
// - Plano com allowed_brands preenchido (o Básico: honda, yamaha) só abre manuais dessas montadoras.
// - Quem comprou uma oferta do Premium (plans.offer_ids) abre todas, mesmo se o registro ficou como Básico/sem plano.
// - Quem não tem plano definido nem compra do Premium (clientes antigos) vale como Básico até fazer o upgrade.
// - Premium e os demais planos abrem todas.
// - Administrador abre tudo.

export type PlanoDoUsuario = {
  slug: string;
  nome: string;
  /** null = todas as montadoras */
  marcasPermitidas: string[] | null;
};

const TODAS: PlanoDoUsuario = { slug: "premium", nome: "Premium", marcasPermitidas: null };

async function admin() {
  const { supabaseAdmin } = await import("@/integrations/supabase/client.server");
  return supabaseAdmin as any;
}

export type CompraPaga = {
  transactionId: string | null;
  offerId: string | null;
  productId: string | null;
  /** todos os IDs da compra: oferta, produto e itens (order bumps) */
  ids: string[];
};

/** Compras aprovadas pela Coyote Pay (sem as reembolsadas/chargeback), lidas do registro do webhook. */
export async function comprasPagas(userId: string): Promise<CompraPaga[]> {
  const sb = await admin();
  const { data } = await sb
    .from("activity_logs")
    .select("action,meta")
    .eq("user_id", userId)
    .in("action", ["lastlink.coyote.charge.paid", "lastlink.coyote.charge.refunded", "lastlink.coyote.charge.chargeback"])
    .limit(200);
  const linhas: { action: string; meta: any }[] = data ?? [];
  const desfeitas = new Set(
    linhas.filter((l) => !l.action.endsWith(".paid")).map((l) => l.meta?.transaction_id).filter(Boolean),
  );
  const vistas = new Set<string>();
  const compras: CompraPaga[] = [];
  for (const l of linhas) {
    if (!l.action.endsWith(".paid") || l.meta?.isTest === true) continue;
    const tx = l.meta?.transaction_id ?? null;
    if (tx && (desfeitas.has(tx) || vistas.has(tx))) continue;
    if (tx) vistas.add(tx);
    const offerId = l.meta?.Offer?.id ? String(l.meta.Offer.id) : null;
    const productId = l.meta?.product?.id ? String(l.meta.product.id) : null;
    const itens: any[] = Array.isArray(l.meta?.coyote_items) ? l.meta.coyote_items : [];
    const ids = [offerId, productId, ...itens.flatMap((i) => [i?.product_id, i?.offer_id])]
      .filter(Boolean)
      .map((v) => String(v).trim());
    compras.push({ transactionId: tx, offerId, productId, ids: [...new Set(ids)] });
  }
  return compras;
}

type LinhaPlano = { id: string; slug: string; name: string; allowed_brands?: string[] | null; offer_ids?: string[] | null };

/** Plano de uma compra: o ID da oferta manda; o do produto só vale se a oferta não estiver cadastrada. */
export function planoDaCompra<T extends LinhaPlano>(planos: T[], offerId: string | null, productId: string | null): T | null {
  const tem = (p: T, id: string) => Array.isArray(p.offer_ids) && p.offer_ids.map((v) => String(v).trim()).includes(id);
  if (offerId) {
    const porOferta = planos.find((p) => tem(p, offerId));
    if (porOferta) return porOferta;
  }
  if (productId) return planos.find((p) => tem(p, productId)) ?? null;
  return null;
}

function semLimite(p: LinhaPlano) {
  return !(Array.isArray(p.allowed_brands) && p.allowed_brands.filter(Boolean).length);
}

function paraPlanoDoUsuario(p: LinhaPlano): PlanoDoUsuario {
  const marcas = Array.isArray(p.allowed_brands) ? p.allowed_brands.filter(Boolean) : [];
  return { slug: p.slug, nome: p.name, marcasPermitidas: marcas.length ? marcas.map((m) => m.toLowerCase()) : null };
}

/**
 * Plano que vale para o usuário:
 * - plano registrado sem limite de montadoras (Premium) vale como está;
 * - Básico ou sem plano: se alguma compra aprovada é de uma oferta do Premium (plans.offer_ids), vale o Premium;
 * - senão, o plano registrado; sem plano registrado, o Básico.
 */
export async function planoDoUsuario(userId: string): Promise<PlanoDoUsuario> {
  const sb = await admin();
  const [papel, assinatura, todos] = await Promise.all([
    sb.from("user_roles").select("role").eq("user_id", userId).maybeSingle(),
    sb.from("subscriptions").select("plan_id").eq("user_id", userId).maybeSingle(),
    // select("*"): funciona mesmo antes de as colunas allowed_brands/offer_ids existirem
    sb.from("plans").select("*"),
  ]);
  if (papel.data?.role === "admin") return { ...TODAS, nome: "Administrador" };
  const planos: LinhaPlano[] = todos.data ?? [];
  const atual = planos.find((p) => p.id === assinatura.data?.plan_id) ?? null;
  if (atual && semLimite(atual)) return paraPlanoDoUsuario(atual);

  for (const compra of await comprasPagas(userId)) {
    const p = planoDaCompra(planos, compra.offerId, compra.productId);
    if (p && semLimite(p)) return paraPlanoDoUsuario(p);
  }

  const basico = atual ?? planos.find((p) => p.slug === "basico");
  return basico ? paraPlanoDoUsuario(basico) : TODAS;
}

/** Montadora (slug e nome) de um manual. */
export async function marcaDoManual(manualId: string): Promise<{ slug: string; nome: string } | null> {
  const sb = await admin();
  const { data: manual } = await sb.from("manuals").select("model_id").eq("id", manualId).maybeSingle();
  if (!manual?.model_id) return null;
  const { data: modelo } = await sb.from("models").select("brand_id").eq("id", manual.model_id).maybeSingle();
  if (!modelo?.brand_id) return null;
  const { data: marca } = await sb.from("brands").select("slug,name").eq("id", modelo.brand_id).maybeSingle();
  return marca ? { slug: String(marca.slug).toLowerCase(), nome: marca.name } : null;
}

/** O plano do usuário abre manuais desta montadora? */
export function planoLiberaMarca(plano: PlanoDoUsuario, marcaSlug: string | null | undefined) {
  if (!plano.marcasPermitidas) return true;
  return !!marcaSlug && plano.marcasPermitidas.includes(marcaSlug.toLowerCase());
}
