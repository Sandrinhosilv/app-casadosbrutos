// Tipos e utilitários das ofertas usados no navegador e no servidor.

export type OfferAction = "accepted" | "declined";

export type OfferTheme = "light" | "dark";
export type OfferLayout = "vertical" | "horizontal";
export type OfferImageFit = "cover" | "contain";
export type OfferImageAspect = "wide" | "square" | "portrait";
export type OfferDeclineStyle = "button" | "link";

export type OfferPayload = {
  description: string;
  images: string[];
  acceptUrl: string;
  acceptLabel: string;
  declineLabel: string;
  active: boolean;
  openInNewTab: boolean;

  // preço
  price: number | null;
  compareAtPrice: number | null;
  pricePeriod: string;
  installmentsText: string;

  // aparência
  badgeText: string;
  accentColor: string;
  theme: OfferTheme;
  layout: OfferLayout;
  imageFit: OfferImageFit;
  imageAspect: OfferImageAspect;
  benefits: string[];
  declineStyle: OfferDeclineStyle;
  showCloseButton: boolean;

  // validade
  endsAt: string | null;
  showCountdown: boolean;
};

export const OFFER_DEFAULTS: Omit<OfferPayload, "description" | "images" | "acceptUrl"> = {
  acceptLabel: "Aceitar",
  declineLabel: "Recusar",
  active: true,
  openInNewTab: true,
  price: null,
  compareAtPrice: null,
  pricePeriod: "",
  installmentsText: "",
  badgeText: "",
  accentColor: "",
  theme: "light",
  layout: "vertical",
  imageFit: "cover",
  imageAspect: "wide",
  benefits: [],
  declineStyle: "button",
  showCloseButton: true,
  endsAt: null,
  showCountdown: false,
};

export function isOfferExpired(offer: Pick<OfferPayload, "endsAt">, now = Date.now()): boolean {
  return Boolean(offer.endsAt && new Date(offer.endsAt).getTime() <= now);
}

export function formatBRL(value: number): string {
  return value.toLocaleString("pt-BR", { style: "currency", currency: "BRL" });
}

export function getDiscountPercent(price: number | null, compareAtPrice: number | null): number | null {
  if (price == null || compareAtPrice == null || compareAtPrice <= price || compareAtPrice <= 0) {
    return null;
  }

  return Math.round((1 - price / compareAtPrice) * 100);
}

/** Cor do texto (preto ou branco) que contrasta com a cor de fundo. */
export function getContrastText(hex: string): string {
  const match = /^#([0-9a-f]{6})$/i.exec(hex);
  if (!match) return "#ffffff";

  const n = parseInt(match[1], 16);
  const [r, g, b] = [(n >> 16) & 255, (n >> 8) & 255, n & 255].map((c) => {
    const v = c / 255;
    return v <= 0.03928 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4;
  });

  const luminance = 0.2126 * r + 0.7152 * g + 0.0722 * b;
  return luminance > 0.45 ? "#111111" : "#ffffff";
}
