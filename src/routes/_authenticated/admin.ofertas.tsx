import { createFileRoute } from "@tanstack/react-router";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useServerFn } from "@tanstack/react-start";
import { useRef, useState } from "react";
import {
  CheckCircle2,
  Clock3,
  ExternalLink,
  Eye,
  ImagePlus,
  Link2,
  Loader2,
  Megaphone,
  Pause,
  Pencil,
  Play,
  Plus,
  RotateCcw,
  Trash2,
  X,
  XCircle,
} from "lucide-react";
import { toast } from "sonner";

import {
  adminDeleteOffer,
  adminListOffers,
  adminResetOfferResponses,
  adminSaveOffer,
  adminSetOfferActive,
  type AdminOffer,
} from "@/lib/offers.functions";
import { OfferCard, type OfferCardData } from "@/components/offers/OfferCard";
import { OfferModal } from "@/components/offers/OfferModal";
import {
  OFFER_DEFAULTS,
  formatBRL,
  isOfferExpired,
  type OfferPayload,
} from "@/lib/offers.shared";

export const Route = createFileRoute("/_authenticated/admin/ofertas")({
  component: AdminOffersPage,
  errorComponent: ({ error }) => (
    <div className="text-sm text-destructive">
      Erro: {error instanceof Error ? error.message : String(error)}
    </div>
  ),
});

type FormState = Omit<OfferPayload, "price" | "compareAtPrice" | "benefits" | "endsAt"> & {
  id: string | null;
  title: string;
  // campos de texto do formulário, convertidos ao salvar
  priceInput: string;
  compareAtPriceInput: string;
  benefitsText: string;
  endsAtInput: string;
};

const EMPTY_FORM: FormState = {
  ...OFFER_DEFAULTS,
  id: null,
  title: "",
  description: "",
  images: [],
  acceptUrl: "",
  priceInput: "",
  compareAtPriceInput: "",
  benefitsText: "",
  endsAtInput: "",
};

const COLOR_PRESETS = ["#2563eb", "#16a34a", "#dc2626", "#f97316", "#9333ea", "#111111"];

/** "1.297,90" | "97.90" | "97" -> número (ou null se vazio). */
function parsePrice(value: string): number | null {
  const raw = value.trim().replace(/[^\d.,]/g, "");
  if (!raw) return null;

  const normalized = raw.includes(",")
    ? raw.replace(/\./g, "").replace(",", ".")
    : raw;

  const number = Number(normalized);
  return Number.isFinite(number) ? Math.round(number * 100) / 100 : null;
}

function priceToInput(value: number | null): string {
  return value == null ? "" : value.toFixed(2).replace(".", ",");
}

/** ISO -> valor do <input type="datetime-local"> no fuso do navegador. */
function isoToLocalInput(iso: string | null): string {
  if (!iso) return "";
  const date = new Date(iso);
  const offset = date.getTimezoneOffset() * 60000;
  return new Date(date.getTime() - offset).toISOString().slice(0, 16);
}

function formToCard(form: FormState): OfferCardData & { showCloseButton: boolean } {
  return {
    ...form,
    price: parsePrice(form.priceInput),
    compareAtPrice: parsePrice(form.compareAtPriceInput),
    benefits: form.benefitsText.split("\n").map((b) => b.trim()).filter(Boolean),
    endsAt: form.endsAtInput ? new Date(form.endsAtInput).toISOString() : null,
  };
}

const MAX_IMAGES = 6;

/**
 * Redimensiona e comprime a imagem no navegador (WebP, até 1200px),
 * para ser guardada junto com a oferta sem precisar de storage.
 */
async function compressImage(file: File): Promise<string> {
  const dataUrl = await new Promise<string>((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(String(reader.result));
    reader.onerror = () => reject(new Error("Não foi possível ler a imagem."));
    reader.readAsDataURL(file);
  });

  const image = await new Promise<HTMLImageElement>((resolve, reject) => {
    const img = new Image();
    img.onload = () => resolve(img);
    img.onerror = () => reject(new Error("Formato de imagem não suportado."));
    img.src = dataUrl;
  });

  const attempts: Array<[number, number]> = [
    [1200, 0.82],
    [1000, 0.72],
    [800, 0.62],
  ];

  let result = dataUrl;

  for (const [maxSide, quality] of attempts) {
    const scale = Math.min(1, maxSide / Math.max(image.width, image.height));
    const canvas = document.createElement("canvas");
    canvas.width = Math.round(image.width * scale);
    canvas.height = Math.round(image.height * scale);

    const ctx = canvas.getContext("2d");
    if (!ctx) break;

    ctx.drawImage(image, 0, 0, canvas.width, canvas.height);
    result = canvas.toDataURL("image/webp", quality);

    if (!result.startsWith("data:image/webp")) {
      result = canvas.toDataURL("image/jpeg", quality);
    }

    // ~350 KB por imagem
    if (result.length < 480_000) break;
  }

  return result;
}

function AdminOffersPage() {
  const queryClient = useQueryClient();
  const listOffers = useServerFn(adminListOffers);
  const saveOffer = useServerFn(adminSaveOffer);
  const setActive = useServerFn(adminSetOfferActive);
  const deleteOffer = useServerFn(adminDeleteOffer);
  const resetResponses = useServerFn(adminResetOfferResponses);

  const [form, setForm] = useState<FormState>(EMPTY_FORM);
  const [formOpen, setFormOpen] = useState(false);
  const [imageUrlInput, setImageUrlInput] = useState("");
  const [processingImages, setProcessingImages] = useState(false);
  const [fullPreview, setFullPreview] = useState(false);
  const fileInputRef = useRef<HTMLInputElement>(null);

  const offersQuery = useQuery({
    queryKey: ["admin", "offers"],
    queryFn: () => listOffers(),
  });

  const invalidate = () => {
    queryClient.invalidateQueries({ queryKey: ["admin", "offers"] });
    queryClient.invalidateQueries({ queryKey: ["offers", "pending"] });
  };

  const onError = (error: unknown) =>
    toast.error(error instanceof Error ? error.message : "Ocorreu um erro.");

  const saveMutation = useMutation({
    mutationFn: (data: FormState) => {
      const card = formToCard(data);
      return saveOffer({
        data: {
          id: data.id,
          title: data.title,
          description: data.description,
          images: data.images,
          acceptUrl: data.acceptUrl.trim(),
          acceptLabel: data.acceptLabel.trim() || "Aceitar",
          declineLabel: data.declineLabel.trim() || "Recusar",
          active: data.active,
          openInNewTab: data.openInNewTab,
          price: card.price,
          compareAtPrice: card.compareAtPrice,
          pricePeriod: data.pricePeriod,
          installmentsText: data.installmentsText,
          badgeText: data.badgeText,
          accentColor: data.accentColor,
          theme: data.theme,
          layout: data.layout,
          imageFit: data.imageFit,
          imageAspect: data.imageAspect,
          benefits: card.benefits,
          declineStyle: data.declineStyle,
          showCloseButton: data.showCloseButton,
          endsAt: card.endsAt,
          showCountdown: data.showCountdown,
        },
      });
    },
    onSuccess: () => {
      toast.success(form.id ? "Oferta atualizada." : "Oferta criada.");
      closeForm();
      invalidate();
    },
    onError,
  });

  const toggleMutation = useMutation({
    mutationFn: (input: { offerId: string; active: boolean }) => setActive({ data: input }),
    onSuccess: (_r, v) => {
      toast.success(v.active ? "Oferta ativada." : "Oferta pausada.");
      invalidate();
    },
    onError,
  });

  const deleteMutation = useMutation({
    mutationFn: (offerId: string) => deleteOffer({ data: { offerId } }),
    onSuccess: () => {
      toast.success("Oferta excluída.");
      invalidate();
    },
    onError,
  });

  const resetMutation = useMutation({
    mutationFn: (offerId: string) => resetResponses({ data: { offerId } }),
    onSuccess: () => {
      toast.success("Respostas zeradas. A oferta volta a aparecer para todos.");
      invalidate();
    },
    onError,
  });

  function update<K extends keyof FormState>(key: K, value: FormState[K]) {
    setForm((current) => ({ ...current, [key]: value }));
  }

  function openNew() {
    setForm(EMPTY_FORM);
    setImageUrlInput("");
    setFormOpen(true);
    window.scrollTo({ top: 0, behavior: "smooth" });
  }

  function openEdit(offer: AdminOffer) {
    const { acceptedCount: _a, declinedCount: _d, createdAt: _c, price, compareAtPrice, benefits, endsAt, ...rest } = offer;
    setForm({
      ...EMPTY_FORM,
      ...rest,
      priceInput: priceToInput(price),
      compareAtPriceInput: priceToInput(compareAtPrice),
      benefitsText: benefits.join("\n"),
      endsAtInput: isoToLocalInput(endsAt),
    });
    setImageUrlInput("");
    setFormOpen(true);
    window.scrollTo({ top: 0, behavior: "smooth" });
  }

  function closeForm() {
    setForm(EMPTY_FORM);
    setFormOpen(false);
  }

  async function handleFiles(files: FileList | null) {
    if (!files || files.length === 0) return;

    const room = MAX_IMAGES - form.images.length;
    if (room <= 0) {
      toast.error(`Use no máximo ${MAX_IMAGES} imagens.`);
      return;
    }

    setProcessingImages(true);
    try {
      const selected = Array.from(files)
        .filter((file) => file.type.startsWith("image/"))
        .slice(0, room);

      const compressed: string[] = [];
      for (const file of selected) {
        compressed.push(await compressImage(file));
      }

      setForm((current) => ({ ...current, images: [...current.images, ...compressed] }));
    } catch (error) {
      onError(error);
    } finally {
      setProcessingImages(false);
      if (fileInputRef.current) fileInputRef.current.value = "";
    }
  }

  function addImageUrl() {
    const url = imageUrlInput.trim();
    if (!/^https?:\/\//i.test(url)) {
      toast.error("Cole uma URL de imagem começando com http:// ou https://");
      return;
    }
    if (form.images.length >= MAX_IMAGES) {
      toast.error(`Use no máximo ${MAX_IMAGES} imagens.`);
      return;
    }
    update("images", [...form.images, url]);
    setImageUrlInput("");
  }

  function moveImage(index: number, direction: -1 | 1) {
    const target = index + direction;
    if (target < 0 || target >= form.images.length) return;
    const next = [...form.images];
    [next[index], next[target]] = [next[target], next[index]];
    update("images", next);
  }

  function handleSubmit(event: React.FormEvent) {
    event.preventDefault();
    if (form.title.trim().length < 2) {
      toast.error("Informe o título da oferta.");
      return;
    }
    if (!/^https?:\/\/.+/i.test(form.acceptUrl.trim())) {
      toast.error("Informe a URL do botão Aceitar (http:// ou https://).");
      return;
    }
    if (form.priceInput.trim() && parsePrice(form.priceInput) == null) {
      toast.error("Preço inválido. Use o formato 97,90");
      return;
    }
    if (form.compareAtPriceInput.trim() && parsePrice(form.compareAtPriceInput) == null) {
      toast.error("Preço \"de\" inválido. Use o formato 197,90");
      return;
    }
    saveMutation.mutate(form);
  }

  const offers = offersQuery.data ?? [];
  const inputClass =
    "w-full rounded-xl border border-border bg-background px-3 py-2.5 text-sm outline-none transition focus:border-primary/50 focus:ring-2 focus:ring-primary/15";

  return (
    <div className="space-y-6">
      <div className="flex flex-col gap-3 sm:flex-row sm:items-end sm:justify-between">
        <div>
          <h1 className="text-2xl font-semibold tracking-tight">Ofertas</h1>
          <p className="mt-1 text-sm text-muted-foreground">
            Crie ofertas que aparecem em um popup para os usuários, com botões de aceitar e recusar.
          </p>
        </div>

        {!formOpen && (
          <button
            type="button"
            onClick={openNew}
            className="inline-flex min-h-11 items-center justify-center gap-2 rounded-xl bg-primary px-4 text-sm font-semibold text-primary-foreground shadow-sm transition hover:opacity-90"
          >
            <Plus className="h-4 w-4" />
            Nova oferta
          </button>
        )}
      </div>

      {formOpen && (
        <div className="grid gap-6 rounded-3xl border border-border bg-card p-4 sm:p-6 lg:grid-cols-[minmax(0,1fr)_400px]">
          <form onSubmit={handleSubmit} className="space-y-5">
            <div className="flex items-center justify-between">
              <h2 className="text-base font-semibold">
                {form.id ? "Editar oferta" : "Nova oferta"}
              </h2>
              <button
                type="button"
                onClick={closeForm}
                className="grid h-9 w-9 place-items-center rounded-xl text-muted-foreground transition hover:bg-muted hover:text-foreground"
                aria-label="Fechar formulário"
              >
                <X className="h-4 w-4" />
              </button>
            </div>

            <label className="block space-y-1.5">
              <span className="text-xs font-medium text-muted-foreground">Título *</span>
              <input
                className={inputClass}
                value={form.title}
                maxLength={180}
                onChange={(e) => update("title", e.target.value)}
                placeholder="Ex.: Plano anual com 40% de desconto"
              />
            </label>

            <label className="block space-y-1.5">
              <span className="text-xs font-medium text-muted-foreground">Descrição</span>
              <textarea
                className={`${inputClass} min-h-28 resize-y`}
                value={form.description}
                maxLength={4000}
                onChange={(e) => update("description", e.target.value)}
                placeholder="Explique a oferta para o usuário."
              />
            </label>

            <label className="block space-y-1.5">
              <span className="text-xs font-medium text-muted-foreground">
                Benefícios (um por linha, aparecem com ✓)
              </span>
              <textarea
                className={`${inputClass} min-h-20 resize-y`}
                value={form.benefitsText}
                onChange={(e) => update("benefitsText", e.target.value)}
                placeholder={"Acesso a todos os manuais\nDownloads ilimitados\nSuporte prioritário"}
              />
            </label>

            <div className="space-y-2">
              <span className="text-xs font-medium text-muted-foreground">
                Imagens ({form.images.length}/{MAX_IMAGES})
              </span>

              {form.images.length > 0 && (
                <div className="grid grid-cols-3 gap-2 sm:grid-cols-4">
                  {form.images.map((src, index) => (
                    <div
                      key={`${index}-${src.slice(-24)}`}
                      className="group relative aspect-square overflow-hidden rounded-xl border border-border bg-muted"
                    >
                      <img src={src} alt="" className="h-full w-full object-cover" />
                      {index === 0 && (
                        <span className="absolute left-1.5 top-1.5 rounded-md bg-black/55 px-1.5 py-0.5 text-[10px] font-medium text-white">
                          Capa
                        </span>
                      )}
                      <div className="absolute inset-x-0 bottom-0 flex justify-between bg-gradient-to-t from-black/60 to-transparent p-1.5">
                        <div className="flex gap-1">
                          <button
                            type="button"
                            onClick={() => moveImage(index, -1)}
                            disabled={index === 0}
                            className="grid h-6 w-6 place-items-center rounded-md bg-white/85 text-xs text-black disabled:opacity-40"
                            aria-label="Mover para a esquerda"
                          >
                            ‹
                          </button>
                          <button
                            type="button"
                            onClick={() => moveImage(index, 1)}
                            disabled={index === form.images.length - 1}
                            className="grid h-6 w-6 place-items-center rounded-md bg-white/85 text-xs text-black disabled:opacity-40"
                            aria-label="Mover para a direita"
                          >
                            ›
                          </button>
                        </div>
                        <button
                          type="button"
                          onClick={() =>
                            update(
                              "images",
                              form.images.filter((_, i) => i !== index),
                            )
                          }
                          className="grid h-6 w-6 place-items-center rounded-md bg-destructive text-destructive-foreground"
                          aria-label="Remover imagem"
                        >
                          <X className="h-3.5 w-3.5" />
                        </button>
                      </div>
                    </div>
                  ))}
                </div>
              )}

              <div className="flex flex-col gap-2 sm:flex-row">
                <button
                  type="button"
                  onClick={() => fileInputRef.current?.click()}
                  disabled={processingImages || form.images.length >= MAX_IMAGES}
                  className="inline-flex min-h-11 items-center justify-center gap-2 rounded-xl border border-dashed border-primary/40 bg-primary/5 px-4 text-sm font-medium text-primary transition hover:bg-primary/10 disabled:cursor-not-allowed disabled:opacity-60"
                >
                  {processingImages ? (
                    <Loader2 className="h-4 w-4 animate-spin" />
                  ) : (
                    <ImagePlus className="h-4 w-4" />
                  )}
                  Enviar imagens
                </button>
                <input
                  ref={fileInputRef}
                  type="file"
                  accept="image/*"
                  multiple
                  className="hidden"
                  onChange={(e) => handleFiles(e.target.files)}
                />

                <div className="flex flex-1 gap-2">
                  <input
                    className={inputClass}
                    value={imageUrlInput}
                    onChange={(e) => setImageUrlInput(e.target.value)}
                    onKeyDown={(e) => {
                      if (e.key === "Enter") {
                        e.preventDefault();
                        addImageUrl();
                      }
                    }}
                    placeholder="ou cole a URL de uma imagem"
                  />
                  <button
                    type="button"
                    onClick={addImageUrl}
                    className="inline-flex min-h-11 shrink-0 items-center gap-1.5 rounded-xl border border-border px-3 text-sm text-muted-foreground transition hover:bg-muted hover:text-foreground"
                  >
                    <Link2 className="h-4 w-4" />
                    Adicionar
                  </button>
                </div>
              </div>
              <p className="text-[11px] text-muted-foreground">
                As imagens enviadas são reduzidas automaticamente. A primeira é a capa.
              </p>
            </div>

            <label className="block space-y-1.5">
              <span className="text-xs font-medium text-muted-foreground">
                URL do botão Aceitar *
              </span>
              <input
                className={inputClass}
                type="url"
                value={form.acceptUrl}
                onChange={(e) => update("acceptUrl", e.target.value)}
                placeholder="https://..."
              />
            </label>

            <div className="grid gap-4 sm:grid-cols-2">
              <label className="block space-y-1.5">
                <span className="text-xs font-medium text-muted-foreground">Texto do botão aceitar</span>
                <input
                  className={inputClass}
                  value={form.acceptLabel}
                  maxLength={40}
                  onChange={(e) => update("acceptLabel", e.target.value)}
                />
              </label>
              <label className="block space-y-1.5">
                <span className="text-xs font-medium text-muted-foreground">Texto do botão recusar</span>
                <input
                  className={inputClass}
                  value={form.declineLabel}
                  maxLength={40}
                  onChange={(e) => update("declineLabel", e.target.value)}
                />
              </label>
            </div>

            <Section title="Preço" hint="Deixe o preço em branco para não mostrar.">
              <div className="grid gap-4 sm:grid-cols-2">
                <Field label="Preço (R$)">
                  <input
                    className={inputClass}
                    inputMode="decimal"
                    value={form.priceInput}
                    onChange={(e) => update("priceInput", e.target.value)}
                    placeholder="97,90"
                  />
                </Field>
                <Field label="Preço antigo / riscado (R$)">
                  <input
                    className={inputClass}
                    inputMode="decimal"
                    value={form.compareAtPriceInput}
                    onChange={(e) => update("compareAtPriceInput", e.target.value)}
                    placeholder="197,90"
                  />
                </Field>
                <Field label="Período">
                  <input
                    className={inputClass}
                    list="offer-period-options"
                    value={form.pricePeriod}
                    maxLength={30}
                    onChange={(e) => update("pricePeriod", e.target.value)}
                    placeholder="/mês, /ano, à vista..."
                  />
                  <datalist id="offer-period-options">
                    <option value="/mês" />
                    <option value="/trimestre" />
                    <option value="/ano" />
                    <option value="à vista" />
                    <option value="pagamento único" />
                  </datalist>
                </Field>
                <Field label="Texto de parcelamento">
                  <input
                    className={inputClass}
                    value={form.installmentsText}
                    maxLength={80}
                    onChange={(e) => update("installmentsText", e.target.value)}
                    placeholder="ou 12x de R$ 9,90 sem juros"
                  />
                </Field>
              </div>
              <p className="text-[11px] text-muted-foreground">
                Com preço antigo maior que o atual, o selo de desconto (-X%) aparece sozinho.
              </p>
            </Section>

            <Section title="Aparência">
              <div className="grid gap-4 sm:grid-cols-2">
                <Field label="Selo no topo">
                  <input
                    className={inputClass}
                    value={form.badgeText}
                    maxLength={40}
                    onChange={(e) => update("badgeText", e.target.value)}
                    placeholder="Oferta exclusiva"
                  />
                </Field>

                <Field label="Cor principal (botão, selo e preço)">
                  <div className="flex flex-wrap items-center gap-2">
                    <button
                      type="button"
                      onClick={() => update("accentColor", "")}
                      className={`h-9 rounded-lg border px-2.5 text-xs transition ${
                        form.accentColor === "" ? "border-primary ring-2 ring-primary/25" : "border-border"
                      }`}
                    >
                      Padrão
                    </button>
                    {COLOR_PRESETS.map((color) => (
                      <button
                        key={color}
                        type="button"
                        onClick={() => update("accentColor", color)}
                        className={`h-9 w-9 rounded-lg border transition ${
                          form.accentColor.toLowerCase() === color
                            ? "border-foreground ring-2 ring-foreground/25"
                            : "border-black/10"
                        }`}
                        style={{ backgroundColor: color }}
                        aria-label={`Cor ${color}`}
                      />
                    ))}
                    <input
                      type="color"
                      value={form.accentColor || "#2563eb"}
                      onChange={(e) => update("accentColor", e.target.value)}
                      className="h-9 w-11 cursor-pointer rounded-lg border border-border bg-background p-1"
                      aria-label="Escolher outra cor"
                    />
                  </div>
                </Field>

                <Field label="Tema">
                  <Segmented
                    value={form.theme}
                    onChange={(v) => update("theme", v)}
                    options={[
                      ["light", "Claro"],
                      ["dark", "Escuro"],
                    ]}
                  />
                </Field>

                <Field label="Layout">
                  <Segmented
                    value={form.layout}
                    onChange={(v) => update("layout", v)}
                    options={[
                      ["vertical", "Imagem em cima"],
                      ["horizontal", "Imagem ao lado"],
                    ]}
                  />
                </Field>

                <Field label="Formato da imagem">
                  <Segmented
                    value={form.imageAspect}
                    onChange={(v) => update("imageAspect", v)}
                    options={[
                      ["wide", "Paisagem"],
                      ["square", "Quadrada"],
                      ["portrait", "Retrato"],
                    ]}
                  />
                </Field>

                <Field label="Encaixe da imagem">
                  <Segmented
                    value={form.imageFit}
                    onChange={(v) => update("imageFit", v)}
                    options={[
                      ["cover", "Preencher"],
                      ["contain", "Mostrar inteira"],
                    ]}
                  />
                </Field>

                <Field label="Botão recusar">
                  <Segmented
                    value={form.declineStyle}
                    onChange={(v) => update("declineStyle", v)}
                    options={[
                      ["button", "Botão"],
                      ["link", "Link discreto"],
                    ]}
                  />
                </Field>
              </div>

              <Toggle
                checked={form.showCloseButton}
                onChange={(v) => update("showCloseButton", v)}
                label="Mostrar botão de fechar (X)"
                hint="Sem ele, o usuário precisa aceitar ou recusar."
              />
            </Section>

            <Section title="Validade">
              <div className="grid gap-4 sm:grid-cols-2">
                <Field label="Termina em (opcional)">
                  <div className="flex gap-2">
                    <input
                      type="datetime-local"
                      className={inputClass}
                      value={form.endsAtInput}
                      onChange={(e) => update("endsAtInput", e.target.value)}
                    />
                    {form.endsAtInput && (
                      <button
                        type="button"
                        onClick={() => update("endsAtInput", "")}
                        className="grid h-11 w-11 shrink-0 place-items-center rounded-xl border border-border text-muted-foreground hover:bg-muted"
                        aria-label="Limpar data"
                      >
                        <X className="h-4 w-4" />
                      </button>
                    )}
                  </div>
                </Field>
                <div className="flex items-end pb-2">
                  <Toggle
                    checked={form.showCountdown}
                    onChange={(v) => update("showCountdown", v)}
                    label="Mostrar contagem regressiva"
                    disabled={!form.endsAtInput}
                  />
                </div>
              </div>
              <p className="text-[11px] text-muted-foreground">
                Depois dessa data a oferta some sozinha para os usuários.
              </p>
            </Section>

            <div className="flex flex-col gap-3 sm:flex-row sm:gap-6">
              <label className="inline-flex cursor-pointer items-center gap-2 text-sm">
                <input
                  type="checkbox"
                  className="h-4 w-4 accent-[var(--primary)]"
                  checked={form.active}
                  onChange={(e) => update("active", e.target.checked)}
                />
                Oferta ativa (aparece para os usuários)
              </label>
              <label className="inline-flex cursor-pointer items-center gap-2 text-sm">
                <input
                  type="checkbox"
                  className="h-4 w-4 accent-[var(--primary)]"
                  checked={form.openInNewTab}
                  onChange={(e) => update("openInNewTab", e.target.checked)}
                />
                Abrir link em nova aba
              </label>
            </div>

            <div className="flex flex-col-reverse gap-2 border-t border-border pt-4 sm:flex-row sm:justify-end">
              <button
                type="button"
                onClick={closeForm}
                className="inline-flex min-h-11 items-center justify-center rounded-xl border border-border px-4 text-sm text-muted-foreground transition hover:bg-muted hover:text-foreground"
              >
                Cancelar
              </button>
              <button
                type="submit"
                disabled={saveMutation.isPending || processingImages}
                className="inline-flex min-h-11 items-center justify-center gap-2 rounded-xl bg-primary px-5 text-sm font-semibold text-primary-foreground transition hover:opacity-90 disabled:opacity-60"
              >
                {saveMutation.isPending && <Loader2 className="h-4 w-4 animate-spin" />}
                {form.id ? "Salvar alterações" : "Publicar oferta"}
              </button>
            </div>
          </form>

          <div className="space-y-2 lg:sticky lg:top-24 lg:self-start">
            <div className="flex items-center justify-between">
              <span className="text-xs font-medium text-muted-foreground">Pré-visualização</span>
              <button
                type="button"
                onClick={() => setFullPreview(true)}
                className="inline-flex items-center gap-1.5 rounded-lg px-2 py-1 text-xs font-medium text-primary transition hover:bg-primary/10"
              >
                <Eye className="h-3.5 w-3.5" />
                Ver em tamanho real
              </button>
            </div>
            <div className="max-h-[calc(100vh-8rem)] overflow-y-auto rounded-3xl bg-muted/60 p-3">
              <OfferCard offer={formToCard(form)} preview />
            </div>
            {form.layout === "horizontal" && (
              <p className="text-[11px] text-muted-foreground">
                Imagem ao lado aparece em telas largas. No celular e nesta prévia fica empilhada.
              </p>
            )}
          </div>

          <OfferModal
            offer={formToCard(form)}
            open={fullPreview}
            onClose={() => setFullPreview(false)}
            preview
          />
        </div>
      )}

      {offersQuery.isLoading ? (
        <div className="flex items-center gap-2 py-10 text-sm text-muted-foreground">
          <Loader2 className="h-4 w-4 animate-spin" />
          Carregando ofertas...
        </div>
      ) : offersQuery.isError ? (
        <div className="rounded-2xl border border-destructive/30 bg-destructive/5 p-4 text-sm text-destructive">
          {offersQuery.error instanceof Error
            ? offersQuery.error.message
            : "Erro ao carregar ofertas."}
        </div>
      ) : offers.length === 0 ? (
        !formOpen && (
          <div className="grid place-items-center rounded-3xl border border-dashed border-border bg-card px-6 py-14 text-center">
            <div className="grid h-12 w-12 place-items-center rounded-2xl bg-primary/10 text-primary">
              <Megaphone className="h-5 w-5" />
            </div>
            <h2 className="mt-4 text-base font-semibold">Nenhuma oferta ainda</h2>
            <p className="mt-1 max-w-sm text-sm text-muted-foreground">
              Crie a primeira oferta. Ela aparece em um popup para cada usuário até ele aceitar ou recusar.
            </p>
            <button
              type="button"
              onClick={openNew}
              className="mt-5 inline-flex min-h-11 items-center gap-2 rounded-xl bg-primary px-4 text-sm font-semibold text-primary-foreground"
            >
              <Plus className="h-4 w-4" />
              Nova oferta
            </button>
          </div>
        )
      ) : (
        <div className="grid gap-4 md:grid-cols-2 xl:grid-cols-3">
          {offers.map((offer) => (
            <article
              key={offer.id}
              className="flex flex-col overflow-hidden rounded-3xl border border-border bg-card"
            >
              <div className="relative aspect-[16/9] bg-muted">
                {offer.images[0] ? (
                  <img src={offer.images[0]} alt="" className="h-full w-full object-cover" />
                ) : (
                  <div className="grid h-full place-items-center text-muted-foreground">
                    <Megaphone className="h-6 w-6" />
                  </div>
                )}
                <span
                  className={`absolute left-3 top-3 rounded-full px-2.5 py-1 text-[11px] font-semibold text-white ${
                    isOfferExpired(offer)
                      ? "bg-amber-600"
                      : offer.active
                        ? "bg-emerald-500"
                        : "bg-black/60"
                  }`}
                >
                  {isOfferExpired(offer) ? "Encerrada" : offer.active ? "Ativa" : "Pausada"}
                </span>
                {offer.images.length > 1 && (
                  <span className="absolute right-3 top-3 rounded-full bg-black/55 px-2 py-1 text-[11px] text-white">
                    {offer.images.length} imagens
                  </span>
                )}
              </div>

              <div className="flex flex-1 flex-col gap-3 p-4">
                <div>
                  <h3 className="line-clamp-2 font-semibold leading-snug">{offer.title}</h3>
                  {offer.description && (
                    <p className="mt-1 line-clamp-2 text-sm text-muted-foreground">
                      {offer.description}
                    </p>
                  )}
                </div>

                {(offer.price != null || offer.endsAt) && (
                  <div className="flex flex-wrap items-center gap-x-3 gap-y-1 text-sm">
                    {offer.price != null && (
                      <span className="font-semibold">
                        {offer.compareAtPrice != null && offer.compareAtPrice > offer.price && (
                          <span className="mr-1.5 text-xs font-normal text-muted-foreground line-through">
                            {formatBRL(offer.compareAtPrice)}
                          </span>
                        )}
                        {formatBRL(offer.price)}
                        {offer.pricePeriod && (
                          <span className="ml-1 text-xs font-normal text-muted-foreground">
                            {offer.pricePeriod}
                          </span>
                        )}
                      </span>
                    )}
                    {offer.endsAt && (
                      <span className="inline-flex items-center gap-1 text-xs text-muted-foreground">
                        <Clock3 className="h-3.5 w-3.5" />
                        até {new Date(offer.endsAt).toLocaleString("pt-BR", { dateStyle: "short", timeStyle: "short" })}
                      </span>
                    )}
                  </div>
                )}

                <a
                  href={offer.acceptUrl}
                  target="_blank"
                  rel="noreferrer"
                  className="inline-flex max-w-full items-center gap-1.5 truncate text-xs text-primary hover:underline"
                >
                  <ExternalLink className="h-3.5 w-3.5 shrink-0" />
                  <span className="truncate">{offer.acceptUrl}</span>
                </a>

                <div className="grid grid-cols-2 gap-2">
                  <div className="rounded-xl bg-emerald-500/10 px-3 py-2">
                    <div className="flex items-center gap-1.5 text-[11px] text-emerald-700">
                      <CheckCircle2 className="h-3.5 w-3.5" />
                      Aceitaram
                    </div>
                    <div className="text-lg font-semibold">{offer.acceptedCount}</div>
                  </div>
                  <div className="rounded-xl bg-destructive/10 px-3 py-2">
                    <div className="flex items-center gap-1.5 text-[11px] text-destructive">
                      <XCircle className="h-3.5 w-3.5" />
                      Recusaram
                    </div>
                    <div className="text-lg font-semibold">{offer.declinedCount}</div>
                  </div>
                </div>

                <div className="mt-auto flex flex-wrap gap-2 border-t border-border pt-3">
                  <button
                    type="button"
                    onClick={() => openEdit(offer)}
                    className="inline-flex min-h-9 items-center gap-1.5 rounded-lg border border-border px-3 text-xs font-medium transition hover:bg-muted"
                  >
                    <Pencil className="h-3.5 w-3.5" />
                    Editar
                  </button>
                  <button
                    type="button"
                    onClick={() =>
                      toggleMutation.mutate({ offerId: offer.id, active: !offer.active })
                    }
                    disabled={toggleMutation.isPending}
                    className="inline-flex min-h-9 items-center gap-1.5 rounded-lg border border-border px-3 text-xs font-medium transition hover:bg-muted disabled:opacity-60"
                  >
                    {offer.active ? (
                      <Pause className="h-3.5 w-3.5" />
                    ) : (
                      <Play className="h-3.5 w-3.5" />
                    )}
                    {offer.active ? "Pausar" : "Ativar"}
                  </button>
                  <button
                    type="button"
                    onClick={() => {
                      if (
                        window.confirm(
                          "Zerar as respostas? A oferta voltará a aparecer para quem já respondeu.",
                        )
                      ) {
                        resetMutation.mutate(offer.id);
                      }
                    }}
                    disabled={resetMutation.isPending}
                    className="inline-flex min-h-9 items-center gap-1.5 rounded-lg border border-border px-3 text-xs font-medium transition hover:bg-muted disabled:opacity-60"
                    title="Mostrar de novo para todos"
                  >
                    <RotateCcw className="h-3.5 w-3.5" />
                    Zerar
                  </button>
                  <button
                    type="button"
                    onClick={() => {
                      if (window.confirm(`Excluir a oferta "${offer.title}"?`)) {
                        deleteMutation.mutate(offer.id);
                      }
                    }}
                    disabled={deleteMutation.isPending}
                    className="ml-auto inline-flex min-h-9 items-center gap-1.5 rounded-lg px-3 text-xs font-medium text-destructive transition hover:bg-destructive/10 disabled:opacity-60"
                  >
                    <Trash2 className="h-3.5 w-3.5" />
                    Excluir
                  </button>
                </div>
              </div>
            </article>
          ))}
        </div>
      )}
    </div>
  );
}

function Section({
  title,
  hint,
  children,
}: {
  title: string;
  hint?: string;
  children: React.ReactNode;
}) {
  return (
    <fieldset className="space-y-3 rounded-2xl border border-border p-4">
      <legend className="px-1 text-sm font-semibold">{title}</legend>
      {hint && <p className="-mt-1 text-[11px] text-muted-foreground">{hint}</p>}
      {children}
    </fieldset>
  );
}

function Field({ label, children }: { label: string; children: React.ReactNode }) {
  return (
    <div className="block space-y-1.5">
      <span className="text-xs font-medium text-muted-foreground">{label}</span>
      {children}
    </div>
  );
}

function Segmented<T extends string>({
  value,
  onChange,
  options,
}: {
  value: T;
  onChange: (value: T) => void;
  options: Array<[T, string]>;
}) {
  return (
    <div className="flex rounded-xl border border-border bg-muted/50 p-1">
      {options.map(([optionValue, label]) => (
        <button
          key={optionValue}
          type="button"
          onClick={() => onChange(optionValue)}
          className={`min-h-9 flex-1 rounded-lg px-2 text-xs font-medium transition ${
            value === optionValue
              ? "bg-background text-foreground shadow-sm"
              : "text-muted-foreground hover:text-foreground"
          }`}
        >
          {label}
        </button>
      ))}
    </div>
  );
}

function Toggle({
  checked,
  onChange,
  label,
  hint,
  disabled,
}: {
  checked: boolean;
  onChange: (value: boolean) => void;
  label: string;
  hint?: string;
  disabled?: boolean;
}) {
  return (
    <label
      className={`flex cursor-pointer items-start gap-2 text-sm ${disabled ? "cursor-not-allowed opacity-50" : ""}`}
    >
      <input
        type="checkbox"
        className="mt-0.5 h-4 w-4 accent-[var(--primary)]"
        checked={checked && !disabled}
        disabled={disabled}
        onChange={(e) => onChange(e.target.checked)}
      />
      <span>
        {label}
        {hint && <span className="block text-[11px] text-muted-foreground">{hint}</span>}
      </span>
    </label>
  );
}
