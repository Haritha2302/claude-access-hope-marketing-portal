# HOPE Marketing — client portal

A lightweight client portal: plan goals and campaigns, track enquiries and results, get client approvals, and show boosted-post results synced from Meta.

- **Website:** plain HTML/JS in `docs/`, hosted on GitHub Pages.
- **Data and logins:** your own Supabase project. Row Level Security means each client login sees only its own client.
- **Meta sync:** a Supabase Edge Function (`supabase/functions/meta-sync`) that runs daily.

```
docs/                     the website (GitHub Pages serves this folder)
  index.html  app.js  styles.css  config.js
supabase/
  schema.sql              tables + access rules
  seed.sql                December 2026 draft plan for both clients
  schedule-meta-sync.sql  daily schedule for the Meta sync
  functions/meta-sync/    the sync function
```

## Who can do what

| | HOPE team (agency) | Client login | Staff login (e.g. reception) | Anyone else |
|---|---|---|---|---|
| See plan, campaigns, results, updates | All clients | Own client only | Own client only | Nothing |
| Edit plan, campaigns, numbers, updates | ✓ | – | – | – |
| Approve / request changes | – | ✓ | – | – |
| Log enquiries | ✓ | ✓ | ✓ | – |
| Internal notes tab | ✓ | – | – | – |

"Anyone else" means someone without a login or a private link.

---

## Releasing a change

When `app.js` or `styles.css` changes, bump the `?v=` value on both in `docs/index.html` and the "Portal version" line, so browsers load the new files instead of an old saved copy.

## Overview text and starting a fresh plan

- **What we're trying to achieve:** run `supabase/migrations/005-what-we-want-to-achieve.sql` once, then press **Edit** on that section of the client's Overview.
- **Clear a client's plan:** **Edit client → Clear all goals and campaigns…** Enquiries, numbers, documents and updates are kept.

## Images and videos

Run `supabase/migrations/011-media.sql`. The HOPE team can then add images and videos to any post or campaign ("Add images or videos"). They are stored in your own Supabase Storage, in the private `client-files` bucket. Clients can view and download them. Each file can be up to 50 MB.

## Results per post

Run `supabase/migrations/010-post-results.sql`. Each post then has reach, engagement, link clicks, messages and leads. Campaign cards add up their posts, plus anything entered on the campaign itself ("not on any post") and synced Meta boosts.

## Boost spend

Run `supabase/migrations/009-boost-spend.sql`. Set a monthly boost budget under **Edit client**, and a planned and spent amount on each boosted post. The Overview shows budget, planned and spent for the month at the top, with the 18% GST total, and flags boosts that went over plan.

## Posts and recommendations

Run `supabase/migrations/008-posts-and-recommendations.sql`. Two tabs appear:

- **Posts:** each post with its date, platforms, format, categories and stage (Idea → Draft → Awaiting approval → Approved → Scheduled → Posted), optionally inside a campaign. Clients approve posts that are *Awaiting approval*. The stage snapshot on the Overview can count posts or campaigns.
- **Recommendations:** what you suggest the client does (e.g. professional photos), with priority, who does it and a date. The client marks each one Agreed, In progress, Done or Not now, with a note.

## Goals are optional

Run `supabase/migrations/007-optional-goals.sql`. Then **Edit client → Show the Goals section** turns goals off for that client: the Goals panel, the "goals on track" figure and goal fields are hidden. Goals already entered are kept.

The **Campaign stages** panel on the Overview counts campaigns at each stage for a chosen period. Click a stage to see those campaigns.

## Content categories

Run `supabase/migrations/006-content-categories.sql`. Tag each campaign under **Edit → Content categories** (a campaign can have several), then filter on the Campaigns tab. Each client has its own list under **Edit client → Content categories**, one per line. Ayurvedamritham starts with the hospital's seven.

## Private links (no sign-in)

Run `supabase/migrations/004-no-sign-in.sql`. It lists one link per client and one **team link**.

- **Client link:** everything a client login can do, for that client only: approve, log enquiries, upload and review documents. People type their name when they approve or upload.
- **Team link:** full editing for every client. Keep it inside the team. The portal remembers it on the device and takes it out of the address bar; after that the plain address opens the team view. **Sign out** forgets it.
- Whoever holds a link has its access, and typed names aren't checked. The end of the migration file has the lines to replace a link or switch links off.
- **Sync now** still needs a HOPE team login, so it is hidden when using the team link. The daily sync is not affected.

---

## 1. Supabase (about 10 minutes)

1. Create a new project (pick the **Mumbai** region for India).
2. **SQL Editor:** paste and run `supabase/schema.sql`, then `supabase/seed.sql`, then each file in `supabase/migrations/` in number order (002, 003…).
3. **Authentication → Sign In / Providers:** keep **Email** on and turn **off "Allow new users to sign up"**. Only people you add can log in.
4. **Authentication → URL Configuration:** set **Site URL** to your GitHub Pages address, e.g. `https://haritha2302.github.io/claude-access-hope-marketing-portal/`. Password-reset links go there.
5. Copy the project URL (**Integrations → Data API**, without `/rest/v1/`) and the **publishable key** (**Project Settings → API Keys**) into `docs/config.js`.

### Add people

For each person, go to **Authentication → Users → Add user → Create new user**. Enter their email and a starting password, and tick **Auto confirm**. Share the password with them; they can change it from the **Password** button in the portal. Then run the matching line in the SQL Editor:

```sql
-- You and your team: full access to every client
insert into agency_admins select id from auth.users where email = 'you@example.com';

-- A client contact (view, approve, comment, log enquiries)
insert into memberships (user_id, client_id, role)
select u.id, c.id, 'client' from auth.users u, clients c
where u.email = 'contact@hospital.com' and c.slug = 'ayurvedamritham';

-- Reception / staff (view + log enquiries only)
insert into memberships (user_id, client_id, role)
select u.id, c.id, 'staff' from auth.users u, clients c
where u.email = 'reception@hospital.com' and c.slug = 'ayurvedamritham';
```

Client slugs are `ayurvedamritham` and `le-chaaya`.

## 2. GitHub Pages

**Repo → Settings → Pages → Build and deployment:** choose *Deploy from a branch*, branch `main`, folder `/docs`. The site is live a minute later. Every push to `main` redeploys it.

The anon key in `config.js` is designed to be public. The database rules decide what each login can see. Never put the `service_role` key in this repo.

## 3. Meta sync (boosts, followers, reach, top posts)

Meta only lets an automated tool read Pages, Instagram accounts and ad accounts that sit in a **business portfolio**, the Meta Business Suite "business". It can't read anything that belongs only to a personal Facebook profile. Steps A–C get everything into one portfolio. D–F set up the automated reader. G–H connect it to the portal.

**A. One business portfolio**
1. Go to business.facebook.com/settings and pick the business HOPE works under, or create one.
2. Under **Users → People**, invite your co-founder as an **Admin**. They need to be in the portfolio to bring the Le Chaaya Page in.

**B. Bring in the Pages and Instagram accounts**

- **Ayurvedamritham (a client's Page, admin through your personal profile):**
  1. Go to **Accounts → Pages → Add → Request access to a Page** and pick the Page.
  2. Approve the request from the Page's notifications, since you're its admin.
  3. Your business now has access without owning the Page, which is right for a client. They can remove the access any time.
- **Le Chaaya (your own brand, admin through your co-founder's profile):**
  1. Your co-founder signs in.
  2. They go to **Accounts → Pages → Add → Add a Page** and pick Le Chaaya. This moves the Page into your business. Their admin access is kept.
- **Instagram (both clients):** each account must be a **Professional** account (Business or Creator) and linked to its Facebook Page.
  1. Link it in the Instagram app: **Settings → Account type and tools / Accounts Centre → connect Facebook Page**.
  2. Then add it under **Accounts → Instagram accounts → Add**.

**C. Bring in the ad accounts that pay for your boosts**

Boosting from the app still charges an ad account, usually a personal one. To find it, open adsmanager.facebook.com and switch accounts with the dropdown at the top left. Your boosts appear as campaigns.
- **The account holding Ayurvedamritham's boosts:** if it's your personal ad account, add it via **Accounts → Ad accounts → Add → Add an ad account** and enter its ID. This move is permanent.
- **The account holding Le Chaaya's boosts:** if it's your co-founder's personal ad account, your co-founder adds it the same way. Only the owner of a personal ad account can move it.
- **If both brands' boosts go through the same account,** that's fine. Enter the same ad account on both clients. The sync tells them apart by which Page each boost promoted.
- **You can skip C for now.** Followers, reach and top posts still sync without it. Only the boost results need it.

**D. Create an app**
1. Go to developers.facebook.com, then **My Apps → Create app**.
2. Choose the **Business** type, or the use case that mentions managing business assets, Pages or ads. Link it to your business portfolio.
3. You don't need to publish it.

**E. Create the system user and give it access**
1. In **Business Settings → Users → System users → Add**, name it `hope-portal-sync` with the role **Employee**.
2. Click **Assign assets** and grant read-only access:

| Asset | What to tick |
|---|---|
| Both Pages | Insights / view performance (read-only options only) |
| Both Instagram accounts | View insights / view performance |
| Ad accounts from step C | View performance |
| The app from step D | Develop app (or Manage app) |

**F. Generate the token**
1. On the system user, click **Generate new token**.
2. Pick the app and set the expiry to **Never**.
3. Tick these permissions: `ads_read`, `pages_show_list`, `pages_read_engagement`, `read_insights`, `instagram_basic`, `instagram_manage_insights`, `business_management`.
4. Copy the token. Meta shows it only once.

Because the Pages and accounts belong to your own business, this normally works without Meta's app review. If Meta says a permission needs review, note which one and we'll work around it.

**G. Deploy the sync**
1. In Supabase, go to **Edge Functions → Deploy a new function → Via editor**.
2. Name it `meta-sync` and paste `supabase/functions/meta-sync/index.ts`.
3. Turn **off "Enforce JWT verification"**. The function checks who's calling itself.
4. Under **Edge Functions → Secrets**, add `META_ACCESS_TOKEN` (the token) and `CRON_SECRET` (any long random string).

**H. Connect each client and test**
1. In the portal, open the client and click **Edit client**.
2. Fill in the **Facebook Page ID** and the **ad account ID** (`act_…`). Leave the Instagram ID blank; the sync finds it from the Page.
   - The Page ID is under the Page's **About → Page transparency**, or under Business Settings → Pages.
3. Go to the **Social** tab and press **Sync now**. Any problem appears as a note at the top of the page.
4. Once it works, enable `pg_cron` and `pg_net` (**Database → Extensions**). Fill in and run `supabase/schedule-meta-sync.sql` so it syncs daily at 06:00 IST. Each daily run adds a follower data point, so the trend builds up over time.

**What syncs, and what doesn't**
- **Synced:**
  - boosts from Facebook and Instagram, including WhatsApp-button boosts (conversations count as messages)
  - follower counts and daily reach for each Page and Instagram account
  - the last ~25 Facebook posts and ~30 Instagram posts and reels, with reach, views, saves and interactions
- **Not synced:**
  - WhatsApp chats and bookings themselves. Log those as enquiries.
  - follower history from before the first sync. Note older numbers by hand on the Social tab if you have them.
- **Facebook Page reach:** Meta has been retiring and renaming some of these figures. If a figure shows blank after syncing, that number isn't available from Meta any more. Instagram figures are more stable.

## Clients, logos and documents

- **New client:** **Add client** in the header (HOPE team only). Then add their logins as above, using the short id you gave them as the slug.
- **Colour and logo:** **Edit client** has a colour picker and a logo upload.
- **Documents tab:** upload briefs, brand material, photos and creatives.
  - **Ask the client to review** puts the file in their approval list.
  - **HOPE team only** hides a file from the client.
  - Client logins can upload too, for example their own photos or brochures. Staff logins can't.
  - Files are stored in the private Supabase Storage bucket `client-files`, with a 50 MB limit per file. The free plan includes 1 GB in total.

## Day-to-day

- **Weekly:** post an update, add tracked numbers (followers, footfall, average bill), and move campaign statuses along.
- **For client sign-off:** set a campaign's status to **Awaiting approval** and put the creative link in it. The client sees a yellow banner and Approve / Request changes buttons.
- **Offline and magazine ads:** use a QR code or WhatsApp keyword so enquiries can be logged with the right source.
