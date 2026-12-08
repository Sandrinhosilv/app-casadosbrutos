// Upgrade para o Premium, pago dentro do app: Pix (QR Code na tela) ou cartão.
// A cobrança é criada na Coyote Pay pelo servidor (Pix pela Efí, cartão pela Asaas) e o Premium
// é liberado sozinho quando o pagamento é aprovado (a tela confere e o webhook também).
import { useCallback, useEffect, useRef, useState } from "react";
import { createFileRoute, Link } from "@tanstack/react-router";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { useServerFn } from "@tanstack/react-start";
import { Check, Copy, CreditCard, Crown, Loader2, QrCode, ShieldCheck } from "lucide-react";
import { toast } from "sonner";
import { comLogin } from "@/lib/com-login";
import { getUpgradeInfo } from "@/lib/planos.functions";
import { conferirUpgradeFn, criarUpgradeCartao, criarUpgradePix } from "@/lib/upgrade.functions";
import { trackMetaEvent } from "@/components/PixelTracker";

export const Route = createFileRoute("/_authenticated/assinatura")({
  head: () => ({ meta: [{ title: "Upgrade Premium — Casa dos Brutos" }] }),
  component: Upgrade,
});

const moeda = (v: number) => v.toLocaleString("pt-BR", { style: "currency", currency: "BRL" });
const UFS = "AC AL AP AM BA CE DF ES GO MA MT MS MG PA PB PR PE PI RJ RN RS RO RR SC SP SE TO".split(" ");
const BENEFICIOS = [
  "Manuais de todas as montadoras da biblioteca",
  "Diagramas elétricos, torques, injeção e boletins técnicos",
  "Material novo toda vez que chegar, com aviso no celular",
  "Pedidos de material com prioridade",
];
const campo = "h-11 w-full rounded-xl border border-border bg-background px-3 text-base outline-none focus:border-primary sm:text-sm";

type Pix = { id: string; valor: number; pix: { copiaECola: string; qrCode: string | null; expiraEm: string | null } | null };

function Upgrade() {
  const qc = useQueryClient();
  const buscar = useServerFn(getUpgradeInfo);
  const { data, isLoading } = useQuery({ queryKey: ["upgrade-info"], queryFn: () => comLogin(() => buscar()), retry: 4, retryDelay: (n) => 800 * (n + 1) });
  const [metodo, setMetodo] = useState<"pix" | "cartao">("pix");
  const [aprovado, setAprovado] = useState(false);
  const aoAprovar = useCallback(() => {
    setAprovado(true);
    void qc.invalidateQueries({ queryKey: ["my-plan"] });
    void qc.invalidateQueries({ queryKey: ["upgrade-info"] });
    toast.success("Pagamento aprovado! Você agora é Premium.");
  }, [qc]);

  if (isLoading || !data) {
    return (
      <div className="flex justify-center py-24">
        <Loader2 className="h-6 w-6 animate-spin text-muted-foreground" />
      </div>
    );
  }

  const premium = aprovado || !data.plano.marcasPermitidas;
  const preco = data.premium?.preco ?? 0;

  return (
    <div className="mx-auto w-full max-w-3xl px-4 py-8 sm:px-6 sm:py-10">
      <div className="inline-flex items-center gap-2 rounded-full border border-primary/20 bg-primary/10 px-3 py-1 text-xs font-medium text-primary">
        <Crown className="h-3.5 w-3.5" /> Casa dos Brutos Premium
      </div>
      <h1 className="mt-4 text-3xl font-semibold tracking-tight md:text-4xl">{premium ? "Você é Premium" : "Faça upgrade para o Premium"}</h1>
      <p className="mt-2 text-sm text-muted-foreground">
        {premium
          ? "Você tem acesso a todas as montadoras da biblioteca."
          : `Seu plano ${data.plano.nome} abre só parte das montadoras. Com o Premium você libera todas.`}
      </p>

      <div className="mt-8 rounded-3xl border border-border bg-card p-5 sm:p-7">
        <div className="flex flex-wrap items-end justify-between gap-3">
          <div>
            <p className="text-sm font-semibold">{data.premium?.nome ?? "Premium"}</p>
            <p className="text-xs text-muted-foreground">Acesso a todas as montadoras</p>
          </div>
          {!premium && <p className="text-3xl font-bold tabular-nums">{moeda(preco)}</p>}
        </div>
        <ul className="mt-6 space-y-3 text-sm">
          {BENEFICIOS.map((b) => (
            <li key={b} className="flex gap-3">
              <Check className="mt-0.5 h-4 w-4 shrink-0 text-primary" /> <span className="min-w-0">{b}</span>
            </li>
          ))}
        </ul>

        {premium ? (
          <Link to="/marcas" className="mt-7 flex h-12 w-full items-center justify-center rounded-2xl bg-primary text-sm font-semibold text-primary-foreground">
            Ver todas as montadoras
          </Link>
        ) : (
          <div className="mt-7">
            <div className="grid grid-cols-2 gap-2 rounded-2xl bg-muted p-1">
              {(["pix", "cartao"] as const).map((m) => (
                <button
                  key={m}
                  onClick={() => setMetodo(m)}
                  className={`flex h-10 items-center justify-center gap-2 rounded-xl text-sm font-semibold ${metodo === m ? "bg-card shadow-sm" : "text-muted-foreground"}`}
                >
                  {m === "pix" ? <QrCode className="h-4 w-4" /> : <CreditCard className="h-4 w-4" />} {m === "pix" ? "Pix" : "Cartão"}
                </button>
              ))}
            </div>
            <div className="mt-5">{metodo === "pix" ? <PagarPix preco={preco} aoAprovar={aoAprovar} /> : <PagarCartao preco={preco} aoAprovar={aoAprovar} />}</div>
            <p className="mt-4 flex items-start gap-2 text-xs text-muted-foreground">
              <ShieldCheck className="mt-0.5 h-3.5 w-3.5 shrink-0" />
              <span className="min-w-0">Pagamento seguro pela Coyote Pay. Assim que for aprovado, o Premium é liberado na sua conta e você recebe um aviso no celular.</span>
            </p>
          </div>
        )}
      </div>
    </div>
  );
}

/** Confere a cada 4 s se o pagamento foi aprovado. */
function useConferir(id: string | null, aoAprovar: () => void) {
  const conferir = useServerFn(conferirUpgradeFn);
  const feito = useRef(false);
  useEffect(() => {
    if (!id) return;
    feito.current = false;
    const t = setInterval(async () => {
      try {
        const r = await comLogin(() => conferir({ data: { id } }));
        if (r.status === "paid" && !feito.current) {
          feito.current = true;
          clearInterval(t);
          aoAprovar();
        }
        if (r.status === "expired" || r.status === "failed") clearInterval(t);
      } catch {
        /* tenta de novo no próximo ciclo */
      }
    }, 4000);
    return () => clearInterval(t);
  }, [id, conferir, aoAprovar]);
}

function PagarPix({ preco, aoAprovar }: { preco: number; aoAprovar: () => void }) {
  const gerar = useServerFn(criarUpgradePix);
  const [pix, setPix] = useState<Pix | null>(null);
  const [gerando, setGerando] = useState(false);
  useConferir(pix?.id ?? null, aoAprovar);

  if (!pix?.pix) {
    return (
      <button
        disabled={gerando}
        onClick={async () => {
          setGerando(true);
          try {
            void trackMetaEvent("InitiateCheckout", { content_name: "Upgrade Premium", content_type: "product", content_ids: ["premium"], value: preco, currency: "BRL" }).catch(() => {});
            setPix((await comLogin(() => gerar())) as Pix);
          } catch (e) {
            toast.error((e as Error).message);
          } finally {
            setGerando(false);
          }
        }}
        className="flex h-12 w-full items-center justify-center gap-2 rounded-2xl bg-primary text-sm font-semibold text-primary-foreground disabled:opacity-60"
      >
        {gerando ? <Loader2 className="h-4 w-4 animate-spin" /> : <QrCode className="h-4 w-4" />} Gerar Pix de {moeda(preco)}
      </button>
    );
  }

  return (
    <div className="space-y-4">
      {pix.pix.qrCode && (
        <div className="mx-auto w-full max-w-[240px] rounded-2xl bg-white p-3">
          <img src={pix.pix.qrCode} alt="QR Code Pix" className="h-auto w-full" />
        </div>
      )}
      <ol className="list-decimal space-y-1 pl-5 text-sm text-muted-foreground">
        <li>No app do seu banco, escolha <b>Pix › Pagar com QR Code</b> ou <b>Copia e Cola</b>.</li>
        <li>Confira o valor de <b>{moeda(pix.valor)}</b> e confirme.</li>
        <li>Esta tela libera o Premium sozinha quando o pagamento cair.</li>
      </ol>
      <div className="break-all rounded-xl bg-muted p-3 font-mono text-xs">{pix.pix.copiaECola}</div>
      <button
        onClick={() => {
          void navigator.clipboard.writeText(pix.pix!.copiaECola);
          toast.success("Código Pix copiado.");
        }}
        className="flex h-12 w-full items-center justify-center gap-2 rounded-2xl bg-primary text-sm font-semibold text-primary-foreground"
      >
        <Copy className="h-4 w-4" /> Copiar código Pix
      </button>
      <p className="flex items-center justify-center gap-2 text-xs text-muted-foreground">
        <Loader2 className="h-3.5 w-3.5 animate-spin" /> Aguardando o pagamento…
      </p>
    </div>
  );
}

const soNum = (v: string, max: number) => v.replace(/\D/g, "").slice(0, max);

function PagarCartao({ preco, aoAprovar }: { preco: number; aoAprovar: () => void }) {
  const pagar = useServerFn(criarUpgradeCartao);
  const [f, setF] = useState({ numero: "", nome: "", validade: "", cvv: "", cpf: "", telefone: "", nascimento: "", cep: "", rua: "", numeroCasa: "", bairro: "", cidade: "", uf: "", complemento: "" });
  const [enviando, setEnviando] = useState(false);
  const [emAnalise, setEmAnalise] = useState<string | null>(null);
  useConferir(emAnalise, aoAprovar);
  const muda = (k: keyof typeof f) => (e: React.ChangeEvent<HTMLInputElement | HTMLSelectElement>) => setF((x) => ({ ...x, [k]: e.target.value }));

  async function buscarCep(cep: string) {
    if (cep.length !== 8) return;
    try {
      const d = await (await fetch(`https://viacep.com.br/ws/${cep}/json/`)).json();
      if (!d.erro) setF((x) => ({ ...x, rua: d.logradouro || x.rua, bairro: d.bairro || x.bairro, cidade: d.localidade || x.cidade, uf: d.uf || x.uf }));
    } catch {
      /* preenche à mão */
    }
  }

  async function enviar(e: React.FormEvent) {
    e.preventDefault();
    const [mes, ano] = f.validade.split("/");
    setEnviando(true);
    try {
      void trackMetaEvent("AddPaymentInfo", { content_name: "Upgrade Premium", value: preco, currency: "BRL" }).catch(() => {});
      const r = await comLogin(() =>
        pagar({
          data: {
            cpf: f.cpf,
            telefone: f.telefone,
            nascimento: f.nascimento,
            cartao: { numero: f.numero, nome: f.nome, mes: mes ?? "", ano: ano ?? "", cvv: f.cvv },
            endereco: { cep: f.cep, rua: f.rua, numero: f.numeroCasa, bairro: f.bairro, cidade: f.cidade, uf: f.uf, complemento: f.complemento || undefined },
          },
        }),
      );
      if (r.status === "paid") aoAprovar();
      else setEmAnalise(r.id);
    } catch (err) {
      const msg = String((err as Error).message);
      // erro de validação do formulário vem como lista: mostra só a 1ª mensagem
      toast.error(msg.includes("[") ? (JSON.parse(msg.slice(msg.indexOf("[")))?.[0]?.message ?? msg) : msg);
    } finally {
      setEnviando(false);
    }
  }

  if (emAnalise) {
    return (
      <p className="flex items-center justify-center gap-2 py-6 text-sm text-muted-foreground">
        <Loader2 className="h-4 w-4 animate-spin" /> Cartão em análise pela operadora. Esta tela atualiza sozinha.
      </p>
    );
  }

  return (
    <form onSubmit={enviar} className="grid grid-cols-6 gap-3 text-sm">
      <input className={`${campo} col-span-6`} placeholder="Número do cartão" inputMode="numeric" autoComplete="cc-number" required value={f.numero} onChange={(e) => setF({ ...f, numero: soNum(e.target.value, 19).replace(/(\d{4})(?=\d)/g, "$1 ") })} />
      <input className={`${campo} col-span-6`} placeholder="Nome impresso no cartão" autoComplete="cc-name" required value={f.nome} onChange={(e) => setF({ ...f, nome: e.target.value.toUpperCase() })} />
      <input
        className={`${campo} col-span-3`}
        placeholder="Validade MM/AA"
        inputMode="numeric"
        autoComplete="cc-exp"
        required
        value={f.validade}
        onChange={(e) => {
          let d = soNum(e.target.value, 4);
          if (d.length === 1 && Number(d) > 1) d = "0" + d;
          setF({ ...f, validade: d.length > 2 ? `${d.slice(0, 2)}/${d.slice(2)}` : d });
        }}
      />
      <input className={`${campo} col-span-3`} placeholder="CVV" inputMode="numeric" autoComplete="cc-csc" required value={f.cvv} onChange={(e) => setF({ ...f, cvv: soNum(e.target.value, 4) })} />

      <p className="col-span-6 mt-2 text-xs font-semibold text-muted-foreground">Dados do titular do cartão</p>
      <input className={`${campo} col-span-6 sm:col-span-3`} placeholder="CPF" inputMode="numeric" required value={f.cpf} onChange={(e) => setF({ ...f, cpf: soNum(e.target.value, 11) })} />
      <input className={`${campo} col-span-6 sm:col-span-3`} placeholder="Celular com DDD" inputMode="tel" required value={f.telefone} onChange={(e) => setF({ ...f, telefone: soNum(e.target.value, 11) })} />
      <label className="col-span-6 text-xs text-muted-foreground">
        Data de nascimento
        <input type="date" className={`${campo} mt-1`} required value={f.nascimento} onChange={muda("nascimento")} />
      </label>
      <input
        className={`${campo} col-span-3 sm:col-span-2`}
        placeholder="CEP"
        inputMode="numeric"
        required
        value={f.cep}
        onChange={(e) => {
          const cep = soNum(e.target.value, 8);
          setF({ ...f, cep });
          void buscarCep(cep);
        }}
      />
      <input className={`${campo} col-span-3 sm:col-span-1`} placeholder="Nº" required value={f.numeroCasa} onChange={muda("numeroCasa")} />
      <input className={`${campo} col-span-6 sm:col-span-3`} placeholder="Rua" required value={f.rua} onChange={muda("rua")} />
      <input className={`${campo} col-span-6 sm:col-span-3`} placeholder="Bairro" required value={f.bairro} onChange={muda("bairro")} />
      <input className={`${campo} col-span-4 sm:col-span-2`} placeholder="Cidade" required value={f.cidade} onChange={muda("cidade")} />
      <select className={`${campo} col-span-2 sm:col-span-1`} required value={f.uf} onChange={muda("uf")}>
        <option value="">UF</option>
        {UFS.map((u) => (
          <option key={u}>{u}</option>
        ))}
      </select>
      <input className={`${campo} col-span-6`} placeholder="Complemento (opcional)" value={f.complemento} onChange={muda("complemento")} />

      <button disabled={enviando} className="col-span-6 mt-2 flex h-12 items-center justify-center gap-2 rounded-2xl bg-primary text-sm font-semibold text-primary-foreground disabled:opacity-60">
        {enviando ? <Loader2 className="h-4 w-4 animate-spin" /> : <CreditCard className="h-4 w-4" />} Pagar {moeda(preco)}
      </button>
    </form>
  );
}
