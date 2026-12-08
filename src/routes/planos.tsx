
import { createFileRoute, Link } from "@tanstack/react-router";
import { motion } from "framer-motion";
import {
  ArrowLeft,
  Check,
  ExternalLink,
  ShieldCheck,
  Sparkles,
  Zap,
} from "lucide-react";
import { useEffect, useRef } from "react";
import { toast } from "sonner";

import {
  getStoredAttribution,
  trackMetaEvent,
} from "@/components/PixelTracker";

type SubscriptionPlan = {
  id: "basico" | "premium";
  name: string;
  subtitle: string;
  description: string;
  price: string;
  priceValue: number;
  oldPrice: string;
  badge?: string;
  highlighted?: boolean;
  items: string[];
  checkoutUrl: string;
  utm: Record<string, string>;
};

export const Route = createFileRoute("/planos")({
  head: () => ({
    meta: [
      {
        title: "Pacotes — Casa dos Brutos",
      },
      {
        name: "description",
        content:
          "Escolha o Pacote Básico ou o Premium do Casa dos Brutos. Pagamento único e acesso imediato.",
      },
    ],
  }),

  component: Subscription,
});

// Mesmos links e valores da página de vendas da Casa dos Brutos (CASA DOS BRUTOS - PV, OfferSection.tsx)
const PLANS: SubscriptionPlan[] = [
  {
    id: "basico",
    name: "Acesso Básico",
    subtitle: "Mais de 100 mil informações técnicas",
    description: "Montadoras do plano Básico",
    price: "R$ 29,90",
    priceValue: 29.9,
    oldPrice: "De R$ 97,00",
    items: [
      "Mais de 100 mil informações técnicas",
      "Montadoras do plano Básico",
      "Acesso ao grupo exclusivo do Telegram",
      "Pagamento único",
    ],
    checkoutUrl: "https://pay.coyotepay.app/M3G3Q5VNWC",
    utm: {
      utm_source: "casa-dos-brutos",
      utm_medium: "acesso-basico",
      utm_campaign: "basico-app",
      utm_content: "basico-29-90",
    },
  },
  {
    id: "premium",
    name: "Acesso Premium",
    subtitle: "Acesso completo",
    description: "Todas as montadoras · downloads ilimitados",
    price: "R$ 57,00",
    priceValue: 57.0,
    oldPrice: "De R$ 197,00",
    badge: "Acesso completo",
    highlighted: true,
    items: [
      "Tudo do acesso Básico",
      "Todas as montadoras da biblioteca",
      "Grupo exclusivo no WhatsApp",
      "Acesso à plataforma online",
      "Downloads ilimitados",
    ],
    checkoutUrl: "https://pay.coyotepay.app/M3G3Q5VNWC?off=wndcugkv",
    utm: {
      utm_source: "casa-dos-brutos",
      utm_medium: "acesso-premium",
      utm_campaign: "premium-app",
      utm_content: "premium-57-00",
    },
  },
];

const TRACKING_PARAMETERS = [
  "utm_source",
  "utm_medium",
  "utm_campaign",
  "utm_id",
  "utm_term",
  "utm_content",
  "utm_source_platform",
  "utm_marketing_tactic",
  "utm_creative_format",
  "utm_campaign_id",
  "utm_adset_id",
  "utm_ad_id",
  "campaign_id",
  "adset_id",
  "ad_id",
  "fbclid",
  "gclid",
  "gbraid",
  "wbraid",
  "msclkid",
  "ttclid",
  "twclid",
  "li_fat_id",
  "ref",
  "af",
] as const;

function Subscription() {
  const pageViewTrackedRef = useRef(false);

  useEffect(() => {
    if (pageViewTrackedRef.current) {
      return;
    }

    pageViewTrackedRef.current = true;

    void trackMetaEvent("ViewContent", {
      content_name: "Página de pacotes",
      content_category: "Pacotes Casa dos Brutos",
      content_type: "product_group",
      content_ids: PLANS.map((plan) => plan.id),
      currency: "BRL",
      page_type: "public_plans",
    });
  }, []);

  async function handleCheckout(plan: SubscriptionPlan) {
    if (!plan.checkoutUrl) {
      console.error(
        `[Pacotes] Checkout do plano ${plan.id} não configurado.`,
      );

      toast.error(
        `O checkout do ${plan.name} ainda não foi configurado.`,
      );

      return;
    }

    try {
      const checkoutUrl = buildCheckoutUrl(
        plan.checkoutUrl,
        plan,
      );

      await trackMetaEvent("InitiateCheckout", {
        content_name: plan.name,
        content_category: "Pacotes Casa dos Brutos",
        content_type: "product",
        content_ids: [plan.id],
        value: plan.priceValue,
        currency: "BRL",
        plan_id: plan.id,
        gateway: "coyotepay",
        source_page: "public_plans",
        checkout_url: sanitizeCheckoutUrl(checkoutUrl),
      });

      window.location.assign(checkoutUrl);
    } catch (error) {
      console.error(
        "[Pacotes] Erro ao abrir checkout:",
        error,
      );

      toast.error("Não foi possível abrir o checkout.");
    }
  }

  return (
    <main className="min-h-screen bg-background text-foreground">
      

      <div className="mx-auto w-full max-w-6xl px-4 py-12 sm:px-6 sm:py-14">
        <div className="mx-auto max-w-3xl text-center">
          <div className="mx-auto inline-flex items-center gap-2 rounded-full border border-primary/30 bg-primary/10 px-3 py-1 text-xs text-primary">
            <Zap className="h-3 w-3" />
            Casa dos Brutos
          </div>

          <h1 className="mt-5 text-3xl font-semibold tracking-tight md:text-5xl">
            Escolha seu acesso
          </h1>

          <p className="mt-3 text-sm leading-relaxed text-muted-foreground md:text-base">
            Pagamento único e acesso imediato. Comece pelo Básico
            ou libere todas as montadoras com o Premium.
          </p>
        </div>

        <div className="mx-auto mt-10 grid max-w-4xl gap-5 md:grid-cols-2">
          {PLANS.map((plan, index) => (
            <motion.article
              key={plan.id}
              initial={{
                opacity: 0,
                y: 18,
              }}
              animate={{
                opacity: 1,
                y: 0,
              }}
              transition={{
                delay: index * 0.08,
              }}
              className={`relative flex min-w-0 flex-col overflow-hidden rounded-[28px] border p-6 md:p-7 ${
                plan.highlighted
                  ? "border-primary/50 bg-primary/5 shadow-[0_0_45px_-18px_hsl(var(--primary))]"
                  : "border-border bg-card"
              }`}
            >
              {plan.badge && (
                <div className="absolute right-5 top-5 inline-flex items-center gap-1.5 rounded-full bg-primary px-3 py-1 text-[11px] font-medium text-primary-foreground">
                  <Sparkles className="h-3 w-3" />
                  {plan.badge}
                </div>
              )}

              <div className="min-w-0 pr-28">
                <p className="truncate text-xs uppercase tracking-wider text-primary">
                  {plan.subtitle}
                </p>

                <h2 className="mt-2 text-2xl font-semibold">
                  {plan.name}
                </h2>
              </div>

              <p className="mt-3 text-sm leading-relaxed text-muted-foreground">
                {plan.description}
              </p>

              <div className="mt-6">
                <p className="text-sm text-muted-foreground line-through">
                  {plan.oldPrice}
                </p>

                <p className="text-4xl font-bold tracking-tight">
                  {plan.price}
                </p>

                <p className="mt-1 text-xs text-muted-foreground">
                  Pagamento único · acesso imediato
                </p>
              </div>

              <ul className="mt-7 flex-1 space-y-3">
                {plan.items.map((item) => (
                  <li
                    key={item}
                    className="flex items-start gap-3 text-sm"
                  >
                    <span className="mt-0.5 grid h-5 w-5 shrink-0 place-items-center rounded-full bg-primary/15 text-primary">
                      <Check className="h-3 w-3" />
                    </span>

                    <span className="min-w-0 text-muted-foreground">
                      {item}
                    </span>
                  </li>
                ))}
              </ul>

              <button
                type="button"
                onClick={() => {
                  void handleCheckout(plan);
                }}
                className={`mt-8 inline-flex w-full items-center justify-center gap-2 rounded-full px-6 py-3.5 text-sm font-medium transition ${
                  plan.highlighted
                    ? "glow bg-primary text-primary-foreground hover:opacity-90"
                    : "border border-border bg-background text-foreground hover:border-primary/40 hover:bg-primary/5"
                }`}
              >
                Quero o {plan.id === "premium" ? "Premium" : "Básico"}
                <ExternalLink className="h-4 w-4" />
              </button>
            </motion.article>
          ))}
        </div>

        <div className="mt-8 rounded-3xl border border-border bg-card/60 p-6">
          <div className="flex items-start gap-3">
            <ShieldCheck className="mt-0.5 h-5 w-5 shrink-0 text-primary" />

            <div>
              <p className="text-sm font-medium">
                Pagamento seguro pela Coyote Pay
              </p>

              <p className="mt-1 text-xs leading-relaxed text-muted-foreground">
                Pix ou cartão. Após a confirmação do pagamento, o sistema
                cria seu acesso e libera o pacote automaticamente.
              </p>
            </div>
          </div>
        </div>

        <p className="mt-6 text-center text-xs text-muted-foreground">
          Já possui acesso?{" "}
          <Link
            to="/auth"
            search={{ mode: "login" }}
            className="font-medium text-primary transition hover:opacity-80"
          >
            Entrar na plataforma
          </Link>
        </p>
      </div>
    </main>
  );
}

function buildCheckoutUrl(
  checkoutUrl: string,
  plan: SubscriptionPlan,
): string {
  const url = new URL(checkoutUrl);
  const currentParams =
    typeof window !== "undefined"
      ? new URLSearchParams(window.location.search)
      : new URLSearchParams();

  const storedAttribution = getStoredAttribution();
  const lastTouch = storedAttribution?.lastTouch;

  for (const parameter of TRACKING_PARAMETERS) {
    const currentValue = normalizeTrackingValue(
      currentParams.get(parameter),
    );

    const storedValue = readStoredTrackingValue(parameter);

    const pixelValue = getPixelAttributionValue(
      parameter,
      lastTouch,
    );

    const value =
      currentValue ??
      storedValue ??
      pixelValue;

    if (value) {
      url.searchParams.set(parameter, value);
    }
  }

  for (const [key, value] of Object.entries(plan.utm)) {
    if (!url.searchParams.get(key)) {
      url.searchParams.set(key, value);
    }
  }

  const fbp = readCookie("_fbp");
  const fbc = readCookie("_fbc");

  if (fbp) url.searchParams.set("fbp", fbp);
  if (fbc) url.searchParams.set("fbc", fbc);

  const source = url.searchParams.get("utm_source");

  if (source) {
    url.searchParams.set(
      "sck",
      [
        source,
        url.searchParams.get("utm_medium") || "",
        url.searchParams.get("utm_campaign") || "",
      ].join("|"),
    );
  }

  return url.toString();
}

function getPixelAttributionValue(
  parameter: (typeof TRACKING_PARAMETERS)[number],
  lastTouch:
    | NonNullable<
        ReturnType<typeof getStoredAttribution>
      >["lastTouch"]
    | undefined,
): string | null {
  if (!lastTouch) {
    return null;
  }

  switch (parameter) {
    case "utm_source":
      return lastTouch.utm_source;

    case "utm_medium":
      return lastTouch.utm_medium;

    case "utm_campaign":
      return lastTouch.utm_campaign;

    case "utm_id":
      return lastTouch.utm_id;

    case "utm_term":
      return lastTouch.utm_term;

    case "utm_content":
      return lastTouch.utm_content;

    case "fbclid":
      return lastTouch.fbclid;

    case "gclid":
      return lastTouch.gclid;

    case "msclkid":
      return lastTouch.msclkid;

    case "ref":
      return lastTouch.ref;

    case "af":
      return lastTouch.af;

    default:
      return null;
  }
}

function readCookie(name: string): string | null {
  if (typeof document === "undefined") {
    return null;
  }

  const match = document.cookie.match(
    new RegExp(`(?:^|; )${name}=([^;]*)`),
  );

  return match ? decodeURIComponent(match[1]) : null;
}

function readStoredTrackingValue(
  parameter: string,
): string | null {
  if (typeof window === "undefined") {
    return null;
  }

  try {
    return normalizeTrackingValue(
      window.localStorage.getItem(
        `manual-stock:tracking:${parameter}`,
      ),
    );
  } catch {
    return null;
  }
}

function normalizeTrackingValue(
  value: string | null,
): string | null {
  if (!value) {
    return null;
  }

  const normalized = value
    .trim()
    .slice(0, 500);

  return normalized || null;
}

function sanitizeCheckoutUrl(
  value: string,
): string {
  try {
    const url = new URL(value);

    const sensitiveParameters = [
      "email",
      "name",
      "phone",
      "cpf",
      "password",
      "token",
      "access_token",
      "refresh_token",
      "code",
    ];

    for (const parameter of sensitiveParameters) {
      url.searchParams.delete(parameter);
    }

    return url.toString();
  } catch {
    return "";
  }
}
