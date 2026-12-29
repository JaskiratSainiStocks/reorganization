# NQ Quant Engine

Full-stack real-time options, Greeks, GEX/DEX, volatility, and orderflow analytics terminal built with **React + Vite + TypeScript + Express**.

- **Zero-cost default stack:** Cboe delayed chains (`QQQ` / `NDX`), US Treasury yields, live WebSocket/SSE orderflow, and historical parquet archives — works out of the box with no paid keys.
- **Optional upgrades:** Free Alpaca Basic API key (5m intraday options history back to Feb 2024), optional `GEMINI_API_KEY` (AI strategy & trade review), optional NinjaTrader 8 bridge (`/ninjatrader/NQBridge.cs`), and Firebase Cloud Sync.

---

## Run Locally (Zero Rate Limits)

### Prerequisites
- [Node.js 20+](https://nodejs.org/)
- [Git](https://git-scm.com/)

### 1. First-Time Setup
```bash
git clone <YOUR_REPO_URL>
cd <YOUR_REPO_FOLDER>
cp .env.example .env      # optional: add keys you want
npm install
npm run dev
```
Open **http://localhost:3000** in your browser.

*(Or double-click `start-local.bat` on Windows, or run `./start-local.sh` on macOS/Linux.)*

### 2. Pulling New Updates After Editing
You only clone once. Whenever you push new edits to GitHub:
```bash
git pull
```
Only changed code lines download (~1 second). Your `.env`, installed packages, and local `data/` archive are preserved automatically. Run `npm install` only if `package.json` changed.

### 3. Production Build (Optional)
```bash
npm run build
npm start
```
Serves the pre-built frontend from `dist/` and API/SSE/WebSockets from `server.ts` on `http://localhost:3000` (or the `PORT` env var).

---

## Data Archive & Optional Keys

- **Existing Market Data (`data/`):** Ignored by Git so pulls stay fast and never overwrite your local archive. On first launch, the app recreates the folder structure automatically. To bring over an existing archive once, download it from **Settings → Data Files & Downloads** and extract it into `./data/`.
- **Optional `.env` Keys:**
  - `ALPACA_API_KEY` / `ALPACA_API_SECRET` — Free Alpaca Basic key for 5m intraday options snapshots.
  - `MARKET_COLLECTOR_URL` / `MARKET_COLLECTOR_TOKEN` — private Cloudflare Worker endpoint and access token for scheduled SPY, QQQ, and GLD indicative snapshots. Worker setup is in [`cloudflare/market-collector/README.md`](cloudflare/market-collector/README.md).
  - `GEMINI_API_KEY` — Enables AI Pine Script generation and trade review.
  - `PORT` — Defaults to `3000`.
- **Cloud Sync (Firebase):** `localhost` works in Firebase Auth by default. If you deploy to a custom domain, add it under **Firebase Console → Authentication → Settings → Authorized domains**.

## Market Data Sources

- The **Files & Downloads → Market data sources** panel shows source coverage, access state, license notes, and delayed-feed labels.
- SPY, QQQ, and IWM daily EOD option chains can be queried from MIT-licensed yearly Parquet files stored in Git LFS. DuckDB reads selected columns and row groups from the LFS media endpoint with HTTP range requests; the app does not copy the full archive. This source ends in 2025 and is not an intraday/live options feed.
- Cboe snapshots remain marked **Delayed (15m)**. They are current snapshots only, not historical chain archives.
- QuantConnect files can be imported manually. The app does not call a QuantConnect runtime API or download gated archives.
- Options CSV files can be imported locally from the same panel. Imports are normalized to UTC, deduplicated by session/contract, compressed under `data/MarketData/Options/`, and appear in Files & Downloads.
- A separately deployed Cloudflare Worker can collect Alpaca's free indicative option snapshots while this app is off. It captures SPY, QQQ, and GLD every 15 minutes, keeps 14 days, and labels the feed delayed. It does not supply open interest, OPRA, CME depth, or historical order flow. The Worker must be deployed and its URL/token added to `.env` before the app can read the archive.
- Sources with unclear reuse rights or payment gates are marked unavailable and are not queried. The ticksstart sample is research-only and is not used in app charts or redistributed.
- Local live feeds still collect only while the app and their bridge are running. Scheduled worker collection is independent and limited to the delayed indicative options snapshots above.

Source references: [Dubach options dataset and MIT license](https://github.com/waterscep/sks-options-dataset-hist), [DuckDB remote Parquet reads](https://duckdb.org/docs/lts/core_extensions/httpfs/https), [Cboe delayed quote policies](https://cdn.cboe.com/resources/membership/Market_Data_Policies.pdf), [GitHub Actions schedule limits](https://docs.github.com/en/actions/reference/workflows-and-actions/events-that-trigger-workflows#schedule).

## Hosting on a Remote Server (Optional)
Because `server.ts` maintains persistent WebSockets, SSE streams, and local `data/` files, deploy to a persistent Node host (e.g., **Railway**, **Render**, or **Fly.io**) rather than a static-only host. Mount a persistent disk on `./data` if you want cached archives to persist across redeploys.

