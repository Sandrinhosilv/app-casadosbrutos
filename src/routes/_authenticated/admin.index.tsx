import { createFileRoute } from "@tanstack/react-router";
import { useSuspenseQuery, queryOptions, useQuery } from "@tanstack/react-query";
import { useServerFn } from "@tanstack/react-start";
import { getAdminOverview, getAdminRevenueMetrics } from "@/lib/admin";
import { BookOpen, Download, ShieldCheck, Users, DollarSign, RefreshCcw, ArrowUpRight, ArrowDownRight } from "lucide-react";
import { formatDistanceToNow } from "date-fns";
import { ptBR } from "date-fns/locale";
import { useState } from "react";

const opts = queryOptions({
  queryKey: ["admin", "overview"],
  queryFn: () => getAdminOverview(),
});

export const Route = createFileRoute("/_authenticated/admin/")({
  loader: ({ context }) => context.queryClient.ensureQueryData(opts),
  component: AdminHome,
  errorComponent: ({ error }) => (
    <div className="text-sm text-destructive">Erro: {error.message}</div>
  ),
  notFoundComponent: () => <div className="text-sm">Não encontrado</div>,
});

function Stat({ icon: Icon, label, value }: { icon: any; label: string; value: string | number }) {
  return (
    <div className="rounded-2xl border border-border bg-card p-5">
      <div className="mb-3 grid h-9 w-9 place-items-center rounded-xl bg-primary/10 text-primary">
        <Icon className="h-4 w-4" />
      </div>
      <div className="text-2xl font-semibold tracking-tight">{value}</div>
      <div className="text-xs text-muted-foreground">{label}</div>
    </div>
  );
}

function AdminHome() {
  const { data } = useSuspenseQuery(opts);
  const fetchRevenue = useServerFn(getAdminRevenueMetrics);
  const [startDate, setStartDate] = useState(() => {
    const start = new Date();
    start.setDate(start.getDate() - 30);
    return start.toISOString().slice(0, 10);
  });
  const [endDate, setEndDate] = useState(() => new Date().toISOString().slice(0, 10));

  const revenueQuery = useQuery({
    queryKey: ["admin", "revenue", startDate, endDate],
    queryFn: () =>
      fetchRevenue({
        data: {
          startDate: new Date(`${startDate}T00:00:00`).toISOString(),
          endDate: new Date(`${endDate}T23:59:59`).toISOString(),
        },
      }),
    staleTime: 60_000,
  });

  const revenue = revenueQuery.data;

  return (
    <div className="space-y-6">
      <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
        <Stat icon={Users} label="Usuários totais" value={data.totalUsers} />
        <Stat icon={ShieldCheck} label="Assinantes ativos" value={data.activeSubscribers} />
        <Stat icon={BookOpen} label="Manuais na base" value={data.totalManuals} />
        <Stat icon={Download} label="Downloads no mês" value={data.downloadsThisMonth} />
      </div>

      <div className="rounded-2xl border border-border bg-card p-5">
        <div className="mb-4 flex flex-col gap-3 md:flex-row md:items-end md:justify-between">
          <div>
            <h2 className="text-sm font-medium">Receita por período</h2>
            <p className="text-xs text-muted-foreground">Pagamentos, reembolsos e chargebacks</p>
          </div>

          <div className="flex flex-col gap-2 sm:flex-row">
            <label className="text-xs text-muted-foreground">
              Início
              <input
                type="date"
                value={startDate}
                onChange={(event) => setStartDate(event.target.value)}
                className="mt-1 h-10 w-full rounded-xl border border-border bg-background px-3 text-sm text-foreground"
              />
            </label>
            <label className="text-xs text-muted-foreground">
              Fim
              <input
                type="date"
                value={endDate}
                onChange={(event) => setEndDate(event.target.value)}
                className="mt-1 h-10 w-full rounded-xl border border-border bg-background px-3 text-sm text-foreground"
              />
            </label>
          </div>
        </div>

        {revenueQuery.isLoading ? (
          <p className="text-sm text-muted-foreground">Carregando métricas de faturamento...</p>
        ) : revenue ? (
          <div className="grid gap-3 sm:grid-cols-2 xl:grid-cols-4">
            <Stat icon={DollarSign} label="Receita líquida" value={`R$ ${revenue.netRevenue.toFixed(2).replace('.', ',')}`} />
            <Stat icon={ArrowUpRight} label="Recebido" value={`R$ ${revenue.paidRevenue.toFixed(2).replace('.', ',')}`} />
            <Stat icon={ArrowDownRight} label="Reembolsos" value={`R$ ${revenue.refundsTotal.toFixed(2).replace('.', ',')}`} />
            <Stat icon={RefreshCcw} label="Chargebacks" value={`R$ ${revenue.chargebacksTotal.toFixed(2).replace('.', ',')}`} />
          </div>
        ) : (
          <p className="text-sm text-muted-foreground">Nenhuma métrica de faturamento neste período.</p>
        )}
      </div>

      <div className="rounded-2xl border border-border bg-card p-5">
        <h2 className="mb-3 text-sm font-medium">Última sincronização com Drive</h2>
        {data.lastSync ? (
          <div className="text-sm">
            <div className="mb-1 text-xs text-muted-foreground">
              {formatDistanceToNow(new Date(data.lastSync.started_at), { addSuffix: true, locale: ptBR })}
            </div>
            <div>
              Status: <span className="font-medium">{data.lastSync.status}</span> · Vistos:{" "}
              {data.lastSync.files_seen} · Importados: {data.lastSync.files_imported} · Atualizados:{" "}
              {data.lastSync.files_updated} · Pulados: {data.lastSync.files_skipped}
            </div>
            {data.lastSync.error_message && (
              <div className="mt-2 text-xs text-destructive">{data.lastSync.error_message}</div>
            )}
          </div>
        ) : (
          <p className="text-sm text-muted-foreground">Nenhuma sincronização realizada ainda.</p>
        )}
      </div>

      <div className="grid gap-6 lg:grid-cols-2">
        <div className="rounded-2xl border border-border bg-card p-5">
          <h2 className="mb-3 text-sm font-medium">Downloads recentes</h2>
          <div className="divide-y divide-border">
            {data.recentDownloads.length === 0 && (
              <p className="text-sm text-muted-foreground">Sem downloads ainda.</p>
            )}
            {data.recentDownloads.map((d: any) => (
              <div key={d.id} className="flex items-center justify-between py-2 text-sm">
                <div className="min-w-0">
                  <div className="truncate">{d.manuals?.title ?? "—"}</div>
                  <div className="truncate text-xs text-muted-foreground">
                    {d.profiles?.email ?? "—"}
                  </div>
                </div>
                <div className="shrink-0 text-xs text-muted-foreground">
                  {formatDistanceToNow(new Date(d.downloaded_at), { addSuffix: true, locale: ptBR })}
                </div>
              </div>
            ))}
          </div>
        </div>

        <div className="rounded-2xl border border-border bg-card p-5">
          <h2 className="mb-3 text-sm font-medium">Manuais mais baixados</h2>
          <div className="space-y-3">
            {data.topDownloads?.length ? (
              data.topDownloads.map((manual: any, index: number) => (
                <div key={`${manual.title}-${index}`} className="flex items-center justify-between rounded-xl border border-border bg-muted/20 px-3 py-2 text-sm">
                  <div>
                    <p className="font-medium">{manual.title}</p>
                    <p className="text-xs text-muted-foreground">{manual.type ?? "manual"}</p>
                  </div>
                  <span className="rounded-full bg-primary/10 px-2 py-1 text-xs font-medium text-primary">{manual.count}x</span>
                </div>
              ))
            ) : (
              <p className="text-sm text-muted-foreground">Sem dados de materiais mais baixados.</p>
            )}
          </div>
        </div>
      </div>
    </div>
  );
}

