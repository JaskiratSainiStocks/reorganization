import type { DataBatch, FetchRangeParams, HistoricalSource, HealthStatus, BarRow, OptionChainRow, SourceMeta } from './types.ts';

const COLLECTOR_SYMBOLS = ['SPY', 'QQQ', 'GLD'] as const;
function collectorUrl(): string { return (process.env.MARKET_COLLECTOR_URL ?? '').trim().replace(/\/$/, ''); }
function collectorToken(): string { return (process.env.MARKET_COLLECTOR_TOKEN ?? '').trim(); }
export function isCollectorConfigured(): boolean { return Boolean(collectorUrl() && collectorToken()); }

export class RemoteCollectorSource implements HistoricalSource {
  readonly meta: SourceMeta = {
    id: 'alpaca-indicative-collector', name: 'Alpaca scheduled indicative snapshots', datasets: ['options_chain', 'futures_bars'], symbols: [...COLLECTOR_SYMBOLS, 'BTC'],
    coverage: { from: 'since collector deployment', to: null }, license: 'broker', commercialUse: false,
    realtime: false, delayedMinutes: 15, availability: 'manual_import',
    note: 'Private Cloudflare Worker: 15-minute delayed indicative ETF option snapshots plus Binance BTC spot 1-minute bars polled every five minutes. Historical collection starts at deployment; no CME depth.',
    url: 'https://docs.alpaca.markets/us/v1.1/docs/about-market-data-api',
  };
  supports(dataset: FetchRangeParams['dataset']): boolean { return dataset === 'options_chain' || dataset === 'futures_bars'; }
  private headers(): HeadersInit {
    if (!isCollectorConfigured()) throw new Error('Set MARKET_COLLECTOR_URL and MARKET_COLLECTOR_TOKEN in the app server .env.');
    return { accept: 'application/json', authorization: `Bearer ${collectorToken()}` };
  }
  async healthCheck(signal?: AbortSignal): Promise<HealthStatus> {
    const started = Date.now();
    if (!isCollectorConfigured()) return { ok: false, latencyMs: 0, message: 'Worker URL and token are not configured.', checkedAt: new Date().toISOString() };
    try {
      const response = await fetch(`${collectorUrl()}/health`, { headers: this.headers(), signal });
      const payload = await response.json() as { ok?: boolean; provider?: string; delayedMinutes?: number };
      return { ok: response.ok && payload.ok === true, latencyMs: Date.now() - started,
        message: response.ok ? `${payload.provider ?? 'Collector'} · ${payload.delayedMinutes ?? 15}m delayed` : `HTTP ${response.status}`,
        checkedAt: new Date().toISOString() };
    } catch (error) {
      return { ok: false, latencyMs: Date.now() - started, message: error instanceof Error ? error.message : String(error), checkedAt: new Date().toISOString() };
    }
  }
  async fetchRange<T>(params: FetchRangeParams): Promise<DataBatch<T>> {
    const symbol = params.symbols[0]?.toUpperCase() ?? '';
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
    if (!COLLECTOR_SYMBOLS.includes(symbol as typeof COLLECTOR_SYMBOLS[number])) throw new Error('Collector option snapshots support SPY, QQQ, and GLD.');
    const url = new URL(`${collectorUrl()}/options-history`);
    url.searchParams.set('symbol', symbol);
    url.searchParams.set('from', params.from.slice(0, 10));
    url.searchParams.set('to', params.to.slice(0, 10));
    url.searchParams.set('limit', String(Math.min(Math.max(Number(params.limit) || 500, 1), 2_000)));
    if (params.cursor) url.searchParams.set('cursor', params.cursor);
    const response = await fetch(url, { headers: this.headers(), signal: params.signal });
    const payload = await response.json() as { rows?: OptionChainRow[]; nextCursor?: string; error?: string; fetchedAt?: string };
    if (!response.ok) throw new Error(payload.error ?? `Collector HTTP ${response.status}`);
    return { rows: (payload.rows ?? []) as T[], nextCursor: payload.nextCursor, sourceId: this.meta.id,
      fetchedAt: payload.fetchedAt ?? new Date().toISOString(), coverage: { from: params.from.slice(0, 10), to: params.to.slice(0, 10) } };
  }
}
