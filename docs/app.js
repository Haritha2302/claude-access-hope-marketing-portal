import { createClient } from "https://cdn.jsdelivr.net/npm/@supabase/supabase-js@2/+esm";
import { SUPABASE_URL, SUPABASE_ANON_KEY } from "./config.js";

/* ---------- private links ----------
   ?k=<key> opens the portal without a sign-in. The key goes with every database and file
   request, and the database decides what it allows: one client, or everything (team link).
   The team link is remembered on the device and removed from the address bar, so it can't
   be passed to a client by copying the address. */
const TEAM = "hope.team";
const saved = (k, v) => { try { if (v === undefined) return localStorage.getItem(k); if (v === null) localStorage.removeItem(k); else localStorage.setItem(k, v); } catch {} return null; };
const urlKey = new URLSearchParams(location.search).get("k");
const linkKey = urlKey || saved(TEAM);
const sb = createClient(SUPABASE_URL, SUPABASE_ANON_KEY, linkKey ? {
  auth: { persistSession: false, autoRefreshToken: false, detectSessionInUrl: false },
  global: { fetch: (u, o = {}) => {
    const h = new Headers(o.headers);
    if (/\/(rest|storage)\/v1\//.test(String(u))) h.set("x-portal-key", linkKey);
    return fetch(u, { ...o, headers: h });
  } },
} : {});

/* ---------- constants ---------- */
const POST_STAGES = ["Idea", "Draft", "Awaiting approval", "Approved", "Scheduled", "Posted"];
const PLATFORMS = ["Instagram", "Facebook", "WhatsApp status", "Google Business", "YouTube", "LinkedIn", "Other"];
const FORMATS = ["Image", "Carousel", "Reel", "Video", "Story", "Text"];
const REC_ST = ["Suggested", "Agreed", "In progress", "Done", "Not now"];
const STATUSES = ["Idea", "Planned", "In production", "Awaiting approval", "Live", "Completed", "Paused"];
const CHANNELS = ["Instagram", "Facebook", "WhatsApp", "Google Business", "ChatGPT", "Print / magazine", "In-store / offline", "Website", "Influencer", "Other"];
const KINDS = ["Boosted post", "Organic post", "Reel", "Story", "Print ad", "Offer / promotion", "Event", "Influencer visit", "Other"];
const LEAD_ST = ["Enquiry", "Booked", "Visited / converted", "Lost"];
const TRACK = [["manual", "Update by hand"], ["leads", "Count linked enquiries"], ["bookings", "Count linked bookings"], ["metric", "Latest linked number"]];
const DOC_CATS = ["Context", "Brand assets", "Creative for review", "Photos", "Reports", "Other"];
const BUCKET = "client-files";
const TABLE = { goal: "goals", campaign: "campaigns", lead: "leads", metric: "metrics", update: "updates", internal: "internal_notes", client: "clients", post: "posts", rec: "recommendations" };

/* ---------- state ---------- */
let me = null, isAgency = false, clients = [], memberships = [], cur = null, role = null;
const D = { goals: [], campaigns: [], leads: [], metrics: [], updates: [], internal: [], approvals: [], meta: [], documents: [], snaps: [], posts: [], plan: [], recs: [], media: [] };
let has = { plan: false, recs: false, postRes: false, media: false }; // set once migration 008 has run
let urls = {};
const now = new Date();
let ym = [now.getFullYear(), now.getMonth()];

/* ---------- helpers ---------- */
const $ = (s) => document.querySelector(s), $$ = (s) => [...document.querySelectorAll(s)];
const esc = (v) => String(v ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
const cls = (s) => String(s || "Idea").replace(/[^A-Za-z]+/g, "-");
const num = (v) => { const n = parseFloat(v); return isFinite(n) ? n : 0; };
const fmt = (n) => Number(n || 0).toLocaleString("en-IN");
const fd = (d) => (d ? new Date(String(d).slice(0, 10) + "T00:00").toLocaleDateString("en-IN", { day: "numeric", month: "short" }) : "");
const safeUrl = (u) => (/^https:\/\//.test(u || "") ? u : "");
const today = () => new Date().toISOString().slice(0, 10);
const mStart = () => new Date(ym[0], ym[1], 1), mEnd = () => new Date(ym[0], ym[1] + 1, 0);
const inMonth = (d) => { if (!d) return false; const x = new Date(String(d).slice(0, 10) + "T00:00"); return x.getFullYear() === ym[0] && x.getMonth() === ym[1]; };
const overlaps = (c) => { if (!c.start_date) return false; const s = new Date(c.start_date + "T00:00"), e = new Date((c.end_date || c.start_date) + "T00:00"); return s <= mEnd() && e >= mStart(); };
const say = (t) => { const m = $("#msg"); m.textContent = t || ""; m.classList.toggle("hidden", !t); };
const store = { get: (k) => { try { return localStorage.getItem(k); } catch { return null; } }, set: (k, v) => { try { localStorage.setItem(k, v); } catch {} } };
const goalName = (id) => (D.goals.find((g) => g.id === id) || {}).title || "";
const campName = (id) => (D.campaigns.find((c) => c.id === id) || {}).name || "";
// Content categories: each client keeps its own list (migration 006). Tags no longer on the list still show.
const GST = 0.18;
const rs = (n) => "₹" + fmt(Math.round(num(n)));
const boostOn = () => "boost_budget" in cur; // migration 009
const boostDay = (p) => p.boost_start || p.post_date;
const isBoost = (p) => p.boosted || num(p.boost_planned) > 0 || num(p.boost_spent) > 0;
const showGoals = () => cur.show_goals !== false;
const catList = () => cur.content_categories || [];
const catsInUse = () => [...new Set([...catList(), ...D.campaigns.flatMap((c) => c.categories || [])])];
const canEditLead = (l) => isAgency || (!!me && l.created_by === me.id);

// Without a login there is no email to record, so people on a client link type their name.
const nameField = () => (linkKey && !isAgency ? `<label>Your name<input id="byName" maxlength="80" autocomplete="name" value="${esc(saved("hope.name"))}"></label>` : "");
function byWhom() {
  if (me) return me.email;
  if (isAgency) return "HOPE team (via link)";
  const n = $("#byName").value.trim();
  if (!n) { $("#fErr").textContent = "Please add your name."; $("#byName").focus(); return null; }
  saved("hope.name", n); return n + " (via link)";
}

/* ---------- auth ---------- */
function showAuth(mode) {
  $("#app").classList.add("hidden"); $("#auth").classList.remove("hidden");
  $("#loginForm").classList.toggle("hidden", mode === "recover");
  $("#newPassForm").classList.toggle("hidden", mode !== "recover");
}
$("#loginForm").addEventListener("submit", async (e) => {
  e.preventDefault(); $("#lMsg").textContent = "Signing in…";
  const { error } = await sb.auth.signInWithPassword({ email: $("#lEmail").value.trim(), password: $("#lPass").value });
  $("#lMsg").textContent = error ? "That email and password don’t match. Try again or reset your password." : "";
});
$("#forgot").addEventListener("click", async () => {
  const email = $("#lEmail").value.trim();
  if (!email) { $("#lMsg").textContent = "Enter your email above first."; return; }
  const { error } = await sb.auth.resetPasswordForEmail(email, { redirectTo: location.origin + location.pathname });
  $("#lMsg").textContent = error ? "Could not send the email: " + error.message : "If that email has an account, a reset link is on its way.";
});
$("#newPassForm").addEventListener("submit", async (e) => {
  e.preventDefault();
  const { error } = await sb.auth.updateUser({ password: $("#nPass").value });
  if (error) { $("#nMsg").textContent = error.message; return; }
  $("#nMsg").textContent = "Password saved."; start();
});
$("#outBtn").addEventListener("click", () => {
  if (!linkKey) { sb.auth.signOut(); return; }
  saved(TEAM, null); location.href = location.pathname;
});
$("#pwBtn").addEventListener("click", () => {
  $("#frm").innerHTML = `<h2>Change password</h2><label>New password (at least 8 characters)<input id="cp" type="password" minlength="8" autocomplete="new-password"></label><div class="acts"><button type="button" data-close>Cancel</button><button type="button" class="pri" id="cpSave">Save</button></div><div id="fErr" class="small" style="color:var(--bad)"></div>`;
  $("#dlg").showModal();
  $("#cpSave").onclick = async () => {
    const p = $("#cp").value; if (p.length < 8) { $("#fErr").textContent = "Use at least 8 characters."; return; }
    const { error } = await sb.auth.updateUser({ password: p });
    if (error) $("#fErr").textContent = error.message; else { $("#dlg").close(); say("Password changed."); }
  };
});

let started = false;
sb.auth.onAuthStateChange((event, session) => {
  if (linkKey) return;
  if (event === "PASSWORD_RECOVERY") { showAuth("recover"); return; }
  if (!session) { started = false; me = null; showAuth("login"); return; }
  me = session.user;
  if (!started && event !== "TOKEN_REFRESHED") { started = true; setTimeout(start, 0); }
});

/* ---------- loading ---------- */
function badLink(gone) {
  document.body.classList.add("client-link");
  $("#client").textContent = gone ? "This link isn’t working" : "The portal could not load";
  say(gone ? "It may have been replaced. Please ask the HOPE team for the current link." : "Please check your connection and reload the page. If it keeps happening, tell the HOPE team.");
}
async function startLink() {
  $("#auth").classList.add("hidden"); $("#app").classList.remove("hidden");
  const { data: access, error } = await sb.rpc("link_access");
  if (error && error.code === "PGRST202") return loadOpen();
  if (error) return badLink(false);
  if (!access) {
    if (!urlKey) { saved(TEAM, null); location.reload(); return; }
    return badLink(true);
  }
  isAgency = access === "team";
  if (isAgency && urlKey) { saved(TEAM, linkKey); history.replaceState(null, "", location.pathname + location.hash); }
  document.body.classList.add(isAgency ? "team-link" : "client-link");
  await start();
}
// Earlier view-only version of the links; used only until migration 004-no-sign-in.sql has run.
async function loadOpen() {
  const { data, error } = await sb.rpc("open_portal", { key: linkKey });
  if (error || !data) { if (cur) say("Could not refresh. Check your connection and reload the page."); else badLink(true); return; }
  document.body.classList.add("open-link");
  cur = data.client; role = "viewer";
  for (const k of ["goals", "campaigns", "leads", "metrics", "updates", "approvals", "meta", "snaps", "posts"]) D[k] = data[k] || [];
  say(""); render(); route();
}
if (linkKey) setTimeout(startLink, 0);

async function start(prefer) {
  $("#auth").classList.add("hidden"); $("#app").classList.remove("hidden");
  const [a, c, m] = await Promise.all([
    me ? sb.from("agency_admins").select("user_id").eq("user_id", me.id) : {},
    sb.from("clients").select("*").order("name"),
    me ? sb.from("memberships").select("client_id,role").eq("user_id", me.id) : {},
  ]);
  const err = [a, c, m].find((x) => x.error);
  if (err) { $("#client").textContent = "Could not load your access"; say("Database error: " + err.error.message + " — check that schema.sql ran completely."); return; }
  if (me) isAgency = !!(a.data && a.data.length);
  clients = c.data || []; memberships = m.data || [];
  if (!clients.length) { $("#client").textContent = "No client linked to this login"; say(isAgency ? "You’re signed in as HOPE team, but there are no clients in the database yet — run seed.sql." : `Signed in as ${me?.email}, but this login isn’t linked to a client or to the HOPE team yet. Please contact the HOPE team.`); return; }
  const sel = $("#clientSel");
  sel.innerHTML = clients.map((x) => `<option value="${esc(x.id)}">${esc(x.name)}</option>`).join("");
  sel.classList.toggle("hidden", clients.length < 2);
  const saved = prefer || store.get("hope.client");
  sel.value = clients.some((x) => x.id === saved) ? saved : clients[0].id;
  await pick(sel.value);
}
$("#clientSel").addEventListener("change", (e) => pick(e.target.value));

async function pick(id) {
  cur = clients.find((x) => x.id === id); store.set("hope.client", id);
  role = isAgency ? "agency" : (memberships.find((m) => m.client_id === id) || {}).role || "client";
  await load(); route();
}

async function load() {
  if (role === "viewer") return loadOpen();
  const id = cur.id, q = (t, o, cols) => sb.from(t).select(cols || "*").eq("client_id", id).order(o || "id");
  const parts = [q("goals", "sort"), q("campaigns", "start_date"), q("leads", "date", linkKey ? "id,client_id,campaign_id,goal_id,date,source,interest,status,value,created_by,created_at" : "*"), q("metrics", "date"), q("updates", "date"), q("approvals", "created_at"), q("meta_campaigns", "start_time"), q("documents", "created_at"), q("social_snapshots", "date"), q("social_posts", "posted_at")];
  if (isAgency) parts.push(q("internal_notes", "date"));
  const extra = Promise.all([q("posts", "post_date"), q("recommendations", "sort"), sb.from("posts").select("reach").limit(1), q("media", "created_at")]);
  const r = await Promise.all(parts);
  const [pp, rr, pr, mm] = await extra, gone = (x) => !!x.error && (/PGRST205|42P01/.test(x.error.code || "") || /schema cache|does not exist/.test(x.error.message || ""));
  has = { plan: !gone(pp), recs: !gone(rr), postRes: !gone(pp) && !pr.error, media: !gone(mm) }; D.media = mm.data || []; if (!gone(mm) && mm.error) r.push(mm); D.plan = pp.data || []; D.recs = rr.data || [];
  if (!gone(pp) && pp.error) r.push(pp); if (!gone(rr) && rr.error) r.push(rr);
  const bad = r.find((x) => x.error);
  if (bad) say("Could not load everything: " + bad.error.message); else say("");
  [D.goals, D.campaigns, D.leads, D.metrics, D.updates, D.approvals, D.meta, D.documents, D.snaps, D.posts, D.internal] = r.slice(0, parts.length).map((x) => x.data || []);
  if (linkKey && isAgency) {
    const { data } = await sb.rpc("lead_notes", { cid: id });
    for (const n of data || []) { const l = D.leads.find((x) => x.id === n.id); if (l) l.note = n.note; }
  }
  await signUrls();
  render();
}
document.addEventListener("visibilitychange", () => { if (!document.hidden && cur && !$("#dlg").open) load(); });

async function signUrls() {
  const paths = [...D.documents.map((d) => d.path), ...D.media.map((m) => m.path), cur.logo_path].filter(Boolean).filter((p) => !urls[p]);
  if (!paths.length) return;
  const { data } = await sb.storage.from(BUCKET).createSignedUrls(paths, 3600);
  for (const x of data || []) if (x.signedUrl) urls[x.path] = x.signedUrl;
  setTimeout(() => { urls = {}; }, 50 * 60 * 1000);
}
const fsize = (b) => (b > 1048576 ? (b / 1048576).toFixed(1) + " MB" : Math.max(1, Math.round(b / 1024)) + " KB");
const safeName = (n) => n.replace(/[^A-Za-z0-9._-]+/g, "-").slice(-80);

/* ---------- maths ---------- */
function goalCurrent(g) {
  if (g.track === "leads") return D.leads.filter((l) => l.goal_id === g.id).length;
  if (g.track === "bookings") return D.leads.filter((l) => l.goal_id === g.id && /Booked|Visited/.test(l.status || "")).length;
  if (g.track === "metric") { const ms = D.metrics.filter((m) => m.goal_id === g.id).sort((a, b) => a.date.localeCompare(b.date)); return ms.length ? num(ms.at(-1).value) : num(g.baseline); }
  return num(g.current_value);
}
function goalPct(g) { if (!num(g.target)) return 0; const b = num(g.baseline), t = num(g.target), c = goalCurrent(g); if (t === b) return c >= t ? 100 : 0; return Math.max(0, Math.min(100, ((c - b) / (t - b)) * 100)); }
function results(c) {
  const ms = D.meta.filter((m) => m.campaign_id === c.id);
  const ps = D.plan.filter((p) => p.campaign_id === c.id);
  // Campaign total = what's entered on the campaign itself + its posts + synced Meta boosts.
  const s = (k, mk, pk) => num(c[k]) + ps.reduce((a, p) => a + num(p[pk || k]), 0) + ms.reduce((a, m) => a + num(m[mk]), 0);
  return { reach: s("reach", "reach"), engagement: s("engagement", "engagement"), clicks: s("link_clicks", "clicks"), messages: s("messages", "messages"), leads: s("leads_count", "leads"),
    spend: ms.reduce((a, m) => a + num(m.spend), 0) + ps.reduce((a, p) => a + num(p.boost_spent), 0), fromPosts: ps.filter(postHasRes).length, meta: ms.length, synced: ms.map((m) => m.synced_at).sort().at(-1) };
}
const POST_RES = [["reach", "reach"], ["engagement", "engagement"], ["link_clicks", "link clicks"], ["messages", "messages"], ["leads_count", "leads"]];
function postHasRes(p) { return POST_RES.some(([k]) => num(p[k])) || num(p.boost_spent) > 0; }
function resGrid(vals) { return `<div class="res">${vals.map(([v, l]) => `<div><b>${v}</b>${l}</div>`).join("")}</div>`; }
/* ---------- images and videos ---------- */
const MAX_MB = 50; // bucket limit set in migration 002
function mediaStrip(kind, id, viewOnly) {
  if (!has.media) return "";
  const ms = D.media.filter((m) => m[kind + "_id"] === id);
  if (!ms.length && (!isAgency || viewOnly)) return "";
  return `<div class="media">${ms.map((m) => {
    const u = urls[m.path], vid = /^video\//.test(m.mime || ""), img = /^image\//.test(m.mime || "");
    return `<button type="button" class="th${vid ? " vid" : img ? "" : " file"}" data-media="${esc(m.id)}" title="${esc(m.name)}" aria-label="Open ${esc(m.name)}">${!u ? "" : img ? `<img src="${esc(u)}" alt="" loading="lazy">` : vid ? `<video src="${esc(u)}#t=0.1" preload="metadata" muted playsinline></video>` : esc(m.name)}</button>`;
  }).join("")}${isAgency && !viewOnly ? `<button type="button" class="ghost" data-addmedia="${kind}" data-id="${esc(id)}">${ms.length ? "Add more" : "Add images or videos"}</button>` : ""}</div>`;
}
let mediaFor = null;
async function uploadMedia(files) {
  const { kind, id } = mediaFor, c = cur, list = [...files];
  const big = list.filter((f) => f.size > MAX_MB * 1048576);
  if (big.length) say(`${big.map((f) => f.name).join(", ")} ${big.length === 1 ? "is" : "are"} over ${MAX_MB} MB, so ${big.length === 1 ? "it was" : "they were"} skipped. Compress the video, or raise the limit in Supabase.`);
  const ok = list.filter((f) => f.size <= MAX_MB * 1048576); let done = 0, fail = [];
  for (const f of ok) {
    say(`Uploading ${done + 1} of ${ok.length}: ${f.name}…`);
    const path = `${c.id}/media/${crypto.randomUUID()}-${safeName(f.name)}`;
    const up = await sb.storage.from(BUCKET).upload(path, f, { contentType: f.type || undefined });
    if (up.error) { fail.push(f.name + " (" + up.error.message + ")"); continue; }
    const ins = await sb.from("media").insert({ client_id: c.id, [kind + "_id"]: id, path, name: f.name, mime: f.type || null, size: f.size });
    if (ins.error) { await sb.storage.from(BUCKET).remove([path]); fail.push(f.name + " (" + ins.error.message + ")"); continue; }
    done++;
  }
  await load();
  say(fail.length ? "Could not upload: " + fail.join("; ") : big.length ? $("#msg").textContent : `${done} file${done === 1 ? "" : "s"} uploaded.`);
}
$("#mediaPick").addEventListener("change", (e) => { const f = e.target.files; if (f && f.length && mediaFor) uploadMedia(f); e.target.value = ""; });
function openMedia(mid) {
  const m = D.media.find((x) => x.id === mid); if (!m) return;
  const u = urls[m.path], vid = /^video\//.test(m.mime || ""), img = /^image\//.test(m.mime || ""); editing = null;
  $("#frm").innerHTML = `<h2 style="overflow-wrap:anywhere">${esc(m.name)}</h2><div class="mview">${!u ? '<p class="small">This file can’t be opened right now. Reload the page and try again.</p>' : img ? `<img src="${esc(u)}" alt="${esc(m.name)}">` : vid ? `<video src="${esc(u)}" controls playsinline></video>` : ""}</div>
    <div class="small">${m.size ? fsize(m.size) : ""}${m.created_at ? " · added " + esc(new Date(m.created_at).toLocaleDateString("en-IN")) : ""}</div>
    <div class="acts">${isAgency ? '<button type="button" class="warn" id="mDel" style="margin-right:auto">Delete file</button>' : ""}${u ? `<a class="btn" href="${esc(u)}&download=${encodeURIComponent(m.name || "file")}">Download</a>` : ""}<button type="button" data-close>Close</button></div><div id="fErr" class="small" style="color:var(--bad)"></div>`;
  $("#dlg").showModal();
  const del = $("#mDel"); if (del) del.onclick = async () => {
    if (!del.dataset.sure) { del.dataset.sure = 1; del.textContent = "Press again to delete for good"; return; }
    const a = await sb.storage.from(BUCKET).remove([m.path]); if (a.error) { $("#fErr").textContent = a.error.message; return; }
    const b = await sb.from("media").delete().eq("id", m.id); if (b.error) { $("#fErr").textContent = b.error.message; return; }
    $("#dlg").close(); load();
  };
}
document.addEventListener("click", (e) => {
  const t = e.target.closest("[data-media],[data-addmedia]"); if (!t || !cur) return;
  if (t.dataset.media) openMedia(t.dataset.media);
  else { mediaFor = { kind: t.dataset.addmedia, id: t.dataset.id }; $("#mediaPick").click(); }
});
$("#dlg").addEventListener("close", () => { const v = $("#frm video"); if (v) v.pause(); });

function latestApprovals(cid) {
  const by = new Map();
  for (const a of D.approvals.filter((x) => x.campaign_id === cid)) by.set(a.user_id || a.by_email, a);
  return [...by.values()];
}

/* ---------- render ---------- */
function render() {
  document.documentElement.style.setProperty("--acc", /^#[0-9a-f]{6}$/i.test(cur.accent || "") ? cur.accent : "#2f6b3a");
  $("#client").textContent = cur.name; $("#tagline").textContent = cur.tagline || "";
  const lg = $("#logo"), lu = cur.logo_path && urls[cur.logo_path];
  lg.classList.toggle("hidden", !lu); if (lu) lg.src = lu;
  document.title = cur.name + " · HOPE Marketing";
  $("#mLabel").textContent = mStart().toLocaleDateString("en-IN", { month: "long", year: "numeric" });
  const onTrack = D.goals.filter((g) => g.status === "On track" || g.status === "Achieved" || (g.status !== "At risk" && goalPct(g) >= 50)).length;
  $("#kGoals").textContent = D.goals.length ? onTrack + " / " + D.goals.length : "–";
  $("#kLive").textContent = D.campaigns.filter((c) => c.status === "Live" && overlaps(c)).length;
  $("#kLeads").textContent = D.leads.filter((l) => inMonth(l.date)).length;
  $("#kAppr").textContent = D.campaigns.filter((c) => c.status === "Awaiting approval").length + D.documents.filter((d) => d.review_status === "Needs review").length + D.plan.filter((p) => p.stage === "Awaiting approval").length;
  $$(".adm").forEach((e) => e.classList.toggle("hidden", !isAgency));
  $("#editMeta").classList.toggle("hidden", !isAgency); $("#copyLink").classList.toggle("hidden", !(isAgency && cur.share_key)); $("#addClient").classList.toggle("hidden", !isAgency);
  $("#upBtn").classList.toggle("hidden", !(isAgency || role === "client")); $("#tabInt").classList.toggle("hidden", !isAgency);
  const sg = showGoals();
  $("#goalsPanel").classList.toggle("hidden", !sg); $("#ovGrid").classList.toggle("solo", !sg);
  $("#kpiGoals").classList.toggle("hidden", !sg); $("#kpis").classList.toggle("three", !sg);
  $("#fGoal").classList.toggle("hidden", !sg); if (!sg) $("#fGoal").value = "";
  renderAbout(); renderBoost(); renderStages(); renderGoals(); renderTimeline(); renderAppr(); renderCamps(); renderMeta(); renderResults(); renderUpdates(); renderDocs(); renderSocial(); renderPlan(); renderRecs(); if (isAgency) renderInternal();
  $("#tabPosts").classList.toggle("hidden", !has.plan); $("#tabRecs").classList.toggle("hidden", !has.recs);
}

// Shown once migration 005 has added the column; clients see it only when there is text.
function renderAbout() {
  const t = (cur.objective || "").trim();
  $("#aboutBox").classList.toggle("hidden", !(t || (isAgency && "objective" in cur)));
  $("#about").textContent = t || "Nothing here yet. Press Edit to describe the bigger picture for this client. Clients see this once you add something.";
  $("#about").classList.toggle("small", !t);
}

// How many campaigns are at each stage in a period. A campaign counts if its dates overlap the period.
function stagePeriod() {
  const v = $("#sPer").value, d0 = new Date(); d0.setHours(0, 0, 0, 0);
  const add = (d, n) => { const x = new Date(d); x.setDate(x.getDate() + n); return x; };
  if (v === "week") { const mon = add(d0, -((d0.getDay() + 6) % 7)); return [mon, add(mon, 6)]; }
  if (v === "next30") return [d0, add(d0, 29)];
  if (v === "custom") {
    const f = $("#sFrom").value, t = $("#sTo").value;
    const a = f ? new Date(f + "T00:00") : mStart(), b = t ? new Date(t + "T00:00") : mEnd();
    return a <= b ? [a, b] : [b, a];
  }
  return [mStart(), mEnd()];
}
// Boost spend for the month shown at the top. A boost belongs to the month it starts (or the post's date).
function renderBoost() {
  const box = $("#boostBox"), ps = has.plan && boostOn() ? D.plan.filter((p) => isBoost(p) && inMonth(boostDay(p))) : [];
  const budget = num(cur.boost_budget), plan = ps.reduce((a, p) => a + num(p.boost_planned), 0), spent = ps.reduce((a, p) => a + num(p.boost_spent), 0);
  box.classList.toggle("hidden", !(has.plan && boostOn() && (isAgency || budget || ps.length)));
  if (box.classList.contains("hidden")) return;
  $("#bTitle").textContent = "Boost spend · " + mStart().toLocaleDateString("en-IN", { month: "long" });
  const fig = (v, l, sub) => `<div><b>${v}</b>${l}${sub ? `<div class="small">${sub}</div>` : ""}</div>`;
  $("#bFigs").innerHTML = fig(budget ? rs(budget) : "–", "monthly budget", budget ? rs(budget * (1 + GST)) + " with GST" : (isAgency ? "set under Edit client" : ""))
    + fig(rs(plan), "planned on posts", plan ? rs(plan * (1 + GST)) + " with GST" : "")
    + fig(rs(spent), "spent so far", spent ? rs(spent * (1 + GST)) + " with GST" : "")
    + fig(budget ? rs(Math.max(budget - spent, 0)) : "–", "left this month", budget && plan < budget ? rs(budget - plan) + " not yet planned" : budget && plan > budget ? `<span class="over-t">plan is ${rs(plan - budget)} over budget</span>` : "");
  const top = Math.max(budget, plan, spent, 1), bar = $("#bBar");
  bar.querySelector(".sp").style.width = (spent / top) * 100 + "%"; bar.querySelector(".pl").style.width = (plan / top) * 100 + "%";
  bar.classList.toggle("over", !!budget && spent > budget);
  bar.setAttribute("aria-label", `${rs(spent)} spent, ${rs(plan)} planned${budget ? ", budget " + rs(budget) : ""}`);
  $("#bNote").textContent = "Dark bar: spent. Light bar: planned. Amounts are before GST; Meta adds 18% GST when it bills.";
  const over = ps.filter((p) => num(p.boost_planned) && num(p.boost_spent) > num(p.boost_planned));
  $("#bList").innerHTML = ps.length ? `<table class="stack"><thead><tr><th>Post</th><th>Boost dates</th><th class="n">Planned</th><th class="n">Spent</th></tr></thead><tbody>${ps.sort((a, b) => String(boostDay(a)).localeCompare(String(boostDay(b)))).map((p) => {
    const o = num(p.boost_planned) && num(p.boost_spent) > num(p.boost_planned);
    return `<tr><td>${esc(p.title)}<div class="small">${esc(p.stage)}</div></td><td>${p.boost_start ? fd(p.boost_start) + (p.boost_end ? " – " + fd(p.boost_end) : "") : fd(p.post_date)}</td><td class="n">${rs(p.boost_planned)}</td><td class="n${o ? " over-t" : ""}">${rs(p.boost_spent)}${o ? " (over)" : ""}</td></tr>`;
  }).join("")}</tbody></table>${over.length ? `<p class="small over-t" style="margin:6px 0 0">${over.length} boost${over.length === 1 ? " has" : "s have"} spent more than planned.</p>` : ""}` : `<div class="empty">No boosts planned for this month yet.${isAgency ? " Add a planned amount on a post." : ""}</div>`;
}
$("#bAll").addEventListener("click", () => { $("#pfWhen").value = "month"; $("#pfStage").value = ""; $("#pfCamp").value = ""; $("#pfCat").value = ""; setTimeout(renderPlan, 0); });

function renderStages() {
  $("#sMonthOpt").textContent = mStart().toLocaleDateString("en-IN", { month: "long", year: "numeric" });
  const [a, b] = stagePeriod(), iso = (d) => d.getFullYear() + "-" + String(d.getMonth() + 1).padStart(2, "0") + "-" + String(d.getDate()).padStart(2, "0");
  const A = iso(a), Z = iso(b);
  $("#sWhat").classList.toggle("hidden", !has.plan);
  const posts = has.plan && $("#sWhat").value === "posts", word = posts ? "post" : "campaign";
  $("#stTitle").textContent = posts ? "Post stages" : "Campaign stages";
  const inP = posts ? D.plan.filter((p) => p.post_date && p.post_date >= A && p.post_date <= Z).map((p) => ({ status: p.stage }))
    : D.campaigns.filter((c) => c.start_date && c.start_date <= Z && (c.end_date || c.start_date) >= A);
  const undated = posts ? D.plan.filter((p) => !p.post_date).length : D.campaigns.filter((c) => !c.start_date && c.status !== "Completed").length;
  $("#stages").innerHTML = (posts ? POST_STAGES : STATUSES).map((s) => {
    const n = inP.filter((c) => c.status === s).length;
    return `<button type="button" class="stage${n ? "" : " zero"}" data-stage="${esc(s)}" data-kind="${word}" aria-label="${n} ${esc(s)}, show these ${word}s"><b>${n}</b><span class="st s-${cls(s)}">${esc(s)}</span></button>`;
  }).join("");
  const span = a.toLocaleDateString("en-IN", { day: "numeric", month: "short" }) + " – " + b.toLocaleDateString("en-IN", { day: "numeric", month: "short", year: "numeric" });
  $("#stageNote").textContent = (posts ? `${inP.length} post${inP.length === 1 ? "" : "s"} dated ${span}.` : `${inP.length} campaign${inP.length === 1 ? "" : "s"} running at some point ${span}.`) + (undated ? ` ${undated} more ${undated === 1 ? "has" : "have"} no dates yet and ${undated === 1 ? "isn’t" : "aren’t"} counted.` : "");
}
$("#sPer").addEventListener("change", () => {
  const custom = $("#sPer").value === "custom";
  $("#sCustom").style.display = custom ? "flex" : "none";
  if (custom && !$("#sFrom").value) { const [a, b] = [mStart(), mEnd()], iso = (d) => d.toLocaleDateString("en-CA"); $("#sFrom").value = iso(a); $("#sTo").value = iso(b); }
  if (cur) renderStages();
});
$("#sWhat").addEventListener("change", () => cur && renderStages());
["#sFrom", "#sTo"].forEach((id) => $(id).addEventListener("change", () => cur && renderStages()));
document.addEventListener("click", (e) => {
  const t = e.target.closest("[data-stage]"); if (!t) return;
  if (t.dataset.kind === "post") {
    location.hash = "posts"; $("#pfWhen").value = $("#sPer").value === "month" ? "month" : "all";
    $("#pfCamp").value = ""; $("#pfCat").value = ""; renderPlan(); $("#pfStage").value = t.dataset.stage; renderPlan(); return;
  }
  location.hash = "campaigns"; $("#fStatus").value = t.dataset.stage; $("#fGoal").value = ""; $("#fCtg").value = ""; renderCamps();
});

/* ---------- posts ---------- */
function renderPlan() {
  if (!has.plan) return;
  $("#pfMonthOpt").textContent = mStart().toLocaleDateString("en-IN", { month: "long", year: "numeric" });
  const keep = (sel, opts, first) => { const v = sel.value; sel.innerHTML = `<option value="">${first}</option>` + opts.map(([a, b]) => `<option value="${esc(a)}">${esc(b)}</option>`).join(""); sel.value = opts.some(([a]) => a === v) ? v : ""; return sel.value; };
  const fs = keep($("#pfStage"), POST_STAGES.map((s) => [s, s]), "All stages");
  const fc = keep($("#pfCamp"), D.campaigns.map((c) => [c.id, c.name]), "All campaigns");
  const cats = [...new Set([...catList(), ...D.plan.flatMap((p) => p.categories || [])])];
  const fk = keep($("#pfCat"), cats.map((x) => [x, x]), "All categories"); $("#pfCat").classList.toggle("hidden", !cats.length);
  const month = $("#pfWhen").value === "month";
  const ps = D.plan.filter((p) => (!fs || p.stage === fs) && (!fc || p.campaign_id === fc) && (!fk || (p.categories || []).includes(fk)) && (!month || !p.post_date || inMonth(p.post_date)))
    .sort((a, b) => (a.post_date || "9999").localeCompare(b.post_date || "9999"));
  if (!ps.length) { $("#plan").innerHTML = `<div class="empty">${D.plan.length ? "No posts match." : "No posts planned yet." + (isAgency ? " Press “Add post”, or “Add post” on a campaign." : "")}</div>`; return; }
  let day = null, html = "";
  for (const p of ps) {
    const d = p.post_date || "";
    if (d !== day) { day = d; html += `<div class="pday">${d ? new Date(d + "T00:00").toLocaleDateString("en-IN", { weekday: "short", day: "numeric", month: "short" }) : "Not yet dated"}</div>`; }
    const link = safeUrl(p.link), canOk = role === "client" && p.stage === "Awaiting approval";
    html += `<div class="prow"><span class="st s-${cls(p.stage)}">${esc(p.stage)}</span>
      <div style="display:grid;gap:6px"><h3>${esc(p.title)}</h3>
        <div class="chips">${[p.format, ...(p.platforms || [])].filter(Boolean).map((x) => `<span class="chip">${esc(x)}</span>`).join("")}${(p.categories || []).map((x) => `<span class="chip ctg">${esc(x)}</span>`).join("")}${isBoost(p) ? `<span class="chip">Boosted${num(p.boost_planned) || num(p.boost_spent) ? ": " + rs(p.boost_spent) + " of " + rs(p.boost_planned) : ""}</span>` : ""}</div>
        ${p.campaign_id ? `<div class="small">Campaign: ${esc(campName(p.campaign_id))}</div>` : ""}
        ${p.caption ? `<p style="margin:0;white-space:pre-wrap;display:-webkit-box;-webkit-line-clamp:4;-webkit-box-orient:vertical;overflow:hidden">${esc(p.caption)}</p>` : ""}
        ${mediaStrip("post", p.id)}
        ${postHasRes(p) ? resGrid([...POST_RES.filter(([k]) => p[k] != null).map(([k, l]) => [fmt(p[k]), l]), ...(num(p.boost_spent) ? [[rs(p.boost_spent), "spent"]] : [])]) : ""}
        ${link ? `<a href="${esc(link)}" target="_blank" rel="noopener">${p.stage === "Posted" ? "Open post" : "Open creative"}</a>` : ""}
        ${p.reviewed_by ? `<div class="resp"><b>${esc(p.reviewed_by)}</b> ${p.stage === "Draft" ? "asked for changes" : "approved"}${p.review_note ? "<br>" + esc(p.review_note) : ""}</div>` : ""}
        ${canOk ? `<div class="acts" style="justify-content:flex-start"><button class="pri" data-prev="approved" data-id="${esc(p.id)}">Approve</button><button data-prev="changes" data-id="${esc(p.id)}">Request changes</button></div>` : ""}</div>
      <div>${isAgency ? `<button class="ghost" data-edit="post" data-id="${esc(p.id)}">Edit</button>` : ""}</div></div>`;
  }
  $("#plan").innerHTML = html;
}
["#pfWhen", "#pfStage", "#pfCamp", "#pfCat"].forEach((id) => $(id).addEventListener("change", renderPlan));
function openPostReview(id, decision) {
  const p = D.plan.find((x) => x.id === id) || {}; editing = null;
  $("#frm").innerHTML = `<h2>${decision === "approved" ? "Approve" : "Request changes"}: ${esc(p.title)}</h2><label>${decision === "approved" ? "Any note (optional)" : "What should change?"}<textarea id="prNote"></textarea></label>${nameField()}<div class="acts"><button type="button" data-close>Cancel</button><button type="button" class="${decision === "approved" ? "pri" : "warn"}" id="prGo">${decision === "approved" ? "Approve" : "Send request"}</button></div><div id="fErr" class="small" style="color:var(--bad)"></div>`;
  $("#dlg").showModal();
  $("#prGo").onclick = async () => {
    const by = byWhom(); if (!by) return;
    const args = { p: id, decision, note: $("#prNote").value.trim() }; if (!me) args.reviewer = by.replace(" (via link)", "");
    const { error } = await sb.rpc("review_post", args);
    if (error) $("#fErr").textContent = error.message; else { $("#dlg").close(); load(); }
  };
}

/* ---------- recommendations ---------- */
function renderRecs() {
  if (!has.recs) return;
  const order = (s) => ["In progress", "Agreed", "Suggested", "Done", "Not now"].indexOf(s), pr = (p) => ["High", "Medium", "Low"].indexOf(p);
  const rs = [...D.recs].sort((a, b) => order(a.status) - order(b.status) || pr(a.priority) - pr(b.priority) || num(a.sort) - num(b.sort));
  const live = rs.filter((r) => r.status !== "Not now"), done = live.filter((r) => r.status === "Done").length;
  $("#recSum").innerHTML = rs.length ? `<span class="chip"><b>${done} of ${live.length}</b> done</span>` + REC_ST.map((s) => [s, rs.filter((r) => r.status === s).length]).filter(([, n]) => n).map(([s, n]) => `<span class="chip">${esc(s)}: ${n}</span>`).join("") : "";
  const canMove = isAgency || role === "client";
  $("#recs").innerHTML = rs.length ? rs.map((r) => `<article class="card"${r.status === "Not now" || r.status === "Done" ? ' style="opacity:.75"' : ""}>
    <div class="row" style="margin:0"><span class="st s-${cls(r.status)}">${esc(r.status)}</span><span class="small">${esc(r.priority || "")} priority</span>${isAgency ? `<button class="ghost" data-edit="rec" data-id="${esc(r.id)}">Edit</button>` : ""}</div>
    <h3>${esc(r.title)}</h3>
    <div class="meta"><span>Who: ${esc(r.owner || "Client")}</span>${r.due ? `<span>By ${fd(r.due)}</span>` : ""}</div>
    ${r.detail ? `<p style="margin:0;white-space:pre-wrap">${esc(r.detail)}</p>` : ""}
    ${r.why ? `<p class="small" style="margin:0;white-space:pre-wrap"><b>Why:</b> ${esc(r.why)}</p>` : ""}
    ${r.client_note || r.updated_by ? `<div class="resp">${r.updated_by ? `<b>${esc(r.updated_by)}</b> · ${esc(new Date(r.updated_at).toLocaleDateString("en-IN"))}` : ""}${r.client_note ? (r.updated_by ? "<br>" : "") + esc(r.client_note) : ""}</div>` : ""}
    ${canMove && !isAgency ? `<div class="acts" style="justify-content:flex-start"><button data-rmove="${esc(r.id)}">Update progress</button></div>` : ""}
  </article>`).join("") : `<div class="empty">No recommendations yet.</div>`;
}
function openRecMove(id) {
  const r = D.recs.find((x) => x.id === id) || {}; editing = null;
  $("#frm").innerHTML = `<h2>${esc(r.title)}</h2><label>Where it stands<select id="rmSt">${REC_ST.map((s) => `<option${s === r.status ? " selected" : ""}>${s}</option>`).join("")}</select></label><label>Note (optional)<textarea id="rmNote">${esc(r.client_note)}</textarea></label>${nameField()}<div class="acts"><button type="button" data-close>Cancel</button><button type="button" class="pri" id="rmGo">Save</button></div><div id="fErr" class="small" style="color:var(--bad)"></div>`;
  $("#dlg").showModal();
  $("#rmGo").onclick = async () => {
    const by = byWhom(); if (!by) return;
    const args = { r: id, new_status: $("#rmSt").value, note: $("#rmNote").value.trim() }; if (!me) args.reviewer = by.replace(" (via link)", "");
    const { error } = await sb.rpc("update_recommendation", args);
    if (error) $("#fErr").textContent = error.message; else { $("#dlg").close(); load(); }
  };
}
document.addEventListener("click", (e) => {
  const t = e.target.closest("[data-prev],[data-rmove],[data-pcamp]"); if (!t || !cur) return;
  if (t.dataset.pcamp === "" && t.classList.contains("pm")) { location.hash = "posts"; $("#pfWhen").value = "month"; $("#pfStage").value = ""; $("#pfCat").value = ""; $("#pfCamp").value = ""; renderPlan(); return; }
  if (t.dataset.prev) openPostReview(t.dataset.id, t.dataset.prev);
  else if (t.dataset.rmove) openRecMove(t.dataset.rmove);
  else { e.preventDefault(); location.hash = "posts"; $("#pfWhen").value = t.classList.contains("pm") ? "month" : "all"; $("#pfStage").value = ""; $("#pfCat").value = ""; renderPlan(); $("#pfCamp").value = t.dataset.pcamp; renderPlan(); }
});

function renderGoals() {
  $("#goals").innerHTML = D.goals.length ? D.goals.map((g) => {
    const c = goalCurrent(g), p = goalPct(g), n = D.campaigns.filter((x) => x.goal_id === g.id).length;
    const figure = num(g.target) ? `${fmt(c)} / ${fmt(g.target)}` : (c ? fmt(c) + " · " : "") + '<span class="small">target to be set</span>';
    return `<div class="goal"><div class="top"><h3>${esc(g.title)}</h3><span class="num">${figure} <span class="small">${esc(g.unit)}</span></span></div>
      <div class="meter" role="img" aria-label="${Math.round(p)}% of target"><i style="width:${p}%"></i></div>
      <div class="small">${esc(g.description)}${g.due ? " · by " + fd(g.due) : ""} · ${n} campaign${n === 1 ? "" : "s"}${g.status ? " · " + esc(g.status) : ""} ${isAgency ? `<button class="ghost" data-edit="goal" data-id="${esc(g.id)}">Edit</button>` : ""}</div></div>`;
  }).join("") : `<div class="empty">No goals yet.</div>`;
}

// Calendar: one row per campaign over the chosen period. Bar = campaign dates; dots = post dates (colour = stage);
// thin blue band = boost running.
function tlPeriod() {
  const v = $("#tlPer").value, d0 = new Date(); d0.setHours(0, 0, 0, 0);
  const add = (d, n) => { const x = new Date(d); x.setDate(x.getDate() + n); return x; };
  if (/^\d+$/.test(v)) return [d0, add(d0, +v - 1)];
  if (v === "custom") {
    const f = $("#tlFrom").value, t = $("#tlTo").value;
    let a = f ? new Date(f + "T00:00") : mStart(), b = t ? new Date(t + "T00:00") : mEnd();
    if (a > b) [a, b] = [b, a];
    return [a, Math.round((b - a) / 864e5) > 366 ? add(a, 366) : b];
  }
  return [mStart(), mEnd()];
}
function renderTimeline() {
  $("#tlMonthOpt").textContent = mStart().toLocaleDateString("en-IN", { month: "long", year: "numeric" });
  const [A, Z] = tlPeriod(), N = Math.round((Z - A) / 864e5) + 1, short = (d) => d.toLocaleDateString("en-IN", { day: "numeric", month: "short" });
  $("#tlTitle").textContent = "Campaign calendar · " + ($("#tlPer").value === "month" ? mStart().toLocaleDateString("en-IN", { month: "long" }) : short(A) + " – " + short(Z));
  const idx = (d) => { if (!d) return null; const x = new Date(String(d).slice(0, 10) + "T00:00"); const n = Math.round((x - A) / 864e5) + 1; return n >= 1 && n <= N ? n : null; };
  const dt = (n) => { const x = new Date(A); x.setDate(x.getDate() + n - 1); return x; };
  const clip = (a, b) => { // date strings → [first,last] day index inside the period, or null
    if (!a) return null; const s = new Date(a + "T00:00"), e = new Date((b || a) + "T00:00");
    if (s > Z || e < A) return null;
    return [s < A ? 1 : Math.round((s - A) / 864e5) + 1, e > Z ? N : Math.round((e - A) / 864e5) + 1];
  };
  const posts = has.plan ? D.plan : [];
  const boostOf = (p) => (isBoost(p) ? clip(p.boost_start || p.post_date, p.boost_end || p.boost_start || p.post_date) : null);
  const mine = (cid) => posts.filter((p) => (p.campaign_id || null) === cid && (idx(p.post_date) || boostOf(p)));
  const cs = D.campaigns.filter((c) => clip(c.start_date, c.end_date) || mine(c.id).length).sort((a, b) => (a.start_date || "9999").localeCompare(b.start_date || "9999"));
  const step = N <= 35 ? 5 : N <= 70 ? 7 : 14;
  const ticks = Array.from({ length: N }, (_, i) => { const d = dt(i + 1), lab = i === 0 || d.getDate() === 1 ? short(d) : (i % step === 0 || i === N - 1) ? d.getDate() : "";
    return `<span${d.getDate() === 1 && i ? ' class="m1"' : ""}>${lab}</span>`; }).join("");
  const ti = idx(new Date().toLocaleDateString("en-CA")), t = ti ? ((ti - 0.5) / N) * 100 : -1;
  const pct = (n) => ((n - 0.5) / N) * 100, span = ([a, b]) => `left:${((a - 1) / N) * 100}%;width:${((b - a + 1) / N) * 100}%`;
  const marks = (ps, cid) => {
    const bands = ps.map((p) => [p, boostOf(p)]).filter(([, r]) => r).map(([p, r]) =>
      `<i class="bb" style="${span(r)}" title="Boost: ${esc(p.title)}, ${esc(short(dt(r[0])))} – ${esc(short(dt(r[1])))}${num(p.boost_planned) ? " · " + esc(rs(p.boost_planned)) + " planned" : ""}"></i>`).join("");
    const byDay = {}; for (const p of ps) { const d = idx(p.post_date); if (d) (byDay[d] = byDay[d] || []).push(p); }
    const dots = Object.entries(byDay).map(([d, list]) => {
      const st = list.every((p) => p.stage === list[0].stage) ? list[0].stage : "Draft";
      return `<button type="button" class="pm s-${cls(st)}" style="left:${pct(+d)}%" data-pcamp="${esc(cid || "")}" title="${esc(list.map((p) => `${short(dt(+d))}: ${p.title} (${p.stage})`).join("\n"))}" aria-label="${list.length} post${list.length === 1 ? "" : "s"} on ${esc(short(dt(+d)))}">${list.length > 1 ? list.length : ""}</button>`;
    }).join("");
    return bands + dots;
  };
  const today = t >= 0 ? `<i class="today" style="left:${t}%"></i>` : "";
  const rows = cs.map((c) => {
    const ps = mine(c.id), r = clip(c.start_date, c.end_date);
    const bar = r ? `<div class="bar b-${cls(c.status)}" style="left:${((r[0] - 1) / N) * 100}%;width:${Math.max(((r[1] - r[0] + 1) / N) * 100, 2.5)}%" data-open="${esc(c.id)}">${esc(c.status)}</div>` : "";
    return `<div class="tl-row"><div class="lab" data-open="${esc(c.id)}" title="${esc(c.name)}">${esc(c.name)}</div><div class="track${ps.length ? " wp" : ""}">${today}${bar}${marks(ps, c.id)}</div></div>`;
  });
  const loose = posts.filter((p) => !p.campaign_id && (idx(p.post_date) || boostOf(p)));
  if (loose.length) rows.push(`<div class="tl-row"><div class="lab" style="cursor:default;color:var(--mute)">Posts not in a campaign</div><div class="track wp np">${today}${marks(loose, null)}</div></div>`);
  const anyPosts = posts.some((p) => idx(p.post_date) || boostOf(p));
  $("#timeline").style.minWidth = Math.max(640, 200 + N * 12) + "px";
  $("#timeline").innerHTML = `<div class="tl-days"><div></div><div class="track" style="height:auto">${ticks}</div></div>` + (rows.join("") || `<div class="empty" style="margin-top:8px">Nothing scheduled in this period.</div>`)
    + (anyPosts ? `<div class="tl-key small"><span><i class="pm s-Scheduled" style="position:static;transform:none"></i> Post going out (colour shows its stage)</span><span><i class="bb" style="position:static;display:inline-block;width:28px"></i> Boost running</span><span>Hover or tap for details</span></div>` : "");
  const un = D.campaigns.filter((c) => !c.start_date && c.status !== "Completed");
  $("#unsched").innerHTML = un.length ? "Not yet dated: " + un.map((c) => `<a href="#campaigns" data-open="${esc(c.id)}">${esc(c.name)}</a>`).join(", ") : "";
}
$("#tlPer").addEventListener("change", () => {
  const custom = $("#tlPer").value === "custom";
  $("#tlCustom").style.display = custom ? "flex" : "none";
  if (custom && !$("#tlFrom").value) { $("#tlFrom").value = mStart().toLocaleDateString("en-CA"); $("#tlTo").value = mEnd().toLocaleDateString("en-CA"); }
  if (cur) renderTimeline();
});
["#tlFrom", "#tlTo"].forEach((id) => $(id).addEventListener("change", () => cur && renderTimeline()));

// Top of the Overview: everything waiting for the client's approval, with the approve buttons right there.
function renderAppr() {
  const answered = (c) => role === "client" && latestApprovals(c.id).some((a) => (me ? a.user_id === me.id : a.by_email === saved("hope.name") + " (via link)"));
  const cs = D.campaigns.filter((c) => c.status === "Awaiting approval" && !answered(c)), ds = D.documents.filter((d) => d.review_status === "Needs review" && !d.internal);
  const pp = D.plan.filter((p) => p.stage === "Awaiting approval").sort((a, b) => (a.post_date || "9999").localeCompare(b.post_date || "9999"));
  const box = $("#apprBox"), n = cs.length + ds.length + pp.length, client = role === "client";
  box.classList.toggle("hidden", !n); if (!n) { box.innerHTML = ""; return; }
  const clamp = (t) => t ? `<p style="margin:0;white-space:pre-wrap;display:-webkit-box;-webkit-line-clamp:5;-webkit-box-orient:vertical;overflow:hidden">${esc(t)}</p>` : "";
  const btns = (attr, id, yes, no) => client ? `<div class="acts" style="justify-content:flex-start;margin-top:auto"><button class="pri" ${attr}="${yes}" data-id="${esc(id)}">Approve</button><button ${attr}="${no}" data-id="${esc(id)}">Request changes</button></div>` : "";
  const card = (type, title, when, body, extra, actions) => `<article class="card"><div class="row" style="margin:0"><span class="chip">${type}</span><span class="small">${when}</span></div><h3>${esc(title)}</h3>${body}${extra}${actions}</article>`;
  const items = [
    ...pp.map((p) => { const link = safeUrl(p.link);
      return card("Post", p.title, p.post_date ? "Goes out " + fd(p.post_date) : "Date to be set",
        `<div class="chips">${[p.format, ...(p.platforms || [])].filter(Boolean).map((x) => `<span class="chip">${esc(x)}</span>`).join("")}</div>${p.campaign_id ? `<div class="small">Campaign: ${esc(campName(p.campaign_id))}</div>` : ""}${clamp(p.caption)}`,
        mediaStrip("post", p.id, true) + (link ? `<a href="${esc(link)}" target="_blank" rel="noopener">Open creative</a>` : ""), btns("data-prev", p.id, "approved", "changes")); }),
    ...cs.map((c) => { const link = safeUrl(c.link), aps = latestApprovals(c.id), mine = aps.find((a) => (me ? a.user_id === me.id : a.by_email === saved("hope.name") + " (via link)"));
      return card("Campaign", c.name, c.start_date ? fd(c.start_date) + (c.end_date && c.end_date !== c.start_date ? " – " + fd(c.end_date) : "") : "Dates to be set", clamp(c.brief),
        mediaStrip("campaign", c.id, true) + (link ? `<a href="${esc(link)}" target="_blank" rel="noopener">Open creative</a>` : "") + (mine ? `<div class="resp">You ${mine.decision === "approved" ? "approved this" : "asked for changes"}. The HOPE team will update it.</div>` : ""),
        mine ? "" : btns("data-resp", c.id, "approved", "changes")); }),
    ...ds.map((d) => { const u = urls[d.path];
      return card("Document", d.name, d.created_at ? "Added " + fd(String(d.created_at).slice(0, 10)) : "", clamp(d.note),
        u ? `<a href="${esc(u)}" target="_blank" rel="noopener">Open ${esc(d.name)}</a>` : "", btns("data-drev", d.id, "Approved", "Changes requested")); }),
  ];
  box.innerHTML = `<div class="panel appr"><div class="row"><h2>${client ? "Waiting for your approval" : "Waiting for client approval"} <span class="cnt">${n}</span></h2></div>
    ${client ? "" : '<p class="small" style="margin-top:-6px">This is what the client sees at the top of their page, with Approve and Request changes buttons.</p>'}
    <div class="cards">${items.join("")}</div></div>`;
}

function campCard(c) {
  const r = results(c), link = safeUrl(c.link), aps = latestApprovals(c.id);
  const mine = aps.find((a) => (me ? a.user_id === me.id : a.by_email === saved("hope.name") + " (via link)"));
  const canApprove = role === "client" && c.status === "Awaiting approval";
  return `<article class="card" id="c-${esc(c.id)}"><div class="row" style="margin:0"><span class="st s-${cls(c.status)}">${esc(c.status)}</span>${isAgency ? `<button class="ghost" data-edit="campaign" data-id="${esc(c.id)}">Edit</button>` : ""}</div>
  <h3>${esc(c.name)}</h3>
  <div class="meta"><span>${esc(c.kind || "")}</span><span>${c.start_date ? fd(c.start_date) + (c.end_date && c.end_date !== c.start_date ? " – " + fd(c.end_date) : "") : "Dates to be set"}</span>${c.budget ? `<span>Budget ₹${fmt(c.budget)}${c.spent || r.spend ? " · spent ₹" + fmt(num(c.spent) + r.spend) : ""}</span>` : ""}</div>
  ${(c.categories || []).length ? `<div class="chips">${c.categories.map((x) => `<span class="chip ctg">${esc(x)}</span>`).join("")}</div>` : ""}
  ${(c.channels || []).length ? `<div class="chips">${c.channels.map((x) => `<span class="chip">${esc(x)}</span>`).join("")}</div>` : ""}
  ${c.goal_id && showGoals() ? `<div class="small">Goal: ${esc(goalName(c.goal_id))}</div>` : ""}
  ${c.brief ? `<p style="margin:0;white-space:pre-wrap">${esc(c.brief)}</p>` : ""}
  ${mediaStrip("campaign", c.id)}
  ${link ? `<a href="${esc(link)}" target="_blank" rel="noopener">Open creative or post</a>` : ""}
  ${has.plan ? (() => { const ps = D.plan.filter((p) => p.campaign_id === c.id), done = ps.filter((p) => p.stage === "Posted").length;
    return `<div class="small">${ps.length ? `<a href="#posts" data-pcamp="${esc(c.id)}">${ps.length} post${ps.length === 1 ? "" : "s"}</a> · ${done} posted${(() => { const pl = ps.reduce((x, p) => x + num(p.boost_planned), 0), sp = ps.reduce((x, p) => x + num(p.boost_spent), 0); return pl || sp ? ` · boosts ${rs(sp)} spent of ${rs(pl)} planned` : ""; })()}` : "No posts yet"}${isAgency ? ` · <button class="ghost" data-add="post" data-camp="${esc(c.id)}">Add post</button>` : ""}</div>`; })() : ""}
  ${r.reach || r.engagement || r.clicks || r.messages || r.leads || r.spend ? `${resGrid([[fmt(r.reach), "reach"], [fmt(r.engagement), "engagement"], ...(r.clicks ? [[fmt(r.clicks), "link clicks"]] : []), [fmt(r.messages), "messages"], [fmt(r.leads), "leads"], ...(r.spend ? [[rs(r.spend), "spent"]] : [])])}${r.fromPosts ? `<div class="small">Includes results from ${r.fromPosts} post${r.fromPosts === 1 ? "" : "s"}</div>` : ""}${r.meta ? `<div class="small">Includes ${r.meta} Meta boost${r.meta === 1 ? "" : "s"}, synced ${esc(new Date(r.synced).toLocaleString("en-IN", { day: "numeric", month: "short", hour: "numeric", minute: "2-digit" }))}</div>` : ""}` : ""}
  ${aps.map((a) => `<div class="resp"><b>${esc(a.by_email || "Client")}</b> ${a.decision === "approved" ? "approved" : "asked for changes"} · ${esc(new Date(a.created_at).toLocaleDateString("en-IN"))}${a.note ? `<br>${esc(a.note)}` : ""}</div>`).join("")}
  ${canApprove ? `<div class="acts" style="justify-content:flex-start"><button class="pri" data-resp="approved" data-id="${esc(c.id)}">${mine && mine.decision === "approved" ? "Approved ✓" : "Approve"}</button><button data-resp="changes" data-id="${esc(c.id)}">Request changes</button></div>` : ""}
  </article>`;
}
function renderCamps() {
  const fs = $("#fStatus").value, gsel = $("#fGoal"), keep = gsel.value;
  gsel.innerHTML = '<option value="">All goals</option>' + D.goals.map((g) => `<option value="${esc(g.id)}">${esc(g.title)}</option>`).join("");
  gsel.value = showGoals() ? keep : ""; const fg = gsel.value;
  const csel = $("#fCtg"), ckeep = csel.value, cats = catsInUse();
  csel.innerHTML = '<option value="">All categories</option>' + cats.map((x) => `<option value="${esc(x)}">${esc(x)}</option>`).join("");
  csel.value = cats.includes(ckeep) ? ckeep : ""; csel.classList.toggle("hidden", !cats.length); const fc = csel.value;
  const order = (s) => ["Awaiting approval", "Live", "In production", "Planned", "Idea", "Paused", "Completed"].indexOf(s);
  const cs = D.campaigns.filter((c) => (!fs || c.status === fs) && (!fg || c.goal_id === fg) && (!fc || (c.categories || []).includes(fc))).sort((a, b) => order(a.status) - order(b.status) || (a.start_date || "z").localeCompare(b.start_date || "z"));
  $("#camps").innerHTML = cs.length ? cs.map(campCard).join("") : `<div class="empty">No campaigns match.</div>`;
}

function renderMeta() {
  const box = $("#metaBox");
  if (!cur.meta_ad_account_id) {
    box.innerHTML = isAgency ? `<div class="empty">Meta sync isn’t set up for this client yet. Add the ad account ID under “Edit client”.</div>` : `<div class="empty">Results from boosted posts will appear here once connected.</div>`;
    return;
  }
  const ms = [...D.meta].sort((a, b) => String(b.start_time || "").localeCompare(String(a.start_time || "")));
  if (!ms.length) { box.innerHTML = `<div class="empty">No boosts synced yet${isAgency ? " — press “Sync now”" : ""}.</div>`; return; }
  const last = ms.map((m) => m.synced_at).sort().at(-1);
  const opts = (sel) => `<option value="">— not linked —</option>` + D.campaigns.map((c) => `<option value="${esc(c.id)}"${c.id === sel ? " selected" : ""}>${esc(c.name)}</option>`).join("");
  box.innerHTML = `<p class="small" style="margin-top:-6px">Last synced ${esc(new Date(last).toLocaleString("en-IN"))}. Figures are lifetime totals for each boost.</p>
  <div class="panel" style="padding:6px 12px"><table class="stack"><thead><tr><th>Boost</th><th>Status</th><th class="n">Reach</th><th class="n">Clicks</th><th class="n">Messages</th><th class="n">Spend ₹</th><th>Plan campaign</th></tr></thead><tbody>
  ${ms.map((m) => `<tr><td>${esc(m.name)}<div class="small">${fd(m.start_time)}</div></td><td>${esc(String(m.status || "").toLowerCase())}</td><td class="n">${fmt(m.reach)}</td><td class="n">${fmt(m.clicks)}</td><td class="n">${fmt(m.messages)}</td><td class="n">${fmt(Math.round(num(m.spend)))}</td><td>${isAgency ? `<select class="f" data-link="${esc(m.id)}" aria-label="Link to plan campaign">${opts(m.campaign_id)}</select>` : esc(campName(m.campaign_id))}</td></tr>`).join("")}
  </tbody></table></div>`;
}
document.addEventListener("change", async (e) => {
  const id = e.target.dataset?.link; if (!id) return;
  const { error } = await sb.from("meta_campaigns").update({ campaign_id: e.target.value || null }).eq("id", id);
  if (error) say("Could not link: " + error.message); else load();
});
document.addEventListener("click", async (e) => {
  const b = e.target.closest(".syncNow"); if (!b || !cur) return;
  $$(".syncNow").forEach((x) => { x.disabled = true; x.textContent = "Syncing…"; });
  const { data, error } = await sb.functions.invoke("meta-sync", { body: { client_id: cur.id } });
  $$(".syncNow").forEach((x) => { x.disabled = false; x.textContent = "Sync now"; });
  const r = (data && data.result && data.result[cur.name]) || {};
  if (error) say("Sync failed: " + error.message);
  else say(r.warnings && r.warnings.length ? "Synced, with notes: " + r.warnings.join(" · ") : "");
  load();
});

function renderResults() {
  const by = {}; for (const m of D.metrics) (by[m.name] = by[m.name] || []).push(m);
  const keys = Object.keys(by);
  $("#metrics").innerHTML = keys.length ? keys.map((k) => {
    const a = by[k].sort((x, y) => x.date.localeCompare(y.date)), last = a.at(-1), prev = a.at(-2), max = Math.max(...a.map((x) => num(x.value)), 1), d = prev ? num(last.value) - num(prev.value) : null;
    return `<div class="panel"><div class="small">${esc(k)}</div><div style="font:600 28px Outfit,sans-serif">${fmt(last.value)}</div><div class="small">${fd(last.date)}${d !== null ? ` · ${d >= 0 ? "+" : ""}${fmt(d)} vs ${fd(prev.date)}` : ""}</div><div class="spark">${a.slice(-12).map((x) => `<i style="height:${(num(x.value) / max) * 100}%" title="${esc(fd(x.date))}: ${esc(x.value)}"></i>`).join("")}</div>${isAgency ? `<button class="ghost" data-mlist="${esc(k)}">Edit entries</button>` : ""}</div>`;
  }).join("") : `<div class="empty">No numbers tracked yet. Baselines (followers, footfall, average bill) go here first.</div>`;
  const ls = [...D.leads].sort((a, b) => b.date.localeCompare(a.date)), mo = ls.filter((l) => inMonth(l.date));
  const cnt = {}, src = {};
  for (const l of mo) { cnt[l.status || "Enquiry"] = (cnt[l.status || "Enquiry"] || 0) + 1; src[l.source || "Unknown"] = (src[l.source || "Unknown"] || 0) + 1; }
  $("#leadSum").innerHTML = Object.entries(cnt).map(([k, v]) => `<span class="chip"><b>${v}</b> ${esc(k)}</span>`).join("") + Object.entries(src).map(([k, v]) => `<span class="chip">${esc(k)}: ${v}</span>`).join("");
  $("#leads").innerHTML = ls.length ? ls.map((l) => `<tr><td>${fd(l.date)}</td><td>${esc(l.source)}</td><td>${esc(campName(l.campaign_id))}</td><td>${esc(l.interest)}</td><td>${esc(l.status)}</td><td class="n">${l.value ? fmt(l.value) : ""}</td><td>${canEditLead(l) ? `<button class="ghost" data-edit="lead" data-id="${esc(l.id)}">Edit</button>` : ""}</td></tr>`).join("") : `<tr><td colspan="7" class="small">No enquiries logged yet.</td></tr>`;
}
function renderUpdates() {
  const us = [...D.updates].sort((a, b) => b.date.localeCompare(a.date));
  const one = (u) => `<div class="upd"><div class="small">${fd(u.date)} ${isAgency ? `<button class="ghost" data-edit="update" data-id="${esc(u.id)}">Edit</button>` : ""}</div><h3>${esc(u.title)}</h3><p>${esc(u.body)}</p></div>`;
  $("#updates").innerHTML = us.length ? us.map(one).join("") : `<div class="empty">No updates posted yet.</div>`;
  $("#latestUpd").innerHTML = us.length ? one(us[0]) : `<div class="empty">The team’s weekly notes will appear here.</div>`;
}
function renderDocs() {
  const sel = $("#fCat"); if (sel.options.length < 2) sel.innerHTML += DOC_CATS.map((c) => `<option>${c}</option>`).join("");
  const fc = sel.value, ds = D.documents.filter((d) => !fc || d.category === fc).sort((a, b) => (b.review_status === "Needs review") - (a.review_status === "Needs review") || b.created_at.localeCompare(a.created_at));
  $("#docs").innerHTML = ds.length ? ds.map((d) => {
    const u = safeUrl(urls[d.path]), img = /^image\//.test(d.mime || ""), ext = (d.name.split(".").pop() || "file").slice(0, 5).toUpperCase();
    const st = d.review_status ? `<span class="st ${d.review_status === "Approved" ? "s-Live" : d.review_status === "Needs review" ? "s-Awaiting-approval" : "s-Paused"}">${esc(d.review_status)}</span>` : "";
    const canReview = d.review_status === "Needs review" && role === "client";
    return `<article class="card">${u ? (img ? `<a class="thumb" href="${esc(u)}" target="_blank" rel="noopener" style="background-image:url('${esc(u)}')" aria-label="Open ${esc(d.name)}"></a>` : `<a class="ficon" href="${esc(u)}" target="_blank" rel="noopener">${esc(ext)}</a>`) : `<div class="ficon">${esc(ext)}</div>`}
      <div class="row" style="margin:0"><span class="chip">${esc(d.category || "Other")}</span>${st}${d.internal ? '<span class="chip">HOPE only</span>' : ""}</div>
      <h3 style="overflow-wrap:anywhere">${esc(d.name)}</h3>
      <div class="small">${d.size ? fsize(d.size) + " · " : ""}${esc(d.by_email || "")} · ${fd(d.created_at)}</div>
      ${d.note ? `<p style="margin:0;white-space:pre-wrap">${esc(d.note)}</p>` : ""}
      ${d.review_note || d.reviewed_by_email ? `<div class="resp"><b>${esc(d.reviewed_by_email || "")}</b> ${esc(d.review_status || "")}${d.review_note ? "<br>" + esc(d.review_note) : ""}</div>` : ""}
      <div class="acts" style="justify-content:flex-start">${u ? `<a class="btn" href="${esc(u)}" target="_blank" rel="noopener" style="display:inline-flex;align-items:center;text-decoration:none">Open</a>` : ""}
      ${canReview ? `<button class="pri" data-drev="Approved" data-id="${esc(d.id)}">Approve</button><button data-drev="Changes requested" data-id="${esc(d.id)}">Request changes</button>` : ""}
      ${isAgency ? `<button class="ghost" data-dedit="${esc(d.id)}">Edit</button>` : ""}</div></article>`;
  }).join("") : `<div class="empty">No documents yet.</div>`;
}
$("#fCat").addEventListener("change", renderDocs);

function openUpload() {
  editing = null;
  $("#frm").innerHTML = `<h2>Upload files</h2><label>Files (up to 50 MB each)<input type="file" id="upFiles" multiple></label>
    <label>Category<select id="upCat">${DOC_CATS.map((c) => `<option>${c}</option>`).join("")}</select></label>
    <label>Note (optional)<textarea id="upNote"></textarea></label>${nameField()}
    ${isAgency ? `<label style="display:flex;gap:8px;align-items:center"><input type="checkbox" id="upRev" style="min-height:auto">Ask the client to review</label><label style="display:flex;gap:8px;align-items:center"><input type="checkbox" id="upInt" style="min-height:auto">HOPE team only (client can’t see it)</label>` : ""}
    <div class="acts"><button type="button" data-close>Cancel</button><button type="button" class="pri" id="upGo">Upload</button></div><div id="fErr" class="small" style="color:var(--bad)"></div>`;
  $("#dlg").showModal();
  $("#upGo").onclick = async () => {
    const files = [...$("#upFiles").files]; if (!files.length) { $("#fErr").textContent = "Choose at least one file."; return; }
    const by = byWhom(); if (!by) return;
    const btn = $("#upGo"); btn.disabled = true;
    const internal = !!($("#upInt") && $("#upInt").checked), review = !!($("#upRev") && $("#upRev").checked) && !internal;
    for (const [i, f] of files.entries()) {
      if (f.size > 52428800) { $("#fErr").textContent = f.name + " is over 50 MB."; continue; }
      btn.textContent = `Uploading ${i + 1} of ${files.length}…`;
      const path = `${cur.id}/docs/${Date.now()}-${safeName(f.name)}`;
      const up = await sb.storage.from(BUCKET).upload(path, f, { contentType: f.type || undefined });
      if (up.error) { $("#fErr").textContent = "Upload failed: " + up.error.message; btn.disabled = false; btn.textContent = "Upload"; return; }
      const ins = await sb.from("documents").insert({ client_id: cur.id, name: f.name, path, mime: f.type || null, size: f.size, category: $("#upCat").value, note: $("#upNote").value.trim() || null, internal, review_status: review ? "Needs review" : null, by_email: by });
      if (ins.error) { $("#fErr").textContent = "Saved the file but not its details: " + ins.error.message; btn.disabled = false; btn.textContent = "Upload"; return; }
    }
    $("#dlg").close(); load();
  };
}
$("#upBtn").addEventListener("click", openUpload);

function openDocEdit(id) {
  const d = D.documents.find((x) => x.id === id); if (!d) return; editing = null;
  $("#frm").innerHTML = `<h2>Edit document</h2><p class="small" style="margin:0;overflow-wrap:anywhere">${esc(d.name)}</p>
    <label>Category<select id="deCat">${DOC_CATS.map((c) => `<option${c === d.category ? " selected" : ""}>${c}</option>`).join("")}</select></label>
    <label>Note<textarea id="deNote">${esc(d.note)}</textarea></label>
    <label>Review<select id="deRev">${[["", "No review needed"], ["Needs review", "Needs review"], ["Approved", "Approved"], ["Changes requested", "Changes requested"]].map(([v, l]) => `<option value="${v}"${(d.review_status || "") === v ? " selected" : ""}>${l}</option>`).join("")}</select></label>
    <label style="display:flex;gap:8px;align-items:center"><input type="checkbox" id="deInt" style="min-height:auto"${d.internal ? " checked" : ""}>HOPE team only</label>
    <div class="acts"><button type="button" id="deDel" style="margin-right:auto;color:var(--bad)">Delete</button><button type="button" data-close>Cancel</button><button type="button" class="pri" id="deSave">Save</button></div><div id="fErr" class="small" style="color:var(--bad)"></div>`;
  $("#dlg").showModal();
  $("#deSave").onclick = async () => {
    const internal = $("#deInt").checked, rv = internal ? null : $("#deRev").value || null;
    const patch = { category: $("#deCat").value, note: $("#deNote").value.trim() || null, internal, review_status: rv };
    if (rv === "Needs review" && d.review_status !== "Needs review") Object.assign(patch, { review_note: null, reviewed_by_email: null, reviewed_at: null });
    const { error } = await sb.from("documents").update(patch).eq("id", id);
    if (error) $("#fErr").textContent = error.message; else { $("#dlg").close(); load(); }
  };
  $("#deDel").onclick = async (e) => {
    if (e.target.dataset.sure !== "1") { e.target.dataset.sure = "1"; e.target.textContent = "Tap again to delete"; return; }
    await sb.storage.from(BUCKET).remove([d.path]);
    const { error } = await sb.from("documents").delete().eq("id", id);
    if (error) $("#fErr").textContent = error.message; else { $("#dlg").close(); load(); }
  };
}
function openDocReview(id, decision) {
  const d = D.documents.find((x) => x.id === id) || {}; editing = null;
  $("#frm").innerHTML = `<h2>${decision === "Approved" ? "Approve" : "Request changes"}: ${esc(d.name)}</h2><label>${decision === "Approved" ? "Any note (optional)" : "What should change?"}<textarea id="drNote"></textarea></label>${nameField()}<div class="acts"><button type="button" data-close>Cancel</button><button type="button" class="${decision === "Approved" ? "pri" : "warn"}" id="drGo">${decision === "Approved" ? "Approve" : "Send request"}</button></div><div id="fErr" class="small" style="color:var(--bad)"></div>`;
  $("#dlg").showModal();
  $("#drGo").onclick = async () => {
    const by = byWhom(); if (!by) return;
    const args = { doc: id, decision, note: $("#drNote").value.trim() };
    if (linkKey) args.reviewer = by.replace(" (via link)", "");
    const { error } = await sb.rpc("review_document", args);
    if (error) $("#fErr").textContent = error.message; else { $("#dlg").close(); load(); }
  };
}

function renderSocial() {
  const cards = [];
  for (const [pf, label] of [["instagram", "Instagram"], ["facebook", "Facebook"]]) {
    const a = D.snaps.filter((x) => x.platform === pf).sort((x, y) => x.date.localeCompare(y.date)); if (!a.length) continue;
    const withF = a.filter((x) => x.followers != null), last = withF.at(-1);
    const ago = (days) => { const t = new Date(Date.now() - days * 864e5).toISOString().slice(0, 10); return [...withF].reverse().find((x) => x.date <= t); };
    const w = ago(7), m = ago(30), max = Math.max(...withF.slice(-30).map((x) => num(x.followers)), 1), min = Math.min(...withF.slice(-30).map((x) => num(x.followers)));
    const ch = (o, l) => (o && last ? `${num(last.followers) - num(o.followers) >= 0 ? "+" : ""}${fmt(num(last.followers) - num(o.followers))} in ${l}` : "");
    const r7 = a.slice(-7).reduce((s, x) => s + num(x.reach), 0), r28 = a.slice(-28).reduce((s, x) => s + num(x.reach), 0), hasR = a.some((x) => x.reach != null);
    cards.push(`<div class="panel"><div class="small">${label} followers</div><div style="font:600 28px Outfit,sans-serif">${last ? fmt(last.followers) : "–"}</div><div class="small">${[ch(w, "7 days"), ch(m, "30 days")].filter(Boolean).join(" · ") || (last ? "as of " + fd(last.date) : "")}</div>
      <div class="spark">${withF.slice(-30).map((x) => `<i style="height:${max === min ? 60 : 15 + ((num(x.followers) - min) / (max - min)) * 85}%" title="${esc(fd(x.date))}: ${esc(fmt(x.followers))}"></i>`).join("")}</div></div>`);
    if (hasR) cards.push(`<div class="panel"><div class="small">${label} reach (accounts reached)</div><div style="font:600 28px Outfit,sans-serif">${fmt(r7)}</div><div class="small">last 7 days · ${fmt(r28)} last 28 days</div>
      <div class="spark">${a.slice(-28).map((x) => `<i style="height:${(num(x.reach) / Math.max(...a.slice(-28).map((y) => num(y.reach)), 1)) * 100}%" title="${esc(fd(x.date))}: ${esc(fmt(x.reach))}"></i>`).join("")}</div></div>`);
  }
  $("#socialCards").innerHTML = cards.join("") || `<div class="empty">No follower numbers yet. They fill in daily once the Meta sync is connected${isAgency ? ", or note them by hand" : ""}.</div>`;
  const pf = $("#pPlat").value, days = +$("#pDays").value, sort = $("#pSort").value, since = new Date(Date.now() - days * 864e5).toISOString();
  const ps = D.posts.filter((x) => (!pf || x.platform === pf) && (x.posted_at || "") >= since)
    .sort((a, b) => (sort === "posted_at" ? String(b.posted_at).localeCompare(String(a.posted_at)) : num(b[sort]) - num(a[sort]))).slice(0, 24);
  $("#posts").innerHTML = ps.length ? ps.map((x) => {
    const th = safeUrl(x.thumbnail), link = safeUrl(x.permalink);
    const stat = (v, l) => (v == null ? "" : `<div><b>${fmt(v)}</b>${l}</div>`);
    return `<article class="card">${th ? `<a href="${esc(link || th)}" target="_blank" rel="noopener"><img src="${esc(th)}" alt="" loading="lazy" referrerpolicy="no-referrer" style="width:100%;height:220px;object-fit:cover;border-radius:10px;background:var(--soft)"></a>` : ""}
      <div class="row" style="margin:0"><span class="chip">${x.platform === "instagram" ? "Instagram" : "Facebook"} · ${esc(x.kind || "Post")}</span><span class="small">${fd(x.posted_at)}</span></div>
      ${x.caption ? `<p style="margin:0;display:-webkit-box;-webkit-line-clamp:3;-webkit-box-orient:vertical;overflow:hidden">${esc(x.caption)}</p>` : ""}
      <div class="res">${stat(x.reach, "reach")}${stat(x.views, "views")}${stat(x.interactions, "interactions")}${stat(x.saves, "saves")}</div>
      ${link ? `<a href="${esc(link)}" target="_blank" rel="noopener">Open post</a>` : ""}</article>`;
  }).join("") : `<div class="empty">No posts in this period yet.</div>`;
}
["#pPlat", "#pDays", "#pSort"].forEach((id) => $(id).addEventListener("change", renderSocial));

function renderInternal() {
  const ns = [...D.internal].sort((a, b) => (a.done ? 1 : 0) - (b.done ? 1 : 0) || String(b.date || "").localeCompare(String(a.date || "")));
  $("#internal").innerHTML = ns.length ? ns.map((n) => `<div class="upd" style="${n.done ? "opacity:.55" : ""}"><div class="small">${esc(n.tag || "")}${n.date ? " · " + fd(n.date) : ""}${n.done ? " · done" : ""} <button class="ghost" data-edit="internal" data-id="${esc(n.id)}">Edit</button></div><h3>${esc(n.title)}</h3><p>${esc(n.body)}</p></div>`).join("") : `<div class="empty">No notes yet.</div>`;
}

/* ---------- forms ---------- */
const goalOpts = () => [["", "— none —"], ...D.goals.map((g) => [g.id, g.title])];
const campOpts = () => [["", "— none —"], ...D.campaigns.map((c) => [c.id, c.name])];
const FORMS = {
  goal: ["Goal", [["title", "Goal", "text"], ["description", "What success looks like", "textarea"], ["unit", "Unit (e.g. enquiries, ₹ avg bill)", "text"], ["baseline", "Starting point", "number"], ["target", "Target", "number"], ["track", "How progress is counted", "select", TRACK], ["current_value", "Current (if updated by hand)", "number"], ["due", "By date", "date"], ["status", "Status note", "select", ["", "On track", "At risk", "Achieved", "Not started"]], ["sort", "Sort order", "number"]]],
  campaign: ["Campaign", [["name", "Name", "text"], ["status", "Status", "select", STATUSES], ["goal_id", "Goal it serves", "select", goalOpts], ["kind", "Type", "select", KINDS], ["channels", "Channels", "multi", CHANNELS], ["categories", "Content categories", "multi", catList], ["start_date", "Start", "date"], ["end_date", "End", "date"], ["budget", "Budget ₹", "number"], ["spent", "Spent ₹ outside Meta (Meta spend is added automatically)", "number"], ["brief", "Brief / what’s planned", "textarea"], ["link", "Link to creative or post (https)", "text"], ["reach", "Reach not on any post (by hand)", "number"], ["engagement", "Engagement not on any post", "number"], ["link_clicks", "Link clicks not on any post", "number"], ["messages", "Messages / DMs not on any post", "number"], ["leads_count", "Leads not on any post", "number"]]],
  lead: ["Enquiry", [["date", "Date", "date"], ["source", "Where they came from", "select", ["", ...CHANNELS, "Walk-in", "Referral", "Phone"]], ["campaign_id", "Campaign (if known)", "select", campOpts], ["goal_id", "Goal", "select", goalOpts], ["interest", "Interested in", "text"], ["status", "Status", "select", LEAD_ST], ["value", "Value ₹ (optional)", "number"], ["note", "Note (no names or numbers)", "textarea"]]],
  metric: ["Tracked number", [["name", "Name (e.g. Instagram followers)", "text"], ["date", "Date", "date"], ["value", "Value", "number"], ["goal_id", "Goal", "select", goalOpts], ["note", "Note", "text"]]],
  snapshot: ["Numbers", [["platform", "Platform", "select", [["instagram", "Instagram"], ["facebook", "Facebook"]]], ["date", "Date", "date"], ["followers", "Followers", "number"], ["reach", "Reach that day (optional)", "number"]]],
  update: ["Update", [["date", "Date", "date"], ["title", "Headline", "text"], ["body", "What happened, what’s next", "textarea"]]],
  internal: ["Internal note", [["title", "Title", "text"], ["tag", "Tag (idea, to-do, contact…)", "text"], ["date", "Date", "date"], ["body", "Note", "textarea"], ["done", "Done", "check"]]],
  client: ["Client", [["name", "Client name", "text"], ["tagline", "Tagline", "text"], ["accent", "Brand colour", "color"], ["logo", "Logo (PNG, JPG or SVG; square works best)", "file"], ["meta_page_id", "Facebook Page ID", "text"], ["meta_ig_id", "Instagram account ID (filled in automatically by the sync)", "text"], ["meta_ad_account_id", "Meta ad account ID that pays for boosts (act_…)", "text"], ["content_categories", "Content categories for campaigns (one per line)", "lines"], ["boost_budget", "Monthly boost budget ₹ (before GST)", "number"], ["show_goals", "Show the Goals section (turn off to plan campaigns without goals)", "check"]]],
  post: ["Post", [["title", "What the post is", "text"], ["post_date", "Post date", "date"], ["stage", "Stage", "select", POST_STAGES], ["campaign_id", "Campaign", "select", campOpts], ["platforms", "Platforms", "multi", PLATFORMS], ["format", "Format", "select", ["", ...FORMATS]], ["categories", "Content categories", "multi", catList], ["boosted", "Boosted", "check"], ["boost_planned", "Planned boost ₹ (before GST)", "number"], ["boost_spent", "Spent so far ₹ (before GST)", "number"], ["boost_start", "Boost starts", "date"], ["boost_end", "Boost ends", "date"], ["reach", "Results · Reach", "number"], ["engagement", "Results · Engagement (likes, comments, shares, saves)", "number"], ["link_clicks", "Results · Link clicks", "number"], ["messages", "Results · Messages / DMs", "number"], ["leads_count", "Results · Leads", "number"], ["caption", "Caption or idea", "textarea"], ["link", "Link to creative or the live post (https)", "text"]]],
  rec: ["Recommendation", [["title", "Recommendation", "text"], ["detail", "What we recommend", "textarea"], ["why", "Why it helps", "textarea"], ["priority", "Priority", "select", ["High", "Medium", "Low"]], ["owner", "Who does it", "select", ["Client", "HOPE", "Both"]], ["status", "Status", "select", REC_ST], ["due", "By date (optional)", "date"], ["client_note", "Latest note", "textarea"], ["sort", "Sort order", "number"]]],
  about: ["What we’re trying to achieve", [["objective", "In a few lines: the aim, who we want to reach, and what success looks like", "textarea"]]],
  newclient: ["Client", [["name", "Client name", "text"], ["slug", "Short id for links (letters, numbers, dashes)", "text"], ["tagline", "Tagline", "text"], ["accent", "Brand colour", "color"], ["meta_ad_account_id", "Meta ad account ID (act_…, optional)", "text"]]],
};
const SHOW = { "post.reach": () => has.postRes, "post.engagement": () => has.postRes, "post.link_clicks": () => has.postRes, "post.messages": () => has.postRes, "post.leads_count": () => has.postRes, "campaign.link_clicks": () => has.postRes, boost_planned: boostOn, boost_spent: boostOn, boost_start: boostOn, boost_end: boostOn, boost_budget: boostOn, goal_id: () => showGoals(), show_goals: () => "show_goals" in cur, categories: () => catList().length > 0, content_categories: () => "content_categories" in cur };
const fieldsFor = (kind) => FORMS[kind][1].filter(([k]) => { const f = SHOW[kind + "." + k] || SHOW[k]; return !f || f(); });
const listFor = { post: "plan", rec: "recs", goal: "goals", campaign: "campaigns", lead: "leads", metric: "metrics", update: "updates", internal: "internal" };
let editing = null;

function openForm(kind, id, preset) {
  const title = FORMS[kind][0], fields = fieldsFor(kind);
  const src = kind === "client" || kind === "about" ? cur : kind === "newclient" ? { accent: "#2f6b3a" } : id ? D[listFor[kind]].find((x) => x.id === id) || {} : { date: today(), status: kind === "lead" ? "Enquiry" : kind === "campaign" ? "Planned" : kind === "rec" ? "Suggested" : undefined, track: "manual", stage: "Idea", priority: "Medium", owner: "Client", post_date: kind === "post" ? today() : undefined, ...(preset || {}) };
  editing = { kind, id };
  const field = ([k, l, t, o]) => {
    const v = src[k] ?? "", opts = typeof o === "function" ? o() : o;
    if (t === "lines") return `<label>${l}<textarea name="${k}" rows="7">${esc((v || []).join("\n"))}</textarea></label>`;
    if (t === "textarea") return `<label>${l}<textarea name="${k}">${esc(v)}</textarea></label>`;
    if (t === "select") return `<label>${l}<select name="${k}">${opts.map((x) => { const [a, b] = Array.isArray(x) ? x : [x, x || "—"]; return `<option value="${esc(a)}"${String(v) === String(a) ? " selected" : ""}>${esc(b)}</option>`; }).join("")}</select></label>`;
    if (t === "multi") return `<fieldset style="border:0;padding:0;margin:0"><legend style="font-size:14px;font-weight:600;margin-bottom:4px">${l}</legend><div class="multi">${opts.map((x) => `<label><input type="checkbox" name="${k}" value="${esc(x)}"${(v || []).includes(x) ? " checked" : ""}>${esc(x)}</label>`).join("")}</div></fieldset>`;
    if (t === "file") return `<label>${l}<input name="${k}" type="file" accept="image/png,image/jpeg,image/svg+xml,image/webp"></label>${src.logo_path ? '<label style="display:flex;gap:8px;align-items:center;font-weight:400"><input type="checkbox" name="logo_remove" style="min-height:auto">Remove current logo</label>' : ""}`;
    if (t === "color") { const c = /^#[0-9a-f]{6}$/i.test(v) ? v : "#2f6b3a"; return `<label>${l} (hex code, e.g. #2f6b3a)<span style="display:flex;gap:10px;align-items:center"><input name="${k}" type="text" value="${esc(c)}" maxlength="7" autocomplete="off" spellcheck="false" data-swatch style="flex:1"><i class="sw" style="background:${esc(c)}"></i></span></label>`; }
    if (t === "check") return `<label style="display:flex;gap:8px;align-items:center"><input type="checkbox" name="${k}"${v ? " checked" : ""} style="min-height:auto">${l}</label>`;
    return `<label>${l}<input name="${k}" type="${t}" value="${esc(String(v).slice(0, t === "date" ? 10 : undefined))}"${t === "number" ? ' step="any"' : ""}></label>`;
  };
  const canDel = id && kind !== "client" && kind !== "newclient";
  $("#frm").innerHTML = `<h2>${kind === "about" ? title : (id || kind === "client" ? "Edit " : "Add ") + title.toLowerCase()}</h2>${fields.map(field).join("")}${kind === "client" ? '<button type="button" class="ghost" id="fClear" style="color:var(--bad);justify-self:start">Clear all goals and campaigns…</button>' : ""}<div class="acts">${canDel ? '<button type="button" id="fDel" style="margin-right:auto;color:var(--bad)">Delete</button>' : ""}<button type="button" data-close>Cancel</button><button class="pri" type="submit">Save</button></div><div id="fErr" class="small" style="color:var(--bad)"></div>`;
  $("#dlg").showModal();
}

$("#frm").addEventListener("submit", async (e) => {
  e.preventDefault(); if (!editing) return;
  const { kind, id } = editing, fields = fieldsFor(kind), f = new FormData($("#frm")), o = {};
  let logoFile = null;
  for (const [k, , t] of fields) {
    if (t === "file") { const x = f.get(k); if (x && x.size) logoFile = x; continue; }
    if (t === "multi") o[k] = f.getAll(k);
    else if (t === "lines") o[k] = [...new Set(String(f.get(k) || "").split("\n").map((x) => x.trim()).filter(Boolean))];
    else if (t === "check") o[k] = f.has(k);
    else if (t === "number") { const x = f.get(k); o[k] = x === "" ? null : Number(x); }
    else { const x = String(f.get(k) ?? "").trim(); o[k] = x === "" && (t === "date" || t === "select") ? null : x; }
  }
  for (const k of ["meta_ad_account_id", "meta_page_id", "meta_ig_id"]) if (o[k] === "") o[k] = null;
  if (kind === "snapshot") {
    const { error } = await sb.from("social_snapshots").upsert({ ...o, client_id: cur.id, source: "manual" }, { onConflict: "client_id,platform,date" });
    if (error) { $("#fErr").textContent = "Could not save: " + error.message; return; }
    $("#dlg").close(); load(); return;
  }
  if (kind === "post" && (num(o.boost_planned) > 0 || num(o.boost_spent) > 0)) o.boosted = true;
  if (o.link && !safeUrl(o.link)) { $("#fErr").textContent = "Links must start with https://"; return; }
  if (o.accent && !o.accent.startsWith("#")) o.accent = "#" + o.accent;
  if (o.accent && !/^#[0-9a-f]{6}$/i.test(o.accent)) { $("#fErr").textContent = "Colour must look like #2f6b3a"; return; }
  if (kind === "newclient") {
    o.slug = (o.slug || o.name).toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "");
    const { data, error } = await sb.from("clients").insert(o).select().single();
    if (error) { $("#fErr").textContent = "Could not add client: " + error.message; return; }
    $("#dlg").close(); await start(data.id); return;
  }
  if (kind === "client") {
    if (f.has("logo_remove")) o.logo_path = null;
    if (logoFile) {
      if (logoFile.size > 5242880) { $("#fErr").textContent = "Logo must be under 5 MB."; return; }
      const path = `${cur.id}/logo/${Date.now()}-${safeName(logoFile.name)}`;
      const up = await sb.storage.from(BUCKET).upload(path, logoFile, { contentType: logoFile.type || undefined });
      if (up.error) { $("#fErr").textContent = "Logo upload failed: " + up.error.message; return; }
      o.logo_path = path;
    }
  }
  const isClient = kind === "client" || kind === "about", t = sb.from(isClient ? "clients" : TABLE[kind]);
  const { error } = isClient ? await t.update(o).eq("id", cur.id) : id ? await t.update(o).eq("id", id) : await t.insert({ ...o, client_id: cur.id });
  if (error) { $("#fErr").textContent = "Could not save: " + error.message; return; }
  $("#dlg").close();
  if (isClient) Object.assign(cur, o);
  load();
});

$("#frm").addEventListener("input", (e) => {
  if (!e.target.matches("[data-swatch]")) return;
  let v = e.target.value.trim(); if (v && !v.startsWith("#")) v = "#" + v;
  const ok = /^#[0-9a-f]{6}$/i.test(v), sw = e.target.parentElement.querySelector(".sw");
  if (ok) sw.style.background = v; sw.style.outline = ok ? "" : "2px solid var(--bad)";
});
$("#frm").addEventListener("click", async (e) => {
  if (e.target.matches("[data-close]")) $("#dlg").close();
  if (e.target.id === "fClear") { openClear(); return; }
  if (e.target.id === "fDel") {
    if (e.target.dataset.sure !== "1") { e.target.dataset.sure = "1"; e.target.textContent = "Tap again to delete"; return; }
    const { error } = await sb.from(TABLE[editing.kind]).delete().eq("id", editing.id);
    if (error) $("#fErr").textContent = "Could not delete: " + error.message; else { $("#dlg").close(); load(); }
  }
  if (e.target.dataset.rsend) {
    const by = byWhom(); if (!by) return;
    const { error } = await sb.from("approvals").insert({ client_id: cur.id, campaign_id: e.target.dataset.cid, decision: e.target.dataset.rsend, note: $("#rNote").value.trim() || null, by_email: by });
    if (error) $("#fErr").textContent = "Could not send: " + error.message; else { $("#dlg").close(); load(); }
  }
});

function openResp(cid, s) {
  const c = D.campaigns.find((x) => x.id === cid) || {}; editing = null;
  $("#frm").innerHTML = `<h2>${s === "approved" ? "Approve" : "Request changes"}: ${esc(c.name)}</h2><label>${s === "approved" ? "Any note (optional)" : "What should change?"}<textarea id="rNote"></textarea></label>${nameField()}<div class="acts"><button type="button" data-close>Cancel</button><button type="button" class="${s === "approved" ? "pri" : "warn"}" data-rsend="${s}" data-cid="${esc(cid)}">${s === "approved" ? "Approve" : "Send request"}</button></div><div id="fErr" class="small" style="color:var(--bad)"></div>`;
  $("#dlg").showModal();
}
function openMetricList(name) {
  const ms = D.metrics.filter((m) => m.name === name).sort((a, b) => b.date.localeCompare(a.date)); editing = null;
  $("#frm").innerHTML = `<h2>${esc(name)}</h2><table><tbody>${ms.map((m) => `<tr><td>${fd(m.date)}</td><td class="n">${fmt(m.value)}</td><td><button type="button" class="ghost" data-edit="metric" data-id="${esc(m.id)}">Edit</button></td></tr>`).join("")}</tbody></table><div class="acts"><button type="button" data-close>Close</button></div>`;
  $("#dlg").showModal();
}

document.addEventListener("click", (e) => {
  const t = e.target.closest("[data-add],[data-edit],[data-open],[data-resp],[data-mlist],[data-dedit],[data-drev]"); if (!t || !cur) return;
  if (t.dataset.dedit) { openDocEdit(t.dataset.dedit); return; }
  if (t.dataset.drev) { openDocReview(t.dataset.id, t.dataset.drev); return; }
  if (t.dataset.add) openForm(t.dataset.add, null, t.dataset.camp ? { campaign_id: t.dataset.camp } : null);
  else if (t.dataset.edit) { if ($("#dlg").open) $("#dlg").close(); openForm(t.dataset.edit, t.dataset.id); }
  else if (t.dataset.resp) openResp(t.dataset.id, t.dataset.resp);
  else if (t.dataset.mlist) openMetricList(t.dataset.mlist);
  else if (t.dataset.open) {
    e.preventDefault(); location.hash = "campaigns"; $("#fStatus").value = ""; $("#fGoal").value = ""; $("#fCtg").value = ""; renderCamps();
    setTimeout(() => { const el = document.getElementById("c-" + t.dataset.open); if (el) { el.scrollIntoView({ behavior: "smooth", block: "center" }); el.style.outline = "3px solid var(--warn)"; setTimeout(() => (el.style.outline = ""), 1800); } }, 60);
  }
});
function openClear() {
  editing = null; const c = cur;
  $("#frm").innerHTML = `<h2>Clear all goals and campaigns</h2>
    <p style="margin:0">This permanently deletes <b>${D.goals.length} goal${D.goals.length === 1 ? "" : "s"}</b> and <b>${D.campaigns.length} campaign${D.campaigns.length === 1 ? "" : "s"}</b> for <b>${esc(c.name)}</b>, including the approvals on those campaigns. It can’t be undone.</p>
    <p class="small" style="margin:0">Enquiries, tracked numbers, boost results, documents and updates stay, but are no longer linked to a goal or campaign.</p>
    <label>Type CLEAR to confirm<input id="clr" autocomplete="off"></label>
    <div class="acts"><button type="button" data-close>Cancel</button><button type="button" class="warn" id="clrGo" disabled>Delete them</button></div><div id="fErr" class="small" style="color:var(--bad)"></div>`;
  if (!$("#dlg").open) $("#dlg").showModal();
  $("#clr").oninput = () => { $("#clrGo").disabled = $("#clr").value.trim().toUpperCase() !== "CLEAR"; };
  $("#clrGo").onclick = async () => {
    $("#clrGo").disabled = true;
    for (const t of ["campaigns", "goals"]) {
      const { error } = await sb.from(t).delete().eq("client_id", c.id);
      if (error) { $("#fErr").textContent = "Could not clear the " + t + ": " + error.message; load(); return; }
    }
    $("#dlg").close(); await load(); say("Goals and campaigns cleared for " + c.name + ".");
  };
}
$("#editAbout").addEventListener("click", () => openForm("about"));
$("#editMeta").addEventListener("click", () => openForm("client"));
$("#copyLink").addEventListener("click", async () => {
  const link = location.origin + location.pathname + "?k=" + cur.share_key;
  try { await navigator.clipboard.writeText(link); say("Link for " + cur.name + " copied. Anyone with it can use this client’s portal without signing in."); }
  catch { say("Link for " + cur.name + ": " + link); }
});
$("#addClient").addEventListener("click", () => openForm("newclient"));
$("#fStatus").innerHTML += STATUSES.map((s) => `<option>${s}</option>`).join("");
$("#fStatus").addEventListener("change", renderCamps); $("#fGoal").addEventListener("change", renderCamps); $("#fCtg").addEventListener("change", renderCamps);
$("#mPrev").addEventListener("click", () => { ym = ym[1] ? [ym[0], ym[1] - 1] : [ym[0] - 1, 11]; render(); });
$("#mNext").addEventListener("click", () => { ym = ym[1] < 11 ? [ym[0], ym[1] + 1] : [ym[0] + 1, 0]; render(); });

/* ---------- routing ---------- */
function route() {
  let h = location.hash.slice(1);
  if (!["overview", "campaigns", "results", "social", "documents", "updates", "internal", "posts", "recs"].includes(h) || (h === "posts" && !has.plan) || (h === "recs" && !has.recs) || (h === "internal" && !isAgency) || (h === "documents" && role === "viewer")) h = "overview";
  $$("section.view").forEach((s) => s.classList.toggle("on", s.id === "v-" + h));
  $$("nav.tabs a").forEach((a) => a.classList.toggle("on", a.dataset.v === h));
}
window.addEventListener("hashchange", route);
route();
