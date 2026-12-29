import type { DataBatch, FetchRangeParams, HistoricalSource, HealthStatus, OptionChainRow, SourceMeta } from './types.ts';

const COLLECTOR_SYMBOLS = ['SPY', 'QQQ', 'GLD'] as const;
function collectorUrl(): string { return (process.env.MARKET_COLLECTOR_URL ?? '').trim().replace(/\/$/, ''); }
function collectorToken(): string { return (process.env.MARKET_COLLECTOR_TOKEN ?? '').trim(); }
export function isCollectorConfigured(): boolean { return Boolean(collectorUrl() && collectorToken()); }

export class RemoteCollectorSource implements HistoricalSource {
  readonly meta: SourceMeta = {
    id: 'alpaca-indicative-collector', name: 'Alpaca scheduled indicative snapshots', datasets: ['options_chain'], symbols: [...COLLECTOR_SYMBOLS],
    coverage: { from: 'since collector deployment', to: null }, license: 'broker', commercialUse: false,
    realtime: false, delayedMinutes: 15, availability: 'manual_import',
    note: 'Optional private Cloudflare Worker archive. Indicative options snapshots are delayed 15 minutes and collection begins at deployment; no CME depth or open interest.',
    url: 'https://docs.alpaca.markets/us/v1.1/docs/about-market-data-api',
  };
  supports(dataset: FetchRangeParams['dataset']): boolean { return dataset === 'options_chain'; }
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
    if (params.dataset !== 'options_chain') throw new Error('Collector only provides option chain snapshots.');
    const symbol = params.symbols[0]?.toUpperCase() ?? '';
    if (!COLLECTOR_SYMBOLS.includes(symbol as typeof COLLECTOR_SYMBOLS[number])) throw new Error('Collector supports SPY, QQQ, and GLD.');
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
