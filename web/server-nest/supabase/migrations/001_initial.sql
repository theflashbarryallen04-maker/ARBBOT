-- 001_initial.sql
-- Initial database schema for Kreaker funding rate arbitrage platform
-- All financial values use NUMERIC to avoid floating-point precision errors

-- Profiles (extends Supabase Auth users)
CREATE TABLE public.profiles (
  id UUID PRIMARY KEY REFERENCES auth.users(id) ON DELETE CASCADE,
  username TEXT UNIQUE NOT NULL,
  role TEXT NOT NULL DEFAULT 'user' CHECK (role IN ('admin', 'user', 'vip')),
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  last_seen_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

-- Setups (one per user — current monitoring configuration)
CREATE TABLE public.setups (
  id BIGSERIAL PRIMARY KEY,
  user_id UUID NOT NULL REFERENCES public.profiles(id) ON DELETE CASCADE,
  coin TEXT,
  exchange_a TEXT,
  action_a TEXT,
  exchange_b TEXT,
  action_b TEXT,
  entry_price_a NUMERIC,
  entry_price_b NUMERIC,
  entry_spread NUMERIC,
  confirmed_at TIMESTAMPTZ,
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  UNIQUE(user_id)
);

-- Spread History (time-series data for spread charts)
CREATE TABLE public.spread_history (
  id BIGSERIAL PRIMARY KEY,
  setup_id BIGINT NOT NULL REFERENCES public.setups(id) ON DELETE CASCADE,
  timestamp BIGINT NOT NULL,
  entry_spread NUMERIC(12,6) NOT NULL,
  exit_spread NUMERIC(12,6) NOT NULL,
  UNIQUE(setup_id, timestamp)
);
CREATE INDEX idx_spread_history_setup_ts ON public.spread_history(setup_id, timestamp);

-- Funding History (historical funding rates per exchange/symbol)
CREATE TABLE public.funding_history (
  id BIGSERIAL PRIMARY KEY,
  exchange TEXT NOT NULL,
  symbol TEXT NOT NULL,
  timestamp BIGINT NOT NULL,
  funding_rate NUMERIC(16,10) NOT NULL,
  next_funding_time BIGINT NOT NULL,
  UNIQUE(exchange, symbol, next_funding_time)
);
CREATE INDEX idx_funding_exchange_symbol ON public.funding_history(exchange, symbol, timestamp);

-- Credentials (encrypted API keys — ciphertext stored as BYTEA)
CREATE TABLE public.credentials (
  id BIGSERIAL PRIMARY KEY,
  user_id UUID NOT NULL REFERENCES public.profiles(id) ON DELETE CASCADE,
  exchange TEXT NOT NULL,
  label TEXT NOT NULL DEFAULT 'main',
  api_key_enc BYTEA NOT NULL,
  api_secret_enc BYTEA NOT NULL,
  passphrase_enc BYTEA,
  iv BYTEA NOT NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  UNIQUE(user_id, exchange, label)
);

-- Bots (user-created arbitrage bot instances)
CREATE TABLE public.bots (
  id BIGSERIAL PRIMARY KEY,
  user_id UUID NOT NULL REFERENCES public.profiles(id) ON DELETE CASCADE,
  credential_a_id BIGINT NOT NULL REFERENCES public.credentials(id),
  credential_b_id BIGINT NOT NULL REFERENCES public.credentials(id),
  coin TEXT NOT NULL,
  exchange_a TEXT NOT NULL,
  action_a TEXT NOT NULL,
  exchange_b TEXT NOT NULL,
  action_b TEXT NOT NULL,
  mode TEXT NOT NULL CHECK (mode IN ('open', 'close', 'dual')),
  status TEXT NOT NULL DEFAULT 'stopped' CHECK (status IN ('stopped', 'running', 'error', 'paused')),
  leverage INTEGER NOT NULL DEFAULT 1,
  chunk_size NUMERIC NOT NULL,
  total_size NUMERIC NOT NULL,
  entry_spread NUMERIC,
  filled_size NUMERIC NOT NULL DEFAULT 0,
  config JSONB NOT NULL DEFAULT '{}',
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

-- Bot Logs (per-bot execution logs)
CREATE TABLE public.bot_logs (
  id BIGSERIAL PRIMARY KEY,
  bot_id BIGINT NOT NULL REFERENCES public.bots(id) ON DELETE CASCADE,
  timestamp TIMESTAMPTZ NOT NULL DEFAULT now(),
  level TEXT NOT NULL,
  message TEXT NOT NULL,
  details JSONB
);
CREATE INDEX idx_bot_logs_bot_ts ON public.bot_logs(bot_id, timestamp);

-- Server Logs (system-wide server logs)
CREATE TABLE public.server_logs (
  id BIGSERIAL PRIMARY KEY,
  timestamp TIMESTAMPTZ NOT NULL DEFAULT now(),
  level TEXT NOT NULL,
  source TEXT NOT NULL,
  message TEXT NOT NULL,
  details JSONB,
  user_id UUID
);
CREATE INDEX idx_server_logs_timestamp ON public.server_logs(timestamp);

-- ============================================================
-- Row Level Security (RLS)
-- ============================================================

-- Enable RLS on user-scoped tables
ALTER TABLE public.profiles ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.setups ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.credentials ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.bots ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.bot_logs ENABLE ROW LEVEL SECURITY;

-- Users can only access their own data
CREATE POLICY profiles_self ON public.profiles FOR ALL USING (id = auth.uid());
CREATE POLICY setups_self ON public.setups FOR ALL USING (user_id = auth.uid());
CREATE POLICY credentials_self ON public.credentials FOR ALL USING (user_id = auth.uid());
CREATE POLICY bots_self ON public.bots FOR ALL USING (user_id = auth.uid());
CREATE POLICY bot_logs_self ON public.bot_logs FOR ALL
  USING (bot_id IN (SELECT id FROM public.bots WHERE user_id = auth.uid()));

-- Admin policies (admins can read all rows)
CREATE POLICY profiles_admin_read ON public.profiles FOR SELECT
  USING (EXISTS (SELECT 1 FROM public.profiles WHERE id = auth.uid() AND role = 'admin'));
CREATE POLICY bots_admin_read ON public.bots FOR SELECT
  USING (EXISTS (SELECT 1 FROM public.profiles WHERE id = auth.uid() AND role = 'admin'));

-- Spread/funding history: written by server via service_role, readable by any authenticated user
ALTER TABLE public.spread_history ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.funding_history ENABLE ROW LEVEL SECURITY;
CREATE POLICY spread_history_read ON public.spread_history FOR SELECT USING (auth.uid() IS NOT NULL);
CREATE POLICY funding_history_read ON public.funding_history FOR SELECT USING (auth.uid() IS NOT NULL);

-- ============================================================
-- Functions
-- ============================================================

-- Cleanup old data (called via pg_cron or Supabase Edge Function)
CREATE OR REPLACE FUNCTION public.cleanup_old_data() RETURNS void AS $$
BEGIN
  DELETE FROM public.spread_history WHERE timestamp < EXTRACT(EPOCH FROM now()) - 5 * 24 * 3600;
  DELETE FROM public.server_logs WHERE timestamp < now() - INTERVAL '7 days';
  DELETE FROM public.bot_logs WHERE timestamp < now() - INTERVAL '30 days';
END;
$$ LANGUAGE plpgsql SECURITY DEFINER;

-- Auto-update updated_at column on row modification
CREATE OR REPLACE FUNCTION public.update_updated_at() RETURNS TRIGGER AS $$
BEGIN
  NEW.updated_at = now();
  RETURN NEW;
END;
$$ LANGUAGE plpgsql;

-- ============================================================
-- Triggers
-- ============================================================

CREATE TRIGGER setups_updated_at BEFORE UPDATE ON public.setups
  FOR EACH ROW EXECUTE FUNCTION public.update_updated_at();
CREATE TRIGGER bots_updated_at BEFORE UPDATE ON public.bots
  FOR EACH ROW EXECUTE FUNCTION public.update_updated_at();
