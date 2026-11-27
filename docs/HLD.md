# High-level design — British Auction RFQ

## Component architecture

```mermaid
flowchart TD
    UI[React + Vite buyer/supplier UI] -->|HTTPS /api| API[Node.js + Express REST API]
    API -->|transaction + SELECT FOR UPDATE| PG[(PostgreSQL 16)]
    API -->|JSON over stdin/stdout| PY[Python auction decision engine]
    PY -->|extension decision + reason| API
    API -->|persist bid, events and close time atomically| PG
```

## Responsibilities

- **React:** RFQ creation, listing, details, quote forms, ranking and activity feed. Polling every five seconds gives near-live information.
- **Node.js:** Validate all inputs; enforce auction status, supplier improvement requirements and server-side timing; execute the database transaction; expose REST API.
- **Python:** Pure deterministic decision algorithm for three extension triggers and a hard cap at forced close. JSON process boundary keeps logic testable without database dependencies.
- **PostgreSQL:** Persistent RFQs, immutable bid history and immutable event history; row-level concurrency lock on the auction row prevents simultaneous bids from racing the deadline.

## Data flow: place bid

1. `POST /api/rfqs/:id/bids` is received by Express.
2. Start PostgreSQL transaction and lock auction: `SELECT ... FOR UPDATE`.
3. Read authoritative database wall clock **after lock acquisition**; reject bid when not active.
4. Validate charge amounts, quote validity and positive improvement over same supplier's previous best.
5. Insert bid, recompute best quote per supplier and sorted rankings.
6. Call Python engine with before/after rankings, configured trigger, window, duration and deadlines.
7. Write a bid event, optionally update current close and write an extension event; all inside same transaction.
8. Commit and return updated auction snapshot.

## Extension semantics

At bid time `t`, let `C` be current close, `F` forced close, `X` trigger window and `Y` extension duration. A qualifying bid triggers an extension iff `C-X <= t < C`. Its new close is `min(C+Y,F)`. Qualifying bid is defined as: `ANY_BID` any accepted bid; `ANY_RANK_CHANGE` any changed order of supplier best quotes; `L1_CHANGE` different supplier key in rank 1. A first eligible supplier is treated as a rank/L1 change. Ties are sorted first by their earliest best-quote submission time, then ID. No extension happens if the calculated deadline is unchanged.

The application implements **one extension per qualifying accepted bid**, including when bids occur after an earlier extension. A bid arriving exactly at the close or forced close is rejected. It is deliberately a lightweight demonstration: there is no login, roles, supplier verification, websocket transport or time-travel override.
