import { DuckDBInstance } from '@duckdb/node-api';
import { decodePageCursor, dateOnlyUtc, nextCursorFromRows } from './normalize.ts';
import type { DataBatch, FetchRangeParams, HistoricalSource, HealthStatus, OptionChainRow, SourceMeta } from './types.ts';

// Dataset Parquet files are Git LFS objects. raw.githubusercontent.com serves only the tiny LFS pointer;
// media.githubusercontent.com streams the actual object and supports the range reads DuckDB needs.
const ROOT = 'https://media.githubusercontent.com/media/waterscep/sks-options-dataset-hist/main/data';
const SYMBOL_DIR: Record<string, string> = { SPY: 'parquet_spy', QQQ: 'parquet_qqq', IWM: 'parquet_iwm' };
const SYMBOL_START_YEAR: Record<string, number> = { SPY: 2008, QQQ: 2011, IWM: 2008 };
const QUERY_LIMIT = 2_000;

function numberOrNull(value: unknown): number | null {
  if (value === null || value === undefined || value === '') return null;
  const n = Number(value);
  return Number.isFinite(n) ? n : null;
}

export class RemoteParquetSource implements HistoricalSource {
  readonly meta: SourceMeta = {
    id: 'dubach-options', name: 'Dubach historical ETF options', datasets: ['options_chain'], symbols: ['SPY', 'QQQ', 'IWM'],
    coverage: { from: '2008-01-01', to: '2025-12-31' }, license: 'mit', commercialUse: true,
    realtime: false, delayedMinutes: 0, availability: 'ready',
    note: 'MIT-licensed daily EOD option data. DuckDB reads only requested Parquet columns and row groups over HTTPS range requests.',
    url: 'https://github.com/waterscep/sks-options-dataset-hist',
  };

  supports(dataset: FetchRangeParams['dataset']): boolean { return dataset === 'options_chain'; }

  async healthCheck(signal?: AbortSignal): Promise<HealthStatus> {
    const started = Date.now();
    try {
      const response = await fetch(`${ROOT}/parquet_qqq/options_2025.parquet`, { method: 'HEAD', signal, headers: { Range: 'bytes=0-0' } });
      const ok = response.ok || response.status === 206;
      return { ok, latencyMs: Date.now() - started, message: ok ? 'Remote Parquet endpoint responded' : `HTTP ${response.status}`, checkedAt: new Date().toISOString() };
    } catch (error) {
      return { ok: false, latencyMs: Date.now() - started, message: error instanceof Error ? error.message : String(error), checkedAt: new Date().toISOString() };
    }
  }

  async fetchRange<T>(params: FetchRangeParams): Promise<DataBatch<T>> {
    if (params.dataset !== 'options_chain') throw new Error('Dubach source only provides options_chain.');
    const symbol = params.symbols[0]?.toUpperCase();
    const directory = symbol ? SYMBOL_DIR[symbol] : undefined;
    if (!directory) throw new Error('Choose SPY, QQQ, or IWM.');
    const from = dateOnlyUtc(params.from).slice(0, 10);
    const to = dateOnlyUtc(params.to).slice(0, 10);
    if (from > to) throw new Error('Start date must be on or before end date.');
    if (Number(from.slice(0, 4)) < SYMBOL_START_YEAR[symbol] || to > (this.meta.coverage.to ?? '')) {
      throw new Error(`${symbol} history is available from ${SYMBOL_START_YEAR[symbol]} through 2025.`);
    }

    const limit = Math.min(Math.max(Number(params.limit) || 500, 1), QUERY_LIMIT);
    const firstYear = Number(from.slice(0, 4));
    const lastYear = Number(to.slice(0, 4));
    const paths = Array.from({ length: lastYear - firstYear + 1 }, (_, index) => `${ROOT}/${directory}/options_${firstYear + index}.parquet`);
    if (paths.length > 2) throw new Error('Query at most two calendar years at a time.');
    const cursor = decodePageCursor(params.cursor);
    const instance = await DuckDBInstance.create(':memory:', { memory_limit: '1GB', threads: '2' });
    const connection = await instance.connect();
    try {
      await connection.run('INSTALL httpfs; LOAD httpfs;');
      const parquetList = paths.map((path) => `'${path.replace(/'/g, "''")}'`).join(', ');
      const conditions = ['CAST(date AS VARCHAR) >= ?', 'CAST(date AS VARCHAR) <= ?'];
      const values: Array<string | number> = [from, to];
      if (params.expiry) { conditions.push('CAST(expiration AS VARCHAR) = ?'); values.push(params.expiry); }
      if (params.strikeMin !== undefined) { conditions.push('strike >= ?'); values.push(params.strikeMin); }
      if (params.strikeMax !== undefined) { conditions.push('strike <= ?'); values.push(params.strikeMax); }
      if (cursor) {
        conditions.push('(CAST(date AS VARCHAR), CAST(expiration AS VARCHAR), strike, CAST(type AS VARCHAR), CAST(contract_id AS VARCHAR)) > (?, ?, ?, ?, ?)');
        values.push(cursor.date, cursor.expiry, cursor.strike, cursor.right, cursor.contractId);
      }
      values.push(limit + 1);
      const sql = `SELECT date, symbol, expiration, strike, type, bid, ask, volume, open_interest,
        implied_volatility, delta, gamma, theta, vega, contract_id
        FROM read_parquet([${parquetList}])
        WHERE ${conditions.join(' AND ')}
        ORDER BY date, expiration, strike, type, contract_id
        LIMIT ?`;
      const result = await connection.runAndReadAll(sql, values);
      const raw = result.getRowObjectsJson() as Array<Record<string, unknown>>;
      const hasMore = raw.length > limit;
      const page = raw.slice(0, limit);
      const rows: OptionChainRow[] = page.map((row) => {
        const date = String(row.date ?? '').slice(0, 10);
        return {
          ts: dateOnlyUtc(date), underlying: String(row.symbol ?? symbol), expiry: String(row.expiration ?? ''),
          strike: Number(row.strike), right: String(row.type).toLowerCase().startsWith('c') ? 'C' : 'P',
          bid: numberOrNull(row.bid), ask: numberOrNull(row.ask), last: null, volume: numberOrNull(row.volume),
          openInterest: numberOrNull(row.open_interest), iv: numberOrNull(row.implied_volatility),
          delta: numberOrNull(row.delta), gamma: numberOrNull(row.gamma), theta: numberOrNull(row.theta), vega: numberOrNull(row.vega),
        };
      });
      const rawPage = page as Array<{ date: string; expiration: string; strike: number; type: string; contract_id: string }>;
      return {
        rows: rows as T[], sourceId: this.meta.id, fetchedAt: new Date().toISOString(),
        coverage: { from, to }, nextCursor: hasMore ? nextCursorFromRows(rawPage) : undefined,
      };
    } finally {
      connection.disconnectSync();
      instance.closeSync();
    }
  }
}

