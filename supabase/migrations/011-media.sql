-- 011 — Images and videos on posts and campaigns, stored in your own Supabase Storage
-- (private bucket "client-files", folder <client_id>/media/). Run once in Supabase → SQL Editor,
-- after 008. Safe to run again. The HOPE team uploads; clients can view and download.
create table if not exists public.media (
  id uuid primary key default gen_random_uuid(),
  client_id uuid not null references public.clients(id) on delete cascade,
  post_id uuid references public.posts(id) on delete cascade,
  campaign_id uuid references public.campaigns(id) on delete cascade,
  path text not null unique,
  name text,
  mime text,
  size bigint,
  created_at timestamptz default now(),
  check (post_id is not null or campaign_id is not null)
);
create index if not exists media_client on public.media (client_id);

alter table public.media enable row level security;
drop policy if exists "read media" on public.media;
drop policy if exists "agency writes media" on public.media;
create policy "read media" on public.media for select using (is_agency() or is_member(client_id));
create policy "agency writes media" on public.media for all using (is_agency()) with check (is_agency());
grant select, insert, update, delete on public.media to anon, authenticated;
grant all on public.media to service_role;

-- Let clients open the media files too (same rule as before, plus media).
drop policy if exists "hope files read" on storage.objects;
create policy "hope files read" on storage.objects for select to anon, authenticated using (
  bucket_id = 'client-files' and (
    public.is_agency()
    or exists (select 1 from public.clients c where c.logo_path = storage.objects.name and public.is_member(c.id))
    or exists (select 1 from public.documents d where d.path = storage.objects.name and not d.internal and public.is_member(d.client_id))
    or exists (select 1 from public.media m where m.path = storage.objects.name and public.is_member(m.client_id))
  ));

notify pgrst, 'reload schema';
