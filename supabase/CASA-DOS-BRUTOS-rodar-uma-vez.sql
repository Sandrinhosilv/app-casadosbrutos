-- Casa dos Brutos: tudo que o app novo (copiado do Manual Stock) precisa no banco.
-- Rode UMA vez no Supabase da Casa dos Brutos: Dashboard › SQL Editor › New query › cole tudo › Run.
-- Não apaga nem altera nenhum dado existente (só cria tabelas, colunas e configurações que faltam).

-- 0) Colunas e planos que o app usa
alter table public.plans add column if not exists checkout_url text;
insert into public.plans (name, slug, billing_cycle, price, is_active, description)
select 'Premium', 'premium', 'monthly', 27.1, true, 'Acesso a todas as montadoras'
where not exists (select 1 from public.plans where slug = 'premium');
-- price do Premium = valor cobrado no upgrade dentro do app (aqui: 57,00 - 29,90). Ajuste se quiser.
update public.plans set checkout_url = 'https://pay.coyotepay.app/M3G3Q5VNWC?off=wndcugkv' where slug = 'premium' and checkout_url is null;

-- ===================== 20261205120000_app_instalavel_notificacoes_planos.sql =====================
-- Casa dos Brutos: app instalável com notificações push + plano Básico (montadoras escolhidas por você).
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
-- montadoras do Básico: troque a lista abaixo pelos slugs das montadoras (Table Editor › brands › slug) e rode esta linha
-- update public.plans set allowed_brands = array['marca-1', 'marca-2'] where slug = 'basico';

-- ===================== 20261205180000_avisos_pelo_banco_e_ofertas.sql =====================
-- Casa dos Brutos: o próprio banco avisa o app (notificações push) e o plano pode vir pelo ID da oferta.
-- Rode UMA vez no Supabase: Dashboard › SQL Editor › New query › cole tudo › Run.
-- Não apaga nem altera nenhum dado existente.

-- 1) Extensão que permite ao banco chamar uma URL (já vem no Supabase, só precisa ligar)
create extension if not exists pg_net;

-- 2) Endereço do app e segredo que o app confere (o segredo é gerado aqui e nunca sai do banco/servidor)
insert into public.app_settings (key, value) values ('app_url', 'https://app-casadosbrutos.vercel.app')
on conflict (key) do nothing;
insert into public.app_settings (key, value) values ('push_webhook_secret', replace(gen_random_uuid()::text || gen_random_uuid()::text, '-', ''))
on conflict (key) do nothing;

-- 3) Função que manda o evento para o app (em segundo plano: não atrasa nada no banco)
create or replace function public.avisar_app()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
declare
  v_url text;
  v_segredo text;
begin
  select value into v_url from public.app_settings where key = 'app_url';
  select value into v_segredo from public.app_settings where key = 'push_webhook_secret';
  if v_url is null or v_segredo is null then
    return coalesce(new, old);
  end if;
  perform net.http_post(
    url := v_url || '/api/public/push-eventos',
    body := jsonb_build_object(
      'table', tg_table_name,
      'type', tg_op,
      'record', case when tg_op = 'DELETE' then null else to_jsonb(new) end,
      'old_record', case when tg_op = 'INSERT' then null else to_jsonb(old) end
    ),
    headers := jsonb_build_object('Content-Type', 'application/json', 'x-push-secret', v_segredo)
  );
  return coalesce(new, old);
exception when others then
  -- aviso nunca pode impedir a gravação
  return coalesce(new, old);
end;
$$;

-- 4) Gatilhos: solicitação de material (nova e concluída), usuário novo e mudança de plano (upgrade)
drop trigger if exists avisar_app_solicitacao on public.material_requests;
create trigger avisar_app_solicitacao
after insert or update of status on public.material_requests
for each row execute function public.avisar_app();

drop trigger if exists avisar_app_usuario_novo on public.profiles;
create trigger avisar_app_usuario_novo
after insert on public.profiles
for each row execute function public.avisar_app();

drop trigger if exists avisar_app_plano on public.subscriptions;
create trigger avisar_app_plano
after insert or update of plan_id on public.subscriptions
for each row execute function public.avisar_app();

-- 5) Plano pela oferta: IDs das ofertas do checkout que dão cada plano
--    (preencha em Table Editor › plans › offer_ids; ex.: {"off_123","off_456"})
alter table public.plans add column if not exists offer_ids text[] not null default '{}';

-- ===================== 20261206100000_upgrade_no_app.sql =====================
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

-- ===================== 20261207100000_oferta_gestionmech_push.sql =====================
-- Casa dos Brutos: notificação da oferta GestionMech (teste grátis 3 dias) 5 minutos depois que a pessoa
-- ativa as notificações. Ao tocar, o app abre a mini VSL.
-- Rode UMA vez no Supabase: Dashboard › SQL Editor › New query › cole tudo › Run.
-- Não apaga nem altera nenhum dado existente.

-- 1) Quem já recebeu cada oferta (cada pessoa recebe uma vez só)
create table if not exists public.push_ofertas_enviadas (
  user_id uuid not null references auth.users(id) on delete cascade,
  oferta text not null,
  enviado_em timestamptz not null default now(),
  primary key (user_id, oferta)
);
-- só o servidor (service role) lê e grava
alter table public.push_ofertas_enviadas enable row level security;

-- Quem já tinha notificações ativadas antes desta mudança não recebe (a oferta é para quem ativar daqui pra frente)
insert into public.push_ofertas_enviadas (user_id, oferta)
select distinct user_id, 'gestionmech' from public.push_subscriptions
on conflict do nothing;

-- 2) Liga/desliga a oferta (troque o valor para 'desligada' para parar de enviar)
insert into public.app_settings (key, value) values ('oferta_gm_push', 'ligada')
on conflict (key) do nothing;

-- 3) Relógio: a cada minuto o banco chama o app para enviar os avisos agendados
create extension if not exists pg_cron;

create or replace function public.disparar_avisos_agendados()
returns void
language plpgsql
security definer
set search_path = public
as $$
declare
  v_url text;
  v_segredo text;
begin
  select value into v_url from public.app_settings where key = 'app_url';
  select value into v_segredo from public.app_settings where key = 'push_webhook_secret';
  if v_url is null or v_segredo is null then
    return;
  end if;
  perform net.http_post(
    url := v_url || '/api/public/push-eventos',
    body := jsonb_build_object('table', 'agendados', 'type', 'CRON'),
    headers := jsonb_build_object('Content-Type', 'application/json', 'x-push-secret', v_segredo)
  );
end;
$$;

select cron.unschedule(jobid) from cron.job where jobname = 'manualstock-avisos-agendados';
select cron.schedule('manualstock-avisos-agendados', '* * * * *', 'select public.disparar_avisos_agendados()');

-- ===================== 20261208100000_grupo_whatsapp.sql =====================
-- Casa dos Brutos: área "Grupo do WhatsApp" dentro do app.
-- Quem vê o link do grupo: Premium (e administradores) + quem comprou o order bump do grupo.
-- O order bump é reconhecido pelo ID do produto na Coyote Pay (ou pelo nome do item com "whatsapp").
-- Rode UMA vez no Supabase: Dashboard › SQL Editor › New query › cole tudo › Run.
-- Não apaga nem altera nenhum dado existente.

-- 1) Liberações avulsas (hoje: o grupo do WhatsApp comprado como order bump)
create table if not exists public.acessos_extras (
  user_id uuid not null references auth.users(id) on delete cascade,
  recurso text not null,
  origem text,
  transaction_id text,
  liberado_em timestamptz not null default now(),
  revogado_em timestamptz,
  primary key (user_id, recurso)
);
-- só o servidor (service role) lê e grava
alter table public.acessos_extras enable row level security;

-- 2) Configuração (também dá para editar pelo app: entre como admin em "Grupo do WhatsApp")
--    grupo_whatsapp_link: link de convite do grupo (https://chat.whatsapp.com/...)
--    grupo_whatsapp_ids:  IDs do produto/oferta do order bump na Coyote Pay, separados por vírgula
insert into public.app_settings (key, value) values ('grupo_whatsapp_link', '')
on conflict (key) do nothing;
insert into public.app_settings (key, value) values ('grupo_whatsapp_ids', '')
on conflict (key) do nothing;

-- ===================== 20261209100000_grupo_whatsapp_remocoes.sql =====================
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
