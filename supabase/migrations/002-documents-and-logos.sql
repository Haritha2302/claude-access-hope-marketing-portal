-- 002 — Client logos and a Documents tab.
-- Run once in Supabase → SQL Editor (after schema.sql and seed.sql).
-- Files live in your own Supabase Storage, in a private bucket "client-files",
-- one folder per client: <client_id>/logo/... and <client_id>/docs/...

-- ───────── Logo ─────────
alter table public.clients add column if not exists logo_path text;

-- ───────── Documents ─────────
create table if not exists public.documents (
  id uuid primary key default gen_random_uuid(),
  client_id uuid not null references public.clients(id) on delete cascade,
  name text not null,                     -- original file name
  path text not null unique,              -- storage path inside the bucket
  mime text,
  size bigint,
  category text default 'Context',        -- Context / Brand assets / Creative for review / Photos / Reports / Other
  note text,
  internal boolean not null default false,-- true = HOPE team only
  review_status text check (review_status in ('Needs review','Approved','Changes requested')),
  review_note text,
  reviewed_by_email text,
  reviewed_at timestamptz,
  uploaded_by uuid default auth.uid(),
  by_email text,
  created_at timestamptz default now()
);

alter table public.documents enable row level security;

create policy "read documents" on public.documents for select
  using (is_agency() or (is_member(client_id) and not internal));
create policy "agency manages documents" on public.documents for all
  using (is_agency()) with check (is_agency());
create policy "clients upload documents" on public.documents for insert
  with check (member_role(client_id) = 'client' and not internal and uploaded_by = auth.uid()
              and review_status is null and path like client_id::text || '/docs/%');

-- Clients review a document through this function (they can't edit other fields).
create or replace function public.review_document(doc uuid, decision text, note text)
returns void language plpgsql security definer set search_path = public as $$
declare d documents;
begin
  select * into d from documents where id = doc;
  if d.id is null or d.internal or not (is_agency() or member_role(d.client_id) = 'client') then
    raise exception 'Not allowed';
  end if;
  if decision not in ('Approved','Changes requested') then raise exception 'Bad decision'; end if;
  update documents set review_status = decision, review_note = nullif(review_document.note, ''),
         reviewed_by_email = (select email from auth.users where id = auth.uid()), reviewed_at = now()
   where id = doc;
end $$;

grant select, insert, update, delete on public.documents to authenticated;
grant all on public.documents to service_role;
revoke all on public.documents from anon;
revoke execute on function public.review_document(uuid, text, text) from anon, public;
grant execute on function public.review_document(uuid, text, text) to authenticated;

-- ───────── Storage bucket (private, 50 MB per file) ─────────
insert into storage.buckets (id, name, public, file_size_limit)
values ('client-files', 'client-files', false, 52428800)
on conflict (id) do nothing;

-- Helper: the client id is the first folder of the path.
create or replace function public.path_client(p text) returns uuid
language sql immutable as $$
  select case when split_part(p, '/', 1) ~ '^[0-9a-f-]{36}$' then split_part(p, '/', 1)::uuid end;
$$;
grant execute on function public.path_client(text) to authenticated;

-- Read: HOPE team everything; client members their logo and their non-internal documents.
create policy "hope files read" on storage.objects for select to authenticated using (
  bucket_id = 'client-files' and (
    public.is_agency()
    or exists (select 1 from public.clients c where c.logo_path = storage.objects.name and public.is_member(c.id))
    or exists (select 1 from public.documents d where d.path = storage.objects.name and not d.internal and public.is_member(d.client_id))
  ));

-- Upload: HOPE team anywhere in the bucket; client members (role 'client') into their own docs folder.
create policy "hope files upload" on storage.objects for insert to authenticated with check (
  bucket_id = 'client-files' and (
    public.is_agency()
    or (public.member_role(public.path_client(name)) = 'client' and split_part(name, '/', 2) = 'docs')
  ));

-- Change / delete files: HOPE team only.
create policy "hope files update" on storage.objects for update to authenticated
  using (bucket_id = 'client-files' and public.is_agency());
create policy "hope files delete" on storage.objects for delete to authenticated
  using (bucket_id = 'client-files' and public.is_agency());
