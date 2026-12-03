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

---

## 1. Supabase (about 10 minutes)

1. Create a new project (pick the **Mumbai** region for India).
2. **SQL Editor:** paste and run `supabase/schema.sql`, then `supabase/seed.sql`, then each file in `supabase/migrations/` in number order.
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

## 3. Meta sync

**a. Token**

1. In **Meta Business Settings → Users → System users**, add a system user (Admin).
2. Under **Assign assets**, give it both ad accounts (Ayurvedamritham and Le Chaaya). *View performance* is enough.
3. If you don't have a Meta app yet, create one at developers.facebook.com: type **Business**, linked to your business portfolio.
4. Back on the system user, click **Generate new token**. Choose that app and the `ads_read` permission, and set the expiry to **Never**. Copy the token.

**b. Ad account IDs:** in Ads Manager, the account dropdown shows each account's ID. In the portal, open each client → **Edit client** and paste it as `act_123…`.

Boosts made from the Instagram or Facebook app also appear as campaigns in that ad account, so they are picked up too.

**c. Deploy the function.** Either option works:

- **Dashboard:** **Edge Functions → Deploy a new function → Via editor**. Name it `meta-sync`, paste `supabase/functions/meta-sync/index.ts`, and turn **off "Enforce JWT verification"** (the function does its own check).
- **CLI:** `supabase functions deploy meta-sync --no-verify-jwt`

**d. Secrets:** under **Edge Functions → Secrets**, add:

- `META_ACCESS_TOKEN`: the token from step a
- `CRON_SECRET`: any long random string

**e. Schedule:** under **Database → Extensions**, enable `pg_cron` and `pg_net`. Then open `supabase/schedule-meta-sync.sql`, fill in your project ref and the CRON_SECRET, and run it. The sync runs daily at 06:00 IST.

**f. Link boosts to campaigns:** press **Sync now** on the *Enquiries & results* tab. Each boost appears in a table. Pick which plan campaign it belongs to; its reach, messages, leads and spend then show on that campaign card for the client.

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
