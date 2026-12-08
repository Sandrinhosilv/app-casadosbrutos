import { useMemo, useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useServerFn } from "@tanstack/react-start";
import { toast } from "sonner";

import {
  getPendingOffers,
  respondToOffer,
  type Offer,
  type OfferAction,
} from "@/lib/offers.functions";
import { isOfferExpired } from "@/lib/offers.shared";
import { OfferModal } from "./OfferModal";

const DISMISSED_KEY = "ms:offers:dismissed";

function readDismissed(): string[] {
  try {
    const raw = sessionStorage.getItem(DISMISSED_KEY);
    return raw ? (JSON.parse(raw) as string[]) : [];
  } catch {
    return [];
  }
}

function writeDismissed(ids: string[]) {
  try {
    sessionStorage.setItem(DISMISSED_KEY, JSON.stringify(ids));
  } catch {
    // sem armazenamento disponível: só não lembra o fechamento
  }
}

/**
 * Mostra ao usuário, em um popup, as ofertas ativas que ele
 * ainda não aceitou nem recusou (uma por vez).
 * Fechar no "X" esconde a oferta só até a próxima sessão.
 */
export function OfferPopup() {
  const queryClient = useQueryClient();
  const fetchPending = useServerFn(getPendingOffers);
  const respond = useServerFn(respondToOffer);

  const [dismissed, setDismissed] = useState<string[]>(() => readDismissed());
  const [answered, setAnswered] = useState<string[]>([]);

  const offersQuery = useQuery({
    queryKey: ["offers", "pending"],
    queryFn: () => fetchPending(),
    staleTime: 5 * 60 * 1000,
    refetchOnWindowFocus: false,
    retry: 1,
  });

  const offer: Offer | undefined = useMemo(
    () =>
      (offersQuery.data ?? []).find(
        (item) =>
          !dismissed.includes(item.id) &&
          !answered.includes(item.id) &&
          !isOfferExpired(item),
      ),
    [offersQuery.data, dismissed, answered],
  );

  const mutation = useMutation({
    mutationFn: (input: { offerId: string; action: OfferAction }) =>
      respond({ data: input }),
    onSuccess: (_result, variables) => {
      setAnswered((current) => [...current, variables.offerId]);
      queryClient.invalidateQueries({ queryKey: ["offers", "pending"] });
    },
    onError: (error) => {
      toast.error(
        error instanceof Error ? error.message : "Não foi possível registrar sua resposta.",
      );
    },
  });

  if (!offer) {
    return null;
  }

  function handleAccept() {
    if (!offer) return;

    // abre a URL dentro do clique para o navegador não bloquear a nova aba
    if (offer.openInNewTab) {
      window.open(offer.acceptUrl, "_blank", "noopener,noreferrer");
      mutation.mutate({ offerId: offer.id, action: "accepted" });
      return;
    }

    const url = offer.acceptUrl;
    mutation.mutate(
      { offerId: offer.id, action: "accepted" },
      {
        onSettled: () => {
          window.location.href = url;
        },
      },
    );
  }

  function handleDecline() {
    if (!offer) return;
    mutation.mutate({ offerId: offer.id, action: "declined" });
  }

  function handleClose() {
    if (!offer) return;
    const next = [...dismissed, offer.id];
    setDismissed(next);
    writeDismissed(next);
  }

  return (
    <OfferModal
      key={offer.id}
      offer={offer}
      open
      onClose={handleClose}
      onAccept={handleAccept}
      onDecline={handleDecline}
      busy={mutation.isPending ? (mutation.variables?.action ?? null) : null}
    />
  );
}
