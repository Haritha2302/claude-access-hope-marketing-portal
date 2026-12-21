-- 004 — Use the whole portal from private links, with no sign-in.
-- Run once in Supabase → SQL Editor (after 002 and 003). Safe to run again, and
-- safe if you already ran the earlier "004-open-links" version: those links keep working.
-- The result at the bottom lists the links.
--
-- Client link: everything a client login can do, for that one client only.
-- Team link:   everything the HOPE team can do, for every client. Keep it inside the team.
-- Someone with no link and no login still sees nothing. Existing logins keep working.

begin;

do $$ begin
  if to_regclass('public.documents') is null then raise exception 'Please run 002-documents-and-logos.sql first, then this file again.'; end if;
  if to_regclass('public.social_posts') is null then raise exception 'Please run 003-social-insights.sql first, then this file again.'; end if;
end $$;

-- ───────── The links ─────────
alter table public.clients add column if not exists share_key uuid unique default gen_random_uuid();

create table if not exists public.team_link (
  one boolean primary key default true check (one),
  key uuid default gen_random_uuid()
);
alter table public.team_link enable row level security;      -- no policies: nobody can read it through the API
revoke all on public.team_link from anon, authenticated;
grant select on public.team_link to service_role;
insert into public.team_link default values on conflict do nothing;

-- The portal sends the link's key with each request.
create or replace function public.link_key() returns text language sql stable set search_path = public as $$
  select nullif(current_setting('request.headers', true), '')::json ->> 'x-portal-key';
$$;

-- ───────── The access checks now accept a login or a link ─────────
create or replace function public.is_agency() returns boolean
language sql stable security definer set search_path = public as $$
  select exists (select 1 from agency_admins where user_id = auth.uid())
      or exists (select 1 from team_link where key::text = link_key());
$$;
create or replace function public.is_member(cid uuid) returns boolean
language sql stable security definer set search_path = public as $$
  select exists (select 1 from memberships where user_id = auth.uid() and client_id = cid)
      or exists (select 1 from clients where id = cid and share_key::text = link_key());
$$;
create or replace function public.member_role(cid uuid) returns text
language sql stable security definer set search_path = public as $$
  select coalesce(
    (select role from memberships where user_id = auth.uid() and client_id = cid),
    (select 'client' from clients where id = cid and share_key::text = link_key()));
$$;
create or replace function public.link_access() returns text
language sql stable security definer set search_path = public as $$
  select case when exists (select 1 from team_link where key::text = link_key()) then 'team'
              when exists (select 1 from clients where share_key::text = link_key()) then 'client' end;
$$;
-- Enquiry notes may mention a person, so links can't read them except through this, team only.
create or replace function public.lead_notes(cid uuid) returns table (id uuid, note text)
language sql stable security definer set search_path = public as $$
  select l.id, l.note from leads l where l.client_id = cid and l.note is not null and is_agency();
$$;

-- ───────── People using a link give their name instead of an email ─────────
alter table public.approvals alter column user_id drop not null;
drop policy if exists "approve by link" on public.approvals;
create policy "approve by link" on public.approvals for insert to anon with check (
  user_id is null and member_role(client_id) = 'client'
  and by_email like '_% (via link)' and length(by_email) <= 100
  and exists (select 1 from campaigns c where c.id = campaign_id and c.client_id = approvals.client_id));

drop policy if exists "upload by link" on public.documents;
create policy "upload by link" on public.documents for insert to anon with check (
  member_role(client_id) = 'client' and not internal and uploaded_by is null and review_status is null
  and by_email like '_% (via link)' and length(by_email) <= 100
  and path like client_id::text || '/docs/%');

drop function if exists public.review_document(uuid, text, text);
create or replace function public.review_document(doc uuid, decision text, note text, reviewer text default null)
returns void language plpgsql security definer set search_path = public as $$
declare d documents; who text;
begin
  select * into d from documents where id = doc;
  if d.id is null or d.internal or not (is_agency() or coalesce(member_role(d.client_id), '') = 'client') then
    raise exception 'Not allowed';
  end if;
  if decision not in ('Approved','Changes requested') then raise exception 'Bad decision'; end if;
  select email into who from auth.users where id = auth.uid();
  if who is null then
    if coalesce(trim(reviewer), '') = '' then raise exception 'Please add your name'; end if;
    who := left(trim(reviewer), 80) || ' (via link)';
  end if;
  update documents set review_status = decision, review_note = nullif(review_document.note, ''),
         reviewed_by_email = who, reviewed_at = now()
   where id = doc;
end $$;

-- ───────── API access for visitors without a login ─────────
-- The row rules above still decide what each link can see: no link, no rows.
grant usage on schema public to anon;
grant select, insert, update, delete on public.goals, public.campaigns, public.metrics, public.updates,
  public.internal_notes, public.approvals, public.meta_campaigns, public.documents,
  public.social_snapshots, public.social_posts to anon;
grant select, insert, update on public.clients to anon;       -- a link can't delete a whole client
grant insert, update, delete on public.leads to anon;
grant select (id, client_id, campaign_id, goal_id, date, source, interest, status, value, created_by, created_at) on public.leads to anon;

revoke execute on function public.link_access(), public.lead_notes(uuid), public.review_document(uuid, text, text, text) from public;
grant execute on function public.is_agency(), public.is_member(uuid), public.member_role(uuid), public.link_key(),
  public.link_access(), public.lead_notes(uuid), public.path_client(text),
  public.review_document(uuid, text, text, text) to anon, authenticated, service_role;

-- Files: same rules as before, now also for links.
alter policy "hope files read"   on storage.objects to anon, authenticated;
alter policy "hope files upload" on storage.objects to anon, authenticated;
alter policy "hope files update" on storage.objects to anon, authenticated;
alter policy "hope files delete" on storage.objects to anon, authenticated;

drop function if exists public.open_portal(uuid);             -- from the earlier view-only version

commit;

-- To replace a link that has spread too far (the old one stops working at once):
--   update public.clients set share_key = gen_random_uuid() where slug = 'le-chaaya';
--   update public.team_link set key = gen_random_uuid();
-- To switch links off and go back to sign-in only:
--   update public.clients set share_key = null;
--   update public.team_link set key = null;

select who, 'https://haritha2302.github.io/claude-access-hope-marketing-portal/?k=' || key as link from (
  select 0 as n, 'HOPE TEAM — full editing, do not share with clients' as who, key from public.team_link
  union all select 1, name, share_key from public.clients) t order by n, who;
