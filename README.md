# Krikbuzz Live

> **Every Ball. Every Moment. Every Insight.**

A real-time, mobile-first AI cricket match centre backed by **Cloud SQL for PostgreSQL**, **Drizzle ORM**, **WebSocket zero-loss reconnect replay**, **Firebase Auth (Google Sign-In) + Email/Password JWT auth**, and **grounded Gemini AI** (`gemini-helium` via the `@google/genai` Interactions API).

**Repository**: https://github.com/Rajanandhana/krikbuzz-live

## Key Features

- **Always-Live Permanent Demo Match (`demo`)**: Emits structured deliveries every 3 seconds with monotonic `seq`, strike rotation, bowler rotation, extras (`wide`, `no-ball`, `bye`, `leg-bye`), and wickets.
- **Accurate Cricket Scoring Engine**: Wides and no-balls never increment the legal-ball count. Run rate, required run rate, partnerships, over totals, batting strike rates, and bowling economies are computed purely from structured ball rows.
- **Zero-Loss WebSocket Reconnect Replay (`/ws?matchId=<id>&since=<seq>`)**: Registers connecting sockets in a `replaying` buffer phase before querying PostgreSQL, replays missed balls strictly in ascending `seq` order, drains buffered live frames deduplicated by `seq`, and transitions atomically to live fan-out.
- **Over Predictions & Live Leaderboard**: One prediction per fan per over (`0-5`, `6-10`, `11+`), locked immediately once an over starts, automatically scored (10 exact / 3 adjacent / 0 miss) inside a DB transaction with `prediction_scores.prediction_id` uniqueness to prevent double awarding.
- **Moderated Real-Time Fan Chat**: Server-side sliding-window rate limiter (**5 messages / 10s → HTTP 429**) and AI safety moderation (**blocked → HTTP 422**) before broadcasting over WebSockets.
- **Grounded AI ("Ask the Match") + Async Commentary**: Commentary runs asynchronously after WebSocket score fan-out so the live feed never waits on the LLM. Ask the Match computes exact statistics server-side and passes only a structured JSON snapshot to Gemini, refusing unsupported queries.
- **Bonus Features**: Offline PWA scorecard (`manifest.json`, `sw.js`, PNG icons, install prompt), Web Speech API voice input for Ask the Match, opt-in browser wicket push notifications, and 3-highlight AI innings summaries.

## Tech Stack

- **Frontend**: React 19, Vite, Tailwind CSS v4, Lucide icons, SVG Manhattan & Worm charts
- **Backend**: Node.js, Express, `ws` WebSocket server, TypeScript (`tsx`)
- **Database**: PostgreSQL (Cloud SQL) + Drizzle ORM
- **Authentication**: Firebase Google Sign-In (`firebase-admin` ID token verification) + `scrypt` hashed email/password JWTs
- **AI**: `@google/genai` Interactions API (`gemini-helium`)

## Environment Variables

See `.env.example`:
- `GEMINI_API_KEY` — server-side Gemini API key
- `SQL_HOST`, `SQL_USER`, `SQL_PASSWORD`, `SQL_DB_NAME` — Cloud SQL structured connection parameters
- `ADMIN_EMAIL` — optional initial admin email promoted on signup / Firebase sync
- `JWT_SECRET` — optional HS256 secret (falls back to ephemeral `crypto.randomBytes(32)` in dev)
- `FIREBASE_PROJECT_ID`, `FIREBASE_AUTH_DOMAIN` — optional explicit overrides for external deployments (never set `authDomain` to your hosting/Render hostname)

## Exact API Contract

- `GET /api/health` → `{ "status": "ok" }`
- `GET /api/firebase-config` → `{ "configured": true, "config": { "projectId": "...", "authDomain": "..." } }`
- `POST /api/auth/signup` → `{ token, user }`
- `POST /api/auth/login` → `{ token, user }`
- `GET /api/matches` → `{ matches: [...] }` (always includes `id: "demo"`)
- `GET /api/matches/:id/balls?since=<seq>` → `{ balls: [...] }`
- `WS /ws?matchId=<id>&since=<seq>` → `{ type: "ball", seq, ball, ... }`
- `POST /api/matches/:id/predictions` (Bearer auth) → `{ innings, over, bucket }`
- `GET /api/matches/:id/leaderboard` → `{ leaderboard: [...] }`
- `POST /api/matches/:id/chat` (Bearer auth) → `{ text }` (`429` rate limit, `422` blocked)
- `POST /api/matches/:id/ask` → `{ question }` → `{ answer, refused, engine }`
- `POST /api/matches/:id/simulate` (Admin only; fans receive `403`)

## Authentication & External Deployment Note

Both server (`src/lib/firebase-admin.ts`) and client (`src/lib/firebase.ts`) load Firebase configuration at runtime from `FIREBASE_*` environment variables via `GET /api/firebase-config` (falling back locally to gitignored `firebase-applet-config.json` in AI Studio preview) and **never override `authDomain` with `window.location.hostname` or request hostnames**.

When deploying externally (e.g. Render) with the confirmed Firebase project `magnetic-karst-16t0w`:
1. Set `FIREBASE_PROJECT_ID=magnetic-karst-16t0w` and `FIREBASE_AUTH_DOMAIN=magnetic-karst-16t0w.firebaseapp.com`.
2. Add your production hostname (and `localhost` if testing locally) to **Firebase Console → Authentication → Settings → Authorized domains**.
3. Ensure Google Cloud Console OAuth authorized redirect URI is `https://magnetic-karst-16t0w.firebaseapp.com/__/auth/handler`.

## Development

```bash
npm install
npm run dev     # Express + Vite + WebSocket on port 3000
npm run build   # Production frontend bundle
npm run lint    # TypeScript type-check (tsc --noEmit)
```
