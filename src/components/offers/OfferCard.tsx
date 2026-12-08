import { useEffect, useState, type CSSProperties } from "react";
import { Check, ChevronLeft, ChevronRight, Clock3, Loader2 } from "lucide-react";

import {
  formatBRL,
  getContrastText,
  getDiscountPercent,
  isOfferExpired,
  type OfferPayload,
} from "@/lib/offers.shared";

export type OfferCardData = Pick<
  OfferPayload,
  | "description"
  | "images"
  | "acceptLabel"
  | "declineLabel"
  | "price"
  | "compareAtPrice"
  | "pricePeriod"
  | "installmentsText"
  | "badgeText"
  | "accentColor"
  | "theme"
  | "layout"
  | "imageFit"
  | "imageAspect"
  | "benefits"
  | "declineStyle"
  | "endsAt"
  | "showCountdown"
> & { title: string };

type OfferCardProps = {
  offer: OfferCardData;
  onAccept?: () => void;
  onDecline?: () => void;
  busy?: "accepted" | "declined" | null;
  /** Botões desativados (pré-visualização no admin). */
  preview?: boolean;
};

const ASPECT_CLASS: Record<OfferCardData["imageAspect"], string> = {
  wide: "aspect-[16/10]",
  square: "aspect-square",
  portrait: "aspect-[4/5]",
};

function useCountdown(endsAt: string | null, enabled: boolean) {
  const [now, setNow] = useState(() => Date.now());

  useEffect(() => {
    if (!enabled || !endsAt) return;
    const timer = window.setInterval(() => setNow(Date.now()), 1000);
    return () => window.clearInterval(timer);
  }, [enabled, endsAt]);

  if (!enabled || !endsAt) return null;

  const diff = Math.max(0, new Date(endsAt).getTime() - now);
  const totalSeconds = Math.floor(diff / 1000);

  return {
    days: Math.floor(totalSeconds / 86400),
    hours: Math.floor((totalSeconds % 86400) / 3600),
    minutes: Math.floor((totalSeconds % 3600) / 60),
    seconds: totalSeconds % 60,
    ended: diff === 0,
  };
}

const pad = (value: number) => String(value).padStart(2, "0");

/**
 * Apresentação da oferta. Usado no popup do usuário e na prévia do admin.
 * O layout lado a lado só aparece quando o card tem espaço (container query).
 */
export function OfferCard({
  offer,
  onAccept,
  onDecline,
  busy = null,
  preview = false,
}: OfferCardProps) {
  const [index, setIndex] = useState(0);
  const images = offer.images.filter(Boolean);
  const total = images.length;

  useEffect(() => {
    setIndex(0);
  }, [total]);

  const dark = offer.theme === "dark";
  const horizontal = offer.layout === "horizontal" && total > 0;
  const accent = /^#[0-9a-f]{6}$/i.test(offer.accentColor) ? offer.accentColor : null;

  const accentStyle: CSSProperties = accent
    ? { backgroundColor: accent, color: getContrastText(accent) }
    : {};
  const accentTextStyle: CSSProperties = accent ? { color: accent } : {};

  const discount = getDiscountPercent(offer.price, offer.compareAtPrice);
  const countdown = useCountdown(offer.endsAt, offer.showCountdown);
  const expired = isOfferExpired(offer);
  const benefits = offer.benefits.filter((b) => b.trim());

  const current = images[Math.min(index, Math.max(total - 1, 0))];

  const muted = dark ? "text-white/65" : "text-muted-foreground";
  const disabled = preview || busy !== null || expired;

  return (
    <div className="@container">
      <div
        className={`relative overflow-hidden rounded-3xl border ${
          dark ? "border-white/10 bg-[#0f1115] text-white" : "border-border bg-card text-foreground"
        } ${horizontal ? "@xl:grid @xl:grid-cols-[minmax(0,1fr)_minmax(0,1fr)]" : ""}`}
      >
        {total > 0 && (
          <div
            className={`relative w-full ${dark ? "bg-white/5" : "bg-muted"} ${
              ASPECT_CLASS[offer.imageAspect] ?? ASPECT_CLASS.wide
            } ${horizontal ? "@xl:aspect-auto @xl:h-full @xl:min-h-[420px]" : ""}`}
          >
            <img
              src={current}
              alt={offer.title}
              className={`absolute inset-0 h-full w-full ${
                offer.imageFit === "contain" ? "object-contain" : "object-cover"
              }`}
            />

            {total > 1 && (
              <>
                <button
                  type="button"
                  onClick={() => setIndex((i) => (i - 1 + total) % total)}
                  className="absolute left-3 top-1/2 grid h-9 w-9 -translate-y-1/2 place-items-center rounded-full bg-black/45 text-white backdrop-blur transition hover:bg-black/60"
                  aria-label="Imagem anterior"
                >
                  <ChevronLeft className="h-5 w-5" />
                </button>
                <button
                  type="button"
                  onClick={() => setIndex((i) => (i + 1) % total)}
                  className="absolute right-3 top-1/2 grid h-9 w-9 -translate-y-1/2 place-items-center rounded-full bg-black/45 text-white backdrop-blur transition hover:bg-black/60"
                  aria-label="Próxima imagem"
                >
                  <ChevronRight className="h-5 w-5" />
                </button>
                <div className="absolute inset-x-0 bottom-3 flex justify-center gap-1.5">
                  {images.map((_, i) => (
                    <button
                      key={i}
                      type="button"
                      onClick={() => setIndex(i)}
                      className={`h-1.5 rounded-full transition-all ${
                        i === index ? "w-5 bg-white" : "w-1.5 bg-white/60"
                      }`}
                      aria-label={`Ver imagem ${i + 1}`}
                    />
                  ))}
                </div>
              </>
            )}
          </div>
        )}

        <div className="flex flex-col gap-4 p-5 sm:p-6">
          {(offer.badgeText || discount) && (
            <div className="flex flex-wrap items-center gap-2 pr-8">
              {offer.badgeText && (
                <span
                  className="rounded-full bg-primary px-3 py-1 text-[11px] font-bold uppercase tracking-wide text-primary-foreground"
                  style={accentStyle}
                >
                  {offer.badgeText}
                </span>
              )}
              {discount && (
                <span className="rounded-full bg-emerald-500/15 px-2.5 py-1 text-[11px] font-bold text-emerald-600">
                  -{discount}%
                </span>
              )}
            </div>
          )}

          <div className="space-y-2">
            <h2 className="pr-8 text-xl font-semibold leading-tight tracking-tight sm:text-2xl">
              {offer.title || "Título da oferta"}
            </h2>

            {offer.description && (
              <p className={`max-h-48 overflow-y-auto whitespace-pre-line text-sm leading-relaxed ${muted}`}>
                {offer.description}
              </p>
            )}
          </div>

          {benefits.length > 0 && (
            <ul className="space-y-2">
              {benefits.map((benefit, i) => (
                <li key={i} className="flex items-start gap-2.5 text-sm">
                  <span
                    className="mt-0.5 grid h-5 w-5 shrink-0 place-items-center rounded-full bg-primary/15 text-primary"
                    style={accent ? { backgroundColor: `${accent}26`, color: accent } : {}}
                  >
                    <Check className="h-3 w-3" strokeWidth={3} />
                  </span>
                  <span>{benefit}</span>
                </li>
              ))}
            </ul>
          )}

          {offer.price != null && (
            <div className={`rounded-2xl p-4 ${dark ? "bg-white/5" : "bg-muted/70"}`}>
              {offer.compareAtPrice != null && offer.compareAtPrice > offer.price && (
                <div className={`text-sm line-through ${muted}`}>
                  de {formatBRL(offer.compareAtPrice)}
                </div>
              )}
              <div className="flex flex-wrap items-baseline gap-x-1.5">
                {offer.compareAtPrice != null && offer.compareAtPrice > offer.price && (
                  <span className={`text-sm ${muted}`}>por</span>
                )}
                <span
                  className="text-3xl font-bold tracking-tight text-primary"
                  style={accentTextStyle}
                >
                  {offer.price === 0 ? "Grátis" : formatBRL(offer.price)}
                </span>
                {offer.pricePeriod && (
                  <span className={`text-sm font-medium ${muted}`}>{offer.pricePeriod}</span>
                )}
              </div>
              {offer.installmentsText && (
                <div className={`mt-1 text-xs ${muted}`}>{offer.installmentsText}</div>
              )}
            </div>
          )}

          {countdown && (
            <div
              className={`flex items-center gap-2 rounded-xl px-3 py-2 text-sm ${
                dark ? "bg-white/5" : "bg-amber-500/10 text-amber-800"
              }`}
            >
              <Clock3 className="h-4 w-4 shrink-0" />
              {countdown.ended ? (
                <span className="font-medium">Oferta encerrada</span>
              ) : (
                <span>
                  Termina em{" "}
                  <span className="font-semibold tabular-nums">
                    {countdown.days > 0 && `${countdown.days}d `}
                    {pad(countdown.hours)}:{pad(countdown.minutes)}:{pad(countdown.seconds)}
                  </span>
                </span>
              )}
            </div>
          )}

          <div
            className={`flex gap-2 ${
              offer.declineStyle === "link" ? "flex-col" : "flex-col-reverse @sm:flex-row"
            }`}
          >
            {offer.declineStyle === "button" && (
              <button
                type="button"
                onClick={onDecline}
                disabled={preview || busy !== null}
                className={`inline-flex min-h-12 flex-1 items-center justify-center gap-2 rounded-xl border px-4 text-sm font-medium transition disabled:cursor-not-allowed disabled:opacity-60 ${
                  dark
                    ? "border-white/15 bg-white/5 text-white/80 hover:bg-white/10"
                    : "border-border bg-background text-muted-foreground hover:bg-muted hover:text-foreground"
                }`}
              >
                {busy === "declined" && <Loader2 className="h-4 w-4 animate-spin" />}
                {offer.declineLabel || "Recusar"}
              </button>
            )}

            <button
              type="button"
              onClick={onAccept}
              disabled={disabled}
              className="inline-flex min-h-12 flex-1 items-center justify-center gap-2 rounded-xl bg-primary px-4 text-sm font-semibold text-primary-foreground shadow-sm transition hover:opacity-90 disabled:cursor-not-allowed disabled:opacity-60"
              style={accentStyle}
            >
              {busy === "accepted" && <Loader2 className="h-4 w-4 animate-spin" />}
              {offer.acceptLabel || "Aceitar"}
            </button>

            {offer.declineStyle === "link" && (
              <button
                type="button"
                onClick={onDecline}
                disabled={preview || busy !== null}
                className={`inline-flex min-h-10 items-center justify-center gap-2 text-sm underline-offset-4 transition hover:underline disabled:cursor-not-allowed disabled:opacity-60 ${muted}`}
              >
                {busy === "declined" && <Loader2 className="h-4 w-4 animate-spin" />}
                {offer.declineLabel || "Não, obrigado"}
              </button>
            )}
          </div>
        </div>
      </div>
    </div>
  );
}
