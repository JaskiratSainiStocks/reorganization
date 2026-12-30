# QuantLab scheduled options collector

This Cloudflare Worker runs independently of the QuantLab app. Every five minutes it backfills missed Binance Spot 1-minute BTC candles, records Binance aggregate trades into hourly files of 1-minute price-level buy/sell footprint rows, polls Alpaca's free `indicative` option feed for SPY, QQQ, and GLD during US market hours, and saves one daily BTC options snapshot from Deribit. Alpaca snapshots include IV and Delta/Gamma/Theta/Vega, but no OI or volume. Data is indicative and delayed; it is not OPRA and does not supply CME futures depth or exact NQ/ES/GC futures data.

## Free account setup

1. Install Node.js and Wrangler, then sign into Cloudflare from the terminal: `npx.cmd wrangler login`.
2. Create a free KV namespace: `npx.cmd wrangler kv namespace create QUANTLAB_MARKET_SNAPSHOTS`.
3. The repository is configured with your existing namespace ID. If you create a different namespace, replace the ID in `wrangler.toml` with the new one.
4. Deploy once from this directory with `npx.cmd wrangler deploy`. Collection remains paused until the credentials are added.
5. Add the Alpaca key and secret as Worker secrets: `npx.cmd wrangler secret put ALPACA_API_KEY` and `npx.cmd wrangler secret put ALPACA_API_SECRET`.
6. Create a long random token and add it with `npx.cmd wrangler secret put ACCESS_TOKEN`. Save that same token for the app connection.

The Worker is designed for the free Workers and KV allowances. It stores BTC candle batches and hourly BTC footprint batches without expiry, and keeps recent option snapshots for 14 days. Once per weekday near the close, it also stores one daily indicative option sample per ETF until a tracked 350 MB cap is reached. Near 23:55 UTC it stores a Deribit BTC options snapshot with mark IV/open interest and Black-Scholes-derived Greeks until a separate 100 MB cap is reached. BTC candle collection pauses at a 200 MB cap, footprint collection pauses at a separate 150 MB cap, and BTC Greek history pauses at 100 MB. These caps leave room under the 1 GB free KV storage allowance but cannot guarantee indefinite storage; the health response reports coverage, latest runs, and cap status. The Worker recovers missed BTC candles by requesting forward from the last stored minute. It polls up to three pages (3,000 aggregate trades) per five-minute run and resumes from the last saved trade ID. Normal option polls rotate SPY, QQQ, and GLD every five minutes, so each is captured about every 15 minutes. The option endpoint reads at most two pages (2,000 contracts) per poll. No paid plan is enabled.

## Connect QuantLab

In the app server `.env`, set:

```dotenv
MARKET_COLLECTOR_URL=https://quantlab-market-collector.<your-account-subdomain>.workers.dev
MARKET_COLLECTOR_TOKEN=<same token stored as ACCESS_TOKEN>
```

Restart the app server after setting these variables. The token is used server-side and is never sent to the browser.

## Data caveats

- BTC candles are Binance Spot 1-minute bars, and BTC footprints are aggregated from Binance Spot aggregate trades. Both histories start at Worker deployment. Backlog is resumed automatically; upstream outages, Worker quota limits, or the tracked footprint cap can still leave a gap.
- Alpaca snapshots are 15-minute delayed and indicative, not consolidated OPRA quotes. They include IV and Greeks but not open interest or volume. One daily sample per ETF is stored beyond the 14-day rolling window until the tracked cap is reached.
- BTC options are Deribit public snapshots. Their Greeks are Black-Scholes estimates derived from mark IV and underlying price, not exchange-provided Greeks; the snapshot is taken once daily and is not a full historical backfill.
- Alpaca's snapshot endpoint does not provide open interest or volume; those fields remain empty.
- This data is not CME futures volume, real liquidity, CME depth, or footprint history.
- Keep the Worker behind its access token. Follow each provider's terms and do not publish private account data.

- `/health` reports actual retained date ranges, row counts, latest collector status, and storage-cap status. `/btc-footprint-history` pages through saved BTC buy/sell volume by 1-minute price level.
