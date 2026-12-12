# pingd

An original messaging and calling app for India: sign in with just your mobile number, chat one to one,
send stickers, voice messages, photos, videos and any file, reply to or delete messages,
and make HD voice and video calls.

**Calls never show "busy".** If someone calls you while you're already on a call, they hear
normal ringing, and you get a *call waiting* alert where you can **Hold & answer**, **End & answer**
or **Decline**. You can then **Swap** between the two calls, like on a phone.

## Look and feel

The design is "terminal meets chai": chai-cream and ink surfaces, lime as the one loud colour,
masala orange for alerts, sticker-style bubbles with hard offset shadows that squash when you tap
them, Space Grotesk for text and JetBrains Mono for the machine-y bits (timestamps, status,
the blinking-caret wordmark). It follows your phone's light or dark mode. The name lives in
`client/src/brand.js`; colours are CSS variables at the top of `client/src/styles.css`.

## Run it on your computer (5 minutes)

You need [Node.js 22.5 or newer](https://nodejs.org).

```bash
npm run setup     # install server and client
npm run build     # build the web app
npm start         # start on http://localhost:4000
```

Open http://localhost:4000 in two different browsers (or one normal and one private window),
sign in with two different numbers, and message or call between them.

Until an SMS provider is set up the app runs in **test mode**: the 6-digit code is shown on the
login screen and printed in the server log, so no SMS is sent.

### Try it on your phone

Browsers only allow the microphone and camera on `https://` pages (or `localhost`). The quickest
way to get an https link to your computer is a free tunnel:

```bash
npx cloudflared tunnel --url http://localhost:4000
```

Open the `https://….trycloudflare.com` link it prints on your phone and on a second device. On a
phone you can use *Add to Home screen* to install it like an app.

### Developing

```bash
npm run dev:server   # API on :4000, restarts on changes
npm run dev:client   # web app on :5173 with hot reload, proxies to :4000
npm test             # server tests: login, chat, receipts, call waiting
```

## Android app

`client/android` is the Android app (Capacitor). It bundles the same web app and adds native
permissions, an app icon, and push notifications so **calls ring and messages arrive while the
app is closed**.

**Getting the APK:** every push to `main` builds it on GitHub (Actions → *Android APK*) and
publishes it as the `android-latest` release. Open the release on your phone, download
`pingd.apk`, and allow installing from your browser when Android asks. Each new build installs
over the old one.

On first launch the app asks for your server address, such as the `https://…trycloudflare.com`
link or your own domain.

**Ringing while the app is closed** needs a free Firebase project:
1. In the [Firebase console](https://console.firebase.google.com), create a project and add an
   Android app with package name `app.natter.chat`. Download `google-services.json`.
2. In this GitHub repo: Settings → Secrets and variables → Actions → new secret
   `GOOGLE_SERVICES_JSON`, and paste the file's contents. The next build includes it.
3. In Firebase: Project settings → Service accounts → *Generate new private key*. Give that JSON
   to the server as `FIREBASE_SERVICE_ACCOUNT` (the JSON itself or a path to the file).

Without Firebase the app still works, but calls only ring while it is open.

Build locally instead: install Android Studio, then `cd client && npm run android:sync` and open
`client/android` in Android Studio (Node 24 is needed for the Capacitor CLI).

## Free hosting (no card)

See **[FREE-HOSTING.md](FREE-HOSTING.md)**: Render runs the app, Supabase keeps the database and
files, Open Relay helps calls connect, and your own Android phone sends the SMS codes.

## Going live on your own server

`deploy/docker-compose.yml` runs everything on one Linux server: the app, automatic HTTPS (Caddy)
and a TURN relay (coturn). See the comments at the top of that file.

**SMS codes:** either the free [SMS Gateway for Android](https://sms-gate.app) app on your own phone
(`SMS_GATEWAY_USER`, `SMS_GATEWAY_PASS`), or a paid [Twilio Verify](https://www.twilio.com/docs/verify)
service (`TWILIO_ACCOUNT_SID`, `TWILIO_AUTH_TOKEN`, `TWILIO_VERIFY_SERVICE_SID`). Test mode turns off
automatically when either is set.

**Database and files:** SQLite and local disk by default. Set `DATABASE_URL` for Postgres and
`SUPABASE_URL` + `SUPABASE_SERVICE_KEY` to keep files in Supabase Storage. (Other providers like MessageBird, Vonage or Firebase Auth can be swapped in
`server/src/otp.js`.)

**TURN server:** needed for good call reliability. Without it, calls connect directly between
devices, which fails on some mobile networks and office Wi-Fi (roughly 1 in 5 calls). The compose
file includes coturn; set `TURN_SECRET` and open UDP 3478 and 49160-49200.

## How it's built

```
 Browser / installed web app (React)            Server (Node.js)
 ┌───────────────────────────────┐   HTTPS   ┌────────────────────────────┐
 │ Login: phone + one-time code  │ ────────▶ │ REST API (Express)         │
 │ Chats, stickers, attachments  │           │  /api/auth  OTP + JWT      │
 │ Call engine (WebRTC)          │ ◀──────▶  │  /api/upload  files        │
 └──────────────┬────────────────┘ WebSocket │ Socket.IO: messages,       │
                │                            │  receipts, typing, presence│
                │  voice/video media         │  call signaling + waiting  │
                │  (peer to peer, encrypted) │ SQLite database            │
                ▼                            └────────────────────────────┘
        other person's device  ◀── via TURN relay (coturn) when no direct path
```

| Part | Where | Notes |
|---|---|---|
| Phone login | `server/src/otp.js`, `client/src/Login.jsx` | 6-digit code, 5 min expiry, 5 attempts, 30 s resend limit; JWT session for 90 days |
| Messages | `server/src/realtime.js`, `client/src/store.js` | Sent ✓, delivered ✓✓, read (blue ✓✓), typing, online / last seen, offline delivery |
| Replies and delete | `client/src/ChatView.jsx` | Tap a message to reply, copy, or delete it for everyone |
| Voice messages | `client/src/Voice.jsx` | Tap the mic to record, then send or discard; plays inline with a seek bar |
| Profile | `client/src/Sidebar.jsx` | Tap your name to set a photo, name and "about" line |
| Stickers | `client/src/stickers.js` | Two built-in original packs + make your own sticker from any image |
| Files | `/api/upload` | Photos and videos show inline, other files as download cards; drag and drop or paste; 100 MB limit |
| Calls | `client/src/calls.js`, `client/src/CallOverlay.jsx` | WebRTC, Opus with error correction, 720p/30fps up to 2.5 Mbps, echo cancellation and noise suppression, automatic reconnect on network change, quality badge |
| Call waiting | `server/src/realtime.js` | No busy signal ever; hold, swap, end & answer; missed and completed calls are logged in the chat |

### Quality notes

* Media is end-to-end between devices (DTLS-SRTP); the server only relays the call setup.
* If the network drops (Wi-Fi to mobile data), the app restarts the connection automatically and
  the server keeps the call alive for 20 seconds while the device reconnects.

### Not in this first version (next steps)

* iPhone app (needs a Mac and an Apple developer account), and a full-screen native call screen
  on Android (today an incoming call shows as a ringing notification that opens the app).
* Group chats and group calls, message editing, end-to-end encrypted messages,
  contact sync from the phone's address book, file storage on S3.
