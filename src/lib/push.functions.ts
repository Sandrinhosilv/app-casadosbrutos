import { createServerFn } from "@tanstack/react-start";
import { getRequest } from "@tanstack/react-start/server";
import { z } from "zod";
import { requireSupabaseAuth } from "@/integrations/supabase/auth-middleware";

/** Chave pública das notificações (o navegador precisa dela para se inscrever). */
export const getPushPublicKey = createServerFn({ method: "GET" })
  .middleware([requireSupabaseAuth])
  .handler(async () => {
    const { chavePublicaPush } = await import("@/lib/push.server");
    return { publicKey: await chavePublicaPush() };
  });

const inscricaoSchema = z.object({
  endpoint: z.string().url().max(2000),
  keys: z.object({ p256dh: z.string().max(200), auth: z.string().max(100) }),
});

/** Liga as notificações neste aparelho. */
export const subscribePush = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .validator((input: z.infer<typeof inscricaoSchema>) => inscricaoSchema.parse(input))
  .handler(async ({ data, context }) => {
    const { salvarInscricao } = await import("@/lib/push.server");
    await salvarInscricao(context.userId, data, getRequest()?.headers.get("user-agent") ?? null);
    return { ok: true };
  });

/** Desliga as notificações neste aparelho. */
export const unsubscribePush = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .validator((input: { endpoint: string }) => z.object({ endpoint: z.string().max(2000) }).parse(input))
  .handler(async ({ data, context }) => {
    const { removerInscricao } = await import("@/lib/push.server");
    await removerInscricao(context.userId, data.endpoint);
    return { ok: true };
  });

/** Manda uma notificação de teste só para este aparelho. */
export const testPush = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .validator((input: { endpoint: string }) => z.object({ endpoint: z.string().max(2000) }).parse(input))
  .handler(async ({ data, context }) => {
    const { enviarParaAparelho } = await import("@/lib/push.server");
    const r = await enviarParaAparelho(context.userId, data.endpoint, {
      title: "🔔 Notificações ligadas",
      body: "É assim que você vai saber quando chegar material novo no Casa dos Brutos.",
      url: "/dashboard",
      tag: "teste",
    });
    return { entregue: r.enviados > 0 };
  });
