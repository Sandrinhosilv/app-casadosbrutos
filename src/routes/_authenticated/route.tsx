import {
  createFileRoute,
  Outlet,
  redirect,
  useLocation,
} from "@tanstack/react-router";

import { supabase } from "@/integrations/supabase/client";
import {
  AppSidebar,
  MobileTopbar,
} from "@/components/app-sidebar";
import { OfferPopup } from "@/components/offers/OfferPopup";
import { AvisoAppENotificacoes } from "@/components/AppPWA";

export const Route = createFileRoute("/_authenticated")({
  ssr: false,

  beforeLoad: async () => {
    const { data, error } = await supabase.auth.getUser();

    if (error || !data.user) {
      throw redirect({
        to: "/auth",
      });
    }

    const { data: roleData } = await supabase
      .from("user_roles")
      .select("role")
      .eq("user_id", data.user.id)
      .eq("role", "admin")
      .maybeSingle();

    /*
     * Verificar se a assinatura está ativa.
     * Se foi cancelada/reembolsada, bloqueia acesso.
     */
    const { data: subscriptionData } = await supabase
      .from("subscriptions")
      .select("status")
      .eq("user_id", data.user.id)
      .maybeSingle();

    if (
      (subscriptionData?.status === "cancelled" ||
        subscriptionData?.status === "expired") &&
      !roleData
    ) {
      throw redirect({
        to: "/planos",
      });
    }

    return {
      user: data.user,
    };
  },

  component: AuthenticatedLayout,
});

function AuthenticatedLayout() {
  const { pathname } = useLocation();

  const isAdminRoute =
    pathname === "/admin" ||
    pathname === "/admin/" ||
    pathname.startsWith("/admin/");

  /*
   * As rotas administrativas possuem seu próprio layout,
   * menu lateral e cabeçalho.
   */
  if (isAdminRoute) {
    return <Outlet />;
  }

  return (
    <div className="flex min-h-screen w-full bg-background text-foreground">
      <div className="hidden md:block">
        <AppSidebar />
      </div>

      <div className="flex min-h-screen min-w-0 flex-1 flex-col">
        <MobileTopbar />

        <main className="min-w-0 flex-1">
          <AvisoAppENotificacoes />
          <Outlet />
        </main>
      </div>

      <OfferPopup />
    </div>
  );
}