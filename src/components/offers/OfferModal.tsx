import * as DialogPrimitive from "@radix-ui/react-dialog";
import { X } from "lucide-react";

import { OfferCard, type OfferCardData } from "./OfferCard";

type OfferModalProps = {
  offer: OfferCardData & { showCloseButton: boolean };
  open: boolean;
  onClose: () => void;
  onAccept?: () => void;
  onDecline?: () => void;
  busy?: "accepted" | "declined" | null;
  preview?: boolean;
};

/**
 * Janela do popup de oferta. Sem o botão de fechar,
 * o usuário precisa escolher aceitar ou recusar.
 */
export function OfferModal({
  offer,
  open,
  onClose,
  onAccept,
  onDecline,
  busy,
  preview,
}: OfferModalProps) {
  const wide = offer.layout === "horizontal" && offer.images.some(Boolean);
  const dismissible = offer.showCloseButton || preview;

  return (
    <DialogPrimitive.Root
      open={open}
      onOpenChange={(next) => {
        if (!next && dismissible) onClose();
      }}
    >
      <DialogPrimitive.Portal>
        <DialogPrimitive.Overlay className="fixed inset-0 z-[60] bg-black/60 backdrop-blur-sm data-[state=open]:animate-in data-[state=open]:fade-in-0" />

        <DialogPrimitive.Content
          className={`fixed left-1/2 top-1/2 z-[61] max-h-[92vh] w-[calc(100%-2rem)] -translate-x-1/2 -translate-y-1/2 overflow-y-auto rounded-3xl shadow-2xl outline-none data-[state=open]:animate-in data-[state=open]:fade-in-0 data-[state=open]:zoom-in-95 ${
            wide ? "max-w-3xl" : "max-w-lg"
          }`}
          aria-describedby={undefined}
          onEscapeKeyDown={(e) => {
            if (!dismissible) e.preventDefault();
          }}
          onInteractOutside={(e) => {
            if (!dismissible) e.preventDefault();
          }}
        >
          <DialogPrimitive.Title className="sr-only">{offer.title}</DialogPrimitive.Title>

          <OfferCard
            offer={offer}
            onAccept={onAccept}
            onDecline={onDecline}
            busy={busy}
            preview={preview}
          />

          {dismissible && (
            <DialogPrimitive.Close
              className="absolute right-3 top-3 grid h-9 w-9 place-items-center rounded-full bg-black/45 text-white backdrop-blur transition hover:bg-black/60"
              aria-label="Fechar"
            >
              <X className="h-4 w-4" />
            </DialogPrimitive.Close>
          )}
        </DialogPrimitive.Content>
      </DialogPrimitive.Portal>
    </DialogPrimitive.Root>
  );
}
