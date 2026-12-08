import { createServerFn } from "@tanstack/react-start";
import { z } from "zod";

import { assertAdmin, requireSupabaseAuth } from "@/lib/admin/shared";

/** Tela "Grupo do WhatsApp": se a pessoa tem acesso e o link (só para quem tem). Admin recebe a configuração. */
export const getGrupoWhatsapp = createServerFn({ method: "GET" })
  .middleware([requireSupabaseAuth])
  .handler(async ({ context }) => {
    const { acessoAoGrupo, configGrupoWhatsapp, listarRemocoesPendentes } = await import("@/lib/grupo-whatsapp.server");
    const [acesso, config] = await Promise.all([acessoAoGrupo(context.userId), configGrupoWhatsapp()]);
    const remocoes = acesso.motivo === "admin" ? await listarRemocoesPendentes() : [];
    return {
      liberado: acesso.liberado,
      motivo: acesso.motivo,
      link: acesso.liberado && config.link ? config.link : null,
      config: acesso.motivo === "admin" ? { link: config.link, ids: config.ids.join(", ") } : null,
      remocoes,
    };
  });

export const adminSalvarGrupoWhatsapp = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .validator((input: { link: string; ids: string }) =>
    z.object({
      link: z
        .string()
        .trim()
        .max(300)
        .refine((v) => v === "" || /^https:\/\/(chat\.whatsapp\.com|wa\.me|api\.whatsapp\.com|whatsapp\.com)\//i.test(v), {
          message: "Use o link de convite do WhatsApp (https://chat.whatsapp.com/...)",
        }),
      ids: z.string().max(1000),
    }).parse(input),
  )
  .handler(async ({ context, data }) => {
    await assertAdmin(context);
    const { salvarConfigGrupoWhatsapp } = await import("@/lib/grupo-whatsapp.server");
    await salvarConfigGrupoWhatsapp(data.link, data.ids);
    return { ok: true };
  });

/** Admin: marca que já removeu a pessoa do grupo (sai da lista). */
export const adminMarcarRemovidoDoGrupo = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .validator((input: { id: string }) => z.object({ id: z.string().uuid() }).parse(input))
  .handler(async ({ context, data }) => {
    await assertAdmin(context);
    const { marcarRemovidoDoGrupo } = await import("@/lib/grupo-whatsapp.server");
    await marcarRemovidoDoGrupo(data.id);
    return { ok: true };
  });
