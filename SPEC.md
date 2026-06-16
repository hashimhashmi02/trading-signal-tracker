# SPEC — Trading Signal Tracking Application
> Build spec for the KillShill full-stack engineering assignment.
> Intended as the single source of truth for Claude Code. Implement phase by phase, do not skip the decisions log.
---
## 0. Stack (locked)
| Layer | Choice | Why |
|---|---|---|
| Backend | **NestJS** (TypeScript) | Rubric literally asks for controllers / services / models + separation of concerns. Nest is that vocabulary natively. |
| ORM / DB | **Prisma + PostgreSQL** | Typed schema, easy migrations, reads as production-grade for the "scalability" criterion. |
| Scheduler | `@nestjs/schedule` | Background price poller. |
| Validation | `class-validator` + custom DTO validator | Direction-aware rules → proper HTTP 400. |
| HTTP client | `axios` (or global `fetch`) | Binance calls. |
| Frontend | **React + Vite + TypeScript** | Fast, clean. |
| Data fetching | **TanStack Query** | `refetchInterval: 15000` gives the 15s auto-refresh for free. |
| Form | **react-hook-form + zod** | Mirror backend validation client-side. |
| Infra | **docker-compose** (Postgres) | One-command DB. App runs locally. |
**Binance host:** use `https://data-api.binance.vision` for all market-data calls (public, no key, avoids geo-blocking that affects `api.binance.com`).
---
## 1. What this app does (1-paragraph architecture summary — reuse in README)
A user creates a trading signal (pair, direction, entry/stop/target prices, entry & expiry times). The API validates it direction-aware and persists it with status `OPEN`. A **background worker polls Binance every 5s**, batch-fetches the current price for every distinct symbol that has an active signal, and runs each open signal through a **deterministic state machine** that may transition it to `TARGET_HIT`, `STOPLOSS_HIT`, or `EXPIRED`. Transitions are **persistent and terminal** — once resolved, a signal is never re-evaluated. On resolution the worker freezes `realized_roi`. The frontend dashboard auto-refreshes every 15s, reading authoritative status from the DB and computing **live unrealized ROI** for still-open signals. The worker polling faster (5s) than the UI (15s) guarantees no price cross is missed between reads — status is never computed lazily on GET.
> This separation — **DB is the source of truth for status, the worker owns transitions, reads are pure** — is the core "beyond CRUD" point the brief is grading. Call it out explicitly in the README and Loom.
---
## 2. Database schema
### Prisma (`prisma/schema.prisma`)

```prisma
generator client {
  provider = "prisma-client-js"
}
datasource db {
  provider = "postgresql"
  url      = env("DATABASE_URL")
}
enum Direction {
  BUY
  SELL
}
enum SignalStatus {
  OPEN
  TARGET_HIT
  STOPLOSS_HIT
  EXPIRED
}
model Signal {
  id           String        @id @default(uuid())
  symbol       String        // e.g. BTCUSDT (store UPPERCASE)
  direction    Direction
  entryPrice   Decimal       @db.Decimal(20, 8)
  stopLoss     Decimal       @db.Decimal(20, 8)
  targetPrice  Decimal       @db.Decimal(20, 8)
  entryTime    DateTime      @db.Timestamptz
  expiryTime   DateTime      @db.Timestamptz
  status       SignalStatus  @default(OPEN)
  realizedRoi  Decimal?      @db.Decimal(10, 4)   // null while OPEN; frozen on resolution
  resolvedAt   DateTime?     @db.Timestamptz       // when it left OPEN
  createdAt    DateTime      @default(now()) @db.Timestamptz
  @@index([status])           // worker queries WHERE status = OPEN
  @@index([symbol, status])   // batch price grouping
  @@map("signals")
}
```

**Notes**
- `Decimal(20,8)` for prices — crypto needs 8dp and large integer part. **Never use float** for money; map Prisma `Decimal` → `decimal.js` in code, never `Number()`.
- `realizedRoi Decimal(10,4)` — percentage, nullable, frozen only on resolution.
- `resolvedAt` is not in the brief's table but cheap, useful, and shows schema thoughtfulness. Keep it.
- Timestamps are `timestamptz` — store/serve UTC, never naive local time.
---
## 3. Domain logic — the state machine (the crown jewel)
This is where the submission is won. Implement as a **pure function** in a `SignalEvaluatorService` so it's unit-testable without DB or network.
### 3.1 Transition rules
A signal is only ever evaluated while `status === OPEN`. Terminal states (`TARGET_HIT`, `STOPLOSS_HIT`, `EXPIRED`) are immutable.
Given an OPEN signal and a `currentPrice` at evaluation time `now`:

```
function evaluate(signal, currentPrice, now) -> Transition | null
  // 1. Expiry is checked FIRST and is independent of price availability.
  //    (If we can't get a price but it's past expiry, it must still expire.)
  if now >= signal.expiryTime:
      return { status: EXPIRED, roiBasis: currentPrice ?? lastKnownPrice ?? entryPrice }
      // EXPIRED roi is computed at the price at expiry (current). If price unknown, see §3.4.
  // 2. Price-based transitions (only if we have a fresh price)
  if currentPrice is null: return null   // skip this tick, try next poll
  if signal.direction == BUY:
      hitStop   = currentPrice <= signal.stopLoss
      hitTarget = currentPrice >= signal.targetPrice
  else: // SELL
      hitStop   = currentPrice >= signal.stopLoss
      hitTarget = currentPrice <= signal.targetPrice
  // 3. Both crossed in one tick (gap) -> deterministic worst-case: stop fills first.
  if hitStop:   return { status: STOPLOSS_HIT, roiBasis: signal.stopLoss }
  if hitTarget: return { status: TARGET_HIT,   roiBasis: signal.targetPrice }
  return null  // still open
```

### 3.2 realized_roi basis (decide once, document)
| Resolution | Price used to freeze `realized_roi` | Rationale |
|---|---|---|
| `TARGET_HIT` | `target_price` | Deterministic — the level that triggered it. Not the noisy current tick. |
| `STOPLOSS_HIT` | `stop_loss` | Same. |
| `EXPIRED` | current price at expiry | No trigger level; mark-to-market at expiry. |
ROI formula (see §6) is applied to the `roiBasis`, result rounded to 2dp for display but stored at 4dp.
### 3.3 Why stop-before-target on a gap
When a single poll tick shows price beyond *both* stop and target (a gap, or a coarse poll interval), we can't know intra-tick ordering. Convention: assume the **adverse** outcome (stop-loss) filled first. Defensible, conservative, deterministic. Document this sentence in the README.
### 3.4 Expiry with no price
If a signal is past `expiryTime` and we have no current price (Binance down / unknown symbol), still mark `EXPIRED`. For `realized_roi`, fall back to last known price → else `entryPrice` (ROI = 0). Expiry must never be blocked on network.
---
## 4. Validation rules (→ HTTP 400)
Implement as a custom class-validator constraint on the create DTO so all failures return `400` with a clear message. **Never persist an invalid signal.**
### 4.1 Direction-aware price rules

```
BUY:   stopLoss < entryPrice  AND  targetPrice > entryPrice
SELL:  stopLoss > entryPrice  AND  targetPrice < entryPrice
```

### 4.2 Time rules
- `expiryTime > entryTime` (strict).
- `entryTime` accepted in range **[now − 24h, now + (small future tolerance, e.g. 7d)]**.
  - Rejecting older than 24h and far-future keeps it sane.
  - **This resolves the brief's tension:** the schema says "entry can't be in the past (optional)" but the eval *rewards* historical entry up to 24h. We accept −24h..now(+tolerance). Document that live tracking only begins at creation time — we cannot retroactively detect hits that occurred before the signal existed.
### 4.3 Symbol validation
- On create, verify the symbol exists & is TRADING on Binance (`GET /api/v3/exchangeInfo?symbol=SYMBOL`, or a cached symbol set). Unknown/inactive → `400`. Prevents persisting un-trackable signals.
- Normalize symbol to uppercase before validation & storage.
### 4.4 Field/type rules
- All price fields: positive decimals, `> 0`.
- `direction ∈ {BUY, SELL}`.
- Missing/malformed field → `400` with field-level message.
**Error response shape (consistent across API):**

```json
{ "statusCode": 400, "message": ["stopLoss must be < entryPrice for BUY"], "error": "Bad Request" }
```

(Nest's default ValidationPipe shape — keep it; don't reinvent.)
---
## 5. Binance integration (`BinanceService`)
Responsibilities, all against `https://data-api.binance.vision`:
1. **`validateSymbol(symbol): Promise<boolean>`** — backed by an in-memory Set of TRADING symbols, refreshed on startup + every ~12h from `/api/v3/exchangeInfo`.
2. **`getPrices(symbols: string[]): Promise<Map<string, Decimal>>`** — batch. Use `/api/v3/ticker/price` (returns all symbols when called with no param) and filter, OR pass `symbols=["BTCUSDT","ETHUSDT"]`. One HTTP call per poll, not one-per-signal.
3. **Short-TTL cache (~3s)** so the dashboard's enrichment reads (§7) don't hammer Binance and reuse the worker's last fetch.
4. Timeouts + try/catch → on failure log and return empty/stale; never throw into the scheduler loop.
---
## 6. ROI calculation
Use `decimal.js`, round display to 2dp.

```
BUY ROI %  = (price - entryPrice) / entryPrice * 100
SELL ROI % = (entryPrice - price) / entryPrice * 100
```

- **Unrealized ROI (OPEN signals):** `price = currentPrice`, computed on read, not stored.
- **Realized ROI:** `price = roiBasis` from §3.2, stored in `realized_roi` on resolution.
- Display: 2 decimal places, signed (e.g. `+3.42%`, `-1.10%`).
---
## 7. Background worker (`SignalEvaluatorService` + `@Cron`)

```
@Cron('*/5 * * * * *')   // every 5 seconds (faster than 15s UI)
async tick():
  open = db.signal.findMany({ where: { status: OPEN } })
  if open empty: return
  symbols = distinct(open.map(s => s.symbol))
  prices  = await binance.getPrices(symbols)   // 1 batched call, cached
  now = new Date()
  for s in open:
     t = evaluate(s, prices.get(s.symbol) ?? null, now)
     if t != null:
        roi = computeRoi(s.direction, s.entryPrice, t.roiBasis)
        // guarded update: only transition if STILL open (avoid double-resolve race)
        db.signal.updateMany({
           where: { id: s.id, status: OPEN },
           data:  { status: t.status, realizedRoi: roi.to4dp(), resolvedAt: now }
        })
```

- **Concurrency guard:** the `where: { status: OPEN }` on update makes the transition idempotent if two ticks overlap. Optionally a simple in-memory `isRunning` flag to skip overlapping ticks.
- Worker writes status; **GET endpoints never mutate status.**
---
## 8. API contract
Base path `/api`. JSON in/out. All times ISO-8601 UTC.
| Method | Path | Body | Success | Notes |
|---|---|---|---|---|
| POST | `/signals` | CreateSignalDto | `201` + signal | Validates (§4), checks symbol, persists OPEN. |
| GET | `/signals` | — | `200` + enriched list | Each item enriched with `currentPrice` + `unrealizedRoi` (OPEN only). |
| GET | `/signals/:id` | — | `200` + enriched signal | `404` if not found. |
| DELETE | `/signals/:id` | — | `204` | `404` if not found. |
| GET | `/signals/:id/status` | — | `200` + live status block | Recommended: `{ status, currentPrice, unrealizedRoi \| realizedRoi, timeRemainingMs }`. **Read-only — does not trigger evaluation.** |
### CreateSignalDto

```ts
{
  symbol: string;        // -> uppercased
  direction: 'BUY' | 'SELL';
  entryPrice: string;    // decimal as string to avoid float loss
  stopLoss: string;
  targetPrice: string;
  entryTime: string;     // ISO-8601
  expiryTime: string;    // ISO-8601
}
```

### Enriched signal response

```ts
{
  id, symbol, direction, entryPrice, stopLoss, targetPrice,
  entryTime, expiryTime, createdAt,
  status,                       // authoritative, from DB
  realizedRoi: string | null,   // set once terminal
  currentPrice: string | null,  // live, from cache, null if unavailable
  unrealizedRoi: string | null, // computed live while OPEN, null once terminal
  timeRemainingMs: number       // max(0, expiryTime - now); 0 if expired/terminal
}
```

**Status codes to get right (graded):** `201` create, `200` reads, `204` delete, `400` validation, `404` missing id, `502/503`-tolerant degradation if Binance is down (still serve DB data with `currentPrice: null`).
---
## 9. Frontend spec
### 9.1 Signal Creation Form
- Fields: pair, direction (BUY/SELL toggle), entry price, stop loss, target price, entry datetime, expiry datetime.
- **zod schema mirrors §4** — direction-aware refinement (`stopLoss < entry` etc.), `expiry > entry`, positive prices. Show inline field errors.
- On submit failure from API (e.g. bad symbol), surface the `message` array as a clear error banner.
- Default entryTime = now; default expiryTime = now + 24h.
### 9.2 Dashboard
- TanStack Query `useQuery({ queryKey: ['signals'], queryFn, refetchInterval: 15000 })`.
- Table columns: **Symbol, Direction, Entry, Target, Stop Loss, Current Price (live), Status, ROI %, Time Remaining**.
- ROI cell: show `unrealizedRoi` while OPEN, `realizedRoi` once terminal; 2dp, color green/red by sign.
- Status cell: colored badge per state.
- **Time Remaining:** client-side countdown ticking every 1s off `expiryTime` (don't wait for the 15s refetch to count down). Show `EXPIRED`/`—` for terminal rows.
- Delete button per row → DELETE → invalidate query.
- Empty state + loading state.
---
## 10. Folder structure

```
trading-signal-tracker/
├─ docker-compose.yml            # postgres
├─ README.md
├─ SPEC.md
├─ backend/
│  ├─ prisma/schema.prisma
│  ├─ prisma/migrations/
│  ├─ src/
│  │  ├─ main.ts
│  │  ├─ app.module.ts
│  │  ├─ prisma/                 # PrismaModule + PrismaService
│  │  ├─ binance/
│  │  │  ├─ binance.module.ts
│  │  │  └─ binance.service.ts   # validateSymbol, getPrices, cache
│  │  ├─ signals/
│  │  │  ├─ signals.module.ts
│  │  │  ├─ signals.controller.ts   # thin: HTTP only
│  │  │  ├─ signals.service.ts      # CRUD + enrichment
│  │  │  ├─ dto/create-signal.dto.ts
│  │  │  ├─ validators/direction-rules.validator.ts
│  │  │  └─ evaluator/
│  │  │     ├─ signal-evaluator.service.ts  # @Cron worker
│  │  │     └─ evaluate.ts                    # PURE function (unit tested)
│  │  └─ common/                 # roi util (decimal), filters
│  └─ test/
│     └─ evaluate.spec.ts        # state-machine unit tests (no DB/network)
└─ frontend/
   ├─ src/
   │  ├─ main.tsx, App.tsx
   │  ├─ api/client.ts
   │  ├─ components/SignalForm.tsx
   │  ├─ components/SignalDashboard.tsx
   │  ├─ components/StatusBadge.tsx
   │  ├─ hooks/useCountdown.ts
   │  └─ schema/signal.schema.ts   # zod, mirrors backend
   └─ index.html, vite.config.ts
```

Keep controllers thin (HTTP only), services for logic, `evaluate.ts` pure. No single-file logic — the rubric flags it explicitly ("no vibe code").
---
## 11. Build phases (execute in order)
1. **Scaffold + DB** — Nest app, Prisma, `docker-compose up` Postgres, run migration, PrismaService wired. Verify `npx prisma migrate dev` succeeds.
2. **CRUD + validation** — DTO, direction-aware validator, controller, service. POST/GET/GET:id/DELETE returning correct status codes. Manual curl test the 400 cases.
3. **Binance service** — symbol validation on create, batched `getPrices`, 3s cache. Wire symbol check into POST.
4. **Evaluator** — pure `evaluate.ts` + unit tests covering: BUY hit target, BUY hit stop, SELL hit target, SELL hit stop, gap (both) → stop wins, expiry, expiry-with-no-price, terminal-never-re-evaluated. Then `@Cron` worker + guarded update.
5. **Enrichment** — GET list/single attach `currentPrice` + `unrealizedRoi` + `timeRemainingMs`.
6. **Frontend** — form (zod) → dashboard (TanStack Query 15s, countdown 1s, delete).
7. **Docs + Loom** — README + record walkthrough.
> Write the §4 unit tests in phase 4 before the cron wiring. Those tests are the cheapest way to prove "correct status transitions" to a reviewer who skims the repo.
---
## 12. Decisions log (put a condensed version in README)
1. **Status is computed by a 5s background worker, not lazily on read.** Polling faster than the 15s UI refresh guarantees no missed cross; DB is the single source of truth.
2. **realized_roi frozen at trigger level** (target/stop) for hits, **at current price** for expiry.
3. **Gap (both levels crossed in one tick): stop-loss assumed first** (conservative, deterministic).
4. **Terminal states are immutable** — guarded `updateMany ... where status=OPEN`; expired signals never change.
5. **Entry time accepted from −24h to now(+tolerance);** live tracking begins at creation — pre-creation hits cannot be detected retroactively.
6. **Symbol validated against Binance on create** → 400 on unknown, so no un-trackable signals persist.
7. **Decimals everywhere** (`decimal.js` / `Decimal(20,8)`) — no floats for money.
8. **`data-api.binance.vision`** used to avoid geo-blocking and the need for an API key.
---
## 13. README checklist (required deliverable)
- [ ] Setup: `docker-compose up -d` (Postgres), backend `.env` (`DATABASE_URL`), `npx prisma migrate dev`, `npm run start:dev`; frontend `npm run dev`.
- [ ] Database setup: migration command + schema overview.
- [ ] API documentation: the §8 table with request/response examples (one curl per endpoint, including a 400 example).
- [ ] 1-page architecture: reuse §1 + the data-flow (form → API → DB; worker → Binance → DB; dashboard → API). A small diagram (ASCII or image) helps.
- [ ] Decisions log (§12 condensed).
## 14. Loom checklist (max 5 min)
1. Folder structure & separation of concerns (controllers/services/pure evaluator) — 60s.
2. Business logic: open the `evaluate.ts` + tests, explain the state machine and the gap/expiry decisions — 90s.
3. Live tracking demo: create a BUY signal with a target just above current price, watch the dashboard flip to TARGET_HIT and ROI freeze — 90s.
4. Validation demo: submit an invalid BUY (stop > entry) → 400 in UI — 30s.
---
## 15. Env & commands

```
# backend/.env
DATABASE_URL="postgresql://postgres:postgres@localhost:5432/signals?schema=public"
BINANCE_BASE_URL="https://data-api.binance.vision"
PORT=3000
# frontend/.env
VITE_API_BASE="http://localhost:3000/api"
```


```bash
docker-compose up -d
cd backend && npm i && npx prisma migrate dev --name init && npm run start:dev
cd frontend && npm i && npm run dev
cd backend && npm test    # state-machine unit tests
```

---
### Acceptance (definition of done)
- All 5 endpoints behave per §8 with correct status codes.
- Invalid signals (direction rules, time rules, bad symbol) → 400, never persisted.
- A signal whose price crosses target/stop transitions within ~5s and freezes ROI; expired signals never change after.
- Dashboard auto-refreshes 15s, shows live price + live ROI for OPEN rows and a 1s countdown.
- State-machine unit tests pass and cover the §11.4 cases.
- README + Loom delivered.
