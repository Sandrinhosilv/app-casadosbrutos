-- Casa dos Brutos: aviso para remover do grupo do WhatsApp quem pediu reembolso (ou teve chargeback).
-- O app registra a pessoa aqui, avisa os administradores no celular e mostra a lista em "Grupo do WhatsApp".
-- Rode UMA vez no Supabase: Dashboard › SQL Editor › New query › cole tudo › Run.
-- Não apaga nem altera nenhum dado existente.

create table if not exists public.grupo_remocoes (
  id uuid primary key default gen_random_uuid(),
  user_id uuid references auth.users(id) on delete set null,
  nome text,
  email text,
  telefone text,
  motivo text not null,            -- 'reembolso' ou 'chargeback'
  transaction_id text unique,      -- a mesma compra não gera dois avisos
  criado_em timestamptz not null default now(),
  removido_em timestamptz          -- preenchido quando você toca em "Já removi"
);
create index if not exists grupo_remocoes_pendentes_idx on public.grupo_remocoes (criado_em desc) where removido_em is null;
-- só o servidor (service role) lê e grava
alter table public.grupo_remocoes enable row level security;
