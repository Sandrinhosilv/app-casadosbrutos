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
