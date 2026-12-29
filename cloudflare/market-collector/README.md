# QuantLab scheduled options collector

This Cloudflare Worker polls Alpaca's free `indicative` options feed and stores normalized chain snapshots in a private R2 bucket. It runs independently of the QuantLab app. The feed is indicative and delayed; it is not OPRA, and it does not supply CME futures depth, liquidity, or footprint data. Alpaca's free historical window is limited, so snapshots begin only after this collector is deployed.

## Free account setup

1. Install Node.js and Wrangler, then sign into Cloudflare from the terminal: `npx wrangler login`.
2. Create the R2 bucket named `quantlab-market-snapshots`: `npx wrangler r2 bucket create quantlab-market-snapshots`.
3. Deploy once from this directory with `npx wrangler deploy`. Collection remains paused until the credentials are added.
4. Add the Alpaca key and secret as Worker secrets: `npx wrangler secret put ALPACA_API_KEY` and `npx wrangler secret put ALPACA_API_SECRET`.
5. Create a long random token and add it with `npx wrangler secret put ACCESS_TOKEN`. Save that same token for the app connection.

The Worker uses the free Cron and R2 allowances. R2's free allowance is 10 GB-month storage, 1 million writes, and 10 million reads monthly. The Worker retains 14 days of snapshots to bound storage. Current settings rotate through SPY, QQQ, and GLD every five minutes, so each underlying is captured every 15 minutes. The worker stores up to two pages (2,000 contracts) per underlying per poll.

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
- Keep the Worker and R2 bucket private. Do not redistribute the collected data.
