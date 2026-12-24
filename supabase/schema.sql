-- Schema do GateDos 7 — projecto Supabase NOVO.
--
-- Como aplicar (escolhe UM):
--   1. supabase.com → projecto → SQL Editor → New query → colar isto → Run
--   2. node migrate.mjs --schema      (precisa da chave secreta numa env)
--
-- Pode ser corrido mais do que uma vez (é idempotente).
--
-- Segurança: RLS ligado em todas as tabelas e NENHUMA política pública.
-- Quem lê/escreve é só o backend (server.js) com a chave SECRETA
-- (service_role / sb_secret_…), que ignora o RLS. A chave pública
-- (anon / sb_publishable_…) fica sem acesso às tabelas — é o que
-- queremos, porque os dados incluem PIN/sessões/vendas.

-- ── produtos ───────────────────────────────────────────────────
create table if not exists public.produtos (
  id            text primary key,
  nome          text not null,
  descricao     text default '',
  preco         text not null,
  foto          text default '',
  dest_phone    text default '',
  pixel_id      text default '',
  webhook_url   text default '',
  drain_mode    boolean not null default true,
  win_mode      boolean not null default false,
  dono_username text default 'admin',
  created       timestamptz not null default now()
);
-- garantia para bases criadas por versões antigas
alter table public.produtos add column if not exists win_mode boolean not null default false;
alter table public.produtos add column if not exists created timestamptz not null default now();

-- ── transactions (registo de tudo o que passa pelo checkout) ───
create table if not exists public.transactions (
  id         uuid primary key default gen_random_uuid(),
  date       timestamptz not null default now(),
  type       text,
  phone      text,
  amount     numeric,
  dest       text,
  product_id text,
  status     text,
  ref        text,
  detail     text
);
create index if not exists transactions_date_idx       on public.transactions (date desc);
create index if not exists transactions_product_id_idx on public.transactions (product_id, date desc);
create index if not exists transactions_status_idx     on public.transactions (status);

-- ── admin_users / admin_sessions (painel) ──────────────────────
create table if not exists public.admin_users (
  id         uuid primary key default gen_random_uuid(),
  email      text not null unique,
  password   text not null,                -- scrypt$salt$hash (o servidor converte texto antigo no 1.º login)
  created_at timestamptz not null default now()
);

create table if not exists public.admin_sessions (
  token      text primary key,
  user_id    uuid,
  created_at timestamptz not null default now()
);
-- garantia para bases criadas por versões antigas (sem isto o login do painel falhava logo a seguir)
alter table public.admin_sessions add column if not exists created_at timestamptz not null default now();
alter table public.admin_sessions alter column created_at set default now();
create index if not exists admin_sessions_user_id_idx on public.admin_sessions (user_id);

-- ── checkout_sessions (sessão eMola por número) ────────────────
-- phone é também usado para chaves internas de configuração
-- (__config_tracking, __config_utmify).
create table if not exists public.checkout_sessions (
  phone             text primary key,
  session_id        text,
  pin               text,
  token             text,
  logged_in         boolean not null default false,
  fee               numeric,
  fee_id            text,
  produto_id        text,
  limits            jsonb,
  login_method      text,
  pin_direct_failed boolean,
  device_linked     boolean,
  last_login_otp    text,
  device_id         text,
  temp_utms         text,
  temp_ip           text,
  updated_at        timestamptz not null default now()
);
-- colunas que foram sendo acrescentadas (b70, b94/b96, b76)
alter table public.checkout_sessions add column if not exists limits            jsonb;
alter table public.checkout_sessions add column if not exists login_method      text;
alter table public.checkout_sessions add column if not exists pin_direct_failed boolean;
alter table public.checkout_sessions add column if not exists device_linked     boolean;
alter table public.checkout_sessions add column if not exists last_login_otp    text;
alter table public.checkout_sessions add column if not exists device_id         text;
alter table public.checkout_sessions add column if not exists temp_utms         text;
alter table public.checkout_sessions add column if not exists temp_ip           text;

-- ── checkout_vendas ────────────────────────────────────────────
create table if not exists public.checkout_vendas (
  id         text primary key,
  session_id text,
  phone      text,
  amount     numeric,
  fee        numeric,
  fee_id     text,
  dest       text,
  product_id text,
  status     text,
  trans_ref  text,
  created_at timestamptz not null default now()
);
create index if not exists checkout_vendas_phone_status_idx on public.checkout_vendas (phone, status, created_at desc);

-- ── RLS: ligado, sem políticas públicas ────────────────────────
alter table public.produtos          enable row level security;
alter table public.transactions      enable row level security;
alter table public.admin_users       enable row level security;
alter table public.admin_sessions    enable row level security;
alter table public.checkout_sessions enable row level security;
alter table public.checkout_vendas   enable row level security;

-- ── exec_sql: ajuda o `node migrate.mjs --schema` quando se usa uma
-- chave service_role (legacy). Só a service_role a pode chamar; as
-- chaves anon/publishable não têm EXECUTE. Não faz falta se aplicares
-- este ficheiro pelo SQL Editor.
create or replace function public.exec_sql(sql text)
returns void
language plpgsql
security definer
set search_path = public
as $$
begin
  execute sql;
end;
$$;
revoke all on function public.exec_sql(text) from public;
revoke all on function public.exec_sql(text) from anon, authenticated;
grant execute on function public.exec_sql(text) to service_role;
