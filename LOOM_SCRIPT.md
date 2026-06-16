# Loom walkthrough script (≤ 5 min)

A tight script for the demo recording. Have both servers running and a few signals
already in the dashboard (a couple OPEN, a couple resolved) before you hit record.

**Pre-record setup**
- `docker compose up -d` · backend `npm run start:dev` · frontend `npm run dev`
- Open `http://localhost:5173` and the repo in your editor side-by-side.

---

### 1 · Structure & separation of concerns — ~60s
- Show the `backend/src` tree. Call out the layering:
  - `signals.controller.ts` — *thin, HTTP only*.
  - `signals.service.ts` — CRUD + read enrichment, **never mutates status**.
  - `evaluator/evaluate.ts` — **pure** state machine; `signal-evaluator.service.ts` — the `@Cron` worker.
  - `binance/` — symbol validation + batched prices + 3s cache.
- One line: *"DB is the source of truth for status; the worker owns transitions; reads are pure."*

### 2 · Business logic — ~90s
- Open `evaluate.ts`. Walk the decision order: terminal guard → **expiry first** (works even if Binance is down) → price crosses.
- Highlight the two graded decisions:
  - **Gap → stop wins** (conservative, deterministic; can't know intra-tick order).
  - **ROI basis** frozen at trigger level for hits, mark-to-market for expiry.
- Open `test/evaluate.spec.ts`, then run `npm test` → **28 passing**. Mention tests were written before wiring the worker.

### 3 · Live tracking demo — ~90s
- In the UI, create a **BUY** with `targetPrice` just **below** the current BTC price (check it on the dashboard's Current column), stop far below, expiry an hour out.
- It appears `OPEN` with live unrealized ROI and a ticking countdown.
- Within ~5s the worker resolves it; on the next 15s refresh the row flips to **TARGET_HIT**, ROI **freezes** (green), countdown shows `—`.
- One line: *"The worker polls every 5s — faster than the 15s UI — so no cross is missed, and once terminal it never re-evaluates."*

### 4 · Validation demo — ~30s
- Create a **BUY** with `stopLoss` **>** entry → inline error *"Stop loss must be < entry price for BUY"*, no request sent.
- (Optional) Show an unknown symbol like `FAKECOINUSDT` → backend `400` banner.

---

**Closing line:** *"Validation is 400 and never persisted, status is owned by the worker via a guarded update so terminals are immutable, and money is Decimal end to end."*
