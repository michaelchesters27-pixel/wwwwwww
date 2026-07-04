-- EVE Structure Pulse Engine
-- Run this in the SAME Supabase project used by EVE Bias and EVE Zones.
-- This scanner calls Twelve Data directly and can save raw candles into public.eve_candle_cache.

create extension if not exists pgcrypto;

-- Shared candle cache written by EVE Structure after each successful data fetch.
create table if not exists public.eve_candle_cache (
  symbol text not null,
  timeframe text not null check (timeframe in ('h1', 'm15', 'm5')),
  candles jsonb not null default '[]'::jsonb,
  latest_price numeric,
  latest_candle_at timestamptz,
  fetched_at timestamptz not null default now(),
  source text not null default 'eve_structure',
  primary key (symbol, timeframe)
);

create index if not exists eve_candle_cache_fetched_idx
  on public.eve_candle_cache(fetched_at desc);

create table if not exists public.eve_structure_settings (
  key text primary key,
  value jsonb not null,
  updated_at timestamptz not null default now(),
  changed_by text
);

create table if not exists public.eve_structure_scan_runs (
  id uuid primary key default gen_random_uuid(),
  started_at timestamptz not null default now(),
  completed_at timestamptz,
  mode text not null default 'starting',
  scanner_enabled boolean not null default true,
  source text not null default 'scheduled',
  markets_requested int not null default 0,
  markets_scanned int not null default 0,
  markets_open int not null default 0,
  top_symbol text,
  notes text,
  errors jsonb not null default '[]'::jsonb
);

create table if not exists public.eve_structure_market_results (
  id bigserial primary key,
  scan_id uuid not null references public.eve_structure_scan_runs(id) on delete cascade,
  symbol text not null,
  display_name text not null,
  asset_class text not null check (asset_class in ('forex', 'metal', 'crypto')),
  is_open boolean not null default false,
  is_stale boolean not null default false,
  rank int,
  structure_bias text not null default 'mixed',
  score numeric not null default 0,
  status text,
  reason text,
  latest_price numeric,
  latest_candle_at timestamptz,
  cache_fetched_at timestamptz,
  h1_bias text,
  m15_bias text,
  m5_bias text,
  h1_score numeric,
  m15_score numeric,
  m5_score numeric,
  choch_direction text,
  choch_level numeric,
  choch_time timestamptz,
  choch_close numeric,
  bos_direction text,
  bos_level numeric,
  bos_time timestamptz,
  bos_close numeric,
  bullish_break_level numeric,
  bearish_break_level numeric,
  protected_level numeric,
  latest_event_type text,
  latest_event_direction text,
  latest_event_level numeric,
  latest_event_time timestamptz,
  latest_event_key text,
  previous_structure_bias text,
  raw jsonb not null default '{}'::jsonb,
  created_at timestamptz not null default now()
);

create index if not exists eve_structure_runs_started_idx
  on public.eve_structure_scan_runs(started_at desc);

create index if not exists eve_structure_results_scan_idx
  on public.eve_structure_market_results(scan_id);

create index if not exists eve_structure_results_symbol_created_idx
  on public.eve_structure_market_results(symbol, created_at desc);

create table if not exists public.eve_structure_alarms (
  id uuid primary key default gen_random_uuid(),
  symbol text not null,
  alarm_type text not null check (alarm_type in ('custom_price', 'choch', 'bos', 'bias_flip')),
  target_price numeric,
  trigger_direction text check (trigger_direction in ('above', 'below')),
  label text,
  is_active boolean not null default true,
  is_triggered boolean not null default false,
  triggered_at timestamptz,
  acknowledged_at timestamptz,
  trigger_price numeric,
  trigger_event_key text,
  last_triggered_event_key text,
  last_checked_price numeric,
  last_checked_at timestamptz,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create index if not exists eve_structure_alarms_symbol_active_idx
  on public.eve_structure_alarms(symbol, alarm_type, is_active, is_triggered);

create index if not exists eve_structure_alarms_triggered_idx
  on public.eve_structure_alarms(is_triggered, acknowledged_at, created_at desc);

insert into public.eve_structure_settings (key, value, updated_at, changed_by)
values ('scanner_enabled', 'true'::jsonb, now(), 'setup')
on conflict (key) do update set value = excluded.value, updated_at = now(), changed_by = 'setup';

-- RLS enabled. Netlify functions use service role key, which bypasses RLS.
alter table public.eve_candle_cache enable row level security;
alter table public.eve_structure_settings enable row level security;
alter table public.eve_structure_scan_runs enable row level security;
alter table public.eve_structure_market_results enable row level security;
alter table public.eve_structure_alarms enable row level security;
