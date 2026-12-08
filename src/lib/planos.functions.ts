import { createServerFn } from "@tanstack/react-start";
import { requireSupabaseAuth } from "@/integrations/supabase/auth-middleware";

/** Plano do usuário logado e as montadoras que ele abre (null = todas). */
export const getMyPlan = createServerFn({ method: "GET" })
  .middleware([requireSupabaseAuth])
  .handler(async ({ context }) => {
    const { planoDoUsuario } = await import("@/lib/planos.server");
    return planoDoUsuario(context.userId);
  });

/** Tela de upgrade: plano atual, preço e link do checkout do Premium (Coyote Pay, com o e-mail do cliente). */
export const getUpgradeInfo = createServerFn({ method: "GET" })
  .middleware([requireSupabaseAuth])
  .handler(async ({ context }) => {
    const { planoDoUsuario } = await import("@/lib/planos.server");
    const { supabaseAdmin } = await import("@/integrations/supabase/client.server");
    // pagou um Pix e fechou o app? confere antes de mostrar o plano
    const { conferirPendentes } = await import("@/lib/upgrade.server");
    await conferirPendentes(context.userId).catch(() => {});
    const sb = supabaseAdmin as any;
    const [plano, premium, perfil] = await Promise.all([
      planoDoUsuario(context.userId),
      sb.from("plans").select("name,price,checkout_url").eq("slug", "premium").maybeSingle(),
      sb.from("profiles").select("email,full_name").eq("id", context.userId).maybeSingle(),
    ]);
    let checkout: string | null = premium.data?.checkout_url ?? null;
    if (checkout) {
      // o checkout já abre com o e-mail da conta: é por ele que o pagamento libera o Premium
      const u = new URL(checkout);
      if (perfil.data?.email) u.searchParams.set("email", perfil.data.email);
      if (perfil.data?.full_name) u.searchParams.set("name", perfil.data.full_name);
      checkout = u.toString();
    }
    return {
      plano,
      premium: premium.data ? { nome: premium.data.name as string, preco: Number(premium.data.price) } : null,
      checkout,
      email: (perfil.data?.email as string | undefined) ?? null,
    };
  });
