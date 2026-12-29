export type Dataset = 'futures_bars' | 'options_bars' | 'options_chain' | 'vol_index' | 'dom_history' | 'dom_live';
export type Interval = '1m' | '5m' | '15m' | '30m' | '1h' | '4h' | '1d';
export type DataLicense = 'public' | 'mit' | 'research' | 'broker' | 'restricted';
export type SourceAvailability = 'ready' | 'manual_import' | 'blocked' | 'unverified';

export interface SourceMeta {
  id: string;
  name: string;
  datasets: Dataset[];
  symbols: string[];
  coverage: { from: string; to: string | null };
  license: DataLicense;
  commercialUse: boolean;
  realtime: boolean;
  delayedMinutes: number;
  availability: SourceAvailability;
  note: string;
  url?: string;
}

export interface HealthStatus {
  ok: boolean;
  latencyMs: number;
  message?: string;
  checkedAt: string;
}

export interface FetchRangeParams {
  dataset: Dataset;
  symbols: string[];
  from: string;
  to: string;
  interval?: Interval;
  expiry?: string;
  strikeMin?: number;
  strikeMax?: number;
  limit?: number;
  cursor?: string;
  signal?: AbortSignal;
}

export interface DataBatch<T> {
  rows: T[];
  nextCursor?: string;
  sourceId: string;
  fetchedAt: string;
  coverage: { from: string; to: string };
  degraded?: boolean;
  checksum?: string;
}

export interface HistoricalSource {
  readonly meta: SourceMeta;
  supports(dataset: Dataset): boolean;
  healthCheck(signal?: AbortSignal): Promise<HealthStatus>;
  fetchRange<T>(params: FetchRangeParams): Promise<DataBatch<T>>;
}

export interface RealtimeSource {
  readonly meta: SourceMeta;
  subscribe<T>(dataset: Dataset, symbols: string[], signal?: AbortSignal): AsyncIterable<T>;
  healthCheck(signal?: AbortSignal): Promise<HealthStatus>;
}

export interface BarRow {
  ts: string;
  symbol: string;
  interval: Interval;
  open: number;
  high: number;
  low: number;
  close: number;
  volume: number;
}

export interface OptionChainRow {
  ts: string;
  underlying: string;
  expiry: string;
  strike: number;
  right: 'C' | 'P';
  bid: number | null;
  ask: number | null;
  last: number | null;
  volume: number | null;
  openInterest: number | null;
  iv: number | null;
  delta: number | null;
  gamma: number | null;
  theta: number | null;
  vega: number | null;
}

export interface DomFeatureRow {
  ts: string;
  symbol: string;
  bestBid: number;
  bestAsk: number;
  spread: number;
  bidDepth: number;
  askDepth: number;
  imbalance: number;
  absorption: number;
  cumulativeDelta: number;
}

