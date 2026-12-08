// Botão + janela para criar usuários no plano Básico a partir de uma planilha do Google Sheets.
import { useServerFn } from "@tanstack/react-start";
import { FileSpreadsheet, Loader2 } from "lucide-react";
import { useState } from "react";
import { toast } from "sonner";

import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Textarea } from "@/components/ui/textarea";
import {
  importarUsuariosBasico,
  lerPlanilhaUsuarios,
  type PessoaPlanilha,
} from "@/lib/admin/importar-planilha.functions";
import { comLogin } from "@/lib/com-login";

type Leitura = Awaited<ReturnType<typeof lerPlanilhaUsuarios>>;
type Situacao = "criada" | "plano_liberado" | "mantido" | "erro";
type Plano = "basico" | "premium";

const NOME_PLANO: Record<Plano, string> = { basico: "Básico", premium: "Premium" };

function rotulos(plano: Plano): Record<Situacao, string> {
  return {
    criada: `Contas criadas no ${NOME_PLANO[plano]}`,
    plano_liberado: `Já tinham conta sem plano: ${NOME_PLANO[plano]} liberado`,
    mantido: "Já tinham plano (ativo, cancelado ou expirado): mantido como estava",
    erro: "Com erro",
  };
}

const LOTE = 20;

export function ImportarPlanilha({ aoConcluir }: { aoConcluir?: () => void }) {
  const ler = useServerFn(lerPlanilhaUsuarios);
  const importar = useServerFn(importarUsuariosBasico);

  const [aberto, setAberto] = useState(false);
  const [plano, setPlano] = useState<Plano>("basico");
  const [link, setLink] = useState("");
  const [texto, setTexto] = useState("");
  const [lendo, setLendo] = useState(false);
  const [leitura, setLeitura] = useState<Leitura | null>(null);
  const [progresso, setProgresso] = useState<number | null>(null);
  const [contagem, setContagem] = useState<Record<Situacao, number> | null>(null);
  const [erros, setErros] = useState<{ email: string; detalhe?: string }[]>([]);

  function reiniciar() {
    setLeitura(null);
    setContagem(null);
    setErros([]);
    setProgresso(null);
  }

  async function lerPlanilha() {
    if (!link.trim() && !texto.trim()) {
      toast.error("Cole o link da planilha ou as células copiadas.");
      return;
    }
    setLendo(true);
    reiniciar();
    try {
      const r = await comLogin(() =>
        ler({ data: link.trim() ? { link: link.trim() } : { texto } }),
      );
      setLeitura(r);
    } catch (e) {
      toast.error((e as Error)?.message || "Não foi possível ler a planilha.");
    } finally {
      setLendo(false);
    }
  }

  async function criarContas() {
    if (!leitura) return;
    const pessoas: PessoaPlanilha[] = leitura.pessoas;
    const soma: Record<Situacao, number> = { criada: 0, plano_liberado: 0, mantido: 0, erro: 0 };
    const falhas: { email: string; detalhe?: string }[] = [];
    setProgresso(0);
    try {
      for (let i = 0; i < pessoas.length; i += LOTE) {
        const lote = pessoas.slice(i, i + LOTE);
        const ultimoLote = i + LOTE >= pessoas.length;
        const { resultados } = await comLogin(() =>
          importar({ data: { plano, pessoas: lote, ultimoLote, totalCriadas: soma.criada } }),
        );
        for (const r of resultados) {
          soma[r.situacao as Situacao]++;
          if (r.situacao === "erro") falhas.push({ email: r.email, detalhe: r.detalhe });
        }
        setProgresso(Math.min(i + LOTE, pessoas.length));
        setContagem({ ...soma });
      }
      setErros(falhas);
      toast.success(`Importação concluída: ${soma.criada} conta(s) criada(s).`);
      aoConcluir?.();
    } catch (e) {
      setErros(falhas);
      toast.error((e as Error)?.message || "A importação parou no meio. Rode de novo: quem já foi criado não é duplicado.");
    } finally {
      setProgresso(null);
    }
  }

  const importando = progresso !== null;

  return (
    <>
      <Button type="button" variant="outline" onClick={() => setAberto(true)} className="shrink-0">
        <FileSpreadsheet className="h-4 w-4" />
        <span className="hidden sm:inline">Importar planilha</span>
      </Button>

      <Dialog open={aberto} onOpenChange={(v) => !importando && setAberto(v)}>
        <DialogContent className="max-h-[90vh] overflow-y-auto sm:max-w-lg">
          <DialogHeader>
            <DialogTitle>Importar usuários de planilha</DialogTitle>
            <DialogDescription>
              A planilha precisa de uma coluna de e-mail. Nome e telefone são opcionais.
              As contas novas entram com a senha padrão. Quem já tem plano (ativo, cancelado ou expirado) continua como está.
            </DialogDescription>
          </DialogHeader>

          <div className="space-y-3">
            <div className="space-y-1.5">
              <p className="text-sm font-medium">Importar para o plano</p>
              <div className="grid grid-cols-2 gap-2">
                {(["basico", "premium"] as Plano[]).map((p) => (
                  <button
                    key={p}
                    type="button"
                    disabled={importando || !!contagem}
                    onClick={() => setPlano(p)}
                    aria-pressed={plano === p}
                    className={`rounded-xl border px-3 py-2.5 text-left text-sm transition disabled:opacity-60 ${
                      plano === p ? "border-primary bg-primary/10 font-semibold text-primary" : "border-border hover:border-primary/40"
                    }`}
                  >
                    {NOME_PLANO[p]}
                    <span className="block text-xs font-normal text-muted-foreground">
                      {p === "basico" ? "Montadoras do Básico" : "Todas as marcas"}
                    </span>
                  </button>
                ))}
              </div>
            </div>

            <div className="space-y-1.5">
              <label className="text-sm font-medium" htmlFor="link-planilha">Link do Google Sheets</label>
              <Input
                id="link-planilha"
                placeholder="https://docs.google.com/spreadsheets/d/..."
                value={link}
                onChange={(e) => { setLink(e.target.value); reiniciar(); }}
                disabled={importando}
              />
              <p className="text-xs text-muted-foreground">
                Compartilhe como "Qualquer pessoa com o link" (Leitor). Abra a aba certa antes de copiar o link.
              </p>
            </div>

            <div className="space-y-1.5">
              <label className="text-sm font-medium" htmlFor="texto-planilha">Ou cole as células</label>
              <Textarea
                id="texto-planilha"
                rows={4}
                placeholder={"Nome\tE-mail\tTelefone\nMaria Souza\tmaria@email.com\t11999990000"}
                value={texto}
                onChange={(e) => { setTexto(e.target.value); reiniciar(); }}
                disabled={importando || !!link.trim()}
                className="font-mono text-xs"
              />
            </div>

            {!leitura && (
              <Button type="button" className="w-full" onClick={lerPlanilha} disabled={lendo}>
                {lendo && <Loader2 className="h-4 w-4 animate-spin" />}
                Ler planilha
              </Button>
            )}

            {leitura && (
              <div className="space-y-3 rounded-xl border border-border p-3 text-sm">
                <p>
                  <b>{leitura.pessoas.length}</b> e-mail(s) encontrados
                  {leitura.jaTemConta > 0 && <> · <b>{leitura.jaTemConta}</b> já têm conta</>}
                  {leitura.invalidas > 0 && <> · {leitura.invalidas} linha(s) sem e-mail válido ignoradas</>}
                </p>
                {leitura.colunas && (
                  <p className="text-xs text-muted-foreground">
                    Colunas usadas: e-mail = "{leitura.colunas.email}", nome = "{leitura.colunas.nome}", telefone = "{leitura.colunas.telefone}"
                  </p>
                )}
                <ul className="max-h-40 space-y-1 overflow-y-auto text-xs">
                  {leitura.pessoas.slice(0, 50).map((p) => (
                    <li key={p.email} className="flex min-w-0 gap-2">
                      <span className="min-w-0 flex-1 truncate">{p.email}</span>
                      <span className="min-w-0 max-w-[45%] truncate text-muted-foreground">{p.nome ?? ""}</span>
                    </li>
                  ))}
                  {leitura.pessoas.length > 50 && (
                    <li className="text-muted-foreground">… e mais {leitura.pessoas.length - 50}</li>
                  )}
                </ul>

                {!contagem && !importando && (
                  <Button type="button" className="w-full" onClick={criarContas}>
                    Importar {leitura.pessoas.length} pessoa(s) no {NOME_PLANO[plano]}
                  </Button>
                )}

                {importando && (
                  <p className="flex items-center gap-2 text-muted-foreground">
                    <Loader2 className="h-4 w-4 animate-spin" />
                    Importando {progresso} de {leitura.pessoas.length}… não feche esta janela.
                  </p>
                )}

                {contagem && (
                  <ul className="space-y-1">
                    {(Object.keys(rotulos(plano)) as Situacao[])
                      .filter((k) => contagem[k] > 0)
                      .map((k) => (
                        <li key={k} className="flex justify-between gap-2">
                          <span>{rotulos(plano)[k]}</span>
                          <b>{contagem[k]}</b>
                        </li>
                      ))}
                  </ul>
                )}

                {erros.length > 0 && (
                  <ul className="max-h-32 space-y-1 overflow-y-auto text-xs text-destructive">
                    {erros.map((e) => (
                      <li key={e.email} className="break-words">{e.email}: {e.detalhe}</li>
                    ))}
                  </ul>
                )}
              </div>
            )}
          </div>
        </DialogContent>
      </Dialog>
    </>
  );
}
