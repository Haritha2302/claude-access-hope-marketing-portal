-- HOPE Marketing portal — database schema
-- Run once in Supabase → SQL Editor. Safe to read top to bottom.
-- Every table has Row Level Security: agency team sees everything,
-- each client login sees only its own client's rows.

create extension if not exists pgcrypto;

-- ───────── People & access ─────────
create table public.clients (
  id uuid primary key default gen_random_uuid(),
  slug text unique not null,               -- used in the URL, e.g. #ayurvedamritham
  name text not null,
  tagline text,
  accent text default '#2f6b3a',            -- brand colour (#rrggbb)
  meta_ad_account_id text,                  -- e.g. act_1234567890 (for Meta sync)
  created_at timestamptz default now()
);

-- Your HOPE team. Full access to every client.
create table public.agency_admins (
  user_id uuid primary key references auth.users(id) on delete cascade
);

-- Client-side people. role: 'client' (view, approve, comment, log enquiries)
--                          'staff'  (e.g. reception: view + log enquiries)
create table public.memberships (
  user_id uuid references auth.users(id) on delete cascade,
  client_id uuid references public.clients(id) on delete cascade,
  role text not null default 'client' check (role in ('client','staff')),
  primary key (user_id, client_id)
);

create or replace function public.is_agency() returns boolean
language sql stable security definer set search_path = public as $$
  select exists (select 1 from agency_admins where user_id = auth.uid());
$$;

create or replace function public.is_member(cid uuid) returns boolean
language sql stable security definer set search_path = public as $$
  select exists (select 1 from memberships where user_id = auth.uid() and client_id = cid);
$$;

create or replace function public.member_role(cid uuid) returns text
language sql stable security definer set search_path = public as $$
  select role from memberships where user_id = auth.uid() and client_id = cid;
$$;

-- ───────── Plan ─────────
create table public.goals (
  id uuid primary key default gen_random_uuid(),
  client_id uuid not null references public.clients(id) on delete cascade,
  title text not null,
  description text,
  unit text,
  baseline numeric,
  target numeric,
  track text not null default 'manual' check (track in ('manual','leads','bookings','metric')),
  current_value numeric,
  due date,
  status text,
  sort int default 0,
  updated_at timestamptz default now()
);

create table public.campaigns (
  id uuid primary key default gen_random_uuid(),
  client_id uuid not null references public.clients(id) on delete cascade,
  goal_id uuid references public.goals(id) on delete set null,
  name text not null,
  status text not null default 'Planned',
  kind text,
  channels text[] default '{}',
  start_date date,
  end_date date,
  budget numeric,
  spent numeric,
  brief text,
  link text,
  -- results entered by hand (for non-Meta channels); Meta results are added on top
  reach numeric, engagement numeric, messages numeric, leads_count numeric,
  updated_at timestamptz default now()
);

create table public.leads (
  id uuid primary key default gen_random_uuid(),
  client_id uuid not null references public.clients(id) on delete cascade,
  campaign_id uuid references public.campaigns(id) on delete set null,
  goal_id uuid references public.goals(id) on delete set null,
  date date not null default current_date,
  source text,
  interest text,
  status text default 'Enquiry',
  value numeric,
  note text,                                 -- no patient/customer names or numbers
  created_by uuid default auth.uid(),
  created_at timestamptz default now()
);

create table public.metrics (
  id uuid primary key default gen_random_uuid(),
  client_id uuid not null references public.clients(id) on delete cascade,
  goal_id uuid references public.goals(id) on delete set null,
  name text not null,
  date date not null default current_date,
  value numeric not null,
  note text
);

create table public.updates (
  id uuid primary key default gen_random_uuid(),
  client_id uuid not null references public.clients(id) on delete cascade,
  date date not null default current_date,
  title text not null,
  body text
);

create table public.internal_notes (
  id uuid primary key default gen_random_uuid(),
  client_id uuid not null references public.clients(id) on delete cascade,
  title text not null,
  tag text,
  date date default current_date,
  body text,
  done boolean default false
);

create table public.approvals (
  id uuid primary key default gen_random_uuid(),
  client_id uuid not null references public.clients(id) on delete cascade,
  campaign_id uuid not null references public.campaigns(id) on delete cascade,
  user_id uuid not null default auth.uid(),
  by_email text,
  decision text not null check (decision in ('approved','changes')),
  note text,
  created_at timestamptz default now()
);

-- Filled by the meta-sync function: one row per Meta campaign (each boost is one).
create table public.meta_campaigns (
  id text primary key,                       -- Meta campaign id
  client_id uuid not null references public.clients(id) on delete cascade,
  campaign_id uuid references public.campaigns(id) on delete set null,  -- linked plan campaign
  name text,
  status text,
  start_time timestamptz,
  stop_time timestamptz,
  reach numeric, impressions numeric, clicks numeric, spend numeric,
  engagement numeric, messages numeric, leads numeric,
  synced_at timestamptz
);

-- ───────── Row Level Security ─────────
alter table public.clients        enable row level security;
alter table public.agency_admins  enable row level security;
alter table public.memberships    enable row level security;
alter table public.goals          enable row level security;
alter table public.campaigns      enable row level security;
alter table public.leads          enable row level security;
alter table public.metrics        enable row level security;
alter table public.updates        enable row level security;
alter table public.internal_notes enable row level security;
alter table public.approvals      enable row level security;
alter table public.meta_campaigns enable row level security;

create policy "see self" on public.agency_admins for select using (user_id = auth.uid());

create policy "read own memberships" on public.memberships for select using (user_id = auth.uid() or is_agency());
create policy "agency manages memberships" on public.memberships for all using (is_agency()) with check (is_agency());

create policy "read clients" on public.clients for select using (is_agency() or is_member(id));
create policy "agency writes clients" on public.clients for all using (is_agency()) with check (is_agency());

-- Plan tables: clients read, agency writes
do $$ declare t text; begin
  foreach t in array array['goals','campaigns','metrics','updates','meta_campaigns'] loop
    execute format('create policy "read %1$s" on public.%1$I for select using (is_agency() or is_member(client_id))', t);
    execute format('create policy "agency writes %1$s" on public.%1$I for all using (is_agency()) with check (is_agency())', t);
  end loop;
end $$;

-- Internal notes: agency only
create policy "agency only" on public.internal_notes for all using (is_agency()) with check (is_agency());

-- Enquiries: anyone on the client can log; edit/delete own entries (agency: all)
create policy "read leads" on public.leads for select using (is_agency() or is_member(client_id));
create policy "log leads" on public.leads for insert with check (is_agency() or is_member(client_id));
create policy "edit own leads" on public.leads for update using (is_agency() or (is_member(client_id) and created_by = auth.uid())) with check (is_agency() or is_member(client_id));
create policy "delete own leads" on public.leads for delete using (is_agency() or (is_member(client_id) and created_by = auth.uid()));

-- Approvals: clients (not staff) approve for their own client, as themselves
create policy "read approvals" on public.approvals for select using (is_agency() or is_member(client_id));
create policy "clients approve" on public.approvals for insert with check (
  user_id = auth.uid() and (is_agency() or member_role(client_id) = 'client')
  and exists (select 1 from campaigns c where c.id = campaign_id and c.client_id = approvals.client_id));
create policy "agency tidies approvals" on public.approvals for delete using (is_agency());

-- ───────── API access ─────────
-- The project is created with "Automatically expose new tables" OFF, so we grant
-- access explicitly: signed-in users only (RLS above still filters every row),
-- the sync function's service role, and nothing at all for anonymous visitors.
grant usage on schema public to authenticated, service_role;
grant select, insert, update, delete on all tables in schema public to authenticated;
grant all on all tables in schema public to service_role;
revoke all on all tables in schema public from anon;
grant execute on function public.is_agency(), public.is_member(uuid), public.member_role(uuid) to authenticated, service_role;
revoke execute on function public.is_agency(), public.is_member(uuid), public.member_role(uuid) from anon, public;

-- Keep updated_at fresh
create or replace function public.touch() returns trigger language plpgsql as $$
begin new.updated_at = now(); return new; end $$;
create trigger goals_touch before update on public.goals for each row execute function public.touch();
create trigger campaigns_touch before update on public.campaigns for each row execute function public.touch();
