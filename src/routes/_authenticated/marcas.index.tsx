import { comLogin } from "@/lib/com-login";
import { createFileRoute, Link } from "@tanstack/react-router";
import { useQuery } from "@tanstack/react-query";
import { useServerFn } from "@tanstack/react-start";
import { useState } from "react";
import { motion } from "framer-motion";
import { Lock, Tag } from "lucide-react";
import { listBrands } from "@/lib/manuals.functions";
import { getMyPlan } from "@/lib/planos.functions";

export const Route = createFileRoute("/_authenticated/marcas/")({
  head: () => ({ meta: [{ title: "Marcas — Casa dos Brutos" }] }),
  component: BrandsIndex,
});

function BrandsIndex() {
  const fetch = useServerFn(listBrands);
  const { data, isLoading } = useQuery({ queryKey: ["brands"], queryFn: () => fetch() });
  const fetchPlan = useServerFn(getMyPlan);
  // tenta de novo: na 1ª carga o login pode ainda estar sendo renovado
  const { data: plano } = useQuery({ queryKey: ["my-plan"], queryFn: () => comLogin(() => fetchPlan()), staleTime: 5 * 60_000, retry: 4, retryDelay: (n) => 800 * (n + 1) });
  // Plano Básico: só as montadoras do plano abrem manuais (as outras aparecem com cadeado)
  const liberada = (slug: string) => !plano?.marcasPermitidas || plano.marcasPermitidas.includes(slug.toLowerCase());
  const ordenadas = plano?.marcasPermitidas && data ? [...data].sort((a, b) => Number(liberada(b.slug)) - Number(liberada(a.slug))) : data;

  return (
    <div className="mx-auto max-w-6xl px-6 py-10">
      <h1 className="text-3xl font-semibold tracking-tight md:text-4xl">Marcas</h1>
      <p className="mt-2 text-sm text-muted-foreground">
        Explore por fabricante.
      </p>
      {plano?.marcasPermitidas && (
        <div className="mt-4 flex flex-wrap items-center gap-3 rounded-2xl border border-border bg-card p-4 text-sm">
          <Lock className="h-4 w-4 shrink-0 text-muted-foreground" aria-hidden="true" />
          <span className="min-w-0 flex-1">
            Seu plano <b>{plano.nome}</b> abre os manuais de <b>Honda</b> e <b>Yamaha</b>. Com o <b>Premium</b> você libera todas as montadoras.
          </span>
          <Link to="/assinatura" className="rounded-xl bg-primary px-3 py-2 text-xs font-semibold text-primary-foreground">
            Fazer upgrade
          </Link>
        </div>
      )}

      <div className="mt-10 grid grid-cols-2 gap-3 md:grid-cols-3 lg:grid-cols-4">
        {isLoading &&
          Array.from({ length: 12 }).map((_, i) => (
            <div key={i} className="h-24 animate-pulse rounded-2xl bg-card" />
          ))}
        {ordenadas?.map((b, i) => (
          <motion.div
            key={b.id}
            initial={{ opacity: 0, y: 10 }}
            animate={{ opacity: 1, y: 0 }}
            transition={{ delay: i * 0.02 }}
          >
            <Link
              to="/marcas/$slug"
              params={{ slug: b.slug }}
              className={`group relative flex h-24 items-center gap-3 rounded-2xl border border-border bg-card p-4 transition hover:border-primary/40 hover:bg-card/80 ${liberada(b.slug) ? "" : "opacity-70"}`}
            >
              <BrandLogo name={b.name} logoUrl={b.logo_url} />
              <div className="min-w-0 flex-1">
                <p className="truncate text-sm font-medium">{b.name}</p>
                <p className="truncate text-[11px] text-muted-foreground">{b.country}</p>
              </div>
              {!liberada(b.slug) && (
                <span
                  title="Disponível no Premium"
                  className="absolute right-2 top-2 flex items-center gap-1 rounded-full bg-muted px-1.5 py-0.5 text-[9px] font-semibold uppercase text-muted-foreground"
                >
                  <Lock className="h-3 w-3" aria-hidden="true" />
                  <span className="hidden sm:inline">Premium</span>
                </span>
              )}
            </Link>
          </motion.div>
        ))}
      </div>
    </div>
  );
}

function BrandLogo({
  name,
  logoUrl,
}: {
  name: string;
  logoUrl: string | null;
}) {
  const [hasError, setHasError] = useState(false);

  return (
    <div className="grid h-14 w-14 shrink-0 place-items-center overflow-hidden rounded-xl bg-white p-2">
      {logoUrl && !hasError ? (
        <img
          src={logoUrl}
          alt={`Logo ${name}`}
          loading="lazy"
          onError={() => setHasError(true)}
          className="h-full w-full object-contain"
        />
      ) : (
        <Tag className="h-5 w-5 text-primary" aria-hidden="true" />
      )}
    </div>
  );
}
