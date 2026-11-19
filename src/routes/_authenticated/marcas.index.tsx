import { createFileRoute, Link } from "@tanstack/react-router";
import { useQuery } from "@tanstack/react-query";
import { useServerFn } from "@tanstack/react-start";
import { useState } from "react";
import { motion } from "framer-motion";
import { Tag } from "lucide-react";
import { listBrands } from "@/lib/manuals.functions";

export const Route = createFileRoute("/_authenticated/marcas/")({
  head: () => ({ meta: [{ title: "Marcas — Casa dos Brutos" }] }),
  component: BrandsIndex,
});

function BrandsIndex() {
  const fetch = useServerFn(listBrands);
  const { data, isLoading } = useQuery({ queryKey: ["brands"], queryFn: () => fetch() });

  return (
    <div className="mx-auto max-w-6xl px-6 py-10">
      <h1 className="text-3xl font-semibold tracking-tight md:text-4xl">Marcas</h1>
      <p className="mt-2 text-sm text-muted-foreground">
        Explore por fabricante.
      </p>

      <div className="mt-10 grid grid-cols-2 gap-3 md:grid-cols-3 lg:grid-cols-4">
        {isLoading &&
          Array.from({ length: 12 }).map((_, i) => (
            <div key={i} className="h-24 animate-pulse rounded-2xl bg-card" />
          ))}
        {data?.map((b, i) => (
          <motion.div
            key={b.id}
            initial={{ opacity: 0, y: 10 }}
            animate={{ opacity: 1, y: 0 }}
            transition={{ delay: i * 0.02 }}
          >
            <Link
              to="/marcas/$slug"
              params={{ slug: b.slug }}
              className="group flex h-24 items-center gap-3 rounded-2xl border border-border bg-card p-4 transition hover:border-primary/40 hover:bg-card/80"
            >
              <BrandLogo name={b.name} logoUrl={b.logo_url} />
              <div className="min-w-0">
                <p className="text-sm font-medium">{b.name}</p>
                <p className="text-[11px] text-muted-foreground">{b.country}</p>
              </div>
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
