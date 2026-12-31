import type { DataBatch, FetchRangeParams, HistoricalSource, HealthStatus, OptionChainRow, SourceMeta } from './types.ts';

const COLLECTOR_SYMBOLS = ['SPY', 'QQQ', 'GLD', 'BTC'] as const;
function collectorUrl(): string { return (process.env.MARKET_COLLECTOR_URL ?? '').trim().replace(/\/$/, ''); }
function collectorToken(): string { return (process.env.MARKET_COLLECTOR_TOKEN ?? '').trim(); }
export function isCollectorConfigured(): boolean { return Boolean(collectorUrl() && collectorToken()); }

export class RemoteCollectorSource implements HistoricalSource {
  readonly meta: SourceMeta = {
    id: 'alpaca-indicative-collector', name: 'Alpaca scheduled indicative snapshots', datasets: ['options_chain', 'futures_bars', 'orderflow_footprint'], symbols: [...COLLECTOR_SYMBOLS, 'BTC'],
    coverage: { from: 'since collector deployment', to: null }, license: 'broker', commercialUse: false,
    realtime: false, delayedMinutes: 15, availability: 'manual_import',
    note: 'Private Cloudflare Worker: delayed Alpaca ETF option snapshots, daily Deribit BTC options with model-derived Greeks, Binance BTC 1-minute spot candles, and BTC spot trade footprints. Collection starts at deployment; no exact CME depth.',
    url: 'https://docs.alpaca.markets/us/v1.1/docs/about-market-data-api',
  };
  supports(dataset: FetchRangeParams['dataset']): boolean { return dataset === 'options_chain' || dataset === 'futures_bars' || dataset === 'orderflow_footprint'; }
  private headers(): HeadersInit {
    if (!isCollectorConfigured()) throw new Error('Set MARKET_COLLECTOR_URL and MARKET_COLLECTOR_TOKEN in the app server .env.');
    return { accept: 'application/json', authorization: `Bearer ${collectorToken()}` };
  }
  async healthCheck(signal?: AbortSignal): Promise<HealthStatus> {
    const started = Date.now();
    if (!isCollectorConfigured()) return { ok: false, latencyMs: 0, message: 'Worker URL and token are not configured.', checkedAt: new Date().toISOString() };
    try {
      const response = await fetch(`${collectorUrl()}/health`, { headers: this.headers(), signal });
      const payload = await response.json() as {
        ok?: boolean; provider?: string; delayedMinutes?: number;
        coverage?: {
          btcSpotBars1m?: { from?: string | null; to?: string | null; rows?: number; stoppedAtStorageCap?: boolean; lastCollectedAt?: string | null };
          btcSpotFootprint1m?: { from?: string | null; to?: string | null; priceLevels?: number; stoppedAtStorageCap?: boolean; lastCollectedAt?: string | null };
          optionGreeksCoverage?: Record<string, { firstDate?: string | null; latestDate?: string | null; durableDays?: number; lastPollAt?: string | null }>;
          durableOptionBytes?: number; durableOptionCapBytes?: number; durableFootprintBytes?: number; durableFootprintCapBytes?: number;
        };
      };
      const dateRange = (from?: string | null, to?: string | null) => from && to ? `${from.slice(0, 10)}–${to.slice(0, 10)}` : 'not started';
      const coverage = payload.coverage;
      const optionSummary = ['SPY', 'QQQ', 'GLD', 'BTC'].map((symbol) => {
        const item = coverage?.optionGreeksCoverage?.[symbol];
        return `${symbol} ${dateRange(item?.firstDate, item?.latestDate)}`;
      }).join(', ');
      const barSummary = coverage?.btcSpotBars1m;
      const footprintSummary = coverage?.btcSpotFootprint1m;
      const storageSummary = coverage?.durableOptionCapBytes
        ? `· archive ${Math.round((coverage.durableOptionBytes ?? 0) / 1_000_000)}/${Math.round(coverage.durableOptionCapBytes / 1_000_000)} MB`
        : '';
      const message = response.ok
        ? `${payload.provider ?? 'Collector'} · BTC bars ${dateRange(barSummary?.from, barSummary?.to)} (${barSummary?.rows ?? 0})${barSummary?.stoppedAtStorageCap ? ' · bars paused at storage cap' : ''} · BTC footprint ${dateRange(footprintSummary?.from, footprintSummary?.to)} (${footprintSummary?.priceLevels ?? 0} levels)${footprintSummary?.stoppedAtStorageCap ? ' · footprint paused at storage cap' : ''} · options/Greeks ${optionSummary} ${storageSummary}`
        : `HTTP ${response.status}`;
      return { ok: response.ok && payload.ok === true, latencyMs: Date.now() - started,
        message,
        checkedAt: new Date().toISOString() };
    } catch (error) {
      return { ok: false, latencyMs: Date.now() - started, message: error instanceof Error ? error.message : String(error), checkedAt: new Date().toISOString() };
    }
  }
  async fetchRange<T>(params: FetchRangeParams): Promise<DataBatch<T>> {
    const symbol = params.symbols[0]?.toUpperCase() ?? '';
    if (params.dataset === 'orderflow_footprint' && symbol === 'BTC') {
      const url = new URL(`${collectorUrl()}/btc-footprint-history`);
      url.searchParams.set('from', params.from.slice(0, 10));
      url.searchParams.set('to', params.to.slice(0, 10));
      url.searchParams.set('limit', String(Math.min(Math.max(Number(params.limit) || 500, 1), 2_000)));
      if (params.cursor) url.searchParams.set('cursor', params.cursor);
      const response = await fetch(url, { headers: this.headers(), signal: params.signal });
      const payload = await response.json() as { rows?: unknown[]; nextCursor?: string; error?: string; fetchedAt?: string };
      if (!response.ok) throw new Error(payload.error ?? `Collector HTTP ${response.status}`);
      return { rows: (payload.rows ?? []) as T[], nextCursor: payload.nextCursor, sourceId: 'binance-btc-worker-footprint',
        fetchedAt: payload.fetchedAt ?? new Date().toISOString(), coverage: { from: params.from.slice(0, 10), to: params.to.slice(0, 10) } };
    }
    if (params.dataset === 'futures_bars' && symbol === 'BTC') {
      const url = new URL(`${collectorUrl()}/btc-history`);
      url.searchParams.set('from', params.from.slice(0, 10));
      url.searchParams.set('to', params.to.slice(0, 10));
      url.searchParams.set('limit', String(Math.min(Math.max(Number(params.limit) || 500, 1), 2_000)));
      if (params.cursor) url.searchParams.set('cursor', params.cursor);
      const response = await fetch(url, { headers: this.headers(), signal: params.signal });
      const payload = await response.json() as { rows?: Array<{ t: number; o: number; h: number; l: number; c: number; v: number }>; nextCursor?: string; error?: string; fetchedAt?: string };
      if (!response.ok) throw new Error(payload.error ?? `Collector HTTP ${response.status}`);
      const rows = (payload.rows ?? []).map((bar) => ({ ts: new Date(bar.t).toISOString(), symbol: 'BTC', interval: '1m', open: bar.o, high: bar.h, low: bar.l, close: bar.c, volume: bar.v })) as T[];
      return { rows, nextCursor: payload.nextCursor, sourceId: 'binance-btc-worker', fetchedAt: payload.fetchedAt ?? new Date().toISOString(), coverage: { from: params.from.slice(0, 10), to: params.to.slice(0, 10) } };
    }
    if (params.dataset !== 'options_chain') throw new Error('Collector supports BTC 1-minute bars and SPY, QQQ, GLD option snapshots.');
    if (!COLLECTOR_SYMBOLS.includes(symbol as typeof COLLECTOR_SYMBOLS[number])) throw new Error('Collector option snapshots support SPY, QQQ, GLD, and BTC.');
    const url = new URL(`${collectorUrl()}/options-history`);
    url.searchParams.set('symbol', symbol);
    url.searchParams.set('from', params.from.slice(0, 10));
    url.searchParams.set('to', params.to.slice(0, 10));
    url.searchParams.set('limit', String(Math.min(Math.max(Number(params.limit) || 500, 1), 2_000)));
    if (params.cursor) url.searchParams.set('cursor', params.cursor);
    const response = await fetch(url, { headers: this.headers(), signal: params.signal });
    const payload = await response.json() as { rows?: OptionChainRow[]; nextCursor?: string; error?: string; fetchedAt?: string };
    if (!response.ok) throw new Error(payload.error ?? `Collector HTTP ${response.status}`);
    return { rows: (payload.rows ?? []) as T[], nextCursor: payload.nextCursor, sourceId: symbol === 'BTC' ? 'deribit-btc-model-greeks' : this.meta.id,
      fetchedAt: payload.fetchedAt ?? new Date().toISOString(), coverage: { from: params.from.slice(0, 10), to: params.to.slice(0, 10) } };
  }
}
