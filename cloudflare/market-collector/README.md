# QuantLab scheduled options collector

This Cloudflare Worker runs independently of the QuantLab app. It polls Binance Spot for BTC 1-minute candles every five minutes and polls Alpaca's free `indicative` option feed for SPY, QQQ, and GLD during US market hours. Alpaca data is indicative and delayed; it is not OPRA and does not supply CME futures depth, real liquidity, or footprint data.

## Free account setup

1. Install Node.js and Wrangler, then sign into Cloudflare from the terminal: `npx wrangler login`.
2. Create a free KV namespace: `npx wrangler kv namespace create QUANTLAB_MARKET_SNAPSHOTS`.
3. Copy the namespace `id` Wrangler prints. Open `wrangler.toml` and replace `REPLACE_WITH_KV_NAMESPACE_ID` with that ID; save the file.
4. Deploy once from this directory with `npx wrangler deploy`. Collection remains paused until the credentials are added.
5. Add the Alpaca key and secret as Worker secrets: `npx wrangler secret put ALPACA_API_KEY` and `npx wrangler secret put ALPACA_API_SECRET`.
6. Create a long random token and add it with `npx wrangler secret put ACCESS_TOKEN`. Save that same token for the app connection.

The Worker uses the free Workers and KV allowances. It stores BTC candle batches without expiry (about 288 writes/day) and keeps recent option snapshots for 14 days. Once per weekday near the close, it also stores one daily indicative option sample per underlying without expiry. Durable option samples stop when a tracked 700 MB cap is reached; this is an approximate cap for newly stored daily samples, not a guarantee against other KV usage. Normal option polls rotate SPY, QQQ, and GLD every five minutes, so each is captured about every 15 minutes. The worker reads at most two pages (2,000 contracts) per poll. No paid plan is enabled.

## Connect QuantLab

In the app server `.env`, set:

```dotenv
MARKET_COLLECTOR_URL=https://quantlab-market-collector.<your-account-subdomain>.workers.dev
MARKET_COLLECTOR_TOKEN=<same token stored as ACCESS_TOKEN>
```

Restart the app server after setting these variables. The token is used server-side and is never sent to the browser.

## Data caveats

- BTC candles are Binance Spot 1-minute bars polled every five minutes. Gaps can occur if the scheduled Worker is delayed or reaches a free limit; history starts at deployment.
- Recent Alpaca snapshots are 15-minute delayed and indicative, not consolidated OPRA quotes. One daily sample per underlying is stored beyond the 14-day rolling window until the tracked cap is reached.
- Alpaca's snapshot endpoint does not provide open interest or volume; those fields remain empty.
- This data is not CME futures volume, real liquidity, CME depth, or footprint history.
- Keep the Worker behind its access token. Follow each provider's terms and do not publish private account data.
