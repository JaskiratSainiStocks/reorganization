# NQ Quant Engine

Full-stack real-time options, Greeks, GEX/DEX, volatility, and orderflow analytics terminal built with **React + Vite + TypeScript + Express**.

- **Free data stack:** MIT-licensed daily ETF option history, local archives, and live WebSocket/SSE orderflow. Optional Alpaca and Cloudflare setup adds delayed indicative option snapshots.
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
  - `MARKET_COLLECTOR_URL` / `MARKET_COLLECTOR_TOKEN` — private Cloudflare Worker endpoint and access token for scheduled indicative SPY/QQQ/GLD snapshots and BTC spot bars. Worker setup is in [`cloudflare/market-collector/README.md`](cloudflare/market-collector/README.md).
  - `GEMINI_API_KEY` — Enables AI Pine Script generation and trade review.
  - `PORT` — Defaults to `3000`.
- **Cloud Sync (Firebase):** `localhost` works in Firebase Auth by default. If you deploy to a custom domain, add it under **Firebase Console → Authentication → Settings → Authorized domains**.

## Market Data Sources

- The **Files & Downloads → Market data sources** panel shows source coverage, access state, license notes, and delayed-feed labels.
- SPY, QQQ, and IWM daily EOD option chains can be queried from MIT-licensed yearly Parquet files stored in Git LFS. DuckDB reads selected columns and row groups from the LFS media endpoint with HTTP range requests; the app does not copy the full archive. This source ends in 2025 and is not an intraday/live options feed.
- Options CSV files can be imported locally from the same panel. Imports are normalized to UTC, deduplicated by session/contract, compressed under `data/MarketData/Options/`, and appear in Files & Downloads.
- Syncster 1-minute futures/crypto bars and ETF option bars are queried on demand from public Hugging Face Parquet files. Queries are limited to a selected date range and page size; the full dataset is not downloaded or cached. Its dataset license is listed as “other,” so reuse terms remain unverified. Its option bars do not include full option-chain open interest or Greeks.
- A separately deployed Cloudflare Worker collects Binance BTC spot 1-minute candles every five minutes, even while the app is closed. It also records delayed indicative SPY/QQQ/GLD snapshots every 15 minutes for a 14-day rolling window and one daily sample per underlying for longer history, capped at a tracked 700 MB. This is not OPRA or CME depth, and option snapshot rows do not contain open interest or volume. The Worker must be redeployed and its URL/token added to `.env` before the app can query collected history.
- Dukascopy proxy bars and Binance historical candles remain available through the existing local backfill paths. Proxy/source labels must be retained: Dukascopy NQ/ES/GC are CFD or spot proxies, not CME trades or depth.
- Local live feeds still collect only while the app and their bridge are running. Scheduled worker collection is independent and limited to the delayed indicative options snapshots above.

Source references: [Dubach options dataset and MIT license](https://github.com/waterscep/sks-options-dataset-hist), [DuckDB remote Parquet reads](https://duckdb.org/docs/lts/core_extensions/httpfs/https).

## Hosting on a Remote Server (Optional)
Because `server.ts` maintains persistent WebSockets, SSE streams, and local `data/` files, deploy to a persistent Node host (e.g., **Railway**, **Render**, or **Fly.io**) rather than a static-only host. Mount a persistent disk on `./data` if you want cached archives to persist across redeploys.


