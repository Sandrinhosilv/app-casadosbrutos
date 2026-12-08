import { createServerFn } from "@tanstack/react-start";
import { z } from "zod";

import {
  assertAdmin,
  normalizeSearchTerm,
  requireSupabaseAuth,
  throwQueryError,
  type UserRole,
} from "./shared";


export const listAdminUsers =
  createServerFn({
    method: "POST",
  })
    .middleware([requireSupabaseAuth])
    .validator(
      (input: { q?: string }) =>
        z
          .object({
            q: z
              .string()
              .trim()
              .max(200)
              .optional(),
          })
          .parse(input),
    )
    .handler(
      async ({ data, context }) => {
        await assertAdmin(context);

        const { supabaseAdmin } =
          await import(
            "@/integrations/supabase/client.server"
          );

        const searchTerm =
          normalizeSearchTerm(data.q);

        let profilesQuery =
          supabaseAdmin
            .from("profiles")
            .select(
              `
                id,
                email,
                full_name,
                created_at
              `,
            )
            .order(
              "created_at",
              {
                ascending: false,
              },
            )
            .limit(200);

        if (searchTerm) {
          profilesQuery =
            profilesQuery.or(
              `email.ilike.%${searchTerm}%,full_name.ilike.%${searchTerm}%`,
            );
        }

        const profilesResult =
          await profilesQuery;

        throwQueryError(
          profilesResult.error,
          "Erro ao listar usuários",
        );

        const profiles =
          profilesResult.data ?? [];

        const userIds =
          profiles.map(
            (profile) =>
              profile.id,
          );

        if (
          userIds.length === 0
        ) {
          return [];
        }

        const [
          subscriptionsResult,
          rolesResult,
        ] = await Promise.all([
          supabaseAdmin
            .from(
              "subscriptions",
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
                gateway
              `,
            )
            .in(
              "user_id",
              userIds,
            ),

          supabaseAdmin
            .from(
              "user_roles",
            )
            .select(
              "user_id, role",
            )
            .in(
              "user_id",
              userIds,
            ),
        ]);

        throwQueryError(
          subscriptionsResult.error,
          "Erro ao carregar assinaturas",
        );

        throwQueryError(
          rolesResult.error,
          "Erro ao carregar papéis",
        );

        const subscriptionsByUser =
          new Map<string, any[]>();

        for (
          const subscription of
          subscriptionsResult.data ??
          []
        ) {
          const current =
            subscriptionsByUser.get(
              subscription.user_id,
            ) ?? [];

          current.push(
            subscription,
          );

          subscriptionsByUser.set(
            subscription.user_id,
            current,
          );
        }

        const rolesByUser =
          new Map<string, any[]>();

        for (
          const role of
          rolesResult.data ?? []
        ) {
          const current =
            rolesByUser.get(
              role.user_id,
            ) ?? [];

          current.push(role);

          rolesByUser.set(
            role.user_id,
            current,
          );
        }

        return profiles.map(
          (profile) => ({
            ...profile,

            subscriptions:
              subscriptionsByUser.get(
                profile.id,
              ) ?? [],

            user_roles:
              rolesByUser.get(
                profile.id,
              ) ?? [],
          }),
        );
      },
    );

export const updateAdminUserProfile =
  createServerFn({
    method: "POST",
  })
    .middleware([requireSupabaseAuth])
    .validator(
      (input: {
        userId: string;
        full_name?: string;
        email?: string;
        phone?: string;
      }) =>
        z
          .object({
            userId: z
              .string()
              .uuid(
                "ID do usuário inválido",
              ),

            full_name: z
              .string()
              .trim()
              .max(120)
              .optional(),

            email: z
              .string()
              .trim()
              .email(
                "E-mail inválido",
              )
              .optional(),

            phone: z
              .string()
              .trim()
              .max(40)
              .optional(),
          })
          .parse(input),
    )
    .handler(async ({ data, context }) => {
      await assertAdmin(context);

      const { supabaseAdmin } =
        await import(
          "@/integrations/supabase/client.server"
        );

      const profileResult =
        await supabaseAdmin
          .from("profiles")
          .select("id")
          .eq("id", data.userId)
          .maybeSingle();

      throwQueryError(
        profileResult.error,
        "Erro ao localizar usuário",
      );

      if (!profileResult.data) {
        throw new Error(
          "Usuário não encontrado",
        );
      }

      if (data.email) {
        const emailUpdate =
          await supabaseAdmin.auth.admin.updateUserById(
            data.userId,
            {
              email: data.email,
              email_confirm: true,
            },
          );

        if (emailUpdate.error) {
          throw new Error(
            emailUpdate.error.message ||
              "Não foi possível atualizar o e-mail.",
          );
        }
      }

      const profileUpdates: Record<string, string> = {};

      if (data.full_name !== undefined) {
        profileUpdates.full_name = data.full_name;
      }

      if (data.phone !== undefined) {
        profileUpdates.phone = data.phone;
      }

      if (Object.keys(profileUpdates).length > 0) {
        const updateResult = await supabaseAdmin
          .from("profiles")
          .update(profileUpdates)
          .eq("id", data.userId);

        throwQueryError(
          updateResult.error,
          "Erro ao atualizar dados do usuário",
        );
      }

      return { ok: true };
    });

export const resetUserPassword =
  createServerFn({
    method: "POST",
  })
    .middleware([requireSupabaseAuth])
    .validator(
      (input: {
        userId: string;
        password: string;
      }) =>
        z
          .object({
            userId: z
              .string()
              .uuid(
                "ID do usuário inválido",
              ),

            password: z
              .string()
              .min(8, "A senha deve ter pelo menos 8 caracteres")
              .max(128),
          })
          .parse(input),
    )
    .handler(async ({ data, context }) => {
      await assertAdmin(context);

      const { supabaseAdmin } =
        await import(
          "@/integrations/supabase/client.server"
        );

      const result =
        await supabaseAdmin.auth.admin.updateUserById(
          data.userId,
          {
            password: data.password,
            email_confirm: true,
          },
        );

      if (result.error) {
        throw new Error(
          result.error.message ||
            "Não foi possível redefinir a senha.",
        );
      }

      return { ok: true };
    });

export const setUserRole =
  createServerFn({
    method: "POST",
  })
    .middleware([requireSupabaseAuth])
    .validator(
      (input: {
        userId: string;
        role: UserRole;
      }) =>
        z
          .object({
            userId: z
              .string()
              .uuid(
                "ID do usuário inválido",
              ),

            role: z.enum([
              "user",
              "admin",
            ]),
          })
          .parse(input),
    )
    .handler(
      async ({ data, context }) => {
        await assertAdmin(context);

        if (
          data.userId ===
            context.userId &&
          data.role !== "admin"
        ) {
          throw new Error(
            "Você não pode remover sua própria permissão de administrador.",
          );
        }

        const { supabaseAdmin } =
          await import(
            "@/integrations/supabase/client.server"
          );

        const profileResult =
          await supabaseAdmin
            .from("profiles")
            .select("id")
            .eq(
              "id",
              data.userId,
            )
            .maybeSingle();

        throwQueryError(
          profileResult.error,
          "Erro ao localizar usuário",
        );

        if (!profileResult.data) {
          throw new Error(
            "Usuário não encontrado",
          );
        }

        const roleResult =
          await supabaseAdmin
            .from("user_roles")
            .upsert(
              {
                user_id:
                  data.userId,
                role:
                  data.role,
                updated_at:
                  new Date().toISOString(),
              },
              {
                onConflict:
                  "user_id",
              },
            )
            .select(
              "user_id, role",
            )
            .single();

        throwQueryError(
          roleResult.error,
          "Erro ao definir papel",
        );

        if (!roleResult.data) {
          throw new Error(
            "O papel foi atualizado, mas o Supabase não retornou os dados.",
          );
        }

        return {
          ok: true,
          userId:
            data.userId,
          role:
            roleResult.data.role,
        };
      },
    );

export const deactivateUserAccess =
  createServerFn({
    method: "POST",
  })
    .middleware([requireSupabaseAuth])
    .validator(
      (input: {
        userId: string;
        removeAuthUser?: boolean;
      }) =>
        z
          .object({
            userId: z
              .string()
              .uuid(
                "ID do usuário inválido",
              ),

            removeAuthUser: z
              .boolean()
              .optional(),
          })
          .parse(input),
    )
    .handler(async ({ data, context }) => {
      await assertAdmin(context);

      // Proteção: ninguém inativa/remove a própria conta nem a de um administrador
      // (senão o app pode ficar sem nenhum admin).
      if (data.userId === context.userId) {
        throw new Error(
          "Você não pode inativar ou remover a sua própria conta.",
        );
      }

      const { supabaseAdmin } =
        await import(
          "@/integrations/supabase/client.server"
        );

      const targetAdminResult =
        await supabaseAdmin
          .from("user_roles")
          .select("id")
          .eq("user_id", data.userId)
          .eq("role", "admin")
          .limit(1);

      throwQueryError(
        targetAdminResult.error,
        "Erro ao verificar permissão do usuário",
      );

      if (targetAdminResult.data?.length) {
        throw new Error(
          "Essa conta é de administrador. Tire a permissão de admin dela antes de inativar ou remover.",
        );
      }

      const now = new Date().toISOString();

      const profileResult =
        await supabaseAdmin
          .from("profiles")
          .select("id, email")
          .eq("id", data.userId)
          .maybeSingle();

      throwQueryError(
        profileResult.error,
        "Erro ao localizar usuário",
      );

      if (!profileResult.data) {
        throw new Error(
          "Usuário não encontrado",
        );
      }

      const subscriptionResult =
        await supabaseAdmin
          .from("subscriptions")
          .upsert(
            {
              user_id: data.userId,
              status: "cancelled",
              cancelled_at: now,
              expires_at: now,
              updated_at: now,
            },
            {
              onConflict: "user_id",
            },
          )
          .select()
          .single();

      throwQueryError(
        subscriptionResult.error,
        "Erro ao inativar assinatura",
      );

      const userRoleResult =
        await supabaseAdmin
          .from("user_roles")
          .upsert(
            {
              user_id: data.userId,
              role: "user",
              updated_at: now,
            },
            {
              onConflict: "user_id",
            },
          )
          .select()
          .single();

      throwQueryError(
        userRoleResult.error,
        "Erro ao atualizar papel do usuário",
      );

      if (data.removeAuthUser) {
        const deleteAuthUserResult =
          await supabaseAdmin.auth.admin.deleteUser(
            data.userId,
          );

        if (deleteAuthUserResult.error) {
          throw new Error(
            deleteAuthUserResult.error.message ||
              "Não foi possível remover o usuário do auth.",
          );
        }
      }

      return {
        ok: true,
        userId: data.userId,
        removedAuthUser: !!data.removeAuthUser,
        status: "cancelled",
      };
    });
