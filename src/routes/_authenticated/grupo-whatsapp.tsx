// Grupo do WhatsApp: o botão aparece para todos, mas o link só é liberado
// para o Premium e para quem comprou o order bump do grupo (reconhecido pelo ID do produto).
import { useEffect, useState } from "react";
import { createFileRoute, Link } from "@tanstack/react-router";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { useServerFn } from "@tanstack/react-start";
import { Check, Crown, ExternalLink, Loader2, Lock, MessageCircle, Settings, UserMinus, Users } from "lucide-react";
import { toast } from "sonner";

import { comLogin } from "@/lib/com-login";
import { adminMarcarRemovidoDoGrupo, adminSalvarGrupoWhatsapp, getGrupoWhatsapp } from "@/lib/grupo-whatsapp.functions";

export const Route = createFileRoute("/_authenticated/grupo-whatsapp")({
  head: () => ({ meta: [{ title: "Grupo do WhatsApp — Casa dos Brutos" }] }),
  component: GrupoWhatsapp,
});

const campo = "h-11 w-full rounded-xl border border-border bg-background px-3 text-base outline-none focus:border-primary sm:text-sm";

function GrupoWhatsapp() {
  const buscar = useServerFn(getGrupoWhatsapp);
  const { data, isLoading } = useQuery({
    queryKey: ["grupo-whatsapp"],
    queryFn: () => comLogin(() => buscar()),
    retry: 4,
    retryDelay: (n) => 800 * (n + 1),
  });

  if (isLoading || !data) {
    return (
      <div className="flex justify-center py-24">
        <Loader2 className="h-6 w-6 animate-spin text-muted-foreground" />
      </div>
    );
  }

  return (
    <div className="mx-auto w-full max-w-3xl px-4 py-8 sm:px-6 sm:py-10">
      <div className="mb-2 grid h-12 w-12 place-items-center rounded-2xl bg-green-500/10 text-green-600 dark:text-green-400">
        <MessageCircle className="h-5 w-5" />
      </div>
      <h1 className="text-3xl font-semibold tracking-tight md:text-4xl">Grupo do WhatsApp</h1>
      <p className="mt-2 text-sm text-muted-foreground">
        Mais de 200 mecânicos trocando experiência, tirando dúvidas e se ajudando no dia a dia.
      </p>

      <div className="mt-8 rounded-3xl border border-border bg-card p-6">
        {data.liberado ? (
          data.link ? (
            <>
              <p className="flex items-center gap-2 text-sm font-medium">
                <Users className="h-4 w-4 text-green-600 dark:text-green-400" /> Seu acesso ao grupo está liberado
              </p>
              <a
                href={data.link}
                target="_blank"
                rel="noopener"
                className="mt-4 inline-flex w-full items-center justify-center gap-2 rounded-xl bg-green-600 px-4 py-3 text-sm font-semibold text-white transition hover:bg-green-700"
              >
                Entrar no grupo do WhatsApp
                <ExternalLink className="h-4 w-4" aria-hidden="true" />
              </a>
              <p className="mt-3 text-xs text-muted-foreground">
                O link abre o WhatsApp. Não compartilhe: ele é exclusivo para clientes.
              </p>
            </>
          ) : (
            <p className="text-sm text-muted-foreground">
              Seu acesso está liberado. O link do grupo será disponibilizado aqui em breve.
            </p>
          )
        ) : (
          <>
            <button
              type="button"
              disabled
              className="inline-flex w-full cursor-not-allowed items-center justify-center gap-2 rounded-xl bg-muted px-4 py-3 text-sm font-semibold text-muted-foreground"
            >
              <Lock className="h-4 w-4" aria-hidden="true" />
              Entrar no grupo do WhatsApp
            </button>
            <p className="mt-3 text-sm text-muted-foreground">
              O grupo é liberado para quem é <b className="text-foreground">Premium</b> ou comprou o acesso ao grupo junto com o Casa dos Brutos.
            </p>
            <Link
              to="/assinatura"
              className="mt-4 inline-flex w-full items-center justify-center gap-2 rounded-xl bg-primary px-4 py-3 text-sm font-semibold text-primary-foreground transition hover:opacity-90"
            >
              <Crown className="h-4 w-4" aria-hidden="true" />
              Fazer upgrade para o Premium
            </Link>
          </>
        )}
      </div>

      {data.config && <RemocoesPendentes itens={data.remocoes} />}
      {data.config && <ConfigAdmin link={data.config.link} ids={data.config.ids} />}
    </div>
  );
}

function ConfigAdmin(props: { link: string; ids: string }) {
  const qc = useQueryClient();
  const salvar = useServerFn(adminSalvarGrupoWhatsapp);
  const [link, setLink] = useState(props.link);
  const [ids, setIds] = useState(props.ids);
  const [salvando, setSalvando] = useState(false);
  useEffect(() => {
    setLink(props.link);
    setIds(props.ids);
  }, [props.link, props.ids]);

  async function enviar(e: React.FormEvent) {
    e.preventDefault();
    setSalvando(true);
    try {
      await comLogin(() => salvar({ data: { link, ids } }));
      toast.success("Configuração do grupo salva.");
      await qc.invalidateQueries({ queryKey: ["grupo-whatsapp"] });
    } catch (err) {
      toast.error(err instanceof Error ? err.message : "Não foi possível salvar.");
    } finally {
      setSalvando(false);
    }
  }

  return (
    <form onSubmit={enviar} className="mt-8 rounded-3xl border border-dashed border-border p-6">
      <p className="flex items-center gap-2 text-sm font-medium">
        <Settings className="h-4 w-4" /> Configuração (só administradores veem)
      </p>
      <label className="mt-4 block text-xs font-medium text-muted-foreground" htmlFor="gw-link">
        Link de convite do grupo
      </label>
      <input
        id="gw-link"
        className={`${campo} mt-1`}
        placeholder="https://chat.whatsapp.com/..."
        value={link}
        onChange={(e) => setLink(e.target.value)}
      />
      <label className="mt-4 block text-xs font-medium text-muted-foreground" htmlFor="gw-ids">
        IDs que liberam o grupo: do order bump ou de uma oferta da Coyote Pay (mais de um: separe por vírgula)
      </label>
      <input
        id="gw-ids"
        className={`${campo} mt-1 font-mono`}
        placeholder="ex.: 7f3c2a10-..., prod_..."
        value={ids}
        onChange={(e) => setIds(e.target.value)}
      />
      <p className="mt-2 text-xs text-muted-foreground">
        Premium vê o grupo sempre. Quem fizer uma compra com um destes IDs também passa a ver. Também dá para editar no Supabase: tabela app_settings, chaves grupo_whatsapp_link e grupo_whatsapp_ids. Sem ID cadastrado,
        vale qualquer order bump com "WhatsApp" no nome. Reembolso ou chargeback tira o acesso.
      </p>
      <button
        type="submit"
        disabled={salvando}
        className="mt-4 inline-flex items-center gap-2 rounded-xl bg-primary px-4 py-2.5 text-sm font-semibold text-primary-foreground disabled:opacity-60"
      >
        {salvando && <Loader2 className="h-4 w-4 animate-spin" />}
        Salvar
      </button>
    </form>
  );
}

type Remocao = { id: string; nome: string | null; email: string | null; telefone: string | null; motivo: string; criado_em: string };

/** Link do WhatsApp para o número (Brasil: põe o 55 quando vier só com DDD). */
function linkWhats(telefone: string | null) {
  const d = String(telefone ?? "").replace(/\D/g, "");
  if (d.length < 10) return null;
  return `https://wa.me/${d.length <= 11 ? `55${d}` : d}`;
}

function RemocoesPendentes({ itens }: { itens: Remocao[] }) {
  const qc = useQueryClient();
  const marcar = useServerFn(adminMarcarRemovidoDoGrupo);
  const [marcando, setMarcando] = useState<string | null>(null);

  async function jaRemovi(id: string) {
    setMarcando(id);
    try {
      await comLogin(() => marcar({ data: { id } }));
      await qc.invalidateQueries({ queryKey: ["grupo-whatsapp"] });
    } catch (err) {
      toast.error(err instanceof Error ? err.message : "Não foi possível marcar.");
    } finally {
      setMarcando(null);
    }
  }

  return (
    <div className="mt-8 rounded-3xl border border-red-500/30 bg-red-500/5 p-6">
      <p className="flex items-center gap-2 text-sm font-medium">
        <UserMinus className="h-4 w-4 text-red-600 dark:text-red-400" /> Remover do grupo ({itens.length})
      </p>
      <p className="mt-1 text-xs text-muted-foreground">
        Quem tinha acesso ao grupo e pediu reembolso ou teve chargeback. Remova no WhatsApp e toque em "Já removi".
      </p>
      {itens.length === 0 ? (
        <p className="mt-4 text-sm text-muted-foreground">Ninguém para remover.</p>
      ) : (
        <ul className="mt-4 space-y-3">
          {itens.map((p) => {
            const wa = linkWhats(p.telefone);
            return (
              <li key={p.id} className="flex flex-col gap-3 rounded-2xl border border-border bg-card p-4 sm:flex-row sm:items-center">
                <div className="min-w-0 flex-1">
                  <p className="truncate text-sm font-medium">{p.nome || p.email || "Cliente"}</p>
                  <p className="truncate text-xs text-muted-foreground">
                    {p.telefone || "sem telefone"} · {p.email || "sem e-mail"}
                  </p>
                  <p className="mt-0.5 text-xs text-muted-foreground">
                    {p.motivo === "chargeback" ? "Chargeback" : "Reembolso"} em{" "}
                    {new Date(p.criado_em).toLocaleString("pt-BR", { dateStyle: "short", timeStyle: "short" })}
                  </p>
                </div>
                <div className="flex shrink-0 gap-2">
                  {wa && (
                    <a
                      href={wa}
                      target="_blank"
                      rel="noopener"
                      className="inline-flex items-center gap-1.5 rounded-xl border border-border px-3 py-2 text-xs font-semibold"
                    >
                      <MessageCircle className="h-3.5 w-3.5" /> Abrir conversa
                    </a>
                  )}
                  <button
                    type="button"
                    onClick={() => jaRemovi(p.id)}
                    disabled={marcando === p.id}
                    className="inline-flex items-center gap-1.5 rounded-xl bg-primary px-3 py-2 text-xs font-semibold text-primary-foreground disabled:opacity-60"
                  >
                    {marcando === p.id ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <Check className="h-3.5 w-3.5" />}
                    Já removi
                  </button>
                </div>
              </li>
            );
          })}
        </ul>
      )}
    </div>
  );
}
