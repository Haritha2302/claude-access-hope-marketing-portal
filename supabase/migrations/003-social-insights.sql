-- 003 — Follower counts, page reach and post/reel performance from Facebook & Instagram.
-- Run once in Supabase → SQL Editor.

alter table public.clients add column if not exists meta_page_id text;   -- Facebook Page ID
alter table public.clients add column if not exists meta_ig_id text;     -- Instagram account ID (found automatically from the Page)

-- One row per client, platform and day. Filled by the sync, or noted by hand.
create table if not exists public.social_snapshots (
  client_id uuid not null references public.clients(id) on delete cascade,
  platform text not null check (platform in ('facebook','instagram')),
  date date not null,
  followers numeric,
  reach numeric,        -- accounts reached that day
  views numeric,        -- views that day
  source text not null default 'sync',
  primary key (client_id, platform, date)
);

-- Recent posts and reels with their performance (refreshed by each sync).
create table if not exists public.social_posts (
  id text primary key,                    -- Meta post / media id
  client_id uuid not null references public.clients(id) on delete cascade,
  platform text not null check (platform in ('facebook','instagram')),
  kind text,                              -- Reel, Post, Carousel, Video…
  caption text,
  permalink text,
  thumbnail text,
  posted_at timestamptz,
  reach numeric, views numeric, likes numeric, comments numeric, shares numeric, saves numeric, interactions numeric,
  synced_at timestamptz
);
create index if not exists social_posts_client on public.social_posts (client_id, posted_at desc);

alter table public.social_snapshots enable row level security;
alter table public.social_posts enable row level security;

do $$ declare t text; begin
  foreach t in array array['social_snapshots','social_posts'] loop
    execute format('create policy "read %1$s" on public.%1$I for select using (is_agency() or is_member(client_id))', t);
    execute format('create policy "agency writes %1$s" on public.%1$I for all using (is_agency()) with check (is_agency())', t);
    execute format('grant select, insert, update, delete on public.%1$I to authenticated', t);
    execute format('grant all on public.%1$I to service_role', t);
    execute format('revoke all on public.%1$I from anon', t);
  end loop;
end $$;
