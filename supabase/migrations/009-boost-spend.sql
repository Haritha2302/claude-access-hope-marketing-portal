-- 009 — Boost spend: planned vs spent per post, and a monthly boost budget per client.
-- Run once in Supabase → SQL Editor, after 008. Safe to run again.
-- Amounts are before GST, as entered when boosting; the portal shows the total with 18% GST too.
alter table public.posts   add column if not exists boost_planned numeric;
alter table public.posts   add column if not exists boost_spent numeric;
alter table public.posts   add column if not exists boost_start date;
alter table public.posts   add column if not exists boost_end date;
alter table public.clients add column if not exists boost_budget numeric;   -- per month
notify pgrst, 'reload schema';
