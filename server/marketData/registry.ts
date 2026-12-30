import type { SourceMeta } from './types.ts';

export const MARKET_DATA_SOURCES: SourceMeta[] = [
  {
    id: 'dubach-options', name: 'Dubach historical ETF options', datasets: ['options_chain'], symbols: ['SPY', 'QQQ', 'IWM'],
    coverage: { from: '2008-01-01', to: '2025-12-31' }, license: 'mit', commercialUse: true,
    realtime: false, delayedMinutes: 0, availability: 'ready',
    note: 'Daily EOD chain snapshots with OI and Greeks. Public yearly Parquet files are queried remotely; no archive is copied.',
    url: 'https://github.com/waterscep/sks-options-dataset-hist',
  },
  {
    id: 'local-archive', name: 'Local app archive', datasets: ['futures_bars', 'options_bars', 'options_chain', 'vol_index', 'dom_history'], symbols: ['NQ', 'ES', 'GC', 'BTC', 'SPY', 'QQQ', 'GLD'],
    coverage: { from: 'varies by installed files', to: null }, license: 'restricted', commercialUse: false,
    realtime: false, delayedMinutes: 0, availability: 'ready',
    note: 'Uses the files already installed on this computer. Coverage is reported by the archive endpoints.',
  },
  {
    id: 'ninjatrader-local', name: 'NinjaTrader local bridge', datasets: ['dom_live', 'futures_bars'], symbols: ['NQ', 'ES', 'GC'],
    coverage: { from: 'while connected', to: null }, license: 'broker', commercialUse: false,
    realtime: true, delayedMinutes: 0, availability: 'ready',
    note: 'Runs only while the app and local bridge are running; CME depth requires the user’s existing feed entitlement.',
  },
  {
    id: 'syncster', name: 'Syncster historical market data', datasets: ['futures_bars', 'options_bars'], symbols: ['NQ', 'ES', 'GC', 'BTC', 'SPY', 'QQQ', 'GLD'],
    coverage: { from: '2014-06-02', to: '2026-10-26' }, license: 'restricted', commercialUse: false,
    realtime: false, delayedMinutes: 0, availability: 'unverified',
    note: 'Queried on demand from Hugging Face over HTTPS Parquet range reads; the full archive is not copied. Dataset card lists license as “other”; personal research use only until reuse terms are clear.',
    url: 'https://huggingface.co/datasets/syncster-data/historical-market-data',
  },
  {
    id: 'nasdaq-qqq-mirror', name: 'Nasdaq QQQ options mirror', datasets: ['options_chain'], symbols: ['QQQ'],
    coverage: { from: 'source-dependent', to: null }, license: 'restricted', commercialUse: false,
    realtime: false, delayedMinutes: 0, availability: 'unverified',
    note: 'Potential 2026 QQQ option history. Verify the Yahoo-derived folder’s data rights before using or importing it; older Dubach files overlap the source above.',
    url: 'https://github.com/Darthh/Nasdaq-QQQ-Options-Data',
  },
  {
    id: 'kaggle-nq', name: 'Kaggle NQ minute bars', datasets: ['futures_bars'], symbols: ['NQ'],
    coverage: { from: '2022-01-01', to: '2025-12-31' }, license: 'restricted', commercialUse: false,
    realtime: false, delayedMinutes: 0, availability: 'unverified',
    note: 'Public redistribution rights and direct unauthenticated file access were not verified.',
    url: 'https://www.kaggle.com/datasets/tgtanalytics/nq-futures-1min-bar-2022-2025',
  },
  {
    id: 'binance-btc-worker', name: 'Cloudflare BTC spot bar collector', datasets: ['futures_bars'], symbols: ['BTC'],
    coverage: { from: 'since Worker deployment', to: null }, license: 'public', commercialUse: false,
    realtime: false, delayedMinutes: 5, availability: 'manual_import',
    note: 'Free Binance Spot 1-minute candles polled by the scheduled Cloudflare Worker every five minutes while the app is closed. History begins at Worker deployment; this is BTC spot, not CME futures.',
    url: 'https://data-api.binance.vision/',
  },
  {
    id: 'alpaca-basic', name: 'Alpaca Basic options bars', datasets: ['options_bars'], symbols: ['SPY', 'QQQ', 'GLD'],
    coverage: { from: '2024-02-01', to: null }, license: 'broker', commercialUse: false,
    realtime: false, delayedMinutes: 15, availability: 'manual_import',
    note: 'Existing optional API-key integration. Account and key required; only use if already configured. Not an options chain or CME source.',
  },
  {
    id: 'alpaca-indicative-collector', name: 'Scheduled free data collector', datasets: ['options_chain', 'futures_bars', 'orderflow_footprint'], symbols: ['SPY', 'QQQ', 'GLD', 'BTC'],
    coverage: { from: 'since worker deployment', to: null }, license: 'broker', commercialUse: false,
    realtime: false, delayedMinutes: 15, availability: 'manual_import',
    note: 'Cloudflare Worker captures BTC spot 1-minute candles and Binance spot footprint, daily Deribit BTC options with model-derived Greeks, and Alpaca indicative ETF option snapshots with IV/Greeks (no OI/volume). Recent options roll off after 14 days; retained archives stop at tracked KV caps. No exact CME depth.',
    url: 'https://docs.alpaca.markets/us/v1.1/docs/about-market-data-api',
  },
];

export function getMarketDataSources(): SourceMeta[] {
  return MARKET_DATA_SOURCES.map((source) => ({ ...source, datasets: [...source.datasets], symbols: [...source.symbols], coverage: { ...source.coverage } }));
}


