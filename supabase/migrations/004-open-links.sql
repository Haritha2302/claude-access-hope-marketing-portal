-- 004 — Open each client's portal from its own link, with no sign-in.
-- Run once in Supabase → SQL Editor. Works whether or not 002 and 003 have been run.
-- The result at the bottom lists the link for each client.
--
-- View only, one client per link. Left out on purpose: internal notes, documents,
-- enquiry notes, people's emails and Meta account IDs.
-- Visitors still get no direct access to any table: they can only call this function.

alter table public.clients add column if not exists share_key uuid unique default gen_random_uuid();

create or replace function public.open_portal(key uuid) returns jsonb
language plpgsql stable security definer set search_path = public as $$
declare c clients; snaps jsonb := '[]'; posts jsonb := '[]';
begin
  if key is null then return null; end if;
  select * into c from clients where share_key = key;
  if c.id is null then return null; end if;

  if to_regclass('public.social_snapshots') is not null then
    execute 'select coalesce(jsonb_agg(to_jsonb(t)), ''[]'') from (select platform, date, followers, reach, views from social_snapshots where client_id = $1 order by date) t' into snaps using c.id;
    execute 'select coalesce(jsonb_agg(to_jsonb(t)), ''[]'') from (select id, platform, kind, caption, permalink, thumbnail, posted_at, reach, views, likes, comments, shares, saves, interactions from social_posts where client_id = $1 order by posted_at) t' into posts using c.id;
  end if;

  return jsonb_build_object(
    'client', jsonb_build_object('id', c.id, 'name', c.name, 'tagline', c.tagline, 'accent', c.accent,
                                 'meta_ad_account_id', c.meta_ad_account_id is not null),
    'goals', (select coalesce(jsonb_agg(to_jsonb(g) order by g.sort), '[]') from goals g where g.client_id = c.id),
    'campaigns', (select coalesce(jsonb_agg(to_jsonb(p) order by p.start_date), '[]') from campaigns p where p.client_id = c.id),
    'leads', (select coalesce(jsonb_agg(jsonb_build_object('id', l.id, 'date', l.date, 'source', l.source, 'campaign_id', l.campaign_id,
                'goal_id', l.goal_id, 'interest', l.interest, 'status', l.status, 'value', l.value) order by l.date), '[]')
              from leads l where l.client_id = c.id),
    'metrics', (select coalesce(jsonb_agg(to_jsonb(m) order by m.date), '[]') from metrics m where m.client_id = c.id),
    'updates', (select coalesce(jsonb_agg(to_jsonb(u) order by u.date), '[]') from updates u where u.client_id = c.id),
    'approvals', (select coalesce(jsonb_agg(jsonb_build_object('campaign_id', a.campaign_id, 'user_id', md5(a.user_id::text),
                    'decision', a.decision, 'created_at', a.created_at) order by a.created_at), '[]')
                  from approvals a where a.client_id = c.id),
    'meta', (select coalesce(jsonb_agg(to_jsonb(b) order by b.start_time), '[]') from meta_campaigns b where b.client_id = c.id),
    'snaps', snaps,
    'posts', posts
  );
end $$;

revoke execute on function public.open_portal(uuid) from public;
grant usage on schema public to anon;
grant execute on function public.open_portal(uuid) to anon, authenticated;

-- To replace a link that has spread too far (the old one stops working):
--   update public.clients set share_key = gen_random_uuid() where slug = 'le-chaaya';
-- To close a client's link and go back to sign-in only:
--   update public.clients set share_key = null where slug = 'le-chaaya';

select name, 'https://haritha2302.github.io/claude-access-hope-marketing-portal/?k=' || share_key as link
from public.clients order by name;
