import { createServerFn } from "@tanstack/react-start";
import { z } from "zod";
import { requireSupabaseAuth } from "@/integrations/supabase/auth-middleware";

const so = (n: number, max: number, rot: string) =>
  z.string().transform((v) => v.replace(/\D/g, "")).refine((v) => v.length >= n && v.length <= max, `${rot} inválido`);

/** Gera o Pix do upgrade (QR Code e copia e cola na própria tela). */
export const criarUpgradePix = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .handler(async ({ context }) => {
    const { criarCobrancaUpgrade } = await import("@/lib/upgrade.server");
    return criarCobrancaUpgrade(context.userId, "pix");
  });

const cartaoSchema = z.object({
  cpf: so(11, 11, "CPF"),
  telefone: so(10, 11, "Celular"),
  nascimento: z.string().regex(/^\d{4}-\d{2}-\d{2}$/, "Data de nascimento inválida"),
  cartao: z.object({
    numero: so(13, 19, "Número do cartão"),
    nome: z.string().trim().min(3, "Nome impresso no cartão").max(100),
    mes: z.string().regex(/^\d{1,2}$/, "Mês inválido"),
    ano: z.string().regex(/^\d{2}(\d{2})?$/, "Ano inválido"),
    cvv: z.string().regex(/^\d{3,4}$/, "CVV inválido"),
  }),
  endereco: z.object({
    cep: so(8, 8, "CEP"),
    rua: z.string().trim().min(2, "Rua").max(150),
    numero: z.string().trim().min(1, "Número").max(20),
    bairro: z.string().trim().min(2, "Bairro").max(80),
    cidade: z.string().trim().min(2, "Cidade").max(80),
    uf: z.string().trim().length(2, "UF"),
    complemento: z.string().trim().max(80).optional(),
  }),
});

/** Paga o upgrade no cartão (os dados vão direto para a Coyote/Asaas; nada é gravado aqui). */
export const criarUpgradeCartao = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .validator((input: z.input<typeof cartaoSchema>) => cartaoSchema.parse(input))
  .handler(async ({ data, context }) => {
    const { criarCobrancaUpgrade } = await import("@/lib/upgrade.server");
    return criarCobrancaUpgrade(context.userId, "credit_card", data);
  });

/** A tela pergunta se o pagamento já foi aprovado. */
export const conferirUpgradeFn = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .validator((input: { id: string }) => z.object({ id: z.string().uuid() }).parse(input))
  .handler(async ({ data, context }) => {
    const { conferirUpgrade } = await import("@/lib/upgrade.server");
    return conferirUpgrade(context.userId, data.id);
  });
