# Architecture

## System diagram

```mermaid
flowchart LR
  Fan[Mobile / Desktop Browser] <-->|HTTPS + JSON| API[Express API]
  Fan <-->|WebSocket /ws| Hub[WebSocket Hub]
  API <--> DB[(PostgreSQL)]
  Sim[Ball Simulator] -->|Insert ball| DB
  Sim -->|Broadcast immediately| Hub
  Sim -. async facts-only prompt .-> LLM[Groq LLM]
  LLM -. commentary .-> DB
  LLM -. moderation / Q&A .-> API
  Hub --> Fan
```

## Data model

- `users`: identity, password hash, server-controlled `fan` or `admin` role.
- `matches`: match metadata; the always-live demo match has ID `demo`.
- `balls`: append-only delivery records with a unique `(match_id, seq)` key.
- `predictions`: one row per `(match_id, user_id, innings, over_number)`, with points and settlement state.
- `chat_messages`: persisted match chat with sender identity and timestamp.

## Reconnect and ordering

The browser stores the last processed sequence number. It reconnects to `/ws?matchId=demo&since=<lastSeq>`. The hub queries all stored balls with `seq > since`, sends them in ascending order, then emits `replay_complete`. The simulator inserts a ball before broadcasting it. A production implementation should serialize replay/live handoff per match (or use a durable event log/Redis stream) to eliminate the narrow race where a new live event can arrive during replay.

## Score calculation

Only `legal=true` deliveries increment the legal-ball count. Overs are displayed as `floor(legalBalls / 6).legalBalls % 6`. Run rate is total runs divided by completed legal overs expressed as a decimal number of overs. This demo stores batter runs and extras in separate columns; the simulator's generated values are synthetic.

## AI boundaries

- Commentary prompt receives one stored delivery only; the broadcast does not await the model.
- Q&A prompt receives database aggregates and recent recorded deliveries. The system instruction forbids unsupported facts. The deterministic fallback refuses questions it cannot answer.
- AI moderation is a pre-persistence gate. A blocked message returns HTTP 422.

## Trade-offs

This deadline-oriented implementation uses one Express process and PostgreSQL. It is straightforward to deploy and inspect, but the WebSocket hub is not horizontally scalable yet. Redis Pub/Sub or Redis Streams should distribute events across instances; a durable stream is preferable when replay guarantees matter. The simulator uses a database sequence query for clarity; production should use a per-match atomic sequence allocator or transaction/locking strategy.
