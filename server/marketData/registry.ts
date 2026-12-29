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
    id: 'cboe-delayed', name: 'Cboe delayed option quotes', datasets: ['options_chain'], symbols: ['SPY', 'QQQ', 'SPX', 'NDX'],
    coverage: { from: 'current', to: null }, license: 'restricted', commercialUse: false,
    realtime: true, delayedMinutes: 15, availability: 'ready',
    note: 'Current snapshots only; always delayed by 15 minutes and labeled Delayed in the app.',
    url: 'https://cdn.cboe.com/api/global/delayed_quotes/options/',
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
    id: 'quantconnect-import', name: 'QuantConnect manual import', datasets: ['options_chain', 'options_bars'], symbols: ['SPX', 'NDX'],
    coverage: { from: 'user-provided files', to: null }, license: 'restricted', commercialUse: false,
    realtime: false, delayedMinutes: 0, availability: 'manual_import',
    note: 'Offline files only. No QuantConnect runtime API or bulk download is included.',
    url: 'https://www.quantconnect.com/data/algoseek-us-index-options',
  },
  {
    id: 'ticksstart-es-sample', name: 'Ticksstart ES MBO sample', datasets: ['dom_history'], symbols: ['ES'],
    coverage: { from: 'one sample day', to: null }, license: 'research', commercialUse: false,
    realtime: false, delayedMinutes: 0, availability: 'blocked',
    note: 'Research-only sample. Not connected to app charts, not redistributed, and not representative of full ES history.',
    url: 'https://huggingface.co/datasets/ticksstart/cme-es-futures-order-book-mbo-tick-data-1-day',
  },
  {
    id: 'syncster', name: 'Syncster historical market data', datasets: ['futures_bars', 'options_bars', 'options_chain', 'vol_index'], symbols: ['NQ', 'ES', 'GC'],
    coverage: { from: 'source-dependent', to: null }, license: 'restricted', commercialUse: false,
    realtime: false, delayedMinutes: 0, availability: 'unverified',
    note: 'Dataset page has no clear reuse license. Not queried or cached until usage rights are clarified.',
    url: 'https://huggingface.co/datasets/syncster-data/historical-market-data',
  },
  {
    id: 'tamara-private', name: 'TamaraKGreen futures archive', datasets: ['futures_bars'], symbols: ['NQ', 'ES'],
    coverage: { from: 'not publicly accessible', to: null }, license: 'restricted', commercialUse: false,
    realtime: false, delayedMinutes: 0, availability: 'blocked',
    note: 'The referenced raw archive is private; no access attempt or replacement data is implied.',
    url: 'https://github.com/TamaraKGreen/nq-futures-stats-research',
  },
  {
    id: 'nasdaq-qqq-mirror', name: 'Nasdaq QQQ options mirror', datasets: ['options_chain'], symbols: ['QQQ'],
    coverage: { from: 'source-dependent', to: null }, license: 'restricted', commercialUse: false,
    realtime: false, delayedMinutes: 0, availability: 'unverified',
    note: 'The repository has different terms by folder. Only its MIT Dubach subset is used, through the source above.',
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
    id: 'optionsdx', name: 'OptionsDX SPX archive', datasets: ['options_chain'], symbols: ['SPX'],
    coverage: { from: '2010-01-01', to: '2023-12-31' }, license: 'restricted', commercialUse: false,
    realtime: false, delayedMinutes: 0, availability: 'blocked',
    note: 'Excluded because access is paid or checkout-gated.',
    url: 'https://www.optionsdx.com/product/spx-option-chain/',
  },
  {
    id: 'databento', name: 'Databento CME data', datasets: ['futures_bars', 'dom_history'], symbols: ['NQ', 'ES', 'GC'],
    coverage: { from: 'credit-dependent', to: null }, license: 'restricted', commercialUse: false,
    realtime: true, delayedMinutes: 0, availability: 'blocked',
    note: 'Excluded because the usable CME history requires paid access or credits.',
    url: 'https://databento.com/',
  },
  {
    id: 'opra-entitlement', name: 'Broker OPRA feed', datasets: ['options_chain'], symbols: ['SPY', 'QQQ', 'SPX', 'NDX'],
    coverage: { from: 'entitlement-dependent', to: null }, license: 'broker', commercialUse: false,
    realtime: true, delayedMinutes: 0, availability: 'blocked',
    note: 'Disabled unless a broker entitlement is configured. OPRA restrictions are never bypassed.',
  },
  {
    id: 'alpaca-basic', name: 'Alpaca Basic options bars', datasets: ['options_bars'], symbols: ['SPY', 'QQQ', 'GLD'],
    coverage: { from: '2024-02-01', to: null }, license: 'broker', commercialUse: false,
    realtime: false, delayedMinutes: 15, availability: 'manual_import',
    note: 'Existing optional API-key integration. Account and key required; only use if already configured. Not an options chain or CME source.',
  },
  {
    id: 'alpaca-indicative-collector', name: 'Alpaca scheduled indicative snapshots', datasets: ['options_chain'], symbols: ['SPY', 'QQQ', 'GLD'],
    coverage: { from: 'since worker deployment', to: null }, license: 'broker', commercialUse: false,
    realtime: false, delayedMinutes: 15, availability: 'manual_import',
    note: 'Optional private Cloudflare Worker archive. Requires free Alpaca and Cloudflare accounts. Indicative feed only; snapshots begin after deployment.',
    url: 'https://docs.alpaca.markets/us/v1.1/docs/about-market-data-api',
  },
  {
    id: 'dukascopy-yahoo-proxies', name: 'Dukascopy / Yahoo proxy bars', datasets: ['futures_bars'], symbols: ['NQ', 'ES', 'GC'],
    coverage: { from: 'varies by instrument', to: null }, license: 'restricted', commercialUse: false,
    realtime: false, delayedMinutes: 0, availability: 'unverified',
    note: 'Existing free proxy/spot history is not exact CME futures data. It must not be presented as CME volume or order-book history.',
  },
  {
    id: 'github-actions', name: 'GitHub Actions scheduled checks', datasets: [], symbols: [],
    coverage: { from: 'periodic health checks only', to: null }, license: 'public', commercialUse: false,
    realtime: false, delayedMinutes: 0, availability: 'manual_import',
    note: 'No always-on capture: schedule is best-effort, at least five minutes apart, and may be delayed. No collector is configured.',
    url: 'https://docs.github.com/en/actions/reference/workflows-and-actions/events-that-trigger-workflows#schedule',
  },
];

export function getMarketDataSources(): SourceMeta[] {
  return MARKET_DATA_SOURCES.map((source) => ({ ...source, datasets: [...source.datasets], symbols: [...source.symbols], coverage: { ...source.coverage } }));
}

