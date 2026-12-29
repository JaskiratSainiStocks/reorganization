# QuantLab scheduled options collector

This Cloudflare Worker polls Alpaca's free `indicative` options feed and stores normalized chain snapshots in a private Workers KV namespace. It runs independently of the QuantLab app. The feed is indicative and delayed; it is not OPRA, and it does not supply CME futures depth, liquidity, or footprint data. Alpaca's free historical window is limited, so snapshots begin only after this collector is deployed.

## Free account setup

1. Install Node.js and Wrangler, then sign into Cloudflare from the terminal: `npx wrangler login`.
2. Create a free KV namespace: `npx wrangler kv namespace create QUANTLAB_MARKET_SNAPSHOTS`.
3. Copy the namespace `id` Wrangler prints. Open `wrangler.toml` and replace `REPLACE_WITH_KV_NAMESPACE_ID` with that ID; save the file.
4. Deploy once from this directory with `npx wrangler deploy`. Collection remains paused until the credentials are added.
5. Add the Alpaca key and secret as Worker secrets: `npx wrangler secret put ALPACA_API_KEY` and `npx wrangler secret put ALPACA_API_SECRET`.
6. Create a long random token and add it with `npx wrangler secret put ACCESS_TOKEN`. Save that same token for the app connection.

The Worker uses the free Workers and KV allowances: up to 1 GB storage, 1,000 writes per day, and 100,000 reads per day. KV operations stop when a free limit is reached; this setup does not enable a paid plan. The Worker retains 14 days of snapshots. Current settings rotate through SPY, QQQ, and GLD every five minutes, so each underlying is captured every 15 minutes. The worker stores up to two pages (2,000 contracts) per underlying per poll.

## Connect QuantLab

In the app server `.env`, set:

```dotenv
MARKET_COLLECTOR_URL=https://quantlab-market-collector.<your-account-subdomain>.workers.dev
MARKET_COLLECTOR_TOKEN=<same token stored as ACCESS_TOKEN>
```

Restart the app server after setting these variables. The token is used server-side and is never sent to the browser.

## Data caveats

- The collector records snapshots only from its deployment time onward and retains 14 days.
- Each capture is 15-minute delayed and uses Alpaca's indicative feed, which is not an official consolidated OPRA quote.
- Alpaca snapshots do not provide open interest in this endpoint; `openInterest` and `volume` stay empty.
- This data is not real liquidity, CME depth, or order-flow history.
- Keep the Worker private behind its access token. Do not redistribute the collected data.
