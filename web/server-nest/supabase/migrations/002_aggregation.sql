-- 002_aggregation.sql
-- Aggregation function for spread history data
-- Reduces storage on Supabase free tier (500MB limit)
--
-- Policy:
--   >24h old: keep 1 data point per minute (delete finer granularity)
--   >3d old:  keep 1 data point per 5 minutes

CREATE OR REPLACE FUNCTION public.aggregate_spread_history() RETURNS void AS $$
DECLARE
  one_day_ago BIGINT := EXTRACT(EPOCH FROM now())::BIGINT - 24 * 3600;
  three_days_ago BIGINT := EXTRACT(EPOCH FROM now())::BIGINT - 3 * 24 * 3600;
BEGIN
  -- Data between 1-3 days old: keep 1 point per minute
  DELETE FROM public.spread_history
  WHERE timestamp < one_day_ago
    AND timestamp >= three_days_ago
    AND id NOT IN (
      SELECT DISTINCT ON (setup_id, (timestamp / 60))
        id FROM public.spread_history
      WHERE timestamp < one_day_ago AND timestamp >= three_days_ago
      ORDER BY setup_id, (timestamp / 60), timestamp ASC
    );

  -- Data older than 3 days: keep 1 point per 5 minutes
  DELETE FROM public.spread_history
  WHERE timestamp < three_days_ago
    AND id NOT IN (
      SELECT DISTINCT ON (setup_id, (timestamp / 300))
        id FROM public.spread_history
      WHERE timestamp < three_days_ago
      ORDER BY setup_id, (timestamp / 300), timestamp ASC
    );
END;
$$ LANGUAGE plpgsql SECURITY DEFINER;
