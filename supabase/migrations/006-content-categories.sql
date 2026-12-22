-- 006 — Content category tags on campaigns, with a filter on the Campaigns tab.
-- Run once in Supabase → SQL Editor. Safe to run again.
-- Each client has its own list (Edit client → Content categories). A campaign can have several.
alter table public.campaigns add column if not exists categories text[] not null default '{}';
alter table public.clients   add column if not exists content_categories text[] not null default '{}';

update public.clients set content_categories = array[
  'Awareness Boosting', 'Credibility Boosting', 'Package Information', 'Event Updates',
  'Educational/Informational Posts', 'USP Building', 'Pricing/Insurance Related']
where slug = 'ayurvedamritham' and content_categories = '{}';

notify pgrst, 'reload schema';
