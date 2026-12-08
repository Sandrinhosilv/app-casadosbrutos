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
