-- 005 — "What we're trying to achieve" section on each client's Overview.
-- Run once in Supabase → SQL Editor. Safe to run again.
alter table public.clients add column if not exists objective text;
notify pgrst, 'reload schema';
