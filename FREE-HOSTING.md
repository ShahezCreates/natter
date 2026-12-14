# pingd online for free (no card)

Live app: **https://natter-ak2w.onrender.com** (story page at `/`, the app at `/app`).

| What | Service | What it stores |
|---|---|---|
| Runs the app and relays messages and calls | Render (free) | Nothing permanent |
| Accounts (username, password hash, name, "about") and push tokens | Supabase Postgres (free) | No chats, no photos, no files |
| Calls on mobile data and difficult networks (TURN relay) | Metered Open Relay (free, 20 GB/month, own key) or Cloudflare TURN | Nothing |

**Where chats live:** on each phone or browser only (IndexedDB). The server passes messages and
files straight to every phone and browser of the people in the chat. Until a device confirms it
has saved a message, the message waits in the database's `outbox` table (so closing a tab or a
server restart doesn't lose it), and it's deleted the moment that device confirms. Messages nobody
collects are deleted after 30 days. Files wait in a temporary folder until every device has
downloaded them (or 72 hours). A server restart before then loses files, but not messages.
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
Relay's shared public relay, which is often overloaded, so give it one of its own.
Only relayed calls count against these allowances; direct calls are free.

| Relay | Free per month | Card? | Render variables |
|---|---|---|---|
| [ExpressTURN](https://www.expressturn.com) | 1,000 GB | No | `EXPRESSTURN_USERNAME`, `EXPRESSTURN_PASSWORD` |
| Cloudflare (Realtime → TURN Server) | 1,000 GB | Asks for one, charges $0 | `CLOUDFLARE_TURN_KEY_ID`, `CLOUDFLARE_TURN_API_TOKEN` |
| [Metered](https://dashboard.metered.ca/signup?tool=turnserver) | 0.5 GB trial | No | `METERED_TURN_APP`, `METERED_TURN_API_KEY` |

1,000 GB is several hundred hours of relayed video. ExpressTURN, the no-card option:

1. Sign up at expressturn.com (email and password) and open the dashboard.
2. Copy the TURN **username** and **password** it shows.
3. Render → the service → *Environment* → add `EXPRESSTURN_USERNAME` and
   `EXPRESSTURN_PASSWORD` → Save (Render redeploys). If the dashboard shows a relay host
   other than `relay1.expressturn.com`, also set `EXPRESSTURN_URLS`, e.g.
   `turn:HOST:3478?transport=udp,turn:HOST:3478?transport=tcp,turns:HOST:443?transport=tcp`.
4. Check `https://natter-ak2w.onrender.com/api/health`: `"turn"` should mention `expressturn`.

ExpressTURN is offered next to Cloudflare or Metered when those are set too, and the phones use
whichever relay works, so one running out of its allowance doesn't stop calls.

## Android app

GitHub builds a new APK on every push (Actions → *Android APK*) and publishes it as the
`android-latest` release. It opens `https://natter-ak2w.onrender.com` by default; to change that,
set a repository variable `NATTER_SERVER` and rerun the workflow.

Optional: calls ring while the app is closed with a free Firebase project (see README).
