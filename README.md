# BidFlow — British Auction RFQ System

Full-stack assignment implementation: **React + Vite frontend, Node.js / Express API, Python auction decision engine, and PostgreSQL database**.

## Run locally

Requires **Node.js 20+**, **Python 3.10+**, and **Docker** (or an already running PostgreSQL 16 instance).

```bash
docker compose up -d postgres
cd backend
cp .env.example .env
npm install
npm run dev
```

In another terminal:

```bash
cd frontend
npm install
npm run dev
```

Open **http://localhost:5173**. Express serves port 4000. Vite proxies `/api` to Express. The API automatically applies `db/schema.sql` on startup. If your Python executable is `python` instead of `python3`, change `PYTHON_BIN` in `backend/.env`.

Alternatively use any existing PostgreSQL instance by setting `DATABASE_URL` in `backend/.env` (ensure database user can run the schema SQL). The sample PostgreSQL password is **development-only**.

## Run tests

```bash
python3 -m unittest discover -s tests -v
cd backend && npm test
cd ../frontend && npm run build
```

## API

| Method | Route | Purpose |
|---|---|---|
| GET | `/api/health` | Service health |
| GET | `/api/rfqs` | List auctions and statuses |
| POST | `/api/rfqs` | Create auction |
| GET | `/api/rfqs/:id` | Retrieve rankings, every bid, events |
| POST | `/api/rfqs/:id/bids` | Submit a bid and evaluate extension |

All timestamps sent to the API must contain an explicit timezone (ISO-8601). Charges are decimal numbers with 0–2 fractional places; monetary storage uses integer cents, avoiding floating-point errors. The API responds with values in cents.

### Create RFQ example

```json
{
  "name":"Road freight Mumbai to Delhi",
  "reference":"RFQ-1001",
  "starts_at":"2027-01-01T09:00:00Z",
  "closes_at":"2027-01-01T10:00:00Z",
  "forced_close_at":"2027-01-01T11:00:00Z",
  "pickup_at":"2027-01-03T09:00:00Z",
  "trigger_window_minutes":10,
  "extension_minutes":5,
  "trigger_type":"L1_CHANGE"
}
```

### Submit quote example

```json
{
  "supplier_name":"Carrier A",
  "freight_charges":"2500.00",
  "origin_charges":"120.50",
  "destination_charges":"100.00",
  "transit_days":3,
  "valid_until":"2027-01-05T00:00:00Z"
}
```

### Auction rules

- Valid statuses: `SCHEDULED`, `ACTIVE`, `CLOSED`, `FORCE_CLOSED`.
- Any accepted bid may trigger an extension based on the selected trigger (`ANY_BID`, `ANY_RANK_CHANGE`, `L1_CHANGE`).
- A trigger only fires from `close-X` inclusive to `close` exclusive. New close is `min(close+Y, forced)`.
- A supplier may rebid only when their total price decreases. Supplier ranking uses each supplier's best total quote, not the sum of all submissions.
- Row-level locking and a database time read after lock acquisition prevent concurrent bid races at close time.
- Bids, extension reasons and RFQs persist across restarts.

## Design documentation

- `docs/HLD.md`: component diagram, extension logic, transaction flow.
- `docs/REQUIREMENTS.md`: mapping to source assignment.
- `db/schema.sql`: database tables, keys, checks and indexes.

## High-level design

BidFlow is a small full-stack British Auction RFQ system. The browser provides the buyer and supplier workflow, the Node.js API owns validation and database transactions, the Python process evaluates auction-extension rules, and PostgreSQL is the source of truth for RFQs, bids and activity history.

### Architecture diagram

```mermaid
flowchart LR
    U[Buyer / Supplier browser\nReact + Vite] -->|HTTP /api\nJSON| A[Express REST API\nNode.js]
    A -->|SQL\ntransactions + row locks| D[(PostgreSQL 16)]
    A -->|JSON stdin/stdout| E[Decision engine\nPython]
    E -->|extension decision\nreason + new close| A
    D -->|RFQ detail, rankings, events| A
    A -->|JSON responses| U
```

### Main responsibilities

| Component | Responsibility | Implemented in |
|---|---|---|
| React/Vite UI | Create RFQs, list auctions, show rankings/history, submit quotes, poll every 5 seconds | `frontend/src/main.jsx`, `frontend/src/styles.css` |
| Express API | HTTP routes, input validation, auction status, supplier improvement rule, error mapping | `backend/server.js`, `backend/validation.js` |
| Auction service | RFQ/bid transactions, best-quote ranking, event persistence, Python integration | `backend/auction.js`, `backend/db.js` |
| Python engine | Deterministic `ANY_BID`, `ANY_RANK_CHANGE` and `L1_CHANGE` extension decisions | `python/engine.py` |
| PostgreSQL | Durable RFQs, immutable bid submissions, immutable event timeline and concurrency control | `db/schema.sql` |
| Docker Compose | Reproducible PostgreSQL 16 development service and schema bootstrap | `docker-compose.yml` |

### Bid submission flow

1. The UI sends `POST /api/rfqs/:id/bids` with supplier, charge, transit and validity data.
2. The API begins a transaction and locks the RFQ row with `SELECT ... FOR UPDATE`.
3. It reads PostgreSQL `clock_timestamp()` after lock acquisition and rejects bids outside the active window.
4. It validates money as integer cents and requires a supplier’s new total to be lower than its previous best total.
5. It inserts the bid, recomputes one best quote per supplier, and sends the before/after rankings to Python.
6. It records the bid event and, when eligible, updates `current_close_at` and records an extension event before committing.

The extension window is inclusive at `current_close_at - X minutes` and exclusive at `current_close_at`. The new close is `min(current_close_at + Y minutes, forced_close_at)`. A bid exactly at the current close or forced close is rejected.

## Database schema design

The schema is normalized around the auction aggregate. `rfqs` is the parent record, `bids` stores every submission rather than overwriting quotes, and `events` provides an auditable timeline. Supplier rankings are calculated from the lowest bid for each `supplier_key`; there is intentionally no separate mutable ranking table.

### Entity relationship diagram

```mermaid
erDiagram
    RFQS ||--o{ BIDS : receives
    RFQS ||--o{ EVENTS : records
    BIDS o|--o{ EVENTS : references

    RFQS {
        uuid id PK
        varchar reference UK
        varchar name
        timestamptz starts_at
        timestamptz initial_close_at
        timestamptz current_close_at
        timestamptz forced_close_at
        timestamptz pickup_at
        integer trigger_window_minutes
        integer extension_minutes
        varchar trigger_type
        timestamptz created_at
    }
    BIDS {
        uuid id PK
        uuid rfq_id FK
        varchar supplier_name
        varchar supplier_key
        bigint freight_cents
        bigint origin_cents
        bigint destination_cents
        bigint total_cents
        integer transit_days
        timestamptz valid_until
        timestamptz created_at
    }
    EVENTS {
        uuid id PK
        uuid rfq_id FK
        uuid bid_id FK
        varchar kind
        text message
        jsonb details_json
        timestamptz created_at
    }
```

### Tables and columns

#### `rfqs`

| Column | Type | Role / rule |
|---|---|---|
| `id` | `UUID` | Primary key, generated by `gen_random_uuid()` |
| `reference` | `VARCHAR(40)` | Required, unique business reference |
| `name` | `VARCHAR(120)` | Required RFQ/auction name |
| `starts_at` | `TIMESTAMPTZ` | Auction start; must be before the initial close |
| `initial_close_at` | `TIMESTAMPTZ` | Original close configured by the buyer |
| `current_close_at` | `TIMESTAMPTZ` | Mutable close extended by qualifying bids |
| `forced_close_at` | `TIMESTAMPTZ` | Absolute deadline; current close cannot exceed it |
| `pickup_at` | `TIMESTAMPTZ` | Service/pickup date; must be after start |
| `trigger_window_minutes` | `INTEGER` | X in the anti-sniping rule; 1–1440 |
| `extension_minutes` | `INTEGER` | Y in the anti-sniping rule; 1–1440 |
| `trigger_type` | `VARCHAR(24)` | `ANY_BID`, `ANY_RANK_CHANGE` or `L1_CHANGE` |
| `created_at` | `TIMESTAMPTZ` | Creation timestamp, default `NOW()` |

#### `bids`

| Column | Type | Role / rule |
|---|---|---|
| `id` | `UUID` | Primary key, generated by `gen_random_uuid()` |
| `rfq_id` | `UUID` | Required foreign key to `rfqs`; cascade delete |
| `supplier_name` | `VARCHAR(100)` | Display name supplied with the quote |
| `supplier_key` | `VARCHAR(100)` | Normalized lower-case key used to group supplier bids |
| `freight_cents` | `BIGINT` | Non-negative freight charge in minor units |
| `origin_cents` | `BIGINT` | Non-negative origin charge in minor units |
| `destination_cents` | `BIGINT` | Non-negative destination charge in minor units |
| `total_cents` | `BIGINT` | Positive sum of the three charge columns |
| `transit_days` | `INTEGER` | 1–365 days |
| `valid_until` | `TIMESTAMPTZ` | Quote validity timestamp, required to be future-dated by API validation |
| `created_at` | `TIMESTAMPTZ` | Submission timestamp; server/database controlled |

#### `events`

| Column | Type | Role / rule |
|---|---|---|
| `id` | `UUID` | Primary key, generated by `gen_random_uuid()` |
| `rfq_id` | `UUID` | Required foreign key to `rfqs`; cascade delete |
| `bid_id` | `UUID` | Optional related bid; set to `NULL` if the bid is deleted |
| `kind` | `VARCHAR(24)` | `CREATED`, `BID` or `EXTENSION` |
| `message` | `TEXT` | Human-readable event reason/details |
| `details_json` | `JSONB` | Structured metadata such as ranking flags and close times |
| `created_at` | `TIMESTAMPTZ` | Event timestamp |

### Keys, indexes and integrity

- `rfqs.reference` is unique; all tables use UUID primary keys.
- `bids.rfq_id` and `events.rfq_id` enforce ownership and cascade with an RFQ.
- `events.bid_id` is nullable so RFQ-created events do not need a bid and bid-linked history remains safe if a bid is removed.
- `idx_bids_rfq_supplier` supports best-quote-per-supplier ranking; `idx_bids_rfq_price` supports price ordering and lowest-bid lookups.
- `idx_events_rfq_time` supports newest-first activity timelines.
- PostgreSQL `TIMESTAMPTZ` stores timezone-aware times, while API validation requires an explicit ISO-8601 timezone.
- Monetary values are stored in cents as `BIGINT`, avoiding floating-point rounding.
- The application uses the RFQ row lock to serialize concurrent bids; the schema checks provide the database-level bounds for dates, amounts, statuses and trigger types.

## Project walkthrough

| Path | Purpose |
|---|---|
| `frontend/src/main.jsx` | React screens, API calls, five-second refresh, RFQ and bid forms |
| `frontend/src/styles.css` | Responsive application layout and component styling |
| `frontend/index.html` | Vite HTML entry point |
| `frontend/vite.config.js` | Port 5173 and `/api` proxy to port 4000 |
| `frontend/package.json` | Frontend dependencies and dev/build scripts |
| `backend/server.js` | Express bootstrap, routes, CORS, error handling and startup |
| `backend/auction.js` | RFQ/bid use cases, ranking, transactions and Python process call |
| `backend/db.js` | PostgreSQL pool, schema initialization and transaction helper |
| `backend/validation.js` | Timestamp, money, integer, text, RFQ, bid and status validation |
| `backend/package.json` | Backend dependencies and test/start scripts |
| `python/engine.py` | Pure auction extension decision engine over JSON stdin/stdout |
| `db/schema.sql` | PostgreSQL extension, tables, constraints and indexes |
| `tests/test_engine.py` | Python engine boundary/window/cap/ranking tests |
| `backend/tests/validation.test.js` | Node validation and status tests |
| `docs/HLD.md` | Expanded HLD and extension semantics |
| `docs/REQUIREMENTS.md` | Requirement-to-implementation traceability |
| `docker-compose.yml` | PostgreSQL 16 container, volume and health check |
| `README.md` | Setup, API contract, HLD, schema design and project map |

The generated `frontend/node_modules/`, `backend/node_modules/` and package lockfiles are dependency/install artifacts rather than application source; they are not part of the runtime design.

## Contribution

- Shobhit

## Scope

This is a functional hiring-assignment prototype, not a hardened production application. Buyer/supplier authentication, RBAC, currencies and websocket push are intentionally out of scope. No service integration is needed to run it locally beyond PostgreSQL, Node and Python.
