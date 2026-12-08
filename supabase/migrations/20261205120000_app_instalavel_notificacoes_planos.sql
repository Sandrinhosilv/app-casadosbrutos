-- Casa dos Brutos: app instalável com notificações push + plano Básico (montadoras escolhidas).
-- Rode UMA vez no Supabase: Dashboard › SQL Editor › New query › cole tudo › Run.
-- Não apaga nem altera nenhum dado existente.

-- 1) Aparelhos que ativaram as notificações (um por navegador/celular)
create table if not exists public.push_subscriptions (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users(id) on delete cascade,
  endpoint text not null unique,
  p256dh text not null,
  auth text not null,
  user_agent text,
  created_at timestamptz not null default now(),
  last_used_at timestamptz
);
create index if not exists push_subscriptions_user_id_idx on public.push_subscriptions(user_id);
-- só o servidor (service role) lê e grava: sem políticas = ninguém de fora acessa
alter table public.push_subscriptions enable row level security;

-- 2) Configurações internas do servidor (ex.: chaves VAPID das notificações, geradas sozinhas no 1º uso)
create table if not exists public.app_settings (
  key text primary key,
  value text not null,
  updated_at timestamptz not null default now()
);
alter table public.app_settings enable row level security;

-- 3) Plano Básico: dá acesso só às montadoras listadas em allowed_brands (slugs).
--    Premium e os demais planos (ou sem plano) continuam com acesso a todas.
alter table public.plans add column if not exists allowed_brands text[];
insert into public.plans (name, slug, billing_cycle, price, is_active, description, allowed_brands)
select 'Básico', 'basico', 'monthly', 29.9, true, 'Acesso às montadoras do plano Básico', null
where not exists (select 1 from public.plans where slug = 'basico');
-- montadoras do Básico: defina em plans.allowed_brands (slugs)
