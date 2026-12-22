-- 008 — Posts (each post's stage, date and platform, optionally inside a campaign)
--       and Recommendations (what we suggest the client does, and its progress).
-- Run once in Supabase → SQL Editor, after the earlier files. Safe to run again.

-- ───────── Posts ─────────
create table if not exists public.posts (
  id uuid primary key default gen_random_uuid(),
  client_id uuid not null references public.clients(id) on delete cascade,
  campaign_id uuid references public.campaigns(id) on delete set null,
  title text not null,
  post_date date,
  stage text not null default 'Idea' check (stage in ('Idea','Draft','Awaiting approval','Approved','Scheduled','Posted')),
  platforms text[] not null default '{}',
  format text,
  categories text[] not null default '{}',
  boosted boolean not null default false,
  caption text,
  link text,
  review_note text,
  reviewed_by text,
  reviewed_at timestamptz,
  updated_at timestamptz default now()
);
create index if not exists posts_client on public.posts (client_id, post_date);

-- ───────── Recommendations ─────────
create table if not exists public.recommendations (
  id uuid primary key default gen_random_uuid(),
  client_id uuid not null references public.clients(id) on delete cascade,
  title text not null,
  detail text,                 -- what we recommend
  why text,                    -- why it helps
  priority text default 'Medium' check (priority in ('High','Medium','Low')),
  owner text default 'Client',  -- who does it: Client / HOPE / Both
  status text not null default 'Suggested' check (status in ('Suggested','Agreed','In progress','Done','Not now')),
  due date,
  client_note text,
  updated_by text,
  sort int default 0,
  created_at timestamptz default now(),
  updated_at timestamptz default now()
);

alter table public.posts enable row level security;
alter table public.recommendations enable row level security;
do $$ declare t text; begin
  foreach t in array array['posts','recommendations'] loop
    execute format('drop policy if exists "read %1$s" on public.%1$I', t);
    execute format('drop policy if exists "agency writes %1$s" on public.%1$I', t);
    execute format('create policy "read %1$s" on public.%1$I for select using (is_agency() or is_member(client_id))', t);
    execute format('create policy "agency writes %1$s" on public.%1$I for all using (is_agency()) with check (is_agency())', t);
    execute format('grant select, insert, update, delete on public.%1$I to anon, authenticated', t);
    execute format('grant all on public.%1$I to service_role', t);
    execute format('drop trigger if exists %1$s_touch on public.%1$I', t);
    execute format('create trigger %1$s_touch before update on public.%1$I for each row execute function public.touch()', t);
  end loop;
end $$;

-- Who is acting: the login's email, or the typed name for someone on a client link.
create or replace function public.actor(typed text) returns text
language plpgsql stable security definer set search_path = public as $$
declare who text;
begin
  select email into who from auth.users where id = auth.uid();
  if who is null then
    if is_agency() then return 'HOPE team'; end if;
    if coalesce(trim(typed), '') = '' then raise exception 'Please add your name'; end if;
    who := left(trim(typed), 80) || ' (via link)';
  end if;
  return who;
end $$;

-- Clients approve a post, or send it back with a note.
create or replace function public.review_post(p uuid, decision text, note text, reviewer text default null)
returns void language plpgsql security definer set search_path = public as $$
declare x posts;
begin
  select * into x from posts where id = p;
  if x.id is null or not (is_agency() or coalesce(member_role(x.client_id), '') = 'client') then raise exception 'Not allowed'; end if;
  if decision not in ('approved','changes') then raise exception 'Bad decision'; end if;
  update posts set stage = case when decision = 'approved' then 'Approved' else 'Draft' end,
         review_note = nullif(review_post.note, ''), reviewed_by = actor(reviewer), reviewed_at = now()
   where id = p;
end $$;

-- Clients move a recommendation along and add a note.
create or replace function public.update_recommendation(r uuid, new_status text, note text, reviewer text default null)
returns void language plpgsql security definer set search_path = public as $$
declare x recommendations;
begin
  select * into x from recommendations where id = r;
  if x.id is null or not (is_agency() or coalesce(member_role(x.client_id), '') = 'client') then raise exception 'Not allowed'; end if;
  if new_status not in ('Suggested','Agreed','In progress','Done','Not now') then raise exception 'Bad status'; end if;
  update recommendations set status = new_status, client_note = nullif(update_recommendation.note, ''),
         updated_by = actor(reviewer) where id = r;
end $$;

revoke execute on function public.actor(text), public.review_post(uuid, text, text, text),
  public.update_recommendation(uuid, text, text, text) from public;
grant execute on function public.actor(text), public.review_post(uuid, text, text, text),
  public.update_recommendation(uuid, text, text, text) to anon, authenticated, service_role;

notify pgrst, 'reload schema';
