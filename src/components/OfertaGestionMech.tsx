// Oferta dentro do app: testar o GestionMech (sistema para oficinas) grátis por 3 dias.
// "Conhecer" abre a mini VSL (a mesma da página do GestionMech) com o botão de teste grátis abaixo.
// O GestionMech dá 72h de teste para quem chega com origem=app-casadosbrutos.
import { ExternalLink, Play, Wrench } from "lucide-react";
import { useEffect, useState } from "react";

import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogTitle,
} from "@/components/ui/dialog";

export const LINK_GESTIONMECH_3_DIAS = (() => {
  const u = new URL("https://gestionmech.coyotepay.app/cadastro");
  u.searchParams.set("origem", "app-casadosbrutos");
  u.searchParams.set("utm_source", "casa-dos-brutos");
  u.searchParams.set("utm_medium", "app");
  u.searchParams.set("utm_campaign", "teste-gratis-3-dias");
  return u.toString();
})();

// Vídeo 9x16 no Wistia (o mesmo da página /gestionmech da Casa dos Brutos)
const WISTIA_ID = "ymegdrxj05";
const VSL_SRC = `https://fast.wistia.net/embed/iframe/${WISTIA_ID}?autoPlay=true&muted=false&controlsVisibleOnLoad=false&playbar=false&playButton=false&smallPlayButton=false&volumeControl=false&fullscreenButton=false&settingsControl=false&playsinline=true`;

function BotaoTestar({ className = "" }: { className?: string }) {
  return (
    <a
      href={LINK_GESTIONMECH_3_DIAS}
      target="_blank"
      rel="noopener"
      className={`inline-flex items-center justify-center gap-2 rounded-xl bg-orange-500 px-4 py-3 text-sm font-semibold text-white transition hover:bg-orange-600 ${className}`}
    >
      Testar grátis por 3 dias
      <ExternalLink className="h-4 w-4" aria-hidden="true" />
    </a>
  );
}

export function OfertaGestionMech({ className = "" }: { className?: string }) {
  const [aberto, setAberto] = useState(false);

  // veio da notificação da oferta (/dashboard?oferta=gestionmech): abre o vídeo direto
  useEffect(() => {
    const url = new URL(window.location.href);
    if (url.searchParams.get("oferta") !== "gestionmech") return;
    setAberto(true);
    url.searchParams.delete("oferta");
    window.history.replaceState(window.history.state, "", url.pathname + url.search + url.hash);
  }, []);

  return (
    <>
      <div
        className={`flex min-w-0 flex-col gap-4 rounded-2xl border border-orange-500/30 bg-orange-500/10 p-5 sm:flex-row sm:items-center ${className}`}
      >
        <div className="grid h-12 w-12 shrink-0 place-items-center rounded-xl bg-orange-500 text-white">
          <Wrench className="h-6 w-6" aria-hidden="true" />
        </div>

        <div className="min-w-0 flex-1">
          <p className="text-xs font-semibold uppercase tracking-wider text-orange-600 dark:text-orange-400">
            Presente para quem é Casa dos Brutos
          </p>
          <p className="mt-1 text-base font-semibold">
            Teste o GestionMech grátis por 3 dias
          </p>
          <p className="mt-1 text-sm text-muted-foreground">
            Ordens de serviço, orçamentos, estoque e financeiro da sua oficina no celular. Sem cartão.
          </p>
        </div>

        <button
          type="button"
          onClick={() => setAberto(true)}
          className="inline-flex shrink-0 items-center justify-center gap-2 rounded-xl bg-orange-500 px-4 py-2.5 text-sm font-semibold text-white transition hover:bg-orange-600"
        >
          <Play className="h-4 w-4 fill-current" aria-hidden="true" />
          Conhecer
        </button>
      </div>

      <Dialog open={aberto} onOpenChange={setAberto}>
        <DialogContent className="w-[calc(100vw-1.5rem)] max-w-sm gap-3 p-4 sm:p-5">
          <DialogTitle className="pr-6 text-base">
            GestionMech: sua oficina no celular
          </DialogTitle>
          <DialogDescription className="sr-only">
            Vídeo de apresentação do GestionMech e botão para testar grátis por 3 dias.
          </DialogDescription>

          {/* largura limitada pela altura da tela, para o vídeo e o botão caberem juntos no celular */}
          <div className="mx-auto w-[min(100%,calc((100svh-220px)*0.5625))] min-w-[160px]">
            <div className="relative aspect-[9/16] overflow-hidden rounded-2xl bg-black">
              {aberto && (
                <iframe
                  src={VSL_SRC}
                  title="Vídeo GestionMech"
                  allow="autoplay; fullscreen"
                  className="absolute inset-0 h-full w-full"
                />
              )}
            </div>
          </div>

          <BotaoTestar className="w-full" />
          <p className="text-center text-xs text-muted-foreground">
            Sem cartão · pronto em 1 minuto
          </p>
        </DialogContent>
      </Dialog>
    </>
  );
}
