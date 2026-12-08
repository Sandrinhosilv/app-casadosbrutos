// Recebe os avisos do próprio Supabase (gatilhos no banco, via pg_net) e manda as notificações push.
// Assim o aviso sai por qualquer caminho: tela do app, webhook de pagamento ou painel do Supabase.
// Segredo: o banco manda o cabeçalho x-push-secret com o valor guardado em app_settings (push_webhook_secret).
import { createFileRoute } from "@tanstack/react-router";
import { timingSafeEqual } from "node:crypto";

type Evento = { table?: string; type?: string; record?: Record<string, any> | null; old_record?: Record<string, any> | null };

const json = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status, headers: { "Content-Type": "application/json" } });

async function admin() {
  const { supabaseAdmin } = await import("@/integrations/supabase/client.server");
  return supabaseAdmin as any;
}

let segredoCache: { valor: string; ate: number } | null = null;
async function segredoValido(recebido: string | null) {
  if (!recebido) return false;
  if (!segredoCache || segredoCache.ate < Date.now()) {
    const sb = await admin();
    const { data } = await sb.from("app_settings").select("value").eq("key", "push_webhook_secret").maybeSingle();
    segredoCache = { valor: data?.value ?? "", ate: Date.now() + 60_000 };
  }
  const a = Buffer.from(segredoCache.valor);
  const b = Buffer.from(recebido);
  return a.length > 0 && a.length === b.length && timingSafeEqual(a, b);
}

async function nomeDoUsuario(userId: string) {
  const sb = await admin();
  const { data } = await sb.from("profiles").select("full_name,email").eq("id", userId).maybeSingle();
  return data?.full_name || data?.email || "Usuário";
}

// contas criadas pela importação de planilha: um aviso só no fim, não um por pessoa
async function veioDaPlanilha(userId: string | undefined) {
  if (!userId) return false;
  const sb = await admin();
  const { data } = await sb.auth.admin.getUserById(userId).catch(() => ({ data: null }));
  return data?.user?.user_metadata?.source === "planilha";
}

// 🔧 Oferta GestionMech: 5 min depois de ativar as notificações (uma vez por pessoa).
// Ao tocar, o app abre a mini VSL (/dashboard?oferta=gestionmech).
const MINUTOS_ESPERA = 5;
async function enviarOfertaGestionMech(
  enviarParaUsuarios: (ids: string[], msg: { title: string; body?: string; url?: string; tag?: string }) => Promise<unknown>,
) {
  const sb = await admin();
  const { data: cfg } = await sb.from("app_settings").select("value").eq("key", "oferta_gm_push").maybeSingle();
  if (cfg?.value === "desligada") return;
  const agora = Date.now();
  const { data: inscricoes } = await sb
    .from("push_subscriptions")
    .select("user_id")
    .lte("created_at", new Date(agora - MINUTOS_ESPERA * 60_000).toISOString())
    .gte("created_at", new Date(agora - 24 * 3600_000).toISOString())
    .limit(500);
  const ids = [...new Set((inscricoes ?? []).map((i: { user_id: string }) => i.user_id))];
  if (!ids.length) return;
  // marca antes de enviar: só quem foi marcado agora recebe (evita aviso duplicado)
  const { data: marcados } = await sb
    .from("push_ofertas_enviadas")
    .upsert(ids.map((user_id) => ({ user_id, oferta: "gestionmech" })), { onConflict: "user_id,oferta", ignoreDuplicates: true })
    .select("user_id");
  const novos = (marcados ?? []).map((m: { user_id: string }) => m.user_id);
  if (!novos.length) return;
  await enviarParaUsuarios(novos, {
    title: "🎁 Presente para você: GestionMech grátis por 3 dias",
    body: "Veja em 1 minuto como organizar sua oficina pelo celular. Toque para assistir.",
    url: "/dashboard?oferta=gestionmech",
    tag: "oferta-gestionmech",
  });
}

async function slugDoPlano(planId: string | null | undefined) {
  if (!planId) return null;
  const sb = await admin();
  const { data } = await sb.from("plans").select("slug,name").eq("id", planId).maybeSingle();
  return data ?? null;
}

export const Route = createFileRoute("/api/public/push-eventos")({
  server: {
    handlers: {
      POST: async ({ request }) => {
        if (!(await segredoValido(request.headers.get("x-push-secret")))) return json({ ok: false }, 401);
        const ev = (await request.json().catch(() => ({}))) as Evento;
        const r = ev.record ?? {};
        const { enviarParaAdmins, enviarParaUsuarios } = await import("@/lib/push.server");

        try {
          // ⏰ relógio do banco (pg_cron, a cada minuto): avisos agendados
          if (ev.table === "agendados") {
            await enviarOfertaGestionMech(enviarParaUsuarios);
            return json({ ok: true });
          }

          // 📩 usuário pediu material -> você (administrador)
          if (ev.table === "material_requests" && ev.type === "INSERT") {
            const quem = r.user_id ? await nomeDoUsuario(r.user_id) : "Usuário";
            await enviarParaAdmins({
              title: "📩 Nova solicitação de material",
              body: `${quem}: ${[r.brand, r.model, r.year, r.material_type].filter(Boolean).join(" · ")}`,
              url: "/admin/solicitacoes",
              tag: `solicitacao-${r.id}`,
            });
          }

          // ✅ solicitação concluída -> quem pediu
          if (ev.table === "material_requests" && ev.type === "UPDATE" && r.status === "completed" && ev.old_record?.status !== "completed" && r.user_id) {
            await enviarParaUsuarios([r.user_id], {
              title: "✅ O material que você pediu chegou",
              body: [r.brand, r.model, r.year].filter(Boolean).join(" · "),
              url: "/minhas-solicitacoes",
              tag: `solicitacao-${r.id}`,
            });
          }

          // 🆕 usuário novo -> você
          if (ev.table === "profiles" && ev.type === "INSERT" && !(await veioDaPlanilha(r.id))) {
            await enviarParaAdmins({
              title: "🆕 Novo usuário no Casa dos Brutos",
              body: [r.full_name, r.email].filter(Boolean).join(" · ") || "Cadastro novo",
              url: "/admin/usuarios",
              tag: `usuario-${r.id}`,
            });
          }

          // ⬆️ mudou para o Premium (upgrade) -> você e o próprio usuário
          if (ev.table === "subscriptions" && (ev.type === "UPDATE" || ev.type === "INSERT") && r.plan_id !== ev.old_record?.plan_id) {
            const [novo, antigo] = await Promise.all([slugDoPlano(r.plan_id), slugDoPlano(ev.old_record?.plan_id)]);
            if (novo?.slug === "premium" && antigo?.slug === "basico") {
              const quem = await nomeDoUsuario(r.user_id);
              await enviarParaAdmins({ title: "⬆️ Upgrade para o Premium", body: quem, url: "/admin/usuarios", tag: `upgrade-${r.user_id}` });
              await enviarParaUsuarios([r.user_id], {
                title: "🎉 Você agora é Premium",
                body: "Todas as montadoras liberadas. Bom trabalho!",
                url: "/marcas",
                tag: "upgrade",
              });
            }
          }
        } catch (e) {
          console.error("[push-eventos]", e);
        }
        return json({ ok: true });
      },
    },
  },
});
