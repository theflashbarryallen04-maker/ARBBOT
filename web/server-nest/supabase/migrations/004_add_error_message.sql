-- 004_add_error_message.sql
-- Add error_message column to bots table for storing error details on crash/failure
ALTER TABLE public.bots ADD COLUMN IF NOT EXISTS error_message TEXT;
