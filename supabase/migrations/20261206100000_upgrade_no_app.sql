-- Casa dos Brutos: upgrade para o Premium pago dentro do app (Pix e cartão pela API da Coyote Pay).
-- Rode UMA vez no Supabase: Dashboard › SQL Editor › New query › cole tudo › Run.
-- Não apaga nem altera nenhum dado existente.

-- 1) Cobranças de upgrade (é por aqui que o Premium nunca é liberado duas vezes)
create table if not exists public.upgrade_payments (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users(id) on delete cascade,
  charge_id text unique,           -- id da cobrança na Coyote Pay
  method text not null,            -- pix | credit_card
  amount_cents integer not null,
  status text not null default 'pending', -- pending | paid | failed | expired | refunded
  error text,
  created_at timestamptz not null default now(),
  paid_at timestamptz
);
create index if not exists upgrade_payments_user_idx on public.upgrade_payments(user_id, created_at desc);
-- só o servidor (service role) lê e grava
alter table public.upgrade_payments enable row level security;

-- A chave de API da Coyote Pay NÃO vai neste arquivo: grave à parte em app_settings (key = coyote_api_key).
