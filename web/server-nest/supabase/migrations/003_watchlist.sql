-- 003_watchlist.sql
-- Watchlist table: users can save coin+exchange pairs for monitoring

CREATE TABLE public.watchlist (
  id BIGSERIAL PRIMARY KEY,
  user_id UUID NOT NULL REFERENCES public.profiles(id) ON DELETE CASCADE,
  coin TEXT NOT NULL,
  exchange_a TEXT NOT NULL,
  exchange_b TEXT NOT NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  UNIQUE(user_id, coin, exchange_a, exchange_b)
);

ALTER TABLE public.watchlist ENABLE ROW LEVEL SECURITY;

CREATE POLICY watchlist_self ON public.watchlist
  FOR ALL
  USING (user_id = auth.uid());
