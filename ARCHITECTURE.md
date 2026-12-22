# Krikbuzz Live — Architecture & Technical Walkthrough

## System Overview

```
Browser / PWA Client (React 19 + Offline SW)
   │
   ├── HTTPS REST (/api/*) ───────────────┐
   └── WebSocket (/ws?matchId&since) ─────┤
                                          ▼
                         Node.js + Express + ws Hub (server.ts)
                          ├── Auth Layer (HS256 JWT + Firebase Admin)
                          ├── Rate Limiter (5 msg / 10s sliding window)
                          ├── Match Service & Simulator (3s demo loop)
                          ├── AI Service (@google/genai · gemini-helium)
                          └── Zero-Loss WS Hub (replay buffer + seq dedupe)
                                          │
                                          ▼
                       Cloud SQL for PostgreSQL (Drizzle ORM)
                        users · matches · innings · balls
                        predictions · prediction_scores
                        chat_messages · ai_commentary
```

## Database Integrity

- **`balls (match_id, seq)` UNIQUE**: Every delivery acquires a PostgreSQL row lock (`SELECT ... FOR UPDATE`) on `matches`, increments `current_seq` atomically, and inserts inside the same transaction.
- **`predictions (match_id, user_id, innings, over)` UNIQUE**: Prevents duplicate submissions at the database layer.
- **`prediction_scores (prediction_id)` UNIQUE**: Guarantees points cannot be awarded twice even under concurrent triggers.
- **Deterministic Scoreboard**: `computeInningsStats()` aggregates directly from structured ball rows; wides and no-balls do not increment legal-ball counts.

---

## Compulsory Walkthrough Answers

### Q1: How does a reconnecting fan receive every missed ball without duplicates or gaps?

1. The client persists `lastSeq` per match (e.g. `localStorage['krikbuzz_last_seq_demo']`) and opens `/ws?matchId=demo&since=<lastSeq>` on reconnect.
2. **Race-condition safety (`src/server/wsHub.ts`)**: Immediately upon upgrade—**before** querying PostgreSQL—the server adds the client to the match room in `phase = 'replaying'` with an empty `liveBuffer` array and `sentSeqs` set.
3. The server queries PostgreSQL for all rows matching `match_id = $1 AND seq > $2 ORDER BY seq ASC` and sends them in order while recording each `seq` in `sentSeqs`.
4. Any live deliveries that arrive during the database query are appended to `liveBuffer` instead of sent early.
5. After replay finishes, the server sorts `liveBuffer` by `seq`, skips any `seq` already present in `sentSeqs`, flushes the remaining frames, and atomically flips `phase = 'live'`.
6. The client also maintains a `Set<number>` (`seenSeqsRef`) for idempotent deduplication, ensuring zero gaps and zero duplicates even across flaky mobile networks.

### Q2: How do you stop AI from inventing statistics?

1. **Deterministic server aggregation**: `buildGroundedSnapshot()` computes every exact statistic (total runs, wickets, overs, legal balls, CRR, RRR, top scorer, strike rates, bowler economies, extras, current partnership, previous over total, and over-by-over summaries) directly from PostgreSQL `balls` rows inside TypeScript—never asking the LLM to count or do arithmetic.
2. **Minimal structured context**: Only that verified JSON snapshot is sent to `gemini-helium` alongside a strict `system_instruction` forbidding outside knowledge, estimates, or extrapolated stats.
3. **Explicit JSON refusal path**: `response_format` enforces `{ answer: string, refused: boolean }`. When the required metric is absent from `matchSnapshot`, the model sets `refused: true` and returns `"The available match data cannot answer this question."`.
4. **Async decoupling**: Ball commentary executes fire-and-forget *after* `wsHub.broadcastBall()`, so LLM latency or outages never delay or halt the live scoreboard.

### Q3: What breaks first at 100,000 concurrent fans?

Honest bottlenecks in the current single-node implementation:
1. **Single-node WebSocket memory & file descriptors**: 100k open TCP/TLS sockets exceed default OS `ulimit` and saturate a single Node.js event loop's memory and JSON broadcast CPU.
2. **Database connection exhaustion**: `pg.Pool` is capped at `max: 12`. Heavy concurrent reconnect replays (`GET/WS since=0`) would exhaust connections.
3. **LLM API rate limits**: Unthrottled concurrent `Ask the Match` calls or per-ball commentary across many simultaneous matches would trigger provider `429` limits.
4. **In-memory rate limiting**: `chatTimestamps` Map lives in one process and wouldn't share limits across multiple replicas.

**Scaling architecture**:
- Put multiple stateless WebSocket gateway nodes behind an L7 load balancer with OS fd tuning (`nofile`).
- Add **Redis Pub/Sub** (or Kafka/NATS) so the match writer publishes each committed ball once and all WS nodes fan out to local sockets.
- Move chat rate-limit counters to Redis (`INCR` / sorted set sliding window).
- Cache replay windows (e.g. latest 200 balls per match) in Redis/in-memory ring buffers and route deep history queries to **PostgreSQL read replicas**.
- Deduplicate and queue AI commentary via a background worker pool with per-question response caching for Ask the Match.
