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
