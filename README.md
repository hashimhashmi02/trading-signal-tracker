# Trading Signal Tracker

A full-stack app for creating crypto trading signals and tracking them to resolution against **live Binance prices**.

A user creates a signal (pair, direction, entry/stop/target prices, entry & expiry times). The API validates it **direction-aware** and persists it with status `OPEN`. A **background worker polls Binance every 5s**, batch-fetches the current price for every distinct symbol with an active signal, and runs each open signal through a **deterministic state machine** that may transition it to `TARGET_HIT`, `STOPLOSS_HIT`, or `EXPIRED`. Transitions are **persistent and terminal** — once resolved, a signal is never re-evaluated, and `realizedRoi` is frozen. The dashboard auto-refreshes every 15s, reading authoritative status from the DB and computing **live unrealized ROI** for still-open signals.

> The core design point (beyond CRUD): **the DB is the single source of truth for status, the worker owns transitions, and reads are pure.** The worker polling faster (5s) than the UI (15s) guarantees no price cross is missed between reads — status is never computed lazily on a GET.

---

## Architecture & data flow

```
                         ┌──────────────────────────────┐
   create / list / delete │           Frontend           │
        ┌────────────────►│   React + Vite + TS          │
        │                 │   TanStack Query (15s refetch)│
        │                 │   1s countdown · zod form     │
        │                 └──────────────┬───────────────┘
        │                                │ HTTP /api
        ▼                                ▼
┌───────────────────────────────────────────────────────┐
│                     NestJS backend                      │
│                                                         │
│  SignalsController (thin HTTP)                          │
│        │                                                │
│        ▼                                                │
│  SignalsService ──── enrich reads (currentPrice,        │
│   (CRUD, pure reads)  unrealizedRoi, timeRemainingMs)   │
│        │                         ▲                      │
│        │ validate symbol         │ getPrices (3s cache) │
│        ▼                         │                      │
│  ┌──────────────┐      ┌─────────┴──────────┐           │
│  │ Prisma / PG  │◄─────│ SignalEvaluator     │           │
│  │ (source of   │ write│  @Cron every 5s     │           │
│  │  truth)      │ status│  evaluate.ts (pure)│           │
│  └──────────────┘      └─────────┬──────────┘           │
└────────────────────────────────── │ ────────────────────┘
                                     ▼
                        ┌────────────────────────┐
                        │ data-api.binance.vision │
                        │ exchangeInfo · ticker   │
                        └────────────────────────┘
```

- **Form → API → DB:** validated create, persisted `OPEN`.
- **Worker → Binance → DB:** every 5s, the worker evaluates open signals and writes terminal transitions.
- **Dashboard → API:** every 15s, reads authoritative status + live enrichment. Reads never mutate status.

---

## Tech stack

| Layer | Choice |
|---|---|
| Backend | NestJS (TypeScript) |
| ORM / DB | Prisma + PostgreSQL |
| Scheduler | `@nestjs/schedule` (`@Cron` worker) |
| Validation | `class-validator` (direction-aware custom constraints) |
| HTTP client | `axios` |
| Money | `decimal.js` / Prisma `Decimal(20,8)` — **no floats** |
| Frontend | React + Vite + TypeScript |
| Data fetching | TanStack Query (`refetchInterval: 15000`) |
| Form | react-hook-form + zod (mirrors backend rules) |
| Infra | docker-compose (Postgres) |

Binance host: **`https://data-api.binance.vision`** for all market-data calls (public, no key, avoids the geo-blocking that affects `api.binance.com`).

---

## Project structure

```
killshill-ai/
├─ docker-compose.yml            # Postgres 16
├─ README.md · SPEC.md
├─ backend/
│  ├─ prisma/schema.prisma · prisma/migrations/
│  └─ src/
│     ├─ main.ts · app.module.ts
│     ├─ prisma/                 # PrismaModule + PrismaService
│     ├─ binance/                # validateSymbol, batched getPrices, 3s cache
│     ├─ common/roi.util.ts      # decimal.js ROI
│     └─ signals/
│        ├─ signals.controller.ts   # thin: HTTP only
│        ├─ signals.service.ts      # CRUD + read enrichment
│        ├─ dto/ · validators/
│        └─ evaluator/
│           ├─ evaluate.ts                  # PURE state machine (unit tested)
│           └─ signal-evaluator.service.ts  # @Cron worker (guarded updates)
│  └─ test/                      # evaluate.spec.ts · roi.spec.ts
└─ frontend/
   └─ src/
      ├─ main.tsx · App.tsx · format.ts
      ├─ api/client.ts · schema/signal.schema.ts
      ├─ hooks/useCountdown.ts
      └─ components/ (SignalForm · SignalDashboard · StatusBadge)
```

---

## Setup

Prerequisites: Node 20+, Docker (for Postgres).

### 1. Database (Postgres via Docker)

```bash
docker compose up -d        # or: docker-compose up -d
```

Brings up Postgres 16 on `localhost:5432` (db `signals`, user/pass `postgres`/`postgres`) with a healthcheck and a persistent volume.

### 2. Backend

```bash
cd backend
npm install
npx prisma migrate dev --name init   # apply schema (idempotent if already applied)
npm run start:dev                    # http://localhost:3000/api
```

`backend/.env` (already provided; copy from `.env.example`):

```
DATABASE_URL="postgresql://postgres:postgres@localhost:5432/signals?schema=public"
BINANCE_BASE_URL="https://data-api.binance.vision"
PORT=3000
```

### 3. Frontend

```bash
cd frontend
npm install
npm run dev                          # http://localhost:5173
```

`frontend/.env`:

```
VITE_API_BASE="http://localhost:3000/api"
```

### 4. Tests (state machine)

```bash
cd backend
npm test                             # 28 passing — evaluate.spec.ts + roi.spec.ts
```

---

## Database

Schema overview (`backend/prisma/schema.prisma`, table `signals`):

| Column | Type | Notes |
|---|---|---|
| `id` | uuid (PK) | |
| `symbol` | text | stored UPPERCASE (e.g. `BTCUSDT`) |
| `direction` | enum `BUY` \| `SELL` | |
| `entryPrice` / `stopLoss` / `targetPrice` | `Decimal(20,8)` | crypto precision; never float |
| `entryTime` / `expiryTime` | `timestamptz` | UTC |
| `status` | enum `OPEN`/`TARGET_HIT`/`STOPLOSS_HIT`/`EXPIRED` | default `OPEN`, worker-owned |
| `realizedRoi` | `Decimal(10,4)?` | null while OPEN; frozen on resolution |
| `resolvedAt` | `timestamptz?` | set when it leaves OPEN |
| `createdAt` | `timestamptz` | |

Indexes: `@@index([status])` (worker query) and `@@index([symbol, status])` (batch price grouping).

Migration command: `npx prisma migrate dev` (creates/applies `prisma/migrations/*`).

---

## API

Base path `/api`. JSON in/out, all times ISO-8601 UTC.

| Method | Path | Success | Notes |
|---|---|---|---|
| POST | `/signals` | `201` | validates (§4) + checks symbol on Binance, persists `OPEN` |
| GET | `/signals` | `200` | enriched list (`currentPrice`, `unrealizedRoi`, `timeRemainingMs`) |
| GET | `/signals/:id` | `200` / `404` | enriched single |
| DELETE | `/signals/:id` | `204` / `404` | |
| GET | `/signals/:id/status` | `200` / `404` | live status block — **read-only, no evaluation** |

If Binance is unavailable, reads still serve DB data with `currentPrice: null` (graceful degradation).

### Examples

**Create (201):**

```bash
curl -X POST http://localhost:3000/api/signals -H "Content-Type: application/json" -d '{
  "symbol": "btcusdt",
  "direction": "BUY",
  "entryPrice": "60000",
  "stopLoss": "59000",
  "targetPrice": "61000",
  "entryTime": "2026-06-16T12:00:00Z",
  "expiryTime": "2026-06-16T13:00:00Z"
}'
```
```json
{
  "id": "b307ac3d-…", "symbol": "BTCUSDT", "direction": "BUY",
  "entryPrice": "60000", "stopLoss": "59000", "targetPrice": "61000",
  "entryTime": "2026-06-16T12:00:00.000Z", "expiryTime": "2026-06-16T13:00:00.000Z",
  "status": "OPEN", "realizedRoi": null, "resolvedAt": null,
  "currentPrice": "66074", "unrealizedRoi": "10.1233", "timeRemainingMs": 3599000
}
```

**List (200):** `curl http://localhost:3000/api/signals`

**Single (200):** `curl http://localhost:3000/api/signals/<id>`

**Status (200, read-only):** `curl http://localhost:3000/api/signals/<id>/status`
```json
{ "id": "…", "status": "TARGET_HIT", "currentPrice": "66074",
  "unrealizedRoi": null, "realizedRoi": "5.1836", "timeRemainingMs": 0 }
```

**Delete (204):** `curl -X DELETE http://localhost:3000/api/signals/<id>`

**Validation error (400) — invalid BUY (`stopLoss > entryPrice`):**

```bash
curl -X POST http://localhost:3000/api/signals -H "Content-Type: application/json" -d '{
  "symbol":"BTCUSDT","direction":"BUY","entryPrice":"60000","stopLoss":"61000",
  "targetPrice":"62000","entryTime":"2026-06-16T12:00:00Z","expiryTime":"2026-06-16T13:00:00Z"}'
```
```json
{ "statusCode": 400, "message": ["stopLoss must be < entryPrice for BUY"], "error": "Bad Request" }
```

Unknown symbol → `400 ["symbol FAKECOINUSDT is not a tradable Binance symbol"]`. Invalid signals are **never persisted**.

---

## The state machine (`backend/src/signals/evaluator/evaluate.ts`)

A **pure function** `evaluate(signal, currentPrice, now, lastKnownPrice?) -> Transition | null` — no DB, network, or clock — so it's fully unit-tested. Decision order:

1. **Terminal guard.** Already-terminal signals are never re-evaluated.
2. **Expiry first**, independent of price availability. If past `expiryTime`, the signal `EXPIRED`s even if Binance is down.
3. **Price crosses** (only with a fresh price). BUY hits stop at `price ≤ stopLoss`, target at `price ≥ targetPrice`; SELL is mirrored.

### Decisions (condensed log)

1. **Status is computed by the 5s worker, not lazily on read.** Polling faster than the 15s UI refresh guarantees no missed cross; the DB is the single source of truth.
2. **`realizedRoi` is frozen at the trigger level** — `targetPrice` for `TARGET_HIT`, `stopLoss` for `STOPLOSS_HIT` (deterministic, not the noisy current tick) — and **at the current price** for `EXPIRED` (mark-to-market; no trigger level).
3. **Gap (both levels crossed in one tick): stop-loss is assumed to fill first.** We can't know intra-tick ordering, so we assume the adverse outcome — conservative, deterministic.
4. **Terminal states are immutable** — persisted via a guarded `updateMany WHERE status = OPEN`, so transitions are idempotent under overlapping ticks and a resolved signal never changes.
5. **Entry time is accepted from −24h to now (+7d tolerance).** Live tracking begins at creation — pre-creation hits cannot be detected retroactively.
6. **Symbol is validated against Binance on create** → `400` on unknown/inactive, so no un-trackable signals are persisted.
7. **Decimals everywhere** (`decimal.js` / `Decimal(20,8)`) — no floats for prices or ROI.
8. **`data-api.binance.vision`** is used to avoid geo-blocking and the need for an API key.

ROI (`decimal.js`): `BUY = (price − entry)/entry × 100`, `SELL = (entry − price)/entry × 100`. Stored at 4dp, displayed signed at 2dp.

---

## Tests

`backend/test/` — 28 passing, covering every case in SPEC §11.4:

- BUY/SELL hit target, BUY/SELL hit stop, still-open
- gap (both crossed) → stop wins (BUY + SELL)
- expiry (incl. expiry beats a price cross; inclusive `now == expiry`)
- expiry-with-no-price → basis falls back to last-known → else entryPrice
- terminal-never-re-evaluated (all 3 terminal states × price cross & past expiry)
- ROI: BUY/SELL profit & loss, precision (no float drift), rounding helpers

```bash
cd backend && npm test
```
