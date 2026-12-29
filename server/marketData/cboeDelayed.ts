import type { HealthStatus, OptionChainRow, RealtimeSource, SourceMeta } from './types.ts';
import { dateOnlyUtc } from './normalize.ts';

const CBOE_SYMBOLS: Record<string, string> = { SPY: 'SPY', QQQ: 'QQQ', SPX: '_SPX', NDX: '_NDX' };
const CBOE_DELAY_MINUTES = 15;

function parseOptionSymbol(value: string): { expiry: string; right: 'C' | 'P'; strike: number } | null {
  const match = value.match(/^[A-Z.]{1,6}(\d{6})([CP])(\d{8})$/);
  if (!match) return null;
  const yymmdd = match[1];
  const expiry = `20${yymmdd.slice(0, 2)}-${yymmdd.slice(2, 4)}-${yymmdd.slice(4, 6)}`;
  return { expiry, right: match[2] as 'C' | 'P', strike: Number(match[3]) / 1000 };
}

function numeric(value: unknown): number | null {
  if (value === null || value === undefined || value === '') return null;
  const result = Number(value);
  return Number.isFinite(result) ? result : null;
}

export class CboeDelayedSource implements RealtimeSource {
  readonly meta: SourceMeta = {
    id: 'cboe-delayed', name: 'Cboe delayed option quotes', datasets: ['options_chain'], symbols: ['SPY', 'QQQ', 'SPX', 'NDX'],
    coverage: { from: 'current', to: null }, license: 'restricted', commercialUse: false,
    realtime: true, delayedMinutes: CBOE_DELAY_MINUTES, availability: 'ready',
    note: `Snapshots are delayed by ${CBOE_DELAY_MINUTES} minutes. Never label them real-time.`,
    url: 'https://cdn.cboe.com/api/global/delayed_quotes/options/',
  };

  async fetchSnapshot(symbol: string, signal?: AbortSignal): Promise<{ rows: OptionChainRow[]; fetchedAt: string; delayedMinutes: number }> {
    const ticker = symbol.toUpperCase();
    const cboeTicker = CBOE_SYMBOLS[ticker];
    if (!cboeTicker) throw new Error('Cboe delayed chains are available for SPY, QQQ, SPX, and NDX.');
    const response = await fetch(`${this.meta.url}${cboeTicker}.json`, { signal, headers: { accept: 'application/json' } });
    if (!response.ok) throw new Error(`Cboe HTTP ${response.status}`);
    const payload = await response.json() as { data?: { options?: Array<Record<string, unknown>>; date?: string; current_price?: number } };
    const options = Array.isArray(payload.data?.options) ? payload.data.options : [];
    const fetchedAt = new Date().toISOString();
    const date = String(payload.data?.date ?? fetchedAt.slice(0, 10)).slice(0, 10);
    const ts = /^\d{4}-\d{2}-\d{2}$/.test(date) ? dateOnlyUtc(date) : fetchedAt;
    const rows: OptionChainRow[] = [];
    for (const raw of options) {
      const option = parseOptionSymbol(String(raw.option ?? ''));
      if (!option) continue;
      rows.push({
        ts, underlying: ticker, expiry: option.expiry, strike: option.strike, right: option.right,
        bid: numeric(raw.bid), ask: numeric(raw.ask), last: numeric(raw.last_trade_price), volume: numeric(raw.volume),
        openInterest: numeric(raw.open_interest), iv: numeric(raw.iv), delta: numeric(raw.delta), gamma: numeric(raw.gamma),
        theta: numeric(raw.theta), vega: numeric(raw.vega),
      });
    }
    return { rows, fetchedAt, delayedMinutes: CBOE_DELAY_MINUTES };
  }

  async healthCheck(signal?: AbortSignal): Promise<HealthStatus> {
    const started = Date.now();
    try {
      const result = await this.fetchSnapshot('SPY', signal);
      return { ok: result.rows.length > 0, latencyMs: Date.now() - started, message: `${result.rows.length} SPY contracts · ${CBOE_DELAY_MINUTES}m delayed`, checkedAt: result.fetchedAt };
    } catch (error) {
      return { ok: false, latencyMs: Date.now() - started, message: error instanceof Error ? error.message : String(error), checkedAt: new Date().toISOString() };
    }
  }

  async *subscribe<T>(dataset: 'options_chain' | string, symbols: string[], signal?: AbortSignal): AsyncIterable<T> {
    if (dataset !== 'options_chain') throw new Error('Cboe adapter supports options_chain only.');
    const symbol = symbols[0];
    if (!symbol) throw new Error('Choose one Cboe symbol.');
    while (!signal?.aborted) {
      const snapshot = await this.fetchSnapshot(symbol, signal);
      yield snapshot as T;
      await new Promise<void>((resolve) => {
        let timer: ReturnType<typeof setTimeout>;
        const done = () => {
          clearTimeout(timer);
          signal?.removeEventListener('abort', done);
          resolve();
        };
        timer = setTimeout(done, 5 * 60_000);
        signal?.addEventListener('abort', done, { once: true });
      });
    }
  }
}

