# pingd online for free (no card)

Live app: **https://natter-ak2w.onrender.com** (story page at `/`, the app at `/app`).

| What | Service | What it stores |
|---|---|---|
| Runs the app and relays messages and calls | Render (free) | Nothing permanent |
| Accounts (username, password hash, name, "about") and push tokens | Supabase Postgres (free) | No chats, no photos, no files |
| Calls on mobile data and difficult networks (TURN relay) | Metered Open Relay (free, 20 GB/month, own key) or Cloudflare TURN | Nothing |

**Where chats live:** on each phone or browser only (IndexedDB). The server passes messages and
files straight to the other person. If they're offline, messages wait in the server's memory and
files wait in a temporary folder until their phone collects them, then they're deleted (files
not collected within 72 hours are deleted too). A server restart before collection loses them.
Logging out or clearing the app's data removes your chats, because there's no copy anywhere else.

**Login:** a username and password. Accounts unused for 20 days are deleted, and only the admin
can give a deleted username out again. The admin account comes from `ADMIN_USERNAME` and
`ADMIN_PASSWORD` in Render (Dashboard → the service → *Environment*).

## Setup (already done)

1. Supabase: an existing project works. pingd keeps its tables in a separate `natter` schema.
   Copy the **Session pooler** connection string (with your database password filled in).
2. Render: New → Blueprint → the `natter` repo → paste `DATABASE_URL`, `ADMIN_USERNAME` and
   `ADMIN_PASSWORD` → Apply. (Already deployed? Add the two admin variables under *Environment*.)
3. Keep it awake: on [cron-job.org](https://cron-job.org), call
   `https://natter-ak2w.onrender.com/api/health` every 10 minutes.

## Calls: your own free relay (do this once)

Most phones on mobile data can't reach each other directly, so calls go through a relay
(TURN). Without a working relay a call stays on "Connecting…". pingd falls back to Open
Relay's shared public relay, which is often overloaded, so give it a key of its own:

1. Sign up free at [dashboard.metered.ca/signup?tool=turnserver](https://dashboard.metered.ca/signup?tool=turnserver)
   (no card). Pick an app name, e.g. `pingd`.
2. In the Metered dashboard open **TURN Server** and copy the **API key**.
3. Render → the service → *Environment* → add `METERED_TURN_APP` = your app name (the part
   before `.metered.live`) and `METERED_TURN_API_KEY` = the key → Save (Render redeploys).
4. Check `https://natter-ak2w.onrender.com/api/health`: it should say `"turn":"metered"`.

Cloudflare works too (Realtime → TURN Server → create a key): set `CLOUDFLARE_TURN_KEY_ID`
and `CLOUDFLARE_TURN_API_TOKEN` instead. If a provider ever fails, pingd uses the next one.

## Android app

GitHub builds a new APK on every push (Actions → *Android APK*) and publishes it as the
`android-latest` release. It opens `https://natter-ak2w.onrender.com` by default; to change that,
set a repository variable `NATTER_SERVER` and rerun the workflow.

Optional: calls ring while the app is closed with a free Firebase project (see README).
