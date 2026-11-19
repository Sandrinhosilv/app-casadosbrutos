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
          await setSingleUserRole(
            supabaseAdmin,
            data.userId,
            data.role,
          );

        if (roleResult.error) {
          throw new Error(roleResult.error);
        }

        return {
          ok: true,
          userId:
            data.userId,
          role: data.role,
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

      const { supabaseAdmin } =
        await import(
          "@/integrations/supabase/client.server"
        );

      const now = new Date().toISOString();

      if (data.removeAuthUser) {
        if (data.userId === context.userId) {
          return {
            ok: false,
            userId: data.userId,
            error: "Não é possível excluir sua própria conta de administrador.",
          };
        }

        const deleteResult =
          await supabaseAdmin.auth.admin.deleteUser(
            data.userId,
          );

        if (deleteResult.error) {
          const error = deleteResult.error;
          const detail = [
            error.message,
            "code" in error ? error.code : undefined,
            "status" in error ? `HTTP ${error.status}` : undefined,
          ]
            .filter(Boolean)
            .join(" | ");

          console.error(
            "[Admin] Falha ao excluir usuário no Supabase Auth:",
            {
              userId: data.userId,
              message: error.message,
              code: "code" in error ? error.code : undefined,
              status: "status" in error ? error.status : undefined,
            },
          );

          return {
            ok: false,
            userId: data.userId,
            error: detail
              ? `Falha ao excluir usuário no Supabase Auth: ${detail}`
              : "Falha ao excluir usuário no Supabase Auth. Verifique os logs da função na Vercel.",
          };
        }

        return {
          ok: true,
          userId: data.userId,
          removedAuthUser: true,
        };
      }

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

      const roleResult =
        await setSingleUserRole(
          supabaseAdmin,
          data.userId,
          "user",
        );

      if (roleResult.error) {
        throw new Error(roleResult.error);
      }

      return {
        ok: true,
        userId: data.userId,
        status: "cancelled",
      };
    });

async function setSingleUserRole(
  supabaseAdmin: any,
  userId: string,
  role: UserRole,
): Promise<{ error: string | null }> {
  const existingResult =
    await supabaseAdmin
      .from("user_roles")
      .select("id, role")
      .eq("user_id", userId);

  if (existingResult.error) {
    const error = existingResult.error;
    const message = [
      error.message,
      error.details,
      error.hint,
      error.code,
    ]
      .filter(Boolean)
      .join(" | ");

    console.error(
      "[Admin] Erro ao consultar papéis do usuário:",
      { userId, ...error },
    );

    return {
      error: `Erro ao consultar papéis do usuário: ${message || "erro desconhecido"}`,
    };
  }

  const existingRoles = existingResult.data ?? [];
  const selectedRole =
    existingRoles.find(
      (entry: { role: string }) => entry.role === role,
    ) ?? existingRoles[0];

  if (!selectedRole) {
    const insertResult =
      await supabaseAdmin
        .from("user_roles")
        .insert({
          user_id: userId,
          role,
          updated_at: new Date().toISOString(),
        });

    if (insertResult.error) {
      console.error(
        "[Admin] Erro ao criar papel do usuário:",
        { userId, ...insertResult.error },
      );

      return {
        error: `Erro ao criar papel do usuário: ${insertResult.error.message || "erro desconhecido"}`,
      };
    }

    return { error: null };
  }

  const duplicateIds = existingRoles
    .filter(
      (entry: { id: string }) => entry.id !== selectedRole.id,
    )
    .map(
      (entry: { id: string }) => entry.id,
    );

  if (duplicateIds.length > 0) {
    const deleteResult =
      await supabaseAdmin
        .from("user_roles")
        .delete()
        .in("id", duplicateIds);

    if (deleteResult.error) {
      console.error(
        "[Admin] Erro ao remover papéis duplicados:",
        { userId, ...deleteResult.error },
      );

      return {
        error: `Erro ao normalizar papéis do usuário: ${deleteResult.error.message || "erro desconhecido"}`,
      };
    }
  }

  if (selectedRole.role !== role) {
    const updateResult =
      await supabaseAdmin
        .from("user_roles")
        .update({
          role,
          updated_at: new Date().toISOString(),
        })
        .eq("id", selectedRole.id);

    if (updateResult.error) {
      console.error(
        "[Admin] Erro ao atualizar papel do usuário:",
        { userId, ...updateResult.error },
      );

      return {
        error: `Erro ao atualizar papel do usuário: ${updateResult.error.message || "erro desconhecido"}`,
      };
    }
  }

  return { error: null };
}
