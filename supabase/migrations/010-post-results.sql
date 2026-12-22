-- 010 — Results on each post (reach, engagement, link clicks, messages, leads).
-- Run once in Supabase → SQL Editor, after 008. Safe to run again.
-- Campaign cards add up their posts' results and boost spend.
alter table public.posts add column if not exists reach numeric;
alter table public.posts add column if not exists engagement numeric;
alter table public.posts add column if not exists link_clicks numeric;
alter table public.posts add column if not exists messages numeric;
alter table public.posts add column if not exists leads_count numeric;
alter table public.campaigns add column if not exists link_clicks numeric;
notify pgrst, 'reload schema';
