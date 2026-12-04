# Put Natter online for free (no card needed)

You'll end up with a public link like `https://natter-ab12.onrender.com` that works on any phone
or computer, and an Android app that connects to it. The whole setup uses free plans that
don't ask for a payment card, and takes about 30 minutes.

| What | Service | Free limits |
|---|---|---|
| Runs the app | Render | 750 hours a month (enough for one app 24/7); sleeps after 15 min with no visitors unless kept awake (step 4) |
| Messages and accounts | Supabase database | 500 MB, which is a lot of text messages |
| Photos, videos and files | Supabase storage | 1 GB in total, 50 MB per file |
| Calls on difficult networks | Open Relay (Metered) | 20 GB of relayed call traffic a month; most calls connect directly and don't use it |
| Login codes by SMS | Your own Android phone | Uses your SIM plan's texts |

No free plan is unlimited. If you outgrow these, each service has a cheap paid tier, and the
app moves to a regular server with `deploy/docker-compose.yml`.

---

## 1. Supabase: database and file storage (10 min)

1. Go to [supabase.com](https://supabase.com) → **Start your project** → sign in with GitHub.
2. **New project**. Name it `natter`, set a database password and **write it down**, and pick the
   region closest to you. Wait about 2 minutes while it's created.
   **Already at the free limit of 2 projects?** Just open one of your existing projects instead.
   Natter keeps its tables in a separate `natter` schema and its files in a separate `natter`
   bucket, so it never touches that project's own data.
3. Click **Connect** at the top. Under **Session pooler**, copy the connection string, which looks
   like `postgresql://postgres.xxxx:[YOUR-PASSWORD]@aws-0-….pooler.supabase.com:5432/postgres`.
   Replace `[YOUR-PASSWORD]` with your password. This is your **DATABASE_URL**.
   (Use the *Session pooler* one: Render can't reach the "Direct connection" address.)
4. Go to **Project Settings → API Keys**. Copy a **secret** key (starts with `sb_secret_`, or the
   legacy **service_role** key). That's your **SUPABASE_SERVICE_KEY**; keep it private. Your
   **SUPABASE_URL** is `https://<project-ref>.supabase.co`, shown under **Project Settings → Data API**
   (or on the project's home page).

Natter creates its tables and its `natter` storage bucket by itself the first time it starts.

## 2. Render: run the app (10 min)

1. Go to [render.com](https://render.com) → **Get Started** → sign up with GitHub. When asked,
   give Render access to the `natter` repository.
2. In the dashboard click **New → Blueprint**, pick the `natter` repo, and click **Connect**.
3. Render reads `render.yaml` and asks for a few values. Paste in:
   * `DATABASE_URL`, `SUPABASE_URL` and `SUPABASE_SERVICE_KEY` from step 1.
   * Leave `SMS_GATEWAY_USER`, `SMS_GATEWAY_PASS` and `FIREBASE_SERVICE_ACCOUNT` empty for now.
4. Click **Apply**. The first build takes about 5 minutes. When it says **Live**, open the
   `https://natter-….onrender.com` link at the top. That's your app.

> **Until step 3 is done the app is in test mode:** the login code is shown on screen, so anyone
> could sign in as any number. That's fine for trying it with friends, but set up SMS before
> sharing the link widely.

## 3. Real SMS login codes from your Android phone (5 min)

1. On an Android phone with a SIM card, install **SMS Gateway for Android** from
   [sms-gate.app](https://sms-gate.app) (or Google Play).
2. Open it, turn on **Cloud server**, and tap **Online**. It shows a **username** and **password**.
3. In Render: your `natter` service → **Environment** → set `SMS_GATEWAY_USER` and
   `SMS_GATEWAY_PASS` to those values → **Save changes**. Render restarts the app.

From now on login codes arrive by real SMS, sent from that phone. Keep the phone on and online.
Each code is one normal text message on your plan.

## 4. Keep it awake (3 min)

Free Render apps sleep after 15 minutes with nobody connected, and the next visitor then waits
about a minute. To stop that:

1. Sign up at [cron-job.org](https://cron-job.org) (free, no card).
2. **Create cronjob** → URL `https://natter-….onrender.com/api/health` → every **10 minutes** → Save.

## 5. Android app pointing at your server

The workflow defaults to `https://natter-ak2w.onrender.com`. To change it: in GitHub open the `natter` repo →
**Settings → Secrets and variables → Actions → Variables** → **New repository variable**, name
`NATTER_SERVER`, value `https://natter-….onrender.com`. Then run **Actions → Android APK → Run
workflow**. The new APK opens straight to the login screen.

## Optional: calls ring while the app is closed

This needs a free Firebase project. Follow "Ringing while the app is closed" in
[README.md](README.md#android-app), and put the service account JSON in Render as
`FIREBASE_SERVICE_ACCOUNT`.
