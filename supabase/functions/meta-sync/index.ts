// meta-sync — pulls results for boosted posts (Meta campaigns) into Supabase.
// Runs daily from pg_cron, or on demand from the portal's "Sync now" button (agency only).
//
// Secrets (Supabase → Edge Functions → Secrets):
//   META_ACCESS_TOKEN   System-user token with ads_read on both ad accounts
//   CRON_SECRET         Any long random string; the scheduled job sends it
//   META_API_VERSION    Optional, default v23.0
// SUPABASE_URL / SUPABASE_SERVICE_ROLE_KEY / SUPABASE_ANON_KEY are provided automatically.

import { createClient } from "https://esm.sh/@supabase/supabase-js@2.45.4";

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

// Meta "actions" → the numbers we show
const sumActions = (actions: { action_type: string; value: string }[] = [], types: string[]) =>
  actions.filter((a) => types.includes(a.action_type)).reduce((s, a) => s + Number(a.value || 0), 0);
const MESSAGES = ["onsite_conversion.messaging_conversation_started_7d"];
const LEADS = ["lead", "onsite_conversion.lead_grouped", "offsite_conversion.fb_pixel_lead"];
const ENGAGEMENT = ["post_engagement"];

async function metaGet(path: string, params: Record<string, string>) {
  const out: any[] = [];
  let url = `${META}/${path}?` + new URLSearchParams({ ...params, access_token: TOKEN, limit: "200" });
  while (url) {
    const r = await fetch(url);
    const j = await r.json();
    if (j.error) throw new Error(`Meta: ${j.error.message}`);
    out.push(...(j.data ?? []));
    url = j.paging?.next ?? "";
  }
  return out;
}

async function syncClient(c: { id: string; meta_ad_account_id: string }) {
  const acct = c.meta_ad_account_id.startsWith("act_") ? c.meta_ad_account_id : `act_${c.meta_ad_account_id}`;
  const campaigns = await metaGet(`${acct}/campaigns`, {
    fields: "id,name,effective_status,start_time,stop_time",
  });
  const insights = await metaGet(`${acct}/insights`, {
    level: "campaign",
    date_preset: "maximum",
    fields: "campaign_id,reach,impressions,clicks,spend,actions",
  });
  const byId = new Map(insights.map((i) => [i.campaign_id, i]));
  const now = new Date().toISOString();
  const rows = campaigns.map((m) => {
    const i = byId.get(m.id) ?? {};
    return {
      id: m.id,
      client_id: c.id,
      name: m.name,
      status: m.effective_status,
      start_time: m.start_time ?? null,
      stop_time: m.stop_time ?? null,
      reach: Number(i.reach ?? 0),
      impressions: Number(i.impressions ?? 0),
      clicks: Number(i.clicks ?? 0),
      spend: Number(i.spend ?? 0),
      engagement: sumActions(i.actions, ENGAGEMENT),
      messages: sumActions(i.actions, MESSAGES),
      leads: sumActions(i.actions, LEADS),
      synced_at: now,
    };
  });
  // upsert without touching campaign_id (the link you set in the portal)
  if (rows.length) {
    const { error } = await admin.from("meta_campaigns").upsert(rows, { onConflict: "id", ignoreDuplicates: false });
    if (error) throw error;
  }
  return rows.length;
}

Deno.serve(async (req) => {
  if (req.method === "OPTIONS") return new Response("ok", { headers: cors });

  // Allowed callers: the cron job (secret header) or a signed-in agency admin.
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

  let q = admin.from("clients").select("id,name,meta_ad_account_id").not("meta_ad_account_id", "is", null);
  if (only) q = q.eq("id", only);
  const { data: clients, error } = await q;
  if (error) return json({ error: error.message }, 500);

  const result: Record<string, unknown> = {};
  for (const c of clients ?? []) {
    try { result[c.name] = { synced: await syncClient(c) }; }
    catch (e) { result[c.name] = { error: String((e as Error).message ?? e) }; }
  }
  return json({ ok: true, result });
});
