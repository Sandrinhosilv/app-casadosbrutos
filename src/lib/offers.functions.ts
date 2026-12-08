import { createServerFn } from "@tanstack/react-start";
import { z } from "zod";

import {
  assertAdmin,
  requireSupabaseAuth,
  throwQueryError,
} from "@/lib/admin/shared";
import {
  OFFER_DEFAULTS,
  isOfferExpired,
  type OfferAction,
  type OfferPayload,
} from "@/lib/offers.shared";

export type { OfferAction, OfferPayload } from "@/lib/offers.shared";

/*
 * Ofertas
 * -------
 * Não existe uma tabela própria para ofertas, então elas são guardadas
 * na tabela `notifications` (que já existe), em linhas que nunca aparecem
 * na tela de notificações:
 *
 *  - Oferta:   user_id = null, target_role = "offer",
 *              reference_type = "offer", title = título,
 *              message = JSON com descrição, imagens, URL e botões.
 *
 *  - Resposta: user_id = null, target_role = "offer_response",
 *              reference_type = "offer_response",
 *              reference_id = id da oferta, title = id do usuário,
 *              message = JSON { action, userId, at }.
 *
 * A tela de notificações filtra por user_id do usuário ou
 * target_role = "admin", então essas linhas ficam invisíveis lá.
 * Todas as operações passam pelo servidor com a service role,
 * e as de escrita exigem administrador.
 */

const OFFER_ROLE = "offer";
const RESPONSE_ROLE = "offer_response";

export type Offer = OfferPayload & {
  id: string;
  title: string;
  createdAt: string;
};

export type AdminOffer = Offer & {
  acceptedCount: number;
  declinedCount: number;
};

// Imagens: URL http(s) ou data URL de imagem (enviada pelo admin, já comprimida no navegador)
const imageSchema = z
  .string()
  .trim()
  .max(1_500_000, "Imagem muito grande.")
  .refine(
    (value) =>
      /^https?:\/\//i.test(value) ||
      /^data:image\/(png|jpe?g|webp|gif|avif);base64,/i.test(value),
    "Imagem inválida.",
  );

const saveOfferSchema = z.object({
  id: z.string().uuid().optional().nullable(),
  title: z
    .string()
    .trim()
    .min(2, "Informe o título da oferta.")
    .max(180, "O título pode ter no máximo 180 caracteres."),
  description: z
    .string()
    .trim()
    .max(4000, "A descrição pode ter no máximo 4000 caracteres.")
    .default(""),
  images: z
    .array(imageSchema)
    .max(6, "Use no máximo 6 imagens.")
    .default([]),
  acceptUrl: z
    .string()
    .trim()
    .url("Informe uma URL válida para o botão Aceitar.")
    .refine((value) => /^https?:\/\//i.test(value), "A URL deve começar com http:// ou https://"),
  acceptLabel: z.string().trim().min(1).max(40).default("Aceitar"),
  declineLabel: z.string().trim().min(1).max(40).default("Recusar"),
  active: z.boolean().default(true),
  openInNewTab: z.boolean().default(true),

  price: z.number().min(0).max(1_000_000).nullable().default(null),
  compareAtPrice: z.number().min(0).max(1_000_000).nullable().default(null),
  pricePeriod: z.string().trim().max(30).default(""),
  installmentsText: z.string().trim().max(80).default(""),

  badgeText: z.string().trim().max(40).default(""),
  accentColor: z
    .string()
    .trim()
    .refine((v) => v === "" || /^#[0-9a-f]{6}$/i.test(v), "Cor inválida.")
    .default(""),
  theme: z.enum(["light", "dark"]).default("light"),
  layout: z.enum(["vertical", "horizontal"]).default("vertical"),
  imageFit: z.enum(["cover", "contain"]).default("cover"),
  imageAspect: z.enum(["wide", "square", "portrait"]).default("wide"),
  benefits: z.array(z.string().trim().min(1).max(120)).max(10).default([]),
  declineStyle: z.enum(["button", "link"]).default("button"),
  showCloseButton: z.boolean().default(true),

  endsAt: z.string().datetime().nullable().default(null),
  showCountdown: z.boolean().default(false),
});

const offerIdSchema = z.object({
  offerId: z.string().uuid("ID da oferta inválido."),
});

const respondSchema = z.object({
  offerId: z.string().uuid("ID da oferta inválido."),
  action: z.enum(["accepted", "declined"]),
});

type NotificationLikeRow = {
  id: string;
  title: string;
  message: string;
  reference_id: string | null;
  created_at: string;
};

async function getAdminClient() {
  const { supabaseAdmin } = await import(
    "@/integrations/supabase/client.server"
  );

  return supabaseAdmin as any;
}

function parseOffer(row: NotificationLikeRow): Offer {
  let payload: Partial<OfferPayload> = {};

  try {
    payload = JSON.parse(row.message ?? "{}");
  } catch {
    payload = { description: row.message ?? "" };
  }

  return {
    id: row.id,
    title: row.title,
    createdAt: row.created_at,
    ...OFFER_DEFAULTS,
    ...payload,
    description: payload.description ?? "",
    images: Array.isArray(payload.images) ? payload.images : [],
    acceptUrl: payload.acceptUrl ?? "",
    acceptLabel: payload.acceptLabel || OFFER_DEFAULTS.acceptLabel,
    declineLabel: payload.declineLabel || OFFER_DEFAULTS.declineLabel,
    benefits: Array.isArray(payload.benefits) ? payload.benefits : [],
    active: payload.active !== false,
    openInNewTab: payload.openInNewTab !== false,
    showCloseButton: payload.showCloseButton !== false,
  };
}

function serializeOffer(data: z.output<typeof saveOfferSchema>): string {
  const { id: _id, title: _title, ...payload } = data;

  return JSON.stringify(payload satisfies OfferPayload);
}


async function fetchOfferRows(db: any): Promise<NotificationLikeRow[]> {
  const { data, error } = await db
    .from("notifications")
    .select("id, title, message, reference_id, created_at")
    .eq("target_role", OFFER_ROLE)
    .eq("reference_type", OFFER_ROLE)
    .is("user_id", null)
    .order("created_at", { ascending: false })
    .limit(200);

  throwQueryError(error, "Erro ao carregar ofertas");

  return (data ?? []) as NotificationLikeRow[];
}

async function fetchResponseRows(
  db: any,
  filters: { userId?: string; offerIds?: string[] },
): Promise<NotificationLikeRow[]> {
  let query = db
    .from("notifications")
    .select("id, title, message, reference_id, created_at")
    .eq("target_role", RESPONSE_ROLE)
    .eq("reference_type", RESPONSE_ROLE)
    .is("user_id", null)
    .limit(10000);

  if (filters.userId) {
    query = query.eq("title", filters.userId);
  }

  if (filters.offerIds) {
    if (filters.offerIds.length === 0) {
      return [];
    }

    query = query.in("reference_id", filters.offerIds);
  }

  const { data, error } = await query;

  throwQueryError(error, "Erro ao carregar respostas das ofertas");

  return (data ?? []) as NotificationLikeRow[];
}

function readAction(row: NotificationLikeRow): OfferAction | null {
  try {
    const parsed = JSON.parse(row.message ?? "{}");

    return parsed.action === "accepted" || parsed.action === "declined"
      ? parsed.action
      : null;
  } catch {
    return null;
  }
}

/* ------------------------------------------------------------------ */
/* Admin                                                               */
/* ------------------------------------------------------------------ */

/**
 * Lista todas as ofertas com o total de aceites e recusas.
 */
export const adminListOffers = createServerFn({ method: "GET" })
  .middleware([requireSupabaseAuth])
  .handler(async ({ context }) => {
    await assertAdmin(context);

    const db = await getAdminClient();
    const rows = await fetchOfferRows(db);
    const offers = rows.map(parseOffer);

    const responses = await fetchResponseRows(db, {
      offerIds: offers.map((offer) => offer.id),
    });

    const counts = new Map<string, { accepted: number; declined: number }>();

    for (const response of responses) {
      if (!response.reference_id) continue;

      const action = readAction(response);
      if (!action) continue;

      const current = counts.get(response.reference_id) ?? {
        accepted: 0,
        declined: 0,
      };

      current[action] += 1;
      counts.set(response.reference_id, current);
    }

    return offers.map<AdminOffer>((offer) => ({
      ...offer,
      acceptedCount: counts.get(offer.id)?.accepted ?? 0,
      declinedCount: counts.get(offer.id)?.declined ?? 0,
    }));
  });

/**
 * Cria ou atualiza uma oferta.
 */
export const adminSaveOffer = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .validator((input: z.input<typeof saveOfferSchema>) =>
    saveOfferSchema.parse(input),
  )
  .handler(async ({ data, context }) => {
    await assertAdmin(context);

    const db = await getAdminClient();
    const message = serializeOffer(data);

    if (data.id) {
      const { data: row, error } = await db
        .from("notifications")
        .update({ title: data.title, message })
        .eq("id", data.id)
        .eq("target_role", OFFER_ROLE)
        .select("id, title, message, reference_id, created_at")
        .single();

      throwQueryError(error, "Erro ao atualizar oferta");

      return parseOffer(row as NotificationLikeRow);
    }

    const { data: row, error } = await db
      .from("notifications")
      .insert({
        user_id: null,
        target_role: OFFER_ROLE,
        reference_type: OFFER_ROLE,
        reference_id: null,
        type: "info",
        title: data.title,
        message,
        // marcada como lida para nunca contar como "não lida"
        read_at: new Date().toISOString(),
      })
      .select("id, title, message, reference_id, created_at")
      .single();

    throwQueryError(error, "Erro ao criar oferta");

    return parseOffer(row as NotificationLikeRow);
  });

/**
 * Ativa ou pausa uma oferta.
 */
export const adminSetOfferActive = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .validator((input: { offerId: string; active: boolean }) =>
    z
      .object({ offerId: z.string().uuid(), active: z.boolean() })
      .parse(input),
  )
  .handler(async ({ data, context }) => {
    await assertAdmin(context);

    const db = await getAdminClient();

    const { data: row, error } = await db
      .from("notifications")
      .select("id, title, message, reference_id, created_at")
      .eq("id", data.offerId)
      .eq("target_role", OFFER_ROLE)
      .single();

    throwQueryError(error, "Erro ao carregar oferta");

    const offer = parseOffer(row as NotificationLikeRow);
    const { id: _id, title: _title, createdAt: _createdAt, ...payload } = offer;

    const { error: updateError } = await db
      .from("notifications")
      .update({
        message: JSON.stringify({ ...payload, active: data.active }),
      })
      .eq("id", data.offerId);

    throwQueryError(updateError, "Erro ao atualizar oferta");

    return { ok: true };
  });

/**
 * Exclui uma oferta e todas as respostas dela.
 */
export const adminDeleteOffer = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .validator((input: z.input<typeof offerIdSchema>) =>
    offerIdSchema.parse(input),
  )
  .handler(async ({ data, context }) => {
    await assertAdmin(context);

    const db = await getAdminClient();

    const { error: responsesError } = await db
      .from("notifications")
      .delete()
      .eq("target_role", RESPONSE_ROLE)
      .eq("reference_id", data.offerId);

    throwQueryError(responsesError, "Erro ao excluir respostas da oferta");

    const { error } = await db
      .from("notifications")
      .delete()
      .eq("id", data.offerId)
      .eq("target_role", OFFER_ROLE);

    throwQueryError(error, "Erro ao excluir oferta");

    return { ok: true };
  });

/**
 * Zera as respostas de uma oferta (ela volta a aparecer para todos).
 */
export const adminResetOfferResponses = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .validator((input: z.input<typeof offerIdSchema>) =>
    offerIdSchema.parse(input),
  )
  .handler(async ({ data, context }) => {
    await assertAdmin(context);

    const db = await getAdminClient();

    const { error } = await db
      .from("notifications")
      .delete()
      .eq("target_role", RESPONSE_ROLE)
      .eq("reference_id", data.offerId);

    throwQueryError(error, "Erro ao zerar respostas");

    return { ok: true };
  });

/* ------------------------------------------------------------------ */
/* Usuário                                                             */
/* ------------------------------------------------------------------ */

/**
 * Ofertas ativas que o usuário ainda não aceitou nem recusou.
 */
export const getPendingOffers = createServerFn({ method: "GET" })
  .middleware([requireSupabaseAuth])
  .handler(async ({ context }) => {
    const db = await getAdminClient();

    const offers = (await fetchOfferRows(db))
      .map(parseOffer)
      .filter((offer) => offer.active && offer.acceptUrl && !isOfferExpired(offer));

    if (offers.length === 0) {
      return [] as Offer[];
    }

    const responses = await fetchResponseRows(db, {
      userId: context.userId,
      offerIds: offers.map((offer) => offer.id),
    });

    const answered = new Set(
      responses.map((response) => response.reference_id),
    );

    // mais antigas primeiro, para seguir a ordem em que foram criadas
    return offers.filter((offer) => !answered.has(offer.id)).reverse();
  });

/**
 * Registra que o usuário aceitou ou recusou uma oferta.
 */
export const respondToOffer = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .validator((input: z.input<typeof respondSchema>) =>
    respondSchema.parse(input),
  )
  .handler(async ({ data, context }) => {
    const db = await getAdminClient();

    const existing = await fetchResponseRows(db, {
      userId: context.userId,
      offerIds: [data.offerId],
    });

    if (existing.length > 0) {
      return { ok: true, alreadyAnswered: true };
    }

    const { error } = await db.from("notifications").insert({
      user_id: null,
      target_role: RESPONSE_ROLE,
      reference_type: RESPONSE_ROLE,
      reference_id: data.offerId,
      type: "info",
      title: context.userId,
      message: JSON.stringify({
        action: data.action,
        userId: context.userId,
        at: new Date().toISOString(),
      }),
      read_at: new Date().toISOString(),
    });

    throwQueryError(error, "Erro ao registrar resposta");

    return { ok: true, alreadyAnswered: false };
  });
