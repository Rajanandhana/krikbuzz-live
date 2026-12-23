# 🏏 Krikbuzz Live

**Every Ball. Every Moment. Every Insight.**

A mobile-first, real-time cricket match centre with live scores, over predictions, fan chat and AI that answers from stored match data.

**Repository:** https://github.com/Rajanandhana/krikbuzz-live  
**Live demo:** `<your live link>` · **Demo match ID:** `demo`

---

## Features

| Feature | What it does |
|---|---|
| Live match | A simulator bowls a new ball every 3 seconds in an always-on demo match |
| Accurate scoring | Runs, wickets, overs and run rate come from stored balls; wides and no-balls are not legal balls |
| Reconnect replay | A returning fan receives missed balls in order, then live ones, without duplicates |
| Predictions | Pick 0-5, 6-10 or 11+ runs per over: 10 points for exact, 3 for adjacent |
| Fan chat | Limited to 5 messages per 10 seconds, with abuse moderation |
| AI commentary | Generated after each ball is broadcast, so the score never waits for AI |
| Ask the Match | Answers from server-computed statistics and refuses what the data cannot answer |
| Admin controls | Simulator actions are restricted to the admin role on the server |

**Extras:** installable offline scorecard (PWA), voice questions, wicket notifications while the app is open, and AI innings summaries.

## Tech Stack

- **Frontend:** React 19, TypeScript, Vite, Tailwind CSS 4
- **Backend:** Node.js, Express, `ws` WebSockets
- **Database:** Neon PostgreSQL (serverless) with Drizzle ORM
- **Auth:** Email/password (scrypt + JWT) and Google Sign-In (Firebase)
- **AI:** Google Gemini via `@google/genai`, with rule-based fallbacks

## How It Works

```text
React client ── REST ──────┐
             ── WebSocket ─┤
                           ▼
                 Express + WebSocket hub ──► Gemini
                   ▲               │
          Ball simulator           ▼
                           Neon PostgreSQL
```

On reconnect, the server buffers new balls while it replays missed ones from the database, then sends the buffer with duplicates removed. See [ARCHITECTURE.md](ARCHITECTURE.md) for the data model and trade-offs.

## Getting Started

You need Node.js 22+, a [Neon](https://neon.tech) database and a Gemini API key.

**1. Clone and install**

```bash
git clone https://github.com/Rajanandhana/krikbuzz-live.git
cd krikbuzz-live
npm install
```

**2. Create the database.** Create a project in Neon and copy its connection strings.

**3. Configure the environment.** Run `cp .env.example .env`, then fill in:

| Variable | Purpose |
|---|---|
| `DATABASE_URL` | Neon connection string (pooled) |
| `DATABASE_URL_UNPOOLED` | Neon direct connection string, for schema changes (optional) |
| `GEMINI_API_KEY` | AI commentary, moderation and Q&A |
| `JWT_SECRET` | Signs login tokens (`openssl rand -hex 32`) |
| `ADMIN_EMAIL` | This account gets the admin role |
| `FIREBASE_*` | Google Sign-In settings |

**4. Run the app**

```bash
npm run dev   # http://localhost:3000
```

The server creates missing tables when it starts. Use `npm run db:push` after changing the schema.

**Other commands:** `npm run lint` (type check), `npm run build` (frontend bundle), `npm start` (run server).

## Deployment (Render + Neon)

1. Create a Web Service on Render from this repository.
2. Set the build command to `npm install && npm run build` and the start command to `npm start`.
3. Add the environment variables above, plus `NODE_ENV=production` and `APP_URL` (your Render URL).
4. In Firebase Console, add your Render hostname under Authentication → Settings → Authorized domains. Keep `FIREBASE_AUTH_DOMAIN` as your `firebaseapp.com` domain.
5. Open `/api/health` and confirm it returns `{ "status": "ok" }`.

## Test Logins

| Role | Email | Password |
|---|---|---|
| Fan | `<fan email>` | `<fan password>` |
| Admin | `<admin email>` | `<admin password>` |

## API

| Method | Endpoint | Access |
|---|---|---|
| GET | `/api/health` | Public |
| POST | `/api/auth/signup`, `/api/auth/login` | Public |
| GET | `/api/matches` | Public |
| GET | `/api/matches/:id/balls?since=<seq>` | Public |
| WS | `/ws?matchId=<id>&since=<seq>` | Public |
| POST | `/api/matches/:id/predictions` | Bearer token |
| GET | `/api/matches/:id/leaderboard` | Public |
| POST | `/api/matches/:id/chat` | Bearer token |
| POST | `/api/matches/:id/ask` | Public |
| POST | `/api/matches/:id/simulate` | Admin only |

## Status and Next Steps

- Core features above are implemented.
- Not yet added: automated tests, Redis scaling across instances, and Web Push for closed apps.
- Next: require a login for Ask the Match and load test with 50 concurrent clients.

## AI Usage

AI tools were used to assist with scaffolding and development. Gemini powers the in-app AI features.
