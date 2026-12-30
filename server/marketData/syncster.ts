import { DuckDBInstance } from '@duckdb/node-api';
import { dateOnlyUtc } from './normalize.ts';
import type { BarRow, DataBatch, FetchRangeParams, HealthStatus, HistoricalSource, SourceMeta } from './types.ts';

const ROOT = 'https://huggingface.co/datasets/syncster-data/historical-market-data/resolve/main/data';
const SOURCE_URL = 'https://huggingface.co/datasets/syncster-data/historical-market-data';
const FUTURES_FROM = '2016-05-29';
const FUTURES_TO = '2026-10-20';
const OPTIONS_FROM = '2014-06-02';
const OPTIONS_TO = '2026-10-26';
const BTC_FROM = '2017-08-17';
const BTC_TO = '2026-10-21';
const PAGE_SIZE_MAX = 2_000;

function safeSymbol(value: string): string {
  const symbol = value.trim().toUpperCase();
  if (!/^[A-Z0-9]{1,12}$/.test(symbol)) throw new Error('Choose a valid ticker.');
  return symbol;
}

function cursorOffset(cursor?: string): number {
  if (!cursor) return 0;
  try {
    const parsed = JSON.parse(Buffer.from(cursor, 'base64url').toString('utf8')) as { offset?: unknown };
    return Number.isSafeInteger(parsed.offset) && Number(parsed.offset) >= 0 ? Number(parsed.offset) : 0;
  } catch { return 0; }
}

function nextCursor(offset: number): string {
  return Buffer.from(JSON.stringify({ offset })).toString('base64url');
}

function number(value: unknown): number {
  const result = Number(value);
  return Number.isFinite(result) ? result : 0;
}

function timestamp(value: unknown): string {
  const raw = value instanceof Date ? value.toISOString() : String(value ?? '');
  const parsed = new Date(raw);
  return Number.isFinite(parsed.getTime()) ? parsed.toISOString() : '';
}

function parquetPath(dataset: FetchRangeParams['dataset'], symbol: string, year?: number): string {
  if (dataset === 'futures_bars') {
    if (['NQ', 'ES', 'GC'].includes(symbol)) return `${ROOT}/futures/1m/${symbol}.parquet`;
    if (symbol === 'BTC') return `${ROOT}/crypto/1m/BTCUSDT.parquet`;
    throw new Error('Syncster futures bars support NQ, ES, GC, and BTC.');
  }
  if (dataset === 'options_bars') {
    if (!year) throw new Error('An options year is required.');
    const underlying = symbol === 'NQ' ? 'QQQ' : symbol === 'ES' ? 'SPY' : symbol === 'GC' ? 'GLD' : symbol;
    return `${ROOT}/options/1m/${underlying}/${year}.parquet`;
  }
  throw new Error('Syncster provides 1-minute futures_bars and options_bars only.');
}

export class SyncsterSource implements HistoricalSource {
  readonly meta: SourceMeta = {
    id: 'syncster',
    name: 'Syncster historical market data',
    datasets: ['futures_bars', 'options_bars'],
    symbols: ['NQ', 'ES', 'GC', 'BTC', 'SPY', 'QQQ', 'GLD'],
    coverage: { from: '2014-06-02', to: '2026-10-26' },
    license: 'restricted',
    commercialUse: false,
    realtime: false,
    delayedMinutes: 0,
    availability: 'unverified',
    note: 'On-demand Parquet range queries from Hugging Face. Only requested columns and matching row groups are read; the full dataset is never copied. Dataset card lists license as “other”; personal research use only until reuse terms are clarified.',
    url: SOURCE_URL,
  };

  supports(dataset: FetchRangeParams['dataset']): boolean {
    return dataset === 'futures_bars' || dataset === 'options_bars';
  }

  async healthCheck(signal?: AbortSignal): Promise<HealthStatus> {
    const started = Date.now();
    try {
      const response = await fetch(parquetPath('futures_bars', 'NQ'), {
        method: 'HEAD',
        signal,
        headers: { Range: 'bytes=0-0' },
      });
      const ok = response.ok || response.status === 206 || response.status === 302;
      return {
        ok,
        latencyMs: Date.now() - started,
        message: ok ? 'Hugging Face Parquet endpoint responded' : `HTTP ${response.status}`,
        checkedAt: new Date().toISOString(),
      };
    } catch (error) {
      return {
        ok: false,
        latencyMs: Date.now() - started,
        message: error instanceof Error ? error.message : String(error),
        checkedAt: new Date().toISOString(),
      };
    }
  }

  async fetchRange<T>(params: FetchRangeParams): Promise<DataBatch<T>> {
    const symbol = safeSymbol(params.symbols[0] || '');
    const from = dateOnlyUtc(params.from).slice(0, 10);
    const to = dateOnlyUtc(params.to).slice(0, 10);
    if (from > to) throw new Error('Start date must be on or before end date.');
    if (params.interval && params.interval !== '1m') throw new Error('Syncster currently provides 1-minute bars only.');

    const minDate = params.dataset === 'options_bars' ? OPTIONS_FROM : symbol === 'BTC' ? BTC_FROM : FUTURES_FROM;
    const maxDate = params.dataset === 'options_bars' ? OPTIONS_TO : symbol === 'BTC' ? BTC_TO : FUTURES_TO;
    if (from < minDate || to > maxDate) {
      throw new Error(`Syncster range for ${symbol} is listed as ${minDate} through ${maxDate}.`);
    }

    const limit = Math.min(Math.max(Number(params.limit) || 500, 1), PAGE_SIZE_MAX);
    const offset = cursorOffset(params.cursor);
    const years = params.dataset === 'options_bars'
      ? Array.from({ length: Number(to.slice(0, 4)) - Number(from.slice(0, 4)) + 1 }, (_, i) => Number(from.slice(0, 4)) + i)
      : [0];
    if (years.length > 2) throw new Error('Query options at most two calendar years at a time.');
    const paths = years.map((year) => parquetPath(params.dataset, symbol, year || undefined));
    const instance = await DuckDBInstance.create(':memory:', { memory_limit: '1GB', threads: '2' });
    const connection = await instance.connect();
    try {
      await connection.run('INSTALL httpfs; LOAD httpfs;');
      const files = paths.map((url) => `'${url.replace(/'/g, "''")}'`).join(', ');
      const values: Array<string | number> = [from, to];
      const conditions = ['CAST(ts AS DATE) >= ?', 'CAST(ts AS DATE) <= ?'];
      if (params.dataset === 'futures_bars' && symbol !== 'BTC') {
        conditions.push('symbol = ?');
        values.push(symbol);
      } else if (params.dataset === 'futures_bars') {
        conditions.push("upper(symbol) LIKE 'BTC%'");
      } else {
        const underlying = symbol === 'NQ' ? 'QQQ' : symbol === 'ES' ? 'SPY' : symbol === 'GC' ? 'GLD' : symbol;
        conditions.push('upper(underlying) = ?');
        values.push(underlying);
        if (params.expiry) { conditions.push('CAST(expiry AS VARCHAR) = ?'); values.push(params.expiry); }
        if (params.strikeMin !== undefined) { conditions.push('strike >= ?'); values.push(params.strikeMin); }
        if (params.strikeMax !== undefined) { conditions.push('strike <= ?'); values.push(params.strikeMax); }
      }
      values.push(limit + 1, offset);
      const columns = params.dataset === 'futures_bars'
        ? 'ts, symbol, open, high, low, close, volume'
        : 'ts, underlying, expiry, right, strike, open, high, low, close, volume';
      const order = params.dataset === 'futures_bars' ? 'ts, symbol' : 'ts, expiry, strike, right';
      const sql = `SELECT ${columns} FROM read_parquet([${files}]) WHERE ${conditions.join(' AND ')} ORDER BY ${order} LIMIT ? OFFSET ?`;
      const result = await connection.runAndReadAll(sql, values);
      const raw = result.getRowObjectsJson() as Array<Record<string, unknown>>;
      const hasMore = raw.length > limit;
      const page = raw.slice(0, limit);
      const rows = page.map((row) => params.dataset === 'futures_bars'
        ? ({
            ts: timestamp(row.ts),
            symbol,
            interval: '1m',
            open: number(row.open),
            high: number(row.high),
            low: number(row.low),
            close: number(row.close),
            volume: number(row.volume),
          } satisfies BarRow)
        : ({
            ts: timestamp(row.ts),
            underlying: String(row.underlying ?? symbol),
            expiry: String(row.expiry ?? ''),
            right: String(row.right ?? '').toUpperCase().startsWith('C') ? 'C' : 'P',
            strike: number(row.strike),
            open: number(row.open),
            high: number(row.high),
            low: number(row.low),
            close: number(row.close),
            volume: number(row.volume),
            sourceId: 'syncster',
          }));
      return {
        rows: rows as T[],
        sourceId: this.meta.id,
        fetchedAt: new Date().toISOString(),
        coverage: { from, to },
        nextCursor: hasMore ? nextCursor(offset + limit) : undefined,
      };
    } finally {
      connection.disconnectSync();
      instance.closeSync();
    }
  }
}
