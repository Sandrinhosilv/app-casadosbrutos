import { createFileRoute } from "@tanstack/react-router";

import type { Json } from "@/integrations/supabase/types";

type SubscriptionStatus =
  | "active"
  | "trial"
  | "past_due"
  | "cancelled"
  | "expired"
  | "none";

type PaymentStatus =
  | "pending"
  | "paid"
  | "refunded"
  | "chargeback"
  | "failed";

type BuyerProfile = {
  id: string;
  email: string | null;
  full_name: string | null;
};

type AuthUserSummary = {
  id: string;
  email?: string;
};

type ExistingSubscription = {
  id: string;
  plan_id: string | null;
  status: string | null;
  started_at: string | null;
  expires_at: string | null;
  cancelled_at: string | null;
  gateway_subscription_id: string | null;
};

type BillingPeriod =
  | "lifetime"
  | "mensal"
  | "trimestral"
  | "anual";

/*
 * ============================================================
 * PAGAMENTO ÚNICO
 * ============================================================
 *
 * Este webhook NÃO trabalha mais com renovação.
 *
 * Compra aprovada:
 *   → status = active
 *   → started_at = data da compra
 *   → expires_at = NULL
 *
 * O acesso é vitalício.
 *
 * Reembolso / chargeback:
 *   → status = cancelled
 *   → cancelled_at = data do evento
 *
 * A tabela "subscriptions" é mantida para não precisar
 * alterar toda a estrutura atual do SaaS.
 */

/*
 * Eventos que liberam o acesso.
 *
 * Product_Access_Started pode chegar junto da compra.
 * Purchase_Order_Confirmed e Payment_Approved são os
 * principais eventos de pagamento confirmado.
 *
 * ⚠️ CRÍTICO: Apenas eventos com confirmação explícita de pagamento!
 */
const ACTIVATE_EVENTS = new Set([
  "Product_Access_Started",
  "Purchase_Order_Confirmed",
  "Payment_Approved",
  "Payment_Success",
  "Payment_Succeeded",
  "Charge_Succeeded",
  "Charge_Approved",
  "Purchase_Approved",
  "Purchase_Confirmed",
  "Sale_Approved",
  "Sale_Confirmed",
  "Subscription_Activated",
  "Subscription_Active",
  "Subscription_Started",
  "Order_Approved",
  "Order_Confirmed",
  "sale.paid",
  "sale.approved",
  "sale.success",
  "sale.completed",
  "subscription.activated",
  "subscription.renewal_enabled",
  "invoice.payment_succeeded",

  // Coyote Pay (venda aprovada)
  "coyote.charge.paid",
]);

/*
 * Eventos de pagamento PENDENTE - NÃO liberam acesso!
 *
 * Quando um pagamento está pendente, criamos o perfil
 * mas mantemos status "pending" até confirmação.
 */
const PENDING_PAYMENT_EVENTS = new Set([
  "Payment_Pending",
  "Payment_Processing",
  "Payment_Awaiting_Review",
  "Purchase_Awaiting_Review",
  "Payment_Holding",
  "sale.pending",
  "sale.created"
]);

/*
 * Eventos que NÃO devem mais ser usados para bloquear
 * o usuário por falta de renovação.
 *
 * Eles são mantidos apenas para compatibilidade com
 * eventos antigos que eventualmente ainda possam chegar.
 */
const PAYMENT_FAILURE_EVENTS = new Set([
  "Purchase_Order_Overdue",
  "Purchase_Order_Expired",
  "Purchase_Request_Expired",
  "Payment_Overdue",
  "Payment_Failed",
]);

/*
 * Reembolso e chargeback removem o acesso.
 */
const CANCEL_EVENTS = new Set([
  "Purchase_Refund",
  "Payment_Refund",
  "Purchase_Request_Chargeback",
  "Payment_Chargeback",
  "sale.refunded",
  "sale.cancelled",
  "sale.cancel",
  "refund.processed",
  "chargeback.received",
  "subscription.deactivated",
  "invoice.refunded",

  // Coyote Pay (reembolso / chargeback)
  "coyote.charge.refunded",
  "coyote.charge.chargeback",
]);

/*
 * Eventos antigos de assinatura.
 *
 * NÃO são usados para expirar o acesso no novo modelo.
 *
 * Isso é importante para evitar que um evento antigo
 * de assinatura derrube o acesso vitalício de alguém.
 */
const LEGACY_SUBSCRIPTION_EVENTS = new Set([
  "Subscription_Created",
  "Subscription_Renewed",
  "Recurrent_Payment",
  "Subscription_Canceled",
  "Subscription_Cancelled",
  "Subscription_Expired",
  "Product_Access_Ended",
  "Product_access_ended",
]);

/*
 * Eventos que geram notificação de nova compra.
 */
const NEW_PURCHASE_NOTIFICATION_EVENTS = new Set([
  "Purchase_Order_Confirmed",
  "Payment_Approved",
  "Product_Access_Started",
  "coyote.charge.paid",
]);

export const Route = createFileRoute(
  "/api/public/webhooks/",
)({
  server: {
    handlers: {
      POST: async ({ request }) => {
        /*
         * ======================================================
         * 1. VALIDAR TOKEN
         * ======================================================
         */

        const configuredToken =
          getFirstString([
            process.env.WEBHOOK_TOKEN,
          ]) ?? "";

        if (!configuredToken) {
          console.error(
            "WEBHOOK_TOKEN não configurado.",
          );

          return new Response("Webhook not configured", {
            status: 500,
          });
        }

        const requestUrl = new URL(request.url);

        let payload: any;

        try {
          payload = await request.json();
        } catch {
          return new Response("Invalid JSON", {
            status: 400,
          });
        }

        const authorization =
          request.headers.get("authorization") ?? "";

        const bearerToken =
          authorization.startsWith("Bearer ")
            ? authorization.slice(7).trim()
            : "";

        const headerToken =
          getFirstString([
            request.headers.get("x-webhook-token"),
            request.headers.get("x-webhook-secret"),
            request.headers.get("x-webhook-key"),
            request.headers.get("x-lastlink-token"),
            request.headers.get("x-mivvo-token"),
            request.headers.get("x-signature"),
            request.headers.get("x-api-key"),
            request.headers.get("x-hook-token"),
          ]) ?? "";

        const queryToken =
          getFirstString([
            requestUrl.searchParams.get("token"),
            requestUrl.searchParams.get("secret"),
            requestUrl.searchParams.get("webhook_token"),
            requestUrl.searchParams.get("webhook_secret"),
            requestUrl.searchParams.get("key"),
            requestUrl.searchParams.get("api_key"),
          ]) ?? "";

        const bodyToken =
          getFirstString([
            payload?.token,
            payload?.Token,
            payload?.secret,
            payload?.Secret,
            payload?.webhook_token,
            payload?.webhookToken,
            payload?.webhook_secret,
            payload?.webhookSecret,
            payload?.api_key,
            payload?.apiKey,
            payload?.signature,
            payload?.sig,
            payload?.key,
            payload?.authorization,
          ]) ?? "";

        const receivedToken =
          bearerToken ||
          headerToken ||
          queryToken ||
          bodyToken;

        if (receivedToken !== configuredToken) {
          console.warn(
            "[Lastlink] Tentativa com token inválido.",
            {
              receivedToken: receivedToken ? "present" : "missing",
              headers: [
                "authorization",
                "x-webhook-token",
                "x-webhook-secret",
                "x-signature",
              ],
            },
          );

          return new Response("Invalid token", {
            status: 401,
          });
        }

        /*
         * ======================================================
         * 2. COYOTE PAY
         * ======================================================
         *
         * A Coyote Pay manda { type, data: { object }, platform }.
         * Aqui ele é convertido para os campos que o resto deste
         * arquivo já entende. Lastlink e Hubla não passam por aqui.
         */

        if (isCoyotePayPayload(payload)) {
          // upgrade Premium feito dentro do app: tratado à parte (não é uma compra nova do produto)
          const objUpgrade = (payload as any)?.data?.object;
          if (objUpgrade?.metadata?.manualstock_upgrade_user) {
            const { tratarWebhookUpgrade } = await import("@/lib/upgrade.server");
            await tratarWebhookUpgrade(String((payload as any)?.type ?? ""), objUpgrade);
            return new Response("ok upgrade", { status: 200 });
          }

          const coyotePayload = adaptCoyotePayPayload(payload);

          if (!coyotePayload) {
            // ping (teste), pix gerado, matrícula etc.: só confirma o recebimento
            console.log("[Coyote Pay] Evento sem ação:", {
              type: payload?.type,
              id: payload?.id ?? null,
            });

            return new Response("ok", {
              status: 200,
            });
          }

          payload = coyotePayload;
        }

        /*
         * ======================================================
         * 3. EVENTO
         * ======================================================
         */

        const isCoyotePay =
          payload?.__source === "coyote";

        const normalizedWebhook =
          parseUnifiedWebhookPayload(payload);

        const isHublaPayload = Boolean(
          payload?.event?.user ||
          payload?.event?.subscription ||
          payload?.event?.invoice,
        );

        const event =
          normalizedWebhook.event ??
          inferEventFromPayload(payload) ??
          (isApprovedGatewayStatus(payload)
            ? "Payment_Approved"
            : undefined);

        const safeEvent = event ?? "";

        const isUnpaidHublaCreation =
          isHublaPayload &&
          normalizeWebhookEventName(event) ===
            "subscription.created" &&
          getFirstString([
            payload?.event?.subscription?.status,
            payload?.event?.subscription?.lastInvoice?.status,
          ])?.toLowerCase() !== "paid";

        const isPaidHublaMemberAdded =
          isHublaPayload &&
          normalizeWebhookEventName(event) ===
            "customer.member.added" &&
          getFirstString([
            payload?.event?.subscription?.status,
          ])?.toLowerCase() === "active" &&
          getFirstString([
            payload?.event?.subscription?.lastInvoice?.status,
          ])?.toLowerCase() === "paid";

        const isActivationEvent =
          !isUnpaidHublaCreation &&
          (ACTIVATE_EVENTS.has(safeEvent) ||
            isGenericActivationEvent(event) ||
            isPaidHublaMemberAdded);

        const isCancelEvent =
          CANCEL_EVENTS.has(safeEvent) ||
          isGenericCancelEvent(event);

        const isPaymentFailure =
          PAYMENT_FAILURE_EVENTS.has(safeEvent) ||
          isGenericFailureEvent(event);

        const isPendingPayment =
          PENDING_PAYMENT_EVENTS.has(safeEvent);

        /*
         * ======================================================
         * 4. E-MAIL DO COMPRADOR
         * ======================================================
         */

        const email = (
          (isHublaPayload
            ? getFirstString([
                payload?.event?.subscription?.payer?.email,
                payload?.event?.invoice?.payer?.email,
                payload?.event?.user?.email,
              ])
            : normalizedWebhook.email) ??
          getFirstString([
            payload?.Data?.Member?.Email,
            payload?.Data?.Member?.email,

            payload?.Data?.Buyer?.Email,
            payload?.Data?.Buyer?.email,

            payload?.Data?.Customer?.Email,
            payload?.Data?.Customer?.email,

            payload?.Data?.Purchaser?.Email,
            payload?.Data?.Purchaser?.email,

            payload?.data?.member?.email,
            payload?.data?.buyer?.email,
            payload?.data?.customer?.email,
            payload?.data?.purchaser?.email,

            payload?.member?.email,
            payload?.buyer?.email,
            payload?.customer?.email,
            payload?.customer?.Customer?.email,
            payload?.Customer?.email,
            payload?.Email,
            payload?.email,
          ])
        )
          ?.trim()
          .toLowerCase();

        if (!event || !email) {
          console.warn(
            "[Lastlink] Payload sem evento ou e-mail:",
            {
              event,
              email,
              payloadId:
                payload?.Id ??
                payload?.id ??
                null,
            },
          );

          return new Response("Missing fields", {
            status: 400,
          });
        }

        /*
         * ======================================================
         * 5. EVENTOS DE TESTE
         * ======================================================
         */

        const isTest =
          payload?.IsTest === true ||
          payload?.isTest === true;

        if (
          isTest ||
          email === "contato@lastlink.com"
        ) {
          console.log(
            "[Lastlink] Evento de teste ignorado:",
            {
              event,
              email,
              payloadId:
                payload?.Id ??
                payload?.id ??
                null,
            },
          );

          return new Response("test ignored", {
            status: 200,
          });
        }

        /*
         * ======================================================
         * 6. NOME
         * ======================================================
         */

        const buyerName =
          (isHublaPayload
            ? getFirstString([
                payload?.event?.subscription?.payer
                  ? `${payload.event.subscription.payer.firstName ?? ""} ${payload.event.subscription.payer.lastName ?? ""}`
                  : undefined,
                payload?.event?.invoice?.payer
                  ? `${payload.event.invoice.payer.firstName ?? ""} ${payload.event.invoice.payer.lastName ?? ""}`
                  : undefined,
                payload?.event?.user
                  ? `${payload.event.user.firstName ?? ""} ${payload.event.user.lastName ?? ""}`
                  : undefined,
              ])
            : normalizedWebhook.buyerName) ??
          getFirstString([
            payload?.Data?.Member?.Name,
            payload?.Data?.Member?.name,

            payload?.Data?.Buyer?.Name,
            payload?.Data?.Buyer?.name,

            payload?.Data?.Customer?.Name,
            payload?.Data?.Customer?.name,

            payload?.Data?.Purchaser?.Name,
            payload?.Data?.Purchaser?.name,

            payload?.data?.member?.name,
            payload?.data?.buyer?.name,
            payload?.data?.customer?.name,
            payload?.data?.purchaser?.name,

            payload?.member?.name,
            payload?.buyer?.name,
            payload?.customer?.name,
            payload?.customer?.full_name,
            payload?.customer?.fullName,
            payload?.full_name,
          ]);

        /*
         * ======================================================
         * 7. PRODUTO
         * ======================================================
         */

        const productId = getFirstString([
          payload?.Data?.Product?.Id,
          payload?.Data?.Product?.id,

          payload?.Data?.Products?.[0]?.Id,
          payload?.Data?.Products?.[0]?.id,

          payload?.Products?.[0]?.Id,
          payload?.Products?.[0]?.id,

          payload?.Data?.Purchase?.Product?.Id,

          payload?.data?.product?.id,
          payload?.product?.id,
          payload?.product?.code,
          payload?.Product?.code,
          payload?.event?.product?.id,
        ]);

        const productName =
          getFirstString([
            payload?.Data?.Product?.Name,
            payload?.Data?.Product?.name,

            payload?.Data?.Products?.[0]?.Name,
            payload?.Data?.Products?.[0]?.name,

            payload?.Products?.[0]?.Name,
            payload?.Products?.[0]?.name,

            payload?.Data?.Purchase?.Product?.Name,

            payload?.data?.product?.name,
            payload?.product?.name,
            payload?.product?.Name,
            payload?.product?.name,
            payload?.event?.product?.name,
          ]) ?? "Casa dos Brutos";

        /*
         * ======================================================
         * 8. OFERTA
         * ======================================================
         */

        const offerId = getFirstString([
          payload?.Data?.Offer?.Id,
          payload?.Data?.Offer?.id,

          payload?.data?.offer?.id,

          payload?.Offer?.Id,
          payload?.Offer?.id,
          payload?.event?.products?.[0]?.offers?.[0]?.id,
        ]);

        const offerName = getFirstString([
          payload?.Data?.Offer?.Name,
          payload?.Data?.Offer?.name,

          payload?.data?.offer?.name,

          payload?.Offer?.Name,
          payload?.Offer?.name,
          payload?.event?.products?.[0]?.offers?.[0]?.name,
        ]);

        /*
         * ======================================================
         * 9. MÉTODO DE PAGAMENTO
         * ======================================================
         */

        const accessType = getFirstString([
          payload?.Data?.AccessType,
          payload?.Data?.accessType,

          payload?.data?.accessType,
          payload?.accessType,
        ]);

        const paymentMethod =
          getFirstString([
            payload?.Data?.Purchase?.Payment?.PaymentMethod,

            payload?.Data?.Purchase?.Payment?.paymentMethod,

            payload?.Data?.Purchase?.Payment?.payment_method,

            payload?.Purchase?.Payment?.PaymentMethod,

            payload?.Data?.Purchase?.PaymentMethod,

            payload?.Data?.Payment?.Method,

            payload?.data?.purchase?.payment?.payment_method,

            payload?.data?.purchase?.payment_method,

            payload?.payment_method,

            payload?.event?.invoice?.paymentMethod,
            payload?.event?.subscription?.lastInvoice?.paymentMethod,

            accessType,
          ]) ?? null;

        /*
         * ======================================================
         * 10. ID DA TRANSAÇÃO
         * ======================================================
         */

        const transactionId = getFirstString([
          payload?.Data?.Purchase?.PaymentId,
          payload?.Data?.Purchase?.paymentId,
          payload?.Data?.Purchase?.payment_id,

          payload?.Purchase?.PaymentId,
          payload?.Purchase?.paymentId,

          payload?.data?.purchase?.payment_id,
          payload?.data?.purchase?.paymentId,

          payload?.Data?.Purchase?.Id,
          payload?.Data?.Purchase?.id,

          payload?.Data?.Purchase?.TransactionId,

          payload?.Data?.Payment?.Id,
          payload?.Data?.Payment?.id,

          payload?.Data?.Order?.Id,
          payload?.Data?.Order?.id,

          payload?.transaction?.id,
          payload?.transaction_id,
          payload?.order_id,
          payload?.code,
          payload?.sale_code,
          payload?.id,
          payload?.Id,
          payload?.event?.invoice?.id,
          payload?.event?.subscription?.lastInvoice?.id,
        ]);

        const gatewaySubscriptionId = getFirstString([
          payload?.event?.subscription?.id,
          payload?.event?.invoice?.subscriptionId,
          payload?.subscription?.id,
          payload?.subscriptionId,
        ]);

        const gatewayCustomerId = getFirstString([
          payload?.event?.subscription?.payer?.id,
          payload?.event?.invoice?.payer?.id,
          payload?.event?.subscription?.payerId,
          payload?.event?.user?.id,
          payload?.payerId,
        ]);

        /*
         * ======================================================
         * 11. DATAS
         * ======================================================
         */

        const accessStartedAt = normalizeDate(
          getFirstString([
            payload?.Data?.AccessStartedAt,
            payload?.Data?.accessStartedAt,

            payload?.AccessStartedAt,
            payload?.accessStartedAt,
            payload?.event?.subscription?.activatedAt,
            payload?.event?.subscription?.createdAt,
          ]),
        );

        const accessEndedAt = normalizeDate(
          getFirstString([
            payload?.Data?.AccessEndedAt,
            payload?.Data?.accessEndedAt,

            payload?.AccessEndedAt,
            payload?.accessEndedAt,
            payload?.event?.subscription?.inactivatedAt,
            payload?.event?.subscription?.modifiedAt,
          ]),
        );

        const createdAt = normalizeDate(
          getFirstString([
            payload?.CreatedAt,
            payload?.createdAt,
            payload?.timestamp,
            payload?.Timestamp,
            payload?.date,
            payload?.Date,
            payload?.event?.subscription?.createdAt,
            payload?.event?.invoice?.createdAt,
          ]),
        );

        /*
         * Data real do pagamento.
         */
        const paymentDate =
          normalizeDate(
            getFirstString([
              payload?.Data?.Purchase?.PaymentDate,

              payload?.Data?.Purchase?.paymentDate,

              payload?.Data?.Purchase?.payment_date,

              payload?.Purchase?.PaymentDate,

              payload?.Purchase?.paymentDate,

              payload?.Data?.Purchase?.PaidAt,

              payload?.Data?.Purchase?.paidAt,

              payload?.Data?.Payment?.PaidAt,

              payload?.data?.purchase?.payment_date,

              payload?.data?.purchase?.paid_at,

              payload?.payment_date,
              payload?.paid_at,
              payload?.event?.invoice?.saleDate,
              payload?.event?.invoice?.modifiedAt,
              payload?.event?.subscription?.lastInvoice?.saleDate,
              payload?.event?.subscription?.lastInvoice?.modifiedAt,
              payload?.timestamp,
              payload?.Timestamp,
            ]),
          ) ??
          accessStartedAt ??
          createdAt;

        /*
         * ======================================================
         * 12. VALOR
         * ======================================================
         */

        const amount =
          normalizedWebhook.amount ??
          getFirstNumber([
            payload?.Data?.Purchase?.Price?.Value,

            payload?.Data?.Purchase?.OriginalPrice?.Value,

            payload?.Purchase?.Price?.Value,

            payload?.Data?.Purchase?.Amount,

            payload?.Data?.Purchase?.Total,

            payload?.Data?.Payment?.Amount,

            payload?.Data?.Products?.[0]?.Price,

            payload?.Products?.[0]?.Price,

            payload?.data?.purchase?.price?.value,

            payload?.data?.purchase?.amount,

            payload?.transaction?.amount,

            payload?.sale_amount,
            payload?.saleAmount,
            payload?.amount,
            payload?.amount_total,
            payload?.total_amount,
            payload?.product?.price,
            payload?.event?.invoice?.amount?.totalCents != null
              ? payload.event.invoice.amount.totalCents / 100
              : undefined,
            payload?.event?.subscription?.lastInvoice?.amount?.totalCents != null
              ? payload.event.subscription.lastInvoice.amount.totalCents / 100
              : undefined,
          ]);

        const billingPeriod =
          resolveBillingPeriod(
            payload,
          );

        /*
         * ======================================================
         * 13. SUPABASE ADMIN
         * ======================================================
         */

        const { supabaseAdmin } =
          await import(
            "@/integrations/supabase/client.server"
          );

        try {
          const existingProfile =
            await buyerProfileExistsByEmail(
              supabaseAdmin,
              email,
            );

          if (
            !isActivationEvent &&
            !isCancelEvent &&
            !existingProfile
          ) {
            console.log(
              "[Webhook] Ignorado: evento não aprovado nem cancelado e sem perfil existente:",
              {
                event,
                email,
              },
            );

            return new Response("ignored before approval", {
              status: 200,
            });
          }

          /*
           * ====================================================
           * 14. VERIFICAR SE O PERFIL JÁ EXISTIA
           * ====================================================
           */

          const profileExistedBefore =
            existingProfile;

          /*
           * ====================================================
           * 15. LOCALIZAR / CRIAR USUÁRIO
           * ====================================================
           */

          const profile =
            await findOrCreateBuyer({
              supabaseAdmin,
              email,
              fullName:
                buyerName ?? null,
            });

          if (!profile) {
            console.error(
              `[Lastlink] Não foi possível criar ou localizar o usuário ${email}.`,
            );

            return new Response(
              "User creation failed",
              {
                status: 500,
              },
            );
          }

          /*
           * Atualiza nome caso ainda não exista.
           */

          if (
            buyerName &&
            !profile.full_name
          ) {
            const updateProfileResult =
              await supabaseAdmin
                .from("profiles")
                .update({
                  full_name:
                    buyerName,
                })
                .eq(
                  "id",
                  profile.id,
                );

            if (
              updateProfileResult.error
            ) {
              console.error(
                "[Lastlink] Erro ao atualizar nome:",
                updateProfileResult.error,
              );
            }
          }

          /*
           * ====================================================
           * 16. BUSCAR ACESSO ATUAL
           * ====================================================
           */

          const existingSubscriptionResult =
            await supabaseAdmin
              .from("subscriptions")
              .select(
                `
                  id,
                  plan_id,
                  status,
                  started_at,
                  expires_at,
                  cancelled_at,
                  gateway_subscription_id
                `,
              )
              .eq(
                "user_id",
                profile.id,
              )
              .maybeSingle();

          if (
            existingSubscriptionResult.error
          ) {
            console.error(
              "[Lastlink] Erro ao consultar acesso:",
              existingSubscriptionResult.error,
            );

            return new Response(
              "Database error",
              {
                status: 500,
              },
            );
          }

          const existingSubscription =
            existingSubscriptionResult
              .data as
              | ExistingSubscription
              | null;

          const now =
            new Date().toISOString();

          /*
           * ====================================================
           * 17. DETERMINAR STATUS
           * ====================================================
           */

          const subscriptionStatusHint =
            normalizeSubscriptionStatus(
              getFirstString([
                payload?.subscription?.status,
                payload?.subscription?.subscription_status_enum_key,
                payload?.subscription?.status_event,
                payload?.event?.subscription?.status,
                payload?.event?.invoice?.status,
                payload?.sale_status_enum_key,
                payload?.sale_status_detail,
                payload?.status,
              ]) ?? null,
            );

          /*
           * Eventos antigos de assinatura são ignorados.
           *
           * Isso evita que uma estrutura antiga de recorrência
           * possa cancelar ou expirar uma compra vitalícia.
           */

          const isLegacySubscriptionEvent =
            LEGACY_SUBSCRIPTION_EVENTS.has(event);

          /*
           * Se for evento antigo e o usuário já possui acesso
           * ativo, não fazemos downgrade.
           */

          if (
            isLegacySubscriptionEvent &&
            !isHublaPayload &&
            !isCancelEvent
          ) {
            console.log(
              "[Lastlink] Evento legado ignorado no modelo de pagamento único:",
              {
                event,
                email,
              },
            );

            return new Response(
              "ignored legacy subscription event",
              {
                status: 200,
              },
            );
          }

          /*
           * ====================================================
           * 18. STATUS DO ACESSO
           * ====================================================
           */

          let accessStatus:
            | SubscriptionStatus
            | null = null;

          if (isActivationEvent) {
            accessStatus = "active";
          } else if (isCancelEvent) {
            accessStatus = "cancelled";
          } else if (isPendingPayment) {
            /*
             * ⚠️ CRÍTICO: eventos pendentes (sale.pending, etc)
             * NUNCA ativam acesso, mesmo que o payload
             * contenha status="active".
             */
            accessStatus = null;
          } else if (subscriptionStatusHint !== "none") {
            accessStatus = subscriptionStatusHint;
          } else if (isPaymentFailure) {
            if (
              existingSubscription?.status ===
              "active"
            ) {
              console.log(
                "[Lastlink] Falha de pagamento ignorada: usuário já possui acesso vitalício.",
                {
                  event,
                  email,
                },
              );

              return new Response(
                "ignored payment failure",
                {
                  status: 200,
                },
              );
            }

            accessStatus = "past_due";
          }

          if (
            isActivationEvent &&
            existingSubscription?.status ===
              "cancelled"
          ) {
            accessStatus = "active";
          }

          if (!accessStatus) {
            console.log(
              `[Lastlink] Evento ignorado: ${event}`,
            );

            return new Response("ignored", {
              status: 200,
            });
          }

          /*
           * ====================================================
           * 19. PLANO
           * ====================================================
           *
           * Mantemos o plan_id existente para compatibilidade.
           */

          /*
           * Plano Básico x Premium:
           * - compra com "básico" no nome do produto ou da oferta -> plano Básico (só Honda e Yamaha);
           * - quem era Básico e comprou outra coisa (Premium, oferta especial) -> sobe para Premium;
           * - o resto mantém o plano atual (sem plano = acesso a todas as montadoras).
           */
          const nomeDaCompra = `${productName ?? ""} ${offerName ?? ""}`
            .normalize("NFD")
            .replace(/[\u0300-\u036f]/g, "")
            .toLowerCase();
          const compraBasica = /\bbasic[oa]?\b/.test(nomeDaCompra);
          const { data: planosPorSlug } = await (supabaseAdmin as any)
            .from("plans")
            .select("id,slug")
            .in("slug", ["basico", "premium"]);
          const idBasico = planosPorSlug?.find((p: { slug: string }) => p.slug === "basico")?.id ?? null;
          const idPremium = planosPorSlug?.find((p: { slug: string }) => p.slug === "premium")?.id ?? null;

          // 1º: o ID da oferta está cadastrado em plans.offer_ids? Esse plano manda.
          //     O ID do produto só vale se a oferta não estiver cadastrada (o produto é o mesmo em todas as ofertas).
          let planoDaOferta: string | null = null;
          if (offerId || productId) {
            const { planoDaCompra } = await import("@/lib/planos.server");
            const { data: todosPlanos } = await (supabaseAdmin as any).from("plans").select("*");
            planoDaOferta =
              planoDaCompra(todosPlanos ?? [], offerId ? String(offerId).trim() : null, productId ? String(productId).trim() : null)?.id ?? null;
          }

          // 2º: sem oferta cadastrada, vale a regra do nome ("básico" -> Básico)
          const planId =
            planoDaOferta
              ? planoDaOferta
              : compraBasica && idBasico
              ? idBasico
              : existingSubscription?.plan_id && existingSubscription.plan_id === idBasico && !compraBasica
                ? idPremium
                : existingSubscription?.plan_id ??
                  null;

          /*
           * ====================================================
           * 20. DATA DE INÍCIO
           * ====================================================
           */

          const startedAt =
            resolveOneTimeStartedAt({
              event,
              paymentDate,
              accessStartedAt,
              createdAt,
              existingStartedAt:
                existingSubscription
                  ?.started_at ?? null,
              now,
            });

          /*
           * ====================================================
           * 21. ACESSO VITALÍCIO
           * ====================================================
           *
           * SEMPRE NULL para pagamento único.
           */

          const expiresAt =
            resolveAccessExpiry({
              event,
              billingPeriod,
              isActivationEvent,
              existingExpiresAt:
                existingSubscription?.expires_at ?? null,
              startedAt,
              now,
            });

          /*
           * ====================================================
           * 22. CANCELAMENTO
           * ====================================================
           */

          const cancelledAt =
            resolveOneTimeCancelledAt({
              event,
              createdAt,
              accessEndedAt,
              existingCancelledAt:
                existingSubscription
                  ?.cancelled_at ?? null,
              now,
            });

          /*
           * ====================================================
           * 23. LOG
           * ====================================================
           */

          console.log(
            "[Lastlink] Pagamento único processado:",
            {
              event,
              email,

              productId,
              productName,

              offerId:
                offerId ?? null,

              offerName:
                offerName ?? null,

              accessType,

              status:
                accessStatus,

              paymentDate,

              startedAt,

              expiresAt,

              cancelledAt,

              transactionId,

              paymentMethod,

              amount,
            },
          );

          /*
           * ====================================================
           * 24. SALVAR ACESSO
           * ====================================================
           */

          const subscriptionResult =
            await supabaseAdmin
              .from("subscriptions")
              .upsert(
                {
                  user_id:
                    profile.id,

                  plan_id:
                    planId,

                  status:
                    accessStatus,

                  started_at:
                    startedAt,

                  expires_at:
                    expiresAt,

                  cancelled_at:
                    cancelledAt,

                  gateway:
                    isCoyotePay ? "coyote" : isHublaPayload ? "hubla" : "lastlink",

                  gateway_customer_id:
                    gatewayCustomerId ?? null,

                  gateway_subscription_id:
                    gatewaySubscriptionId ??
                    existingSubscription?.gateway_subscription_id ??
                    null,

                  updated_at:
                    now,
                },
                {
                  onConflict:
                    "user_id",
                },
              )
              .select(
                `
                  id,
                  user_id,
                  plan_id,
                  status,
                  started_at,
                  expires_at,
                  cancelled_at,
                  gateway,
                  gateway_subscription_id
                `,
              )
              .single();

          if (
            subscriptionResult.error ||
            !subscriptionResult.data
          ) {
            console.error(
              "[Lastlink] Erro ao salvar acesso:",
              subscriptionResult.error,
            );

            return new Response(
              "Subscription error",
              {
                status: 500,
              },
            );
          }

          const subscription =
            subscriptionResult.data;

          /*
           * ====================================================
           * 25. ROLE DO USUÁRIO
           * ====================================================
           */

          await ensureUserRole(
            supabaseAdmin,
            profile.id,
          );

          /*
           * ====================================================
           * 26. STATUS DO PAGAMENTO
           * ====================================================
           */

          const paymentStatus =
            resolvePaymentStatus(
              event,
            );

          /*
           * ====================================================
           * 27. SALVAR PAGAMENTO
           * ====================================================
           */

          if (
            transactionId &&
            paymentStatus
          ) {
            await savePayment({
              supabaseAdmin,

              transactionId,

              userId:
                profile.id,

              subscriptionId:
                subscription.id,

              status:
                paymentStatus,

              amount,

              paymentMethod,

              paidAt:
                paymentStatus ===
                "paid"
                  ? paymentDate ??
                    accessStartedAt ??
                    now
                  : null,

              now,

              gateway:
                isCoyotePay ? "coyote" : isHublaPayload ? "hubla" : "lastlink",
            });
          }

          /*
           * ====================================================
           * 27.1 GRUPO DO WHATSAPP (order bump)
           * ====================================================
           */

          if (Array.isArray(payload?.coyote_items) && !payload?.isTest) {
            try {
              const { atualizarGrupoPelaCompra } = await import("@/lib/grupo-whatsapp.server");
              await atualizarGrupoPelaCompra({
                userId: profile.id,
                // itens da compra + a oferta/produto principal (o ID cadastrado pode ser do bump ou da oferta)
                itens: [
                  ...payload.coyote_items,
                  { product_id: productId ?? null, offer_id: offerId ?? null, name: offerName ?? null, type: "main" },
                ],
                transactionId: transactionId ?? null,
                ativar: paymentStatus === "paid",
                revogar: paymentStatus === "refunded" || paymentStatus === "chargeback",
              });
            } catch (err) {
              console.error("[Webhook] Erro ao atualizar o grupo do WhatsApp:", err);
            }
          }

          /*
           * 27.2 Reembolso/chargeback de quem tinha o grupo: avisa os admins para remover do WhatsApp.
           *      Compra aprovada: guarda o telefone no perfil (se ainda não tiver) para esse aviso.
           */

          if (isCoyotePay && !payload?.isTest) {
            try {
              const telefone = typeof payload?.phone === "string" && payload.phone.trim() ? payload.phone.trim() : null;
              if (paymentStatus === "paid" && telefone) {
                await (supabaseAdmin as any).from("profiles").update({ phone: telefone }).eq("id", profile.id).is("phone", null);
              }
              if (paymentStatus === "refunded" || paymentStatus === "chargeback") {
                const { registrarRemocaoDoGrupo } = await import("@/lib/grupo-whatsapp.server");
                await registrarRemocaoDoGrupo({
                  userId: profile.id,
                  nome: buyerName ?? null,
                  email: email ?? null,
                  telefone,
                  motivo: paymentStatus === "chargeback" ? "chargeback" : "reembolso",
                  transactionId: transactionId ?? null,
                  offerId: offerId ? String(offerId).trim() : null,
                  productId: productId ? String(productId).trim() : null,
                  itens: Array.isArray(payload?.coyote_items) ? payload.coyote_items : [],
                });
              }
            } catch (err) {
              console.error("[Webhook] Erro no aviso de remoção do grupo:", err);
            }
          }

          /*
           * ====================================================
           * 28. LOG DE ATIVIDADE
           * ====================================================
           */

          const logResult =
            await supabaseAdmin
              .from("activity_logs")
              .insert({
                user_id:
                  profile.id,

                action:
                  `lastlink.${event}`,

                meta:
                  payload as Json,
              });

          if (
            logResult.error
          ) {
            console.error(
              "[Lastlink] Erro ao salvar log:",
              logResult.error,
            );
          }

          /*
           * ====================================================
           * 29. LOG FINAL
           * ====================================================
           */

          console.log(
            "[Lastlink] Evento processado:",
            {
              event,

              email,

              userId:
                profile.id,

              subscriptionId:
                subscription.id,

              status:
                subscription.status,

              startedAt:
                subscription.started_at,

              expiresAt:
                subscription.expires_at,

              cancelledAt:
                subscription.cancelled_at,

              transactionId,

              paymentStatus,
            },
          );

          /*
           * ====================================================
           * 30. TELEGRAM
           * ====================================================
           */

          await notifyTelegramForLastlinkEvent({
            event,

            isNewMember:
              !profileExistedBefore,

            buyerName:
              buyerName ??
              profile.full_name ??
              null,

            email,

            productName,

            offerName:
              offerName ?? null,

            amount,

            paymentMethod,

            subscriptionStatus:
              accessStatus,

            paymentStatus,

            startedAt:
              subscription.started_at,

            expiresAt:
              subscription.expires_at,

            cancelledAt:
              subscription.cancelled_at,

            transactionId:
              transactionId ?? null,

            previousSubscriptionStatus:
              existingSubscription
                ?.status ?? null,
          });

          return new Response("ok", {
            status: 200,
          });
        } catch (error) {
          console.error(
            "[Lastlink] Erro inesperado:",
            error,
          );

          return new Response(
            "Internal server error",
            {
              status: 500,
            },
          );
        }
      },
    },
  },
});

/*
 * ============================================================
 * PERFIL
 * ============================================================
 */

async function buyerProfileExistsByEmail(
  supabaseAdmin: any,
  email: string,
): Promise<boolean> {
  const result =
    await supabaseAdmin
      .from("profiles")
      .select("id")
      .ilike(
        "email",
        email.trim().toLowerCase(),
      )
      .limit(1)
      .maybeSingle();

  if (result.error) {
    console.error(
      "[Lastlink] Erro ao verificar perfil:",
      result.error,
    );

    return true;
  }

  return Boolean(
    result.data,
  );
}

/*
 * ============================================================
 * TELEGRAM
 * ============================================================
 */

async function notifyTelegramForLastlinkEvent({
  event,
  isNewMember,
  buyerName,
  email,
  productName,
  offerName,
  amount,
  paymentMethod,
  subscriptionStatus,
  paymentStatus,
  startedAt,
  expiresAt,
  cancelledAt,
  transactionId,
  previousSubscriptionStatus,
}: {
  event: string;
  isNewMember: boolean;
  buyerName: string | null;
  email: string;
  productName: string;
  offerName: string | null;
  amount: number | null;
  paymentMethod: string | null;
  subscriptionStatus: SubscriptionStatus;
  paymentStatus: PaymentStatus | null;
  startedAt: string | null;
  expiresAt: string | null;
  cancelledAt: string | null;
  transactionId: string | null;
  previousSubscriptionStatus: string | null;
}): Promise<void> {
  const isPurchase =
    NEW_PURCHASE_NOTIFICATION_EVENTS.has(
      event,
    );

  const isRefund =
    event === "Purchase_Refund" ||
    event === "Payment_Refund" ||
    event === "coyote.charge.refunded";

  const isChargeback =
    event ===
      "Purchase_Request_Chargeback" ||
    event ===
      "Payment_Chargeback" ||
    event ===
      "coyote.charge.chargeback";

  /*
   * Só notificamos eventos importantes.
   */

  if (
    !isNewMember &&
    !isPurchase &&
    !isRefund &&
    !isChargeback
  ) {
    return;
  }

  const title =
    isRefund
      ? "💸 COMPRA REEMBOLSADA"
      : isChargeback
        ? "🚨 CHARGEBACK"
        : isNewMember
          ? "🎉 NOVO CLIENTE"
          : "✅ NOVA COMPRA";

  const lines = [
    `<b>${title}</b>`,
    "",

    `<b>Nome:</b> ${escapeTelegramHtml(
      buyerName ?? "Não informado",
    )}`,

    `<b>E-mail:</b> ${escapeTelegramHtml(
      email,
    )}`,

    `<b>Produto:</b> ${escapeTelegramHtml(
      productName,
    )}`,
  ];

  if (offerName) {
    lines.push(
      `<b>Oferta:</b> ${escapeTelegramHtml(
        offerName,
      )}`,
    );
  }

  if (amount !== null) {
    lines.push(
      `<b>Valor:</b> ${escapeTelegramHtml(
        formatCurrencyBRL(amount),
      )}`,
    );
  }

  if (paymentMethod) {
    lines.push(
      `<b>Pagamento:</b> ${escapeTelegramHtml(
        paymentMethod,
      )}`,
    );
  }

  lines.push(
    `<b>Status:</b> ${escapeTelegramHtml(
      subscriptionStatus,
    )}`,
  );

  if (paymentStatus) {
    lines.push(
      `<b>Status do pagamento:</b> ${escapeTelegramHtml(
        paymentStatus,
      )}`,
    );
  }

  if (startedAt) {
    lines.push(
      `<b>Compra em:</b> ${escapeTelegramHtml(
        formatDateTimeBR(startedAt),
      )}`,
    );
  }

  /*
   * Para pagamento único, expiresAt normalmente
   * será NULL.
   *
   * Portanto mostramos explicitamente como vitalício.
   */

  if (!expiresAt) {
    lines.push(
      `<b>Acesso:</b> ♾️ Vitalício`,
    );
  } else {
    lines.push(
      `<b>Validade:</b> ${escapeTelegramHtml(
        formatDateTimeBR(expiresAt),
      )}`,
    );
  }

  if (cancelledAt) {
    lines.push(
      `<b>Cancelada em:</b> ${escapeTelegramHtml(
        formatDateTimeBR(cancelledAt),
      )}`,
    );
  }

  if (transactionId) {
    lines.push(
      `<b>Transação:</b> <code>${escapeTelegramHtml(
        transactionId,
      )}</code>`,
    );
  }

  lines.push(
    `<b>Evento:</b> <code>${escapeTelegramHtml(
      event,
    )}</code>`,
  );

  await sendTelegramNotification(
    lines.join("\n"),
  );
}

/*
 * ============================================================
 * TELEGRAM SEND
 * ============================================================
 */

async function sendTelegramNotification(
  message: string,
): Promise<void> {
  const botToken =
    process.env
      .TELEGRAM_BOT_TOKEN
      ?.trim();

  const chatId =
    process.env
      .TELEGRAM_CHAT_ID
      ?.trim();

  if (
    !botToken ||
    !chatId
  ) {
    console.warn(
      "[Telegram] TELEGRAM_BOT_TOKEN ou TELEGRAM_CHAT_ID não configurado.",
    );

    return;
  }

  const controller =
    new AbortController();

  const timeout =
    setTimeout(
      () =>
        controller.abort(),
      8_000,
    );

  try {
    const response =
      await fetch(
        `https://api.telegram.org/bot${botToken}/sendMessage`,
        {
          method:
            "POST",

          headers: {
            "Content-Type":
              "application/json",
          },

          body:
            JSON.stringify({
              chat_id:
                chatId,

              text:
                message,

              parse_mode:
                "HTML",

              disable_web_page_preview:
                true,
            }),

          signal:
            controller.signal,
        },
      );

    if (!response.ok) {
      const responseBody =
        await response.text();

      console.error(
        "[Telegram] Falha ao enviar notificação:",
        {
          status:
            response.status,

          responseBody,
        },
      );

      return;
    }

    console.log(
      "[Telegram] Notificação enviada com sucesso.",
    );
  } catch (error) {
    console.error(
      "[Telegram] Erro ao enviar notificação:",
      error,
    );
  } finally {
    clearTimeout(
      timeout,
    );
  }
}

/*
 * ============================================================
 * FORMATAÇÃO DE MOEDA
 * ============================================================
 */

function formatCurrencyBRL(
  amount: number,
): string {
  return new Intl.NumberFormat(
    "pt-BR",
    {
      style:
        "currency",

      currency:
        "BRL",
    },
  ).format(amount);
}

/*
 * ============================================================
 * FORMATAÇÃO DE DATA
 * ============================================================
 */

function formatDateTimeBR(
  value: string,
): string {
  const date =
    new Date(value);

  if (
    Number.isNaN(
      date.getTime(),
    )
  ) {
    return value;
  }

  return new Intl.DateTimeFormat(
    "pt-BR",
    {
      timeZone:
        "America/Maceio",

      dateStyle:
        "short",

      timeStyle:
        "short",
    },
  ).format(date);
}

/*
 * ============================================================
 * ESCAPE TELEGRAM
 * ============================================================
 */

function escapeTelegramHtml(
  value: string,
): string {
  return value
    .replace(
      /&/g,
      "&amp;",
    )
    .replace(
      /</g,
      "&lt;",
    )
    .replace(
      />/g,
      "&gt;",
    );
}

/*
 * ============================================================
 * DATA DE INÍCIO — PAGAMENTO ÚNICO
 * ============================================================
 */

function resolveOneTimeStartedAt({
  event,
  paymentDate,
  accessStartedAt,
  createdAt,
  existingStartedAt,
  now,
}: {
  event: string;
  paymentDate: string | null;
  accessStartedAt: string | null;
  createdAt: string | null;
  existingStartedAt: string | null;
  now: string;
}): string {
  /*
   * Se já existe uma data histórica,
   * preservamos ela.
   */

  if (existingStartedAt) {
    return existingStartedAt;
  }

  /*
   * A compra aprovada deve usar a data real
   * do pagamento.
   */

  if (
    event ===
      "Purchase_Order_Confirmed" ||
    event ===
      "Payment_Approved"
  ) {
    return (
      paymentDate ??
      accessStartedAt ??
      createdAt ??
      now
    );
  }

  /*
   * Product_Access_Started pode chegar primeiro.
   */

  if (
    event ===
    "Product_Access_Started"
  ) {
    return (
      accessStartedAt ??
      paymentDate ??
      createdAt ??
      now
    );
  }

  return (
    paymentDate ??
    accessStartedAt ??
    createdAt ??
    now
  );
}

/*
 * ============================================================
 * CANCELAMENTO — PAGAMENTO ÚNICO
 * ============================================================
 */

function resolveOneTimeCancelledAt({
  event,
  createdAt,
  accessEndedAt,
  existingCancelledAt,
  now,
}: {
  event: string;
  createdAt: string | null;
  accessEndedAt: string | null;
  existingCancelledAt: string | null;
  now: string;
}): string | null {
  /*
   * Compra aprovada remove qualquer cancelamento anterior.
   */

  if (
    ACTIVATE_EVENTS.has(
      event,
    )
  ) {
    return null;
  }

  /*
   * Reembolso ou chargeback revoga acesso.
   */

  if (
    CANCEL_EVENTS.has(
      event,
    )
  ) {
    return (
      createdAt ??
      accessEndedAt ??
      now
    );
  }

  return existingCancelledAt;
}

/*
 * ============================================================
 * CRIAR / LOCALIZAR COMPRADOR
 * ============================================================
 */

async function findOrCreateBuyer({
  supabaseAdmin,
  email,
  fullName,
}: {
  supabaseAdmin: any;
  email: string;
  fullName: string | null;
}): Promise<BuyerProfile | null> {
  const normalizedEmail =
    email.trim().toLowerCase();

  /*
   * Procurar perfil existente.
   */

  const existingProfileResult =
    await supabaseAdmin
      .from("profiles")
      .select(
        `
          id,
          email,
          full_name
        `,
      )
      .ilike(
        "email",
        normalizedEmail,
      )
      .limit(1)
      .maybeSingle();

  if (
    existingProfileResult.error
  ) {
    console.error(
      "[Lastlink] Erro ao procurar perfil:",
      existingProfileResult.error,
    );

    return null;
  }

  if (
    existingProfileResult.data
  ) {
    return existingProfileResult.data;
  }

  /*
   * Procurar usuário no Supabase Auth.
   */

  const existingAuthUser =
    await findAuthUserByEmail(
      supabaseAdmin,
      normalizedEmail,
    );

  if (
    existingAuthUser
  ) {
    return createBuyerProfile({
      supabaseAdmin,

      userId:
        existingAuthUser.id,

      email:
        normalizedEmail,

      fullName,
    });
  }

  /*
   * Senha padrão utilizada na criação automática.
   */

  const defaultPassword =
    process.env
      .DEFAULT_USER_PASSWORD
      ?.trim();

  if (
    !defaultPassword ||
    defaultPassword.length < 8
  ) {
    console.error(
      "[Lastlink] DEFAULT_USER_PASSWORD ausente ou inválida.",
    );

    return null;
  }

  /*
   * Criar usuário.
   */

  const authResult =
    await supabaseAdmin
      .auth.admin.createUser({
        email:
          normalizedEmail,

        password:
          defaultPassword,

        email_confirm:
          true,

        user_metadata: {
          full_name:
            fullName ??
            normalizedEmail.split(
              "@",
            )[0],

          source:
            "lastlink",

          must_change_password:
            true,
        },
      });

  if (
    authResult.error ||
    !authResult.data?.user
  ) {
    console.error(
      "[Lastlink] Erro ao criar usuário:",
      authResult.error,
    );

    /*
     * Pode ter ocorrido condição de corrida.
     * Tentamos procurar novamente.
     */

    const userAfterError =
      await findAuthUserByEmail(
        supabaseAdmin,
        normalizedEmail,
      );

    if (
      !userAfterError
    ) {
      return null;
    }

    return createBuyerProfile({
      supabaseAdmin,

      userId:
        userAfterError.id,

      email:
        normalizedEmail,

      fullName,
    });
  }

  console.log(
    "[Lastlink] Usuário criado automaticamente:",
    {
      userId:
        authResult.data.user.id,

      email:
        normalizedEmail,
    },
  );

  return createBuyerProfile({
    supabaseAdmin,

    userId:
      authResult.data.user.id,

    email:
      normalizedEmail,

    fullName,
  });
}

/*
 * ============================================================
 * CRIAR PERFIL
 * ============================================================
 */

async function createBuyerProfile({
  supabaseAdmin,
  userId,
  email,
  fullName,
}: {
  supabaseAdmin: any;
  userId: string;
  email: string;
  fullName: string | null;
}): Promise<BuyerProfile | null> {
  const now =
    new Date().toISOString();

  const profileResult =
    await supabaseAdmin
      .from("profiles")
      .upsert(
        {
          id:
            userId,

          email,

          full_name:
            fullName ??
            email.split("@")[0],

          updated_at:
            now,
        },
        {
          onConflict:
            "id",
        },
      )
      .select(
        `
          id,
          email,
          full_name
        `,
      )
      .single();

  if (
    profileResult.error ||
    !profileResult.data
  ) {
    console.error(
      "[Lastlink] Erro ao criar perfil:",
      profileResult.error,
    );

    return null;
  }

  await ensureUserRole(
    supabaseAdmin,
    userId,
  );

  return profileResult.data;
}

/*
 * ============================================================
 * LOCALIZAR USUÁRIO AUTH
 * ============================================================
 */

async function findAuthUserByEmail(
  supabaseAdmin: any,
  email: string,
): Promise<AuthUserSummary | null> {
  const normalizedEmail =
    email.trim().toLowerCase();

  const perPage =
    200;

  for (
    let page = 1;
    page <= 20;
    page += 1
  ) {
    const result =
      await supabaseAdmin
        .auth.admin.listUsers({
          page,
          perPage,
        });

    if (
      result.error
    ) {
      console.error(
        "[Lastlink] Erro ao consultar Auth:",
        result.error,
      );

      return null;
    }

    const user =
      result.data.users.find(
        (
          candidate: {
            id: string;
            email?: string;
          },
        ) =>
          candidate.email
            ?.trim()
            .toLowerCase() ===
          normalizedEmail,
      );

    if (
      user
    ) {
      return {
        id:
          user.id,

        email:
          user.email,
      };
    }

    if (
      result.data.users.length <
      perPage
    ) {
      break;
    }
  }

  return null;
}

/*
 * ============================================================
 * STATUS DO PAGAMENTO
 * ============================================================
 */

function resolvePaymentStatus(
  event: string,
): PaymentStatus | null {
  /*
   * Compra aprovada.
   */

  if (
    ACTIVATE_EVENTS.has(
      event,
    )
  ) {
    return "paid";
  }

  /*
   * Reembolso.
   */

  if (
    event === "Purchase_Refund" ||
    event === "Payment_Refund" ||
    event === "invoice.refunded" ||
    event === "coyote.charge.refunded"
  ) {
    return "refunded";
  }

  /*
   * Chargeback.
   */

  if (
    event ===
      "Purchase_Request_Chargeback" ||
    event ===
      "Payment_Chargeback" ||
    event ===
      "coyote.charge.chargeback"
  ) {
    return "chargeback";
  }

  /*
   * Falha.
   */

  if (
    PAYMENT_FAILURE_EVENTS.has(
      event,
    )
  ) {
    return "failed";
  }

  return null;
}

/*
 * ============================================================
 * ROLE
 * ============================================================
 */

async function ensureUserRole(
  supabaseAdmin: any,
  userId: string,
): Promise<void> {
  const roleResult =
    await supabaseAdmin
      .from("user_roles")
      .select(
        `
          id,
          role
        `,
      )
      .eq(
        "user_id",
        userId,
      )
      .maybeSingle();

  if (
    roleResult.error
  ) {
    console.error(
      "[Lastlink] Erro ao consultar papel:",
      roleResult.error,
    );

    return;
  }

  if (
    roleResult.data
  ) {
    return;
  }

  const insertResult =
    await supabaseAdmin
      .from("user_roles")
      .insert({
        user_id:
          userId,

        role:
          "user",
      });

  if (
    insertResult.error
  ) {
    console.error(
      "[Lastlink] Erro ao criar papel:",
      insertResult.error,
    );
  }
}

/*
 * ============================================================
 * PAGAMENTO
 * ============================================================
 */

async function savePayment({
  supabaseAdmin,
  transactionId,
  userId,
  subscriptionId,
  gateway,
  status,
  amount,
  paymentMethod,
  paidAt,
  now,
}: {
  supabaseAdmin: any;
  transactionId: string;
  userId: string;
  subscriptionId: string;
  gateway: "hubla" | "lastlink" | "coyote";
  status: PaymentStatus;
  amount: number | null;
  paymentMethod: string | null;
  paidAt: string | null;
  now: string;
}): Promise<void> {
  /*
   * Procurar transação existente.
   *
   * Isso evita criar vários pagamentos caso a Lastlink
   * envie o mesmo webhook mais de uma vez.
   */

  const existingPaymentResult =
    await supabaseAdmin
      .from("payments")
      .select("id")
      .eq(
        "gateway",
        gateway,
      )
      .eq(
        "transaction_id",
        transactionId,
      )
      .limit(1)
      .maybeSingle();

  if (
    existingPaymentResult.error
  ) {
    console.error(
      "[Webhook] Erro ao consultar pagamento:",
      existingPaymentResult.error,
    );

    return;
  }

  const paymentData = {
    user_id:
      userId,

    subscription_id:
      subscriptionId,

    amount,

    status,

    payment_method:
      paymentMethod,

    gateway:
      gateway,

    transaction_id:
      transactionId,

    paid_at:
      paidAt,
  };

  /*
   * Se já existe, atualizar.
   */

  if (
    existingPaymentResult.data
  ) {
    const updateResult =
      await supabaseAdmin
        .from("payments")
        .update(
          paymentData,
        )
        .eq(
          "id",
          existingPaymentResult
            .data.id,
        );

    if (
      updateResult.error
    ) {
      console.error(
        "[Lastlink] Erro ao atualizar pagamento:",
        updateResult.error,
      );
    }

    return;
  }

  /*
   * Novo pagamento.
   */

  const insertResult =
    await supabaseAdmin
      .from("payments")
      .insert({
        ...paymentData,

        created_at:
          now,
      });

  if (
    insertResult.error
  ) {
    console.error(
      "[Lastlink] Erro ao criar pagamento:",
      insertResult.error,
    );
  }
}

/*
 * ============================================================
 * HELPERS
 * ============================================================
 */

function inferEventFromPayload(payload: any): string | undefined {
  const saleStatus =
    getFirstString([
      payload?.sale_status,
      payload?.sale_status_enum_key,
      payload?.sale_status_detail,
      payload?.status,
      payload?.status_event,
      payload?.statusEvent,
      payload?.payment_status,
      payload?.paymentStatus,
      payload?.subscription?.status,
      payload?.subscription?.subscription_status_enum_key,
      payload?.data?.sale_status,
      payload?.data?.sale_status_enum_key,
      payload?.data?.status,
      payload?.Data?.sale_status,
      payload?.Data?.status,
    ])?.toLowerCase();

  if (!saleStatus) {
    return undefined;
  }

  const statusMap: Record<string, string> = {
    pending: "Payment_Pending",
    approved: "Payment_Approved",
    approved_payment: "Payment_Approved",
    completed: "Payment_Approved",
    success: "Payment_Approved",
    succeeded: "Payment_Approved",
    authorized: "Payment_Approved",
    paid: "Payment_Approved",
    active: "Payment_Approved",
    trial: "Payment_Approved",
    trialing: "Payment_Approved",
    cancelled: "Purchase_Refund",
    canceled: "Purchase_Refund",
    refunded: "Purchase_Refund",
    rejected: "Payment_Failed",
    chargeback: "Payment_Chargeback",
    expired: "Purchase_Order_Expired",
    past_due: "Payment_Pending",
    over_due: "Payment_Pending",
    overdue: "Payment_Pending",
    "sale.pending": "sale.pending",
    "sale.paid": "sale.paid",
    "sale.approved": "sale.paid",
    "sale.success": "sale.paid",
    "sale.completed": "sale.paid",
    "sale.canceled": "sale.canceled",
    "sale.cancelled": "sale.canceled",
    "sale.refunded": "sale.refunded",
    "sale.failed": "sale.failed",
    "subscription.created": "subscription.created",
    "subscription.canceled": "subscription.canceled",
    "subscription.cancelled": "subscription.canceled",
    "subscription.invoice_paid": "subscription.invoice_paid",
    "trial.started": "trial.started",
    "trial.expired": "trial.expired",
  };

  return statusMap[saleStatus] ?? statusMap[normalizeWebhookEventName(saleStatus) ?? ""];
}

function isApprovedGatewayStatus(payload: any): boolean {
  const rawStatus = getFirstString([
    payload?.sale_status,
    payload?.sale_status_enum_key,
    payload?.sale_status_detail,
    payload?.status,
    payload?.status_event,
    payload?.statusEvent,
    payload?.payment_status,
    payload?.paymentStatus,
    payload?.subscription?.status,
    payload?.subscription?.subscription_status_enum_key,
    payload?.data?.sale_status,
    payload?.data?.sale_status_enum_key,
    payload?.data?.status,
    payload?.Data?.sale_status,
    payload?.Data?.status,
    payload?.event,
    payload?.Event,
    payload?.type,
    payload?.Type,
  ])?.toLowerCase();

  if (!rawStatus) {
    return false;
  }

  return [
    "approved",
    "paid",
    "completed",
    "success",
    "succeeded",
    "active",
    "trial",
    "trialing",
    "authorized",
  ].includes(rawStatus);
}

type UnifiedWebhookPayload = {
  event?: string;
  email?: string;
  buyerName?: string;
  amount?: number | null;
};

function parseUnifiedWebhookPayload(
  payload: any,
): UnifiedWebhookPayload {
  const event = getFirstString([
    payload?.event,
    payload?.Event,
    payload?.event_name,
    payload?.eventName,
    payload?.type,
    payload?.Type,
    payload?.status,
    payload?.status_event,
    payload?.statusEvent,
    payload?.sale_status,
    payload?.sale_status_enum_key,
    payload?.sale_status_detail,
    payload?.payment_status,
    payload?.paymentStatus,
    payload?.subscription?.status,
    payload?.subscription?.status_event,
    payload?.subscription?.subscription_status_enum_key,
    payload?.data?.event,
    payload?.data?.status,
    payload?.data?.sale_status,
    payload?.data?.sale_status_enum_key,
    payload?.data?.subscription?.event,
    payload?.data?.sale?.event,
    payload?.data?.customer?.event,
    payload?.Data?.Event,
    payload?.Data?.event,
  ]);

  const email = getFirstString([
    payload?.email,
    payload?.Email,
    payload?.customer?.email,
    payload?.Customer?.email,
    payload?.buyer?.email,
    payload?.Buyer?.email,
    payload?.member?.email,
    payload?.Member?.email,
    payload?.customer?.Customer?.email,
    payload?.data?.customer?.email,
    payload?.data?.buyer?.email,
    payload?.data?.member?.email,
    payload?.Data?.Customer?.Email,
    payload?.Data?.Buyer?.Email,
    payload?.Data?.Member?.Email,
    payload?.data?.customer?.Email,
    payload?.data?.buyer?.Email,
  ]);

  const buyerName = getFirstString([
    payload?.customer?.name,
    payload?.customer?.full_name,
    payload?.customer?.fullName,
    payload?.Customer?.name,
    payload?.Customer?.full_name,
    payload?.Buyer?.name,
    payload?.buyer?.name,
    payload?.Member?.name,
    payload?.member?.name,
    payload?.full_name,
    payload?.fullName,
    payload?.data?.customer?.name,
    payload?.data?.buyer?.name,
    payload?.data?.member?.name,
    payload?.Data?.Customer?.Name,
    payload?.Data?.Buyer?.Name,
    payload?.Data?.Member?.Name,
  ]);

  const amount = getFirstNumber([
    payload?.amount,
    payload?.Amount,
    payload?.sale_amount,
    payload?.saleAmount,
    payload?.total,
    payload?.Total,
    payload?.charged_amount,
    payload?.chargedAmount,
    payload?.data?.amount,
    payload?.data?.total,
    payload?.data?.charged_amount,
    payload?.Data?.Amount,
    payload?.Data?.Total,
    payload?.Data?.Charge?.Amount,
    payload?.data?.sale?.amount,
    payload?.data?.sale?.sale_amount,
    payload?.data?.payment?.amount,
    payload?.purchase?.amount,
    payload?.product?.price,
  ]);

  return {
    event: event ? normalizeWebhookEventName(event) ?? event : undefined,
    email: email?.trim().toLowerCase(),
    buyerName: buyerName?.trim(),
    amount,
  };
}

function normalizeWebhookEventName(
  value?: string | null,
): string | undefined {
  if (!value) {
    return undefined;
  }

  const normalized = value
    .trim()
    .toLowerCase()
    .replace(/\s+|[_-]+/g, ".")
    .replace(/\.+/g, ".")
    .replace(/^\.+|\.+$/g, "");

  return normalized || undefined;
}

function isGenericActivationEvent(
  event?: string | null,
): boolean {
  const normalized = normalizeWebhookEventName(event);

  if (!normalized) {
    return false;
  }

  return [

    "sale.paid",
    "sale.approved",
    "sale.success",
    "sale.completed",
    "sale.authorized",
    "subscription.created",
    "subscription.invoice_paid",
    "subscription.reminder",
    "trial.started",
    "trial.active",
  ].includes(normalized);
}

function isGenericCancelEvent(
  event?: string | null,
): boolean {
  const normalized = normalizeWebhookEventName(event);

  if (!normalized) {
    return false;
  }

  return [
    "sale.canceled",
    "sale.cancelled",
    "sale.refunded",
    "subscription.canceled",
    "subscription.cancelled",
    "subscription.inactive",
    "trial.expired",
  ].includes(normalized);
}

function isGenericFailureEvent(
  event?: string | null,
): boolean {
  const normalized = normalizeWebhookEventName(event);

  if (!normalized) {
    return false;
  }

  return [
    "sale.failed",
    "sale.rejected",
    "sale.chargeback",
    "subscription.failed",
    "payment.failed",
    "payment.failed",
  ].includes(normalized);
}

function normalizeSubscriptionStatus(
  input: string | null | undefined,
): SubscriptionStatus {
  const normalized =
    input?.trim().toLowerCase();

  if (!normalized) {
    return "none";
  }

  const mapping: Record<string, SubscriptionStatus> = {
    active: "active",
    approved: "active",
    paid: "active",
    completed: "active",
    authorized: "active",
    trial: "trial",
    trialing: "trial",
    pending: "none",
    past_due: "past_due",
    cancelled: "cancelled",
    canceled: "cancelled",
    expired: "expired",
    refunded: "cancelled",
    rejected: "cancelled",
    chargeback: "cancelled",
    failed: "cancelled",
  };

  return mapping[normalized] ?? "none";
}

function getNormalizedHeaderToken(request: Request): string {
  return getFirstString([
    request.headers.get("authorization"),
    request.headers.get("x-webhook-token"),
    request.headers.get("x-webhook-secret"),
    request.headers.get("x-webhook-key"),
    request.headers.get("x-signature"),
    request.headers.get("x-api-key"),
    request.headers.get("x-hook-token"),
  ]) ?? "";
}

function getFirstString(
  values: unknown[],
): string | undefined {
  for (
    const value of values
  ) {
    if (
      typeof value ===
        "string" &&
      value.trim().length > 0
    ) {
      return value.trim();
    }

    if (
      typeof value ===
        "number" &&
      Number.isFinite(value)
    ) {
      return String(value);
    }
  }

  return undefined;
}

function getFirstNumber(
  values: unknown[],
): number | null {
  for (
    const value of values
  ) {
    if (
      typeof value ===
        "number" &&
      Number.isFinite(value)
    ) {
      return value;
    }

    if (
      typeof value ===
        "string"
    ) {
      const cleaned =
        value
          .trim()
          .replace(
            /[^\d,.-]/g,
            "",
          );

      const normalized =
        cleaned.includes(",") &&
        cleaned.includes(".")
          ? cleaned
              .replace(
                /\./g,
                "",
              )
              .replace(
                ",",
                ".",
              )
          : cleaned.replace(
              ",",
              ".",
            );

      const parsed =
        Number(
          normalized,
        );

      if (
        Number.isFinite(
          parsed,
        )
      ) {
        return parsed;
      }
    }
  }

  return null;
}

function resolveBillingPeriod(
  payload: any,
): BillingPeriod {
  if (
    getFirstString([
      payload?.event?.subscription?.type,
      payload?.subscription?.type,
    ])?.toLowerCase() === "one_time"
  ) {
    return "lifetime";
  }

  const raw =
    getFirstString([
      payload?.billing_period,
      payload?.billingPeriod,
      payload?.plan?.billing_period,
      payload?.plan?.billingPeriod,
      payload?.subscription?.billing_period,
      payload?.subscription?.billingPeriod,
      payload?.data?.billing_period,
      payload?.data?.billingPeriod,
      payload?.data?.plan?.billing_period,
      payload?.data?.plan?.billingPeriod,
      payload?.Data?.BillingPeriod,
      payload?.Data?.Plan?.BillingPeriod,
      payload?.Data?.Plan?.billingPeriod,
      payload?.product?.billing_period,
      payload?.product?.billingPeriod,
      payload?.event?.subscription?.billingCycleMonths,
      payload?.event?.subscription?.billing_cycle_months,
    ]) ?? "";

  const normalized = raw.toLowerCase();

  if (normalized.includes("vida") || normalized.includes("lifetime")) {
    return "lifetime";
  }

  if (normalized.includes("anual") || normalized.includes("year") || normalized.includes("12")) {
    return "anual";
  }

  if (normalized.includes("trimes") || normalized.includes("quarter") || normalized.includes("3")) {
    return "trimestral";
  }

  if (normalized.includes("mensal") || normalized.includes("month") || normalized.includes("1")) {
    return "mensal";
  }

  return "lifetime";
}

function resolveAccessExpiry({
  event,
  billingPeriod,
  isActivationEvent,
  existingExpiresAt,
  startedAt,
  now,
}: {
  event: string;
  billingPeriod: BillingPeriod;
  isActivationEvent: boolean;
  existingExpiresAt: string | null;
  startedAt: string;
  now: string;
}): string | null {
  if (!isActivationEvent) {
    return existingExpiresAt ?? null;
  }

  if (billingPeriod === "lifetime") {
    return null;
  }

  const baseDate = new Date(startedAt || now);
  const monthsMap: Record<Exclude<BillingPeriod, "lifetime">, number> = {
    mensal: 1,
    trimestral: 3,
    anual: 12,
  };

  const next = new Date(baseDate);
  next.setUTCMonth(next.getUTCMonth() + monthsMap[billingPeriod]);

  return next.toISOString();
}

function normalizeDate(
  value?: string,
): string | null {
  if (
    !value
  ) {
    return null;
  }

  const normalizedValue = value.trim();
  const dateCandidate =
    normalizedValue.includes(" ") &&
    /^\d{4}-\d{2}-\d{2}\s+\d{2}:\d{2}:\d{2}$/.test(normalizedValue)
      ? normalizedValue.replace(" ", "T")
      : normalizedValue;

  const date =
    new Date(dateCandidate);

  if (
    Number.isNaN(
      date.getTime(),
    )
  ) {
    return null;
  }

  return date.toISOString();
}

/*
 * ============================================================
 * COYOTE PAY
 * ============================================================
 *
 * Formato enviado pela Coyote Pay:
 *   {
 *     id: "evt_...",
 *     type: "charge.paid" | "charge.refunded" | "charge.chargeback" | "ping" | ...,
 *     mode: "live" | "test",
 *     data: { object: { id, amount (centavos), method, paid_at,
 *                       customer: { name, email, ... }, items: [...], offer } },
 *     seller: { id, name },
 *     platform: { name, url },
 *   }
 */

const COYOTE_PAY_EVENTS: Record<string, string> = {
  "charge.paid": "coyote.charge.paid",
  "charge.refunded": "coyote.charge.refunded",
  "charge.chargeback": "coyote.charge.chargeback",
};

function isCoyotePayPayload(payload: any): boolean {
  return (
    typeof payload?.type === "string" &&
    payload?.data?.object !== undefined &&
    typeof payload?.platform?.name === "string"
  );
}

/*
 * Converte para os campos que o webhook já lê.
 * Retorna null para eventos que não mudam o acesso
 * (ping, pix gerado, cobrança criada, matrícula...).
 */
function adaptCoyotePayPayload(
  payload: any,
): Record<string, unknown> | null {
  const event = COYOTE_PAY_EVENTS[payload.type];

  if (!event) {
    return null;
  }

  const charge = payload.data.object ?? {};
  const items: any[] = Array.isArray(charge.items) ? charge.items : [];
  const mainItem = items.find((item) => item?.type === "main") ?? items[0];

  return {
    __source: "coyote",
    event,

    // vendas do modo teste da Coyote Pay não liberam acesso
    isTest: payload.mode === "test",

    email: charge.customer?.email,
    full_name: charge.customer?.name,
    phone: charge.customer?.phone ?? null,

    // a Coyote Pay manda em centavos
    amount:
      typeof charge.amount === "number"
        ? charge.amount / 100
        : null,

    // id da cobrança (ch_...): o mesmo na compra e no reembolso
    transaction_id: charge.id,

    payment_method: charge.method ?? null,
    paid_at: charge.paid_at ?? undefined,
    createdAt:
      charge.refunded_at ??
      payload.created_at,

    product: {
      id: charge.product_id ?? mainItem?.product_id,
      name: mainItem?.name ?? charge.description,
    },
 
    Offer: charge.offer
      ? {
          id: charge.offer.id,
          name: charge.offer.name,
        }
      : undefined,

    // todos os itens (produto principal + order bumps): o grupo do WhatsApp é liberado pelo ID do order bump
    coyote_items: items.map((item) => ({
      product_id: item?.product_id ?? null,
      offer_id: item?.offer_id ?? null,
      name: item?.name ?? null,
      type: item?.type ?? null,
    })),
  };
}
