-- 007 — Goals section can be switched off per client (Edit client → Show the Goals section).
-- Run once in Supabase → SQL Editor. Safe to run again. Goals already entered are kept, only hidden.
alter table public.clients add column if not exists show_goals boolean not null default true;
notify pgrst, 'reload schema';
