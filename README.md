# Krikbuzz Live 🏏

A mobile-first live cricket match centre with a sequenced ball feed, WebSocket delivery/replay, fan predictions, leaderboard, chat moderation and grounded match Q&A.

## Current implementation status

| Requirement | Status in this starter |
|---|---|
| M1 Auth + fan/admin roles | Implemented: signup/login, bcrypt, JWT, server-side admin guard |
| M2 Ball storage + scorecard | Implemented: PostgreSQL sequence, legal-ball overs, run rate |
| M3 WebSocket + reconnect replay | Implemented: per-match fan-out and ordered `since` replay |
| M4 Predictions + scoring | Implemented: unique user/over prediction, lock on first ball, exact/adjacent scoring |
| M5 Chat + moderation | Implemented: 5 messages/10 sec, moderation hook, HTTP 422 |
| M6 Commentary + Ask the match | Implemented: async ball-only commentary, data-grounded Q&A fallback |
| M7 Responsive UX | Implemented: mobile-first UI, loading/empty/error basics, keyboard forms |
| G1 Redis multi-instance | Not implemented; single-instance WebSocket hub for initial demo |
| G2 Innings summary | Not implemented |
| Bonus | Offline/PWA and push notifications not implemented |

This is a starter implementation, not a claim that production load testing has already passed. Run the test and live-link checklist before submitting.

## Requirements

- Node.js 20+
- PostgreSQL database
- Optional Groq API key for LLM-powered commentary, Q&A and moderation

## Local setup

```bash
git clone https://github.com/YOUR_USERNAME/krikbuzz-live.git
cd krikbuzz-live
npm install
cp .env.example .env
```

Create a PostgreSQL database, set `DATABASE_URL` in `.env`, and set a long random `JWT_SECRET`.

```bash
npm run check
npm test
npm run dev
```

Open http://localhost:3000. The simulator starts automatically and emits a delivery every 2.5 seconds.

## Environment variables

See `.env.example`. Never commit `.env`, API keys, database passwords, or production JWT secrets.

`ADMIN_EMAIL` and `ADMIN_PASSWORD` provision the first admin account on startup if it does not already exist. Change both before deployment. Signup always creates a `fan`; clients cannot choose their role.

## API contract

- `GET /api/health`
- `POST /api/auth/signup` `{ email, password, name }`
- `POST /api/auth/login` `{ email, password }`
- `GET /api/matches`
- `GET /api/matches/:id/balls?since=<seq>`
- `GET /api/matches/:id/score`
- `WS /ws?matchId=demo&since=<seq>`
- `POST /api/matches/:id/predictions` `{ innings, over, bucket }`
- `GET /api/matches/:id/leaderboard`
- `POST /api/matches/:id/chat` `{ text }`
- `POST /api/matches/:id/ask` `{ question }`
- `POST /api/matches/:id/simulate` (admin bearer token only)

## Demo accounts

There are no hard-coded public demo credentials. Create a fan through signup. Set `ADMIN_EMAIL` and `ADMIN_PASSWORD` on the host to provision an admin account. Do not publish the admin password.

## AI usage log

- Commentary receives only the stored delivery fields and is asynchronous; the WebSocket ball event is sent before the AI request resolves.
- Ask the match receives aggregates and recent stored deliveries from PostgreSQL. The model is instructed to use only that JSON; a deterministic fallback handles top scorer, total score and run rate.
- Chat moderation uses a conservative local blocklist plus optional Groq classification. Without a provider key, only the local checks run; this is a demo fallback, not production-grade moderation.

## Known limitations / next steps

1. The in-process WebSocket hub is single-instance. Add Redis Pub/Sub before horizontal scaling.
2. The current simulator is a synthetic demo generator, not a real cricket data provider.
3. Add robust innings/over lifecycle tracking, more complete prediction settlement, and tests against concurrent submissions.
4. Add a proper accessibility audit, PWA service worker and push notifications.
5. Load-test 50 simultaneous WebSocket clients and record measured delivery latency before claiming the 1-second target.
6. Use a dedicated AI moderation provider and queue/retry commentary in production.
