// App instalável (PWA) e notificações push no navegador.
import { comLogin } from "@/lib/com-login";
import { useCallback, useEffect, useState } from "react";
import { useServerFn } from "@tanstack/react-start";
import { Bell, BellOff, Download, X } from "lucide-react";
import { toast } from "sonner";
import { Dialog, DialogContent, DialogDescription, DialogTitle } from "@/components/ui/dialog";
import { getPushPublicKey, subscribePush, testPush, unsubscribePush } from "@/lib/push.functions";

type EstadoPush = "ligado" | "desligado" | "bloqueado" | "sem-suporte";
type EventoInstalar = Event & { prompt: () => Promise<void>; userChoice: Promise<{ outcome: string }> };

const suportaPush = () => typeof window !== "undefined" && "serviceWorker" in navigator && "PushManager" in window && "Notification" in window;
const instalado = () =>
  typeof window !== "undefined" &&
  (matchMedia("(display-mode: standalone)").matches || (navigator as { standalone?: boolean }).standalone === true);
const ehIOS = () =>
  typeof navigator !== "undefined" && (/iPhone|iPad|iPod/.test(navigator.userAgent) || (navigator.platform === "MacIntel" && navigator.maxTouchPoints > 1));

// o navegador avisa que dá para instalar: guardamos para o nosso botão
let eventoInstalar: EventoInstalar | null = null;
const ouvintes = new Set<() => void>();
if (typeof window !== "undefined") {
  window.addEventListener("beforeinstallprompt", (e) => {
    e.preventDefault();
    eventoInstalar = e as EventoInstalar;
    ouvintes.forEach((f) => f());
  });
  window.addEventListener("appinstalled", () => {
    eventoInstalar = null;
    ouvintes.forEach((f) => f());
  });
}

async function estadoPush(): Promise<EstadoPush> {
  if (!suportaPush()) return "sem-suporte";
  if (Notification.permission === "denied") return "bloqueado";
  const reg = await navigator.serviceWorker.getRegistration();
  return (await reg?.pushManager.getSubscription()) ? "ligado" : "desligado";
}

async function endpointAtual() {
  if (!suportaPush()) return null;
  const reg = await navigator.serviceWorker.getRegistration();
  return (await reg?.pushManager.getSubscription())?.endpoint ?? null;
}

const comoDesbloquear = () =>
  ehIOS()
    ? "Ajustes do iPhone › Notificações › Casa dos Brutos › Permitir notificações."
    : "Toque no cadeado ao lado do endereço (ou segure o ícone do app › Informações do app) › Notificações › Permitir.";

/** Registra o service worker (app instalável + notificações). Vai no layout raiz. */
export function RegistrarSW() {
  useEffect(() => {
    if ("serviceWorker" in navigator) navigator.serviceWorker.register("/sw.js").catch(() => {});
  }, []);
  return null;
}

/** Ligar/desligar as notificações neste aparelho. */
function usePush() {
  const pegarChave = useServerFn(getPushPublicKey);
  const inscrever = useServerFn(subscribePush);
  const cancelar = useServerFn(unsubscribePush);
  const [estado, setEstado] = useState<EstadoPush | null>(null);
  const atualizar = useCallback(async () => setEstado(await estadoPush()), []);
  useEffect(() => {
    void (async () => {
      const e = await estadoPush();
      setEstado(e);
      // Já ligado neste aparelho: reenvia a inscrição ao servidor (uma vez por abertura). Assim o aparelho
      // volta a receber se a inscrição foi apagada lá (ex.: conta recriada) ou se outra conta entrou nele.
      if (e !== "ligado" || sessionStorage.getItem("ms_push_sincronizado")) return;
      sessionStorage.setItem("ms_push_sincronizado", "1");
      const sub = await (await navigator.serviceWorker.getRegistration())?.pushManager.getSubscription();
      const j = sub?.toJSON() as { endpoint?: string; keys?: { p256dh: string; auth: string } } | undefined;
      if (j?.endpoint && j.keys) await comLogin(() => inscrever({ data: { endpoint: j.endpoint!, keys: j.keys! } })).catch(() => {});
    })();
  }, [inscrever]);

  const ligar = useCallback(async () => {
    if (!suportaPush())
      throw new Error(ehIOS() ? "No iPhone, primeiro adicione o app à Tela de Início (Compartilhar › Adicionar à Tela de Início) e abra pelo ícone." : "Este navegador não aceita notificações. Use o Chrome ou o Safari.");
    const perm = await Notification.requestPermission();
    if (perm !== "granted") {
      await atualizar();
      throw new Error("Permita as notificações quando o navegador perguntar.");
    }
    const reg = (await navigator.serviceWorker.getRegistration()) ?? (await navigator.serviceWorker.register("/sw.js"));
    await navigator.serviceWorker.ready;
    const { publicKey } = await comLogin(() => pegarChave());
    const chave = Uint8Array.from(atob(publicKey.replace(/-/g, "+").replace(/_/g, "/")), (c) => c.charCodeAt(0));
    let sub = await reg.pushManager.getSubscription();
    if (!sub) sub = await reg.pushManager.subscribe({ userVisibleOnly: true, applicationServerKey: chave });
    const j = sub.toJSON() as { endpoint: string; keys: { p256dh: string; auth: string } };
    await comLogin(() => inscrever({ data: { endpoint: j.endpoint, keys: j.keys } }));
    await atualizar();
  }, [atualizar, inscrever, pegarChave]);

  const desligar = useCallback(async () => {
    const reg = await navigator.serviceWorker.getRegistration();
    const sub = await reg?.pushManager.getSubscription();
    if (sub) {
      await comLogin(() => cancelar({ data: { endpoint: sub.endpoint } })).catch(() => {});
      await sub.unsubscribe().catch(() => {});
    }
    await atualizar();
  }, [atualizar, cancelar]);

  return { estado, ligar, desligar };
}

// "Agora não" separado para instalar e para notificações: fechar o aviso de instalar
// no navegador não pode esconder o pedido de notificações depois que o app for instalado.
const ADIAR_INSTALAR = "ms_aviso_app_depois";
const ADIAR_PUSH = "ms_aviso_push_depois";
const PEDIU_NESTA_ABERTURA = "ms_pediu_push";

const adiadoAte = (chave: string) => Date.now() < Number(localStorage.getItem(chave) || 0);

/**
 * Faixa no topo das telas: oferece instalar o app e ativar as notificações.
 * No app instalado, se as notificações estiverem desligadas, também pede logo ao entrar (janela com botão).
 */
export function AvisoAppENotificacoes({ admin = false }: { admin?: boolean }) {
  const { estado, ligar } = usePush();
  const [podeInstalar, setPodeInstalar] = useState(false);
  const [adiadoInstalar, setAdiadoInstalar] = useState(true);
  const [adiadoPush, setAdiadoPush] = useState(true);
  const [ocupado, setOcupado] = useState(false);
  const [ajudaIOS, setAjudaIOS] = useState(false);
  const [janela, setJanela] = useState(false);
  const [appInstalado, setAppInstalado] = useState(false);

  useEffect(() => {
    setAppInstalado(instalado());
    setAdiadoInstalar(adiadoAte(ADIAR_INSTALAR));
    setAdiadoPush(adiadoAte(ADIAR_PUSH));
    const f = () => setPodeInstalar(!!eventoInstalar && !instalado());
    f();
    ouvintes.add(f);
    return () => void ouvintes.delete(f);
  }, []);

  // app instalado e notificações desligadas: pede ao entrar (uma vez a cada abertura do app)
  useEffect(() => {
    if (!appInstalado || estado !== "desligado") return;
    if (sessionStorage.getItem(PEDIU_NESTA_ABERTURA)) return;
    const t = setTimeout(() => {
      sessionStorage.setItem(PEDIU_NESTA_ABERTURA, "1");
      setJanela(true);
    }, 1200);
    return () => clearTimeout(t);
  }, [appInstalado, estado]);

  async function ativar() {
    setOcupado(true);
    try {
      await ligar();
      toast.success("Notificações ativadas neste aparelho.");
      setJanela(false);
    } catch (e) {
      toast.error((e as Error).message);
    } finally {
      setOcupado(false);
    }
  }

  if (!estado) return null;
  const iosSemApp = ehIOS() && !appInstalado;
  const mostrarInstalar = !adiadoInstalar && (podeInstalar || iosSemApp);
  // no app instalado a faixa também aparece quando a permissão foi bloqueada (com o caminho para liberar)
  const mostrarPush = !adiadoPush && !iosSemApp && (estado === "desligado" || (appInstalado && estado === "bloqueado"));

  const texto = admin
    ? "Receba no celular cada solicitação de material, na hora."
    : "Saiba na hora quando chegar material novo e quando o que você pediu ficar pronto.";

  return (
    <>
      {(mostrarInstalar || mostrarPush) && (
        <div className="mx-auto mt-4 w-full max-w-6xl px-4 md:px-6">
          <div className="flex flex-wrap items-center gap-3 rounded-2xl border border-border bg-card p-4 text-sm">
            <img src="/icon-192.png" alt="" className="h-10 w-10 shrink-0 rounded-full" />
            <div className="min-w-0 flex-1">
              <p className="font-semibold">
                {mostrarInstalar ? "Instale o app Casa dos Brutos" : estado === "bloqueado" ? "Notificações bloqueadas" : "Ative as notificações"}
              </p>
              <p className="text-xs text-muted-foreground">
                {!mostrarInstalar && estado === "bloqueado" ? `Para receber os avisos, libere: ${comoDesbloquear()}` : texto}
              </p>
              {ajudaIOS && (
                <p className="mt-2 text-xs">
                  No Safari, toque em <b>Compartilhar</b> (o quadrado com a seta) › <b>Adicionar à Tela de Início</b> › <b>Adicionar</b>. Depois abra pelo ícone novo e ative as notificações.
                </p>
              )}
            </div>
            {mostrarInstalar && (
              <button
                className="inline-flex items-center gap-1.5 rounded-xl bg-primary px-3 py-2 text-xs font-semibold text-primary-foreground"
                onClick={async () => {
                  if (iosSemApp && !eventoInstalar) return setAjudaIOS(true);
                  if (!eventoInstalar) return;
                  await eventoInstalar.prompt();
                  eventoInstalar = null;
                  setPodeInstalar(false);
                }}
              >
                <Download className="h-3.5 w-3.5" /> Instalar
              </button>
            )}
            {mostrarPush && estado === "desligado" && (
              <button
                disabled={ocupado}
                className={`inline-flex items-center gap-1.5 rounded-xl px-3 py-2 text-xs font-semibold disabled:opacity-60 ${
                  mostrarInstalar ? "border border-border" : "bg-primary text-primary-foreground"
                }`}
                onClick={ativar}
              >
                <Bell className="h-3.5 w-3.5" /> {ocupado ? "Ativando…" : "Ativar notificações"}
              </button>
            )}
            <button
              aria-label="Agora não"
              className="p-1 text-muted-foreground hover:text-foreground"
              onClick={() => {
                if (mostrarInstalar) {
                  localStorage.setItem(ADIAR_INSTALAR, String(Date.now() + 7 * 864e5));
                  setAdiadoInstalar(true);
                } else {
                  // no app instalado volta a lembrar no dia seguinte
                  localStorage.setItem(ADIAR_PUSH, String(Date.now() + (appInstalado ? 1 : 7) * 864e5));
                  setAdiadoPush(true);
                }
              }}
            >
              <X className="h-4 w-4" />
            </button>
          </div>
        </div>
      )}

      <Dialog open={janela} onOpenChange={(v) => !ocupado && setJanela(v)}>
        <DialogContent className="w-[calc(100vw-2rem)] max-w-sm text-center">
          <img src="/icon-192.png" alt="" className="mx-auto h-16 w-16 rounded-2xl" />
          <DialogTitle className="text-lg">Ative as notificações</DialogTitle>
          <DialogDescription>{texto}</DialogDescription>
          <button
            type="button"
            disabled={ocupado}
            onClick={ativar}
            className="mt-1 inline-flex w-full items-center justify-center gap-2 rounded-xl bg-primary px-4 py-3 text-sm font-semibold text-primary-foreground disabled:opacity-60"
          >
            <Bell className="h-4 w-4" /> {ocupado ? "Ativando…" : "Ativar notificações"}
          </button>
          <button type="button" disabled={ocupado} onClick={() => setJanela(false)} className="text-xs text-muted-foreground underline">
            Agora não
          </button>
        </DialogContent>
      </Dialog>
    </>
  );
}

/** Cartão "Notificações neste aparelho" (tela de Notificações): ativar, testar e desativar. */
export function CartaoNotificacoesAparelho() {
  const { estado, ligar, desligar } = usePush();
  const testar = useServerFn(testPush);
  const [ocupado, setOcupado] = useState(false);
  const acao = (f: () => Promise<void>) => async () => {
    setOcupado(true);
    try {
      await f();
    } catch (e) {
      toast.error((e as Error).message);
    } finally {
      setOcupado(false);
    }
  };
  if (!estado) return null;

  return (
    <div className="rounded-2xl border border-border bg-card p-4 text-sm">
      <div className="flex items-center gap-2 font-semibold">
        {estado === "ligado" ? <Bell className="h-4 w-4" /> : <BellOff className="h-4 w-4" />} Notificações neste aparelho
      </div>
      {estado === "ligado" && <p className="mt-1 text-xs text-muted-foreground">Ativadas. Os avisos chegam na hora, mesmo com o app fechado.</p>}
      {estado === "bloqueado" && <p className="mt-1 text-xs text-muted-foreground">Bloqueadas neste aparelho. Para liberar: {comoDesbloquear()}</p>}
      {estado === "sem-suporte" && (
        <p className="mt-1 text-xs text-muted-foreground">
          {ehIOS() ? "No iPhone, as notificações só funcionam no app instalado: Compartilhar › Adicionar à Tela de Início, e abra pelo ícone." : "Este navegador não aceita notificações. Use o Chrome ou o Safari."}
        </p>
      )}
      <div className="mt-3 flex flex-wrap gap-2">
        {estado === "desligado" && (
          <button disabled={ocupado} onClick={acao(async () => { await ligar(); toast.success("Notificações ativadas neste aparelho."); })} className="rounded-xl bg-primary px-3 py-2 text-xs font-semibold text-primary-foreground disabled:opacity-60">
            Ativar notificações
          </button>
        )}
        {estado === "ligado" && (
          <>
            <button
              disabled={ocupado}
              onClick={acao(async () => {
                const ep = await endpointAtual();
                if (!ep) return;
                const r = await comLogin(() => testar({ data: { endpoint: ep } }));
                if (r.entregue) toast.success("Enviada! Deve aparecer em instantes.");
                else toast.error("O serviço de notificações recusou. Desative e ative de novo.");
              })}
              className="rounded-xl border border-border px-3 py-2 text-xs font-semibold disabled:opacity-60"
            >
              Enviar notificação de teste
            </button>
            <button disabled={ocupado} onClick={acao(async () => { await desligar(); toast("Notificações desativadas neste aparelho."); })} className="px-2 py-2 text-xs text-muted-foreground underline">
              Desativar neste aparelho
            </button>
          </>
        )}
      </div>
    </div>
  );
}
