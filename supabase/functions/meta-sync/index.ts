// meta-sync — pulls Facebook & Instagram data into Supabase for each client:
//   • boosted posts (ad results) from the ad account(s)
//   • follower counts and daily reach for the Facebook Page and Instagram account
//   • recent posts and reels with their reach, views and interactions
// Runs daily from pg_cron, or on demand from the portal's "Sync now" button (HOPE team only).
//
// Secrets (Supabase → Edge Functions → Secrets):
//   META_ACCESS_TOKEN   System-user token (see README for the permissions it needs)
//   CRON_SECRET         Any long random string; the scheduled job sends it
//   META_API_VERSION    Optional, default v23.0
// SUPABASE_URL / SUPABASE_SERVICE_ROLE_KEY are provided automatically.

import { createClient } from "https://esm.sh/@supabase/supabase-js@2";

const META = "https://graph.facebook.com/" + (Deno.env.get("META_API_VERSION") ?? "v23.0");
const TOKEN = Deno.env.get("META_ACCESS_TOKEN") ?? "";
const CRON_SECRET = Deno.env.get("CRON_SECRET") ?? "";
const admin = createClient(Deno.env.get("SUPABASE_URL")!, Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!);

const cors = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers": "authorization, x-client-info, apikey, content-type, x-cron-secret",
};
const json = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), { status, headers: { ...cors, "Content-Type": "application/json" } });

type Client = { id: string; name: string; meta_ad_account_id: string | null; meta_page_id: string | null; meta_ig_id: string | null };

// ───────── Graph API helpers ─────────
async function get(path: string, params: Record<string, string> = {}, token = TOKEN) {
  const r = await fetch(`${META}/${path}?` + new URLSearchParams({ ...params, access_token: token }));
  const j = await r.json();
  if (j.error) throw new Error(j.error.message);
  return j;
}
async function getAll(path: string, params: Record<string, string>, token = TOKEN, max = 500) {
  const out: any[] = [];
  let url = `${META}/${path}?` + new URLSearchParams({ limit: "100", ...params, access_token: token });
  while (url && out.length < max) {
    const j = await (await fetch(url)).json();
    if (j.error) throw new Error(j.error.message);
    out.push(...(j.data ?? []));
    url = j.paging?.next ?? "";
  }
  return out;
}
// Ask for insight metrics one by one so a retired or unsupported metric doesn't break the rest.
async function metrics(id: string, names: string[], params: Record<string, string>, token: string) {
  const out: Record<string, number> = {};
  for (const m of names) {
    try {
      const j = await get(`${id}/insights`, { metric: m, ...params }, token);
      const vals = j.data?.[0]?.values ?? [];
      const v = j.data?.[0]?.total_value?.value ?? vals.at(-1)?.value;
      if (typeof v === "number") out[m] = v;
    } catch { /* metric not available for this object — skip */ }
  }
  return out;
}
const pick = (o: Record<string, number>, ...keys: string[]) => { for (const k of keys) if (k in o) return o[k]; return null; };
const istDate = (offsetDays = 0) => new Date(Date.now() + 5.5 * 3600e3 - offsetDays * 86400e3).toISOString().slice(0, 10);

// Meta "actions" → the numbers we show
const sumActions = (actions: { action_type: string; value: string }[] = [], types: string[]) =>
  actions.filter((a) => types.includes(a.action_type)).reduce((s, a) => s + Number(a.value || 0), 0);
const MESSAGES = ["onsite_conversion.messaging_conversation_started_7d"];
const LEADS = ["lead", "onsite_conversion.lead_grouped", "offsite_conversion.fb_pixel_lead"];
const ENGAGEMENT = ["post_engagement"];

// ───────── Boosts (ad accounts) ─────────
async function syncAds(clients: Client[], log: Record<string, any>) {
  const byAcct = new Map<string, Client[]>();
  for (const c of clients) {
    if (!c.meta_ad_account_id) continue;
    const a = c.meta_ad_account_id.startsWith("act_") ? c.meta_ad_account_id : `act_${c.meta_ad_account_id}`;
    byAcct.set(a, [...(byAcct.get(a) ?? []), c]);
  }
  for (const [acct, owners] of byAcct) {
    try {
      const campaigns = await getAll(`${acct}/campaigns`, { fields: "id,name,effective_status,start_time,stop_time" });
      const insights = await getAll(`${acct}/insights`, { level: "campaign", date_preset: "maximum", fields: "campaign_id,reach,impressions,clicks,spend,actions" });
      const ins = new Map(insights.map((i) => [i.campaign_id, i]));

      // Which Page did each campaign promote? Needed when one ad account pays for several clients.
      const campPage = new Map<string, string>();
      if (owners.length > 1) {
        const ads = await getAll(`${acct}/ads`, { fields: "campaign_id,creative{effective_object_story_id,object_story_spec}" });
        for (const ad of ads) {
          const cr = ad.creative ?? {};
          const page = cr.object_story_spec?.page_id ?? String(cr.effective_object_story_id ?? "").split("_")[0];
          if (page && !campPage.has(ad.campaign_id)) campPage.set(ad.campaign_id, page);
        }
      }
      const now = new Date().toISOString();
      const rows: any[] = [];
      let unmatched = 0;
      for (const m of campaigns) {
        const owner = owners.length === 1 ? owners[0] : owners.find((o) => o.meta_page_id && o.meta_page_id === campPage.get(m.id));
        if (!owner) { unmatched++; continue; }
        const i = ins.get(m.id) ?? {};
        rows.push({
          id: m.id, client_id: owner.id, name: m.name, status: m.effective_status,
          start_time: m.start_time ?? null, stop_time: m.stop_time ?? null,
          reach: Number(i.reach ?? 0), impressions: Number(i.impressions ?? 0), clicks: Number(i.clicks ?? 0), spend: Number(i.spend ?? 0),
          engagement: sumActions(i.actions, ENGAGEMENT), messages: sumActions(i.actions, MESSAGES), leads: sumActions(i.actions, LEADS),
          synced_at: now,
        });
      }
      if (rows.length) { const { error } = await admin.from("meta_campaigns").upsert(rows, { onConflict: "id" }); if (error) throw error; }
      for (const o of owners) (log[o.name] ??= {}).boosts = rows.filter((r) => r.client_id === o.id).length;
      if (unmatched) for (const o of owners) ((log[o.name] ??= {}).warnings ??= []).push(`${unmatched} boost(s) in ${acct} could not be matched to a Page — check each client's Page ID`);
    } catch (e) {
      for (const o of owners) ((log[o.name] ??= {}).warnings ??= []).push(`Ad account ${acct}: ${(e as Error).message}`);
    }
  }
}

// ───────── Page & Instagram (organic) ─────────
async function syncSocial(c: Client, log: Record<string, any>) {
  const L = (log[c.name] ??= {}); const warn = (m: string) => (L.warnings ??= []).push(m);
  if (!c.meta_page_id) { warn("No Facebook Page ID set — skipped followers and posts"); return; }
  const today = istDate(), now = new Date().toISOString();

  // Page token (lets us read Page insights and posts)
  let page: any;
  try { page = await get(c.meta_page_id, { fields: "access_token,name,followers_count,fan_count,instagram_business_account" }); }
  catch (e) { warn(`Facebook Page: ${(e as Error).message}`); return; }
  const ptoken = page.access_token ?? TOKEN;

  // Facebook: followers, reach/views yesterday
  const fbm = await metrics(c.meta_page_id, ["page_impressions_unique", "page_media_view", "page_views_total"], { period: "day", date_preset: "yesterday" }, ptoken);
  const snaps: any[] = [{
    client_id: c.id, platform: "facebook", date: today, source: "sync",
    followers: page.followers_count ?? page.fan_count ?? null,
    reach: pick(fbm, "page_impressions_unique"), views: pick(fbm, "page_media_view", "page_views_total"),
  }];

  // Facebook posts (last 25)
  const posts: any[] = [];
  try {
    const fbPosts = await getAll(`${c.meta_page_id}/posts`, {
      fields: "id,message,permalink_url,created_time,full_picture,status_type,shares,reactions.summary(total_count).limit(0),comments.summary(total_count).limit(0)",
      limit: "25",
    }, ptoken, 25);
    for (const p of fbPosts) {
      const pm = await metrics(p.id, ["post_impressions_unique", "post_media_view", "post_video_views"], { period: "lifetime" }, ptoken);
      const likes = p.reactions?.summary?.total_count ?? 0, comments = p.comments?.summary?.total_count ?? 0, shares = p.shares?.count ?? 0;
      posts.push({
        id: p.id, client_id: c.id, platform: "facebook",
        kind: /video/.test(p.status_type ?? "") ? "Video" : "Post",
        caption: (p.message ?? "").slice(0, 500), permalink: p.permalink_url, thumbnail: p.full_picture ?? null, posted_at: p.created_time,
        reach: pick(pm, "post_impressions_unique"), views: pick(pm, "post_media_view", "post_video_views"),
        likes, comments, shares, saves: null, interactions: likes + comments + shares, synced_at: now,
      });
    }
  } catch (e) { warn(`Facebook posts: ${(e as Error).message}`); }

  // Instagram account (found from the Page if not set)
  const ig = c.meta_ig_id || page.instagram_business_account?.id;
  if (ig && ig !== c.meta_ig_id) await admin.from("clients").update({ meta_ig_id: ig }).eq("id", c.id);
  if (!ig) warn("No Instagram professional account linked to this Page");
  else {
    try {
      const acct = await get(ig, { fields: "followers_count,media_count" }, ptoken);
      const im = await metrics(ig, ["reach", "views"], { period: "day", metric_type: "total_value", since: String(Math.floor(Date.now() / 1000) - 86400), until: String(Math.floor(Date.now() / 1000)) }, ptoken);
      snaps.push({ client_id: c.id, platform: "instagram", date: today, source: "sync", followers: acct.followers_count ?? null, reach: pick(im, "reach"), views: pick(im, "views") });

      const media = await getAll(`${ig}/media`, { fields: "id,caption,media_type,media_product_type,permalink,timestamp,thumbnail_url,media_url,like_count,comments_count", limit: "30" }, ptoken, 30);
      for (const m of media) {
        const mm = await metrics(m.id, ["reach", "views", "saved", "shares", "total_interactions"], {}, ptoken);
        const kind = m.media_product_type === "REELS" ? "Reel" : m.media_type === "CAROUSEL_ALBUM" ? "Carousel" : m.media_type === "VIDEO" ? "Video" : "Post";
        posts.push({
          id: m.id, client_id: c.id, platform: "instagram", kind,
          caption: (m.caption ?? "").slice(0, 500), permalink: m.permalink, thumbnail: m.thumbnail_url ?? m.media_url ?? null, posted_at: m.timestamp,
          reach: pick(mm, "reach"), views: pick(mm, "views"), likes: m.like_count ?? null, comments: m.comments_count ?? null,
          shares: pick(mm, "shares"), saves: pick(mm, "saved"), interactions: pick(mm, "total_interactions"), synced_at: now,
        });
      }
    } catch (e) { warn(`Instagram: ${(e as Error).message}`); }
  }

  const s1 = await admin.from("social_snapshots").upsert(snaps, { onConflict: "client_id,platform,date" });
  if (s1.error) warn("Saving followers: " + s1.error.message);
  if (posts.length) { const s2 = await admin.from("social_posts").upsert(posts, { onConflict: "id" }); if (s2.error) warn("Saving posts: " + s2.error.message); }
  L.followers = Object.fromEntries(snaps.map((s) => [s.platform, s.followers]));
  L.posts = posts.length;
}

Deno.serve(async (req) => {
  if (req.method === "OPTIONS") return new Response("ok", { headers: cors });

  // Allowed callers: the cron job (secret header) or a signed-in HOPE team member.
  let allowed = CRON_SECRET !== "" && req.headers.get("x-cron-secret") === CRON_SECRET;
  if (!allowed) {
    const jwt = (req.headers.get("authorization") ?? "").replace(/^Bearer\s+/i, "");
    const { data } = await admin.auth.getUser(jwt);
    if (data?.user) {
      const { data: a } = await admin.from("agency_admins").select("user_id").eq("user_id", data.user.id).maybeSingle();
      allowed = !!a;
    }
  }
  if (!allowed) return json({ error: "Not allowed" }, 403);
  if (!TOKEN) return json({ error: "META_ACCESS_TOKEN is not set" }, 500);

  let only: string | null = null;
  try { only = (await req.json())?.client_id ?? null; } catch { /* no body */ }

  const { data: all, error } = await admin.from("clients").select("id,name,meta_ad_account_id,meta_page_id,meta_ig_id");
  if (error) return json({ error: error.message }, 500);
  const clients = (all ?? []) as Client[];
  const log: Record<string, any> = {};

  // Ads are grouped by ad account, so sync every client sharing the selected client's account.
  const target = only ? clients.find((c) => c.id === only) : null;
  const adClients = target ? clients.filter((c) => c.meta_ad_account_id && c.meta_ad_account_id === target.meta_ad_account_id) : clients;
  await syncAds(adClients, log);
  for (const c of target ? [target] : clients) await syncSocial(c, log);

  return json({ ok: true, result: log });
});
