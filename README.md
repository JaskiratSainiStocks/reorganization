# DataCharts

DataCharts is a local quantitative trading and backtesting app for options, Greeks, GEX, orderflow, and market history.

## Run locally

```sh
npm install
npm run dev
```

Open [http://localhost:3000](http://localhost:3000).

The app stores market data in the persistent `data/` folder by default. Set `QUANT_DATA_DIR` in your environment if you want the archive somewhere else. Live feeds and the NinjaTrader bridge run from this local app process.

