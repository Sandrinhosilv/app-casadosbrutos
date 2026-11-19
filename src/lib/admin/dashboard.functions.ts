import { createServerFn } from "@tanstack/react-start";
import { z } from "zod";

import {
  assertAdmin,
  requireSupabaseAuth,
  throwQueryError,
} from "./shared";

type RecentDownloadRow = {
  id: string;
  downloaded_at: string;
  user_id: string | null;

  manuals:
    | {
        title: string;
      }
    | {
        title: string;
      }[]
    | null;
};

/**
 * Retorna se o usuário autenticado possui
 * permissão administrativa.
 */
export const checkIsAdmin = createServerFn({
  method: "GET",
})
  .middleware([requireSupabaseAuth])
  .handler(async ({ context }) => {
    const { data, error } =
      await context.supabase.rpc(
        "has_role",
        {
          _user_id:
            context.userId,

          _role:
            "admin",
        },
      );

    if (error) {
      console.error(
        "[checkIsAdmin] Erro ao verificar administrador:",
        error,
      );

      throw new Error(
        `Erro ao verificar administrador: ${
          error.message ||
          "erro desconhecido"
        }`,
      );
    }

    return {
      isAdmin:
        data === true,

      userId:
        context.userId,
    };
  });

/**
 * Retorna as métricas principais
 * do dashboard administrativo.
 */
export const getAdminOverview =
  createServerFn({
    method: "GET",
  })
    .middleware([
      requireSupabaseAuth,
    ])
    .handler(
      async ({ context }) => {
        await assertAdmin(
          context,
        );

        const {
          supabaseAdmin,
        } = await import(
          "@/integrations/supabase/client.server"
        );

        const now =
          new Date();

        const monthStart =
          new Date(
            now.getFullYear(),
            now.getMonth(),
            1,
          ).toISOString();

        const [
          usersResult,
          subscriptionsResult,
          manualsResult,
          downloadsResult,
          lastSyncResult,
          recentDownloadsResult,
        ] = await Promise.all([
          supabaseAdmin
            .from("profiles")
            .select(
              "id",
              {
                count:
                  "exact",

                head:
                  true,
              },
            ),

          supabaseAdmin
            .from(
              "subscriptions",
            )
            .select(
              "id, status",
            )
            .in(
              "status",
              [
                "active",
                "trial",
              ],
            ),

          supabaseAdmin
            .from("manuals")
            .select(
              "id",
              {
                count:
                  "exact",

                head:
                  true,
              },
            ),

          supabaseAdmin
            .from(
              "downloads",
            )
            .select(
              "id",
              {
                count:
                  "exact",

                head:
                  true,
              },
            )
            .gte(
              "downloaded_at",
              monthStart,
            ),

          supabaseAdmin
            .from(
              "sync_jobs",
            )
            .select("*")
            .order(
              "started_at",
              {
                ascending:
                  false,
              },
            )
            .limit(1)
            .maybeSingle(),

          supabaseAdmin
            .from(
              "downloads",
            )
            .select(
              `
                id,
                downloaded_at,
                user_id,
                manuals (
                  title
                )
              `,
            )
            .order(
              "downloaded_at",
              {
                ascending:
                  false,
              },
            )
            .limit(10),
        ]);

        throwQueryError(
          usersResult.error,
          "Erro ao contar usuários",
        );

        throwQueryError(
          manualsResult.error,
          "Erro ao contar manuais",
        );

        throwQueryError(
          downloadsResult.error,
          "Erro ao contar downloads",
        );

        let activeSubscribers =
          0;

        let subscriptionsWarning:
          | string
          | null = null;

        if (
          subscriptionsResult.error
        ) {
          console.error(
            "[getAdminOverview] Erro ao contar assinaturas:",
            subscriptionsResult.error,
          );

          subscriptionsWarning =
            subscriptionsResult
              .error.message ||
            subscriptionsResult
              .error.details ||
            subscriptionsResult
              .error.hint ||
            subscriptionsResult
              .error.code ||
            "Não foi possível carregar as assinaturas.";
        } else {
          activeSubscribers =
            subscriptionsResult
              .data?.length ??
            0;
        }

        if (
          lastSyncResult.error
        ) {
          console.error(
            "[getAdminOverview] Erro ao carregar sincronização:",
            lastSyncResult.error,
          );
        }

        if (
          recentDownloadsResult.error
        ) {
          console.error(
            "[getAdminOverview] Erro ao carregar downloads recentes:",
            recentDownloadsResult.error,
          );
        }

        const recentDownloads =
          (recentDownloadsResult.data ??
            []) as RecentDownloadRow[];

        const userIds =
          Array.from(
            new Set(
              recentDownloads
                .map(
                  (
                    download,
                  ) =>
                    download.user_id,
                )
                .filter(
                  (
                    userId,
                  ): userId is string =>
                    typeof userId ===
                      "string" &&
                    userId.length >
                      0,
                ),
            ),
          );

        const profilesMap =
          new Map<
            string,
            {
              email:
                | string
                | null;

              full_name:
                | string
                | null;
            }
          >();

        if (
          userIds.length > 0
        ) {
          const profilesResult =
            await supabaseAdmin
              .from(
                "profiles",
              )
              .select(
                `
                  id,
                  email,
                  full_name
                `,
              )
              .in(
                "id",
                userIds,
              );

          if (
            profilesResult.error
          ) {
            console.error(
              "[getAdminOverview] Erro ao carregar perfis:",
              profilesResult.error,
            );
          } else {
            for (
              const profile of
              profilesResult.data ??
              []
            ) {
              profilesMap.set(
                profile.id,
                {
                  email:
                    profile.email,

                  full_name:
                    profile.full_name,
                },
              );
            }
          }
        }

        const topDownloadsQuery =
          await supabaseAdmin
            .from("downloads")
            .select(
              `
                manuals (
                  id,
                  title,
                  manual_type
                )
              `,
            );

        if (topDownloadsQuery.error) {
          console.error(
            "[getAdminOverview] Erro ao calcular downloads mais populares:",
            topDownloadsQuery.error,
          );
        }

        const topDownloadsMap =
          new Map<
            string,
            {
              title: string;
              type: string | null;
              count: number;
            }
          >();

        for (const row of topDownloadsQuery.data ?? []) {
          const manual =
            Array.isArray(row.manuals)
              ? row.manuals[0]
              : row.manuals;

          if (!manual?.title) {
            continue;
          }

          const key = manual.id ?? manual.title;
          const current = topDownloadsMap.get(key) ?? {
            title: manual.title,
            type: manual.manual_type ?? null,
            count: 0,
          };

          current.count += 1;
          topDownloadsMap.set(key, current);
        }

        const topDownloads = Array.from(
          topDownloadsMap.values(),
        )
          .sort((a, b) => b.count - a.count)
          .slice(0, 8);

        return {
          totalUsers:
            usersResult.count ??
            0,

          activeSubscribers,

          subscriptionsWarning,

          totalManuals:
            manualsResult.count ??
            0,

          downloadsThisMonth:
            downloadsResult.count ??
            0,

          lastSync:
            lastSyncResult.error
              ? null
              : lastSyncResult.data ??
                null,

          recentDownloads:
            recentDownloads.map(
              (
                download,
              ) => ({
                ...download,

                profiles:
                  download.user_id
                    ? profilesMap.get(
                        download.user_id,
                      ) ??
                      null
                    : null,
              }),
            ),

          topDownloads,
        };
      },
    );

export const getAdminRevenueMetrics =
  createServerFn({
    method: "POST",
  })
    .middleware([requireSupabaseAuth])
    .validator(
      (input: {
        startDate?: string;
        endDate?: string;
      }) =>
        z
          .object({
            startDate: z
              .string()
              .datetime()
              .optional(),
            endDate: z
              .string()
              .datetime()
              .optional(),
          })
          .parse(input),
    )
    .handler(async ({ data, context }) => {
      await assertAdmin(context);

      const { supabaseAdmin } =
        await import(
          "@/integrations/supabase/client.server",
        );

      const now = new Date();
      const startDate =
        data.startDate ??
        new Date(
          now.getTime() -
            30 * 24 * 60 * 60 * 1000,
        ).toISOString();

      const endDate =
        data.endDate ??
        new Date(
          now.getTime() +
            24 * 60 * 60 * 1000,
        ).toISOString();

      const { data: payments, error } =
        await supabaseAdmin
          .from("payments")
          .select("amount, status, paid_at, created_at")
          .gte("created_at", startDate)
          .lte("created_at", endDate);

      if (error) {
        throwQueryError(
          error,
          "Erro ao carregar métricas de faturamento",
        );
      }

      const revenue =
        (payments ?? []).reduce(
          (sum, payment) => {
            const isPaid =
              payment.status === "paid";
            const isRefunded =
              payment.status === "refunded";
            const isChargeback =
              payment.status === "chargeback";

            if (isPaid && payment.amount) {
              return sum + Number(payment.amount);
            }

            if (isRefunded && payment.amount) {
              return sum - Number(payment.amount);
            }

            if (isChargeback && payment.amount) {
              return sum - Number(payment.amount);
            }

            return sum;
          },
          0,
        );

      const refundsTotal =
        (payments ?? [])
          .filter(
            (payment) =>
              payment.status === "refunded",
          )
          .reduce(
            (sum, payment) =>
              sum + Number(payment.amount ?? 0),
            0,
          );

      const chargebacksTotal =
        (payments ?? [])
          .filter(
            (payment) =>
              payment.status === "chargeback",
          )
          .reduce(
            (sum, payment) =>
              sum + Number(payment.amount ?? 0),
            0,
          );

      const paidTotal =
        (payments ?? [])
          .filter(
            (payment) =>
              payment.status === "paid",
          )
          .reduce(
            (sum, payment) =>
              sum + Number(payment.amount ?? 0),
            0,
          );

      return {
        startDate,
        endDate,
        totalRevenue: Number(revenue.toFixed(2)),
        paidRevenue: Number(paidTotal.toFixed(2)),
        refundsTotal: Number(refundsTotal.toFixed(2)),
        chargebacksTotal: Number(chargebacksTotal.toFixed(2)),
        netRevenue: Number(
          (paidTotal - refundsTotal - chargebacksTotal).toFixed(2),
        ),
        paidOrders: (payments ?? []).filter(
          (payment) => payment.status === "paid",
        ).length,
        refundedOrders: (payments ?? []).filter(
          (payment) => payment.status === "refunded",
        ).length,
        chargebackOrders: (payments ?? []).filter(
          (payment) => payment.status === "chargeback",
        ).length,
      };
    });