-- DompetKu — Supabase PostgreSQL Schema
-- Mengikuti best practices Supabase: RLS ketat (TO authenticated + (select auth.uid())),
-- UPDATE dengan USING & WITH CHECK, view security_invoker = true, dan index komposit.

create table if not exists public.wallets (
  id text primary key,
  user_id uuid not null references auth.users(id) on delete cascade,
  name text not null,
  kind text not null check (kind in ('asset', 'liability')),
  sub_type text not null,
  balance bigint not null default 0 check (balance >= 0),
  credit_limit bigint,
  due_day smallint check (due_day between 1 and 31),
  color text not null default '#2563eb',
  icon text not null default 'Wallet',
  note text,
  archived boolean not null default false,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create table if not exists public.categories (
  id text primary key,
  user_id uuid not null references auth.users(id) on delete cascade,
  name text not null,
  type text not null check (type in ('expense', 'income')),
  icon text not null default 'Tag',
  color text not null default '#2563eb',
  sub_categories jsonb not null default '[]'::jsonb,
  created_at timestamptz not null default now()
);

create table if not exists public.transactions (
  id text primary key,
  user_id uuid not null references auth.users(id) on delete cascade,
  type text not null check (type in ('expense', 'income', 'transfer', 'debt_payment')),
  amount bigint not null check (amount > 0),
  wallet_id text not null references public.wallets(id) on delete cascade,
  to_wallet_id text references public.wallets(id) on delete set null,
  category_id text references public.categories(id) on delete set null,
  sub_category_id text,
  tx_date text not null, -- YYYY-MM-DD
  tx_time text not null default '00:00', -- HH:mm
  note text not null default '',
  merchant text,
  items jsonb,
  source text not null default 'web' check (source in ('web', 'telegram', 'receipt')),
  receipt_meta jsonb,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create table if not exists public.budgets (
  id text primary key,
  user_id uuid not null references auth.users(id) on delete cascade,
  category_id text not null,
  sub_category_id text,
  month_key text not null default 'monthly',
  limit_amount bigint not null check (limit_amount > 0),
  alert_threshold smallint not null default 80 check (alert_threshold between 1 and 100),
  notify_telegram boolean not null default true,
  created_at timestamptz not null default now()
);

create table if not exists public.reminders (
  id text primary key,
  user_id uuid not null references auth.users(id) on delete cascade,
  title text not null,
  type text not null check (type in ('daily_log', 'bill', 'debt_due', 'custom')),
  remind_time text not null default '20:00',
  day_of_month smallint check (day_of_month between 1 and 31),
  amount bigint,
  wallet_id text references public.wallets(id) on delete set null,
  category_id text references public.categories(id) on delete set null,
  enabled boolean not null default true,
  notify_browser boolean not null default true,
  notify_telegram boolean not null default true,
  last_completed_month text,
  created_at timestamptz not null default now()
);

create table if not exists public.telegram_links (
  telegram_chat_id bigint primary key,
  user_id uuid not null references auth.users(id) on delete cascade,
  username text,
  linked_at timestamptz not null default now()
);

-- Indexes for fast queries & RLS lookups
create index if not exists idx_wallets_user on public.wallets(user_id);
create index if not exists idx_categories_user on public.categories(user_id);
create index if not exists idx_transactions_user_date on public.transactions(user_id, tx_date desc);
create index if not exists idx_transactions_wallet on public.transactions(wallet_id);
create index if not exists idx_transactions_to_wallet on public.transactions(to_wallet_id);
create index if not exists idx_transactions_category on public.transactions(category_id);
create index if not exists idx_budgets_user on public.budgets(user_id);
create index if not exists idx_reminders_user on public.reminders(user_id);
create index if not exists idx_reminders_wallet on public.reminders(wallet_id);
create index if not exists idx_reminders_category on public.reminders(category_id);
create index if not exists idx_telegram_links_user on public.telegram_links(user_id);

-- Security-invoker Net Worth summary view
create or replace view public.user_net_worth_summary
with (security_invoker = true) as
select
  user_id,
  coalesce(sum(case when kind = 'asset' and not archived then balance else 0 end), 0) as total_assets,
  coalesce(sum(case when kind = 'liability' and not archived then balance else 0 end), 0) as total_liabilities,
  coalesce(sum(case when kind = 'asset' and not archived then balance else 0 end), 0)
    - coalesce(sum(case when kind = 'liability' and not archived then balance else 0 end), 0) as net_worth
from public.wallets
group by user_id;

-- Enable Row Level Security on every exposed table
alter table public.wallets enable row level security;
alter table public.categories enable row level security;
alter table public.transactions enable row level security;
alter table public.budgets enable row level security;
alter table public.reminders enable row level security;
alter table public.telegram_links enable row level security;

-- Wallets policies
create policy "wallets_select_own" on public.wallets for select to authenticated using ((select auth.uid()) = user_id);
create policy "wallets_insert_own" on public.wallets for insert to authenticated with check ((select auth.uid()) = user_id);
create policy "wallets_update_own" on public.wallets for update to authenticated using ((select auth.uid()) = user_id) with check ((select auth.uid()) = user_id);
create policy "wallets_delete_own" on public.wallets for delete to authenticated using ((select auth.uid()) = user_id);

-- Categories policies
create policy "categories_select_own" on public.categories for select to authenticated using ((select auth.uid()) = user_id);
create policy "categories_insert_own" on public.categories for insert to authenticated with check ((select auth.uid()) = user_id);
create policy "categories_update_own" on public.categories for update to authenticated using ((select auth.uid()) = user_id) with check ((select auth.uid()) = user_id);
create policy "categories_delete_own" on public.categories for delete to authenticated using ((select auth.uid()) = user_id);

-- Transactions policies
create policy "transactions_select_own" on public.transactions for select to authenticated using ((select auth.uid()) = user_id);
create policy "transactions_insert_own" on public.transactions for insert to authenticated with check ((select auth.uid()) = user_id);
create policy "transactions_update_own" on public.transactions for update to authenticated using ((select auth.uid()) = user_id) with check ((select auth.uid()) = user_id);
create policy "transactions_delete_own" on public.transactions for delete to authenticated using ((select auth.uid()) = user_id);

-- Budgets policies
create policy "budgets_select_own" on public.budgets for select to authenticated using ((select auth.uid()) = user_id);
create policy "budgets_insert_own" on public.budgets for insert to authenticated with check ((select auth.uid()) = user_id);
create policy "budgets_update_own" on public.budgets for update to authenticated using ((select auth.uid()) = user_id) with check ((select auth.uid()) = user_id);
create policy "budgets_delete_own" on public.budgets for delete to authenticated using ((select auth.uid()) = user_id);

-- Reminders policies
create policy "reminders_select_own" on public.reminders for select to authenticated using ((select auth.uid()) = user_id);
create policy "reminders_insert_own" on public.reminders for insert to authenticated with check ((select auth.uid()) = user_id);
create policy "reminders_update_own" on public.reminders for update to authenticated using ((select auth.uid()) = user_id) with check ((select auth.uid()) = user_id);
create policy "reminders_delete_own" on public.reminders for delete to authenticated using ((select auth.uid()) = user_id);

-- Telegram links policies
create policy "telegram_links_select_own" on public.telegram_links for select to authenticated using ((select auth.uid()) = user_id);
create policy "telegram_links_insert_own" on public.telegram_links for insert to authenticated with check ((select auth.uid()) = user_id);
create policy "telegram_links_update_own" on public.telegram_links for update to authenticated using ((select auth.uid()) = user_id) with check ((select auth.uid()) = user_id);
create policy "telegram_links_delete_own" on public.telegram_links for delete to authenticated using ((select auth.uid()) = user_id);

-- =============================================================================
-- Thermal Receipt Print History (text/JSON only — no images, 1-year retention)
-- Isolated from personal finance tables (wallets, transactions, budgets).
-- =============================================================================
create table if not exists public.thermal_print_history (
  id text primary key,
  user_id uuid not null references auth.users(id) on delete cascade,
  printed_at timestamptz not null default now(),
  paper_width text not null default '58' check (paper_width in ('58', '80')),
  font_size text not null default 'md' check (font_size in ('sm', 'md', 'lg')),
  profile_snapshot jsonb not null default '{}'::jsonb,
  receipt_data jsonb not null,
  created_at timestamptz not null default now()
);

create index if not exists idx_thermal_history_user_printed
  on public.thermal_print_history(user_id, printed_at desc);

alter table public.thermal_print_history enable row level security;

create policy "thermal_history_select_own" on public.thermal_print_history for select to authenticated using ((select auth.uid()) = user_id);
create policy "thermal_history_insert_own" on public.thermal_print_history for insert to authenticated with check ((select auth.uid()) = user_id);
create policy "thermal_history_update_own" on public.thermal_print_history for update to authenticated using ((select auth.uid()) = user_id) with check ((select auth.uid()) = user_id);
create policy "thermal_history_delete_own" on public.thermal_print_history for delete to authenticated using ((select auth.uid()) = user_id);

-- =============================================================================
-- Supabase Realtime Setup (idempotent)
-- Enables live INSERT / UPDATE / DELETE streaming across devices, Bot Telegram,
-- and iOS Shortcuts / Widget.
-- =============================================================================
alter table public.wallets replica identity full;
alter table public.categories replica identity full;
alter table public.transactions replica identity full;
alter table public.budgets replica identity full;
alter table public.reminders replica identity full;

do $$
declare
  tbl text;
begin
  foreach tbl in array array['wallets', 'categories', 'transactions', 'budgets', 'reminders'] loop
    if not exists (
      select 1
      from pg_publication_tables
      where pubname = 'supabase_realtime'
        and schemaname = 'public'
        and tablename = tbl
    ) then
      execute format('alter publication supabase_realtime add table public.%I', tbl);
    end if;
  end loop;
end $$;
