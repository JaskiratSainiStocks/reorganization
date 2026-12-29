import type { Dataset, HistoricalSource, SourceMeta } from './types.ts';

export function normalizeUtc(value: string | number | Date): string {
  const date = value instanceof Date ? value : new Date(value);
  if (!Number.isFinite(date.getTime())) throw new Error(`Invalid timestamp: ${String(value)}`);
  return date.toISOString();
}

export function dateOnlyUtc(value: string): string {
  const trimmed = value.trim();
  if (!/^\d{4}-\d{2}-\d{2}$/.test(trimmed)) throw new Error(`Expected YYYY-MM-DD date: ${value}`);
  const date = new Date(`${trimmed}T00:00:00.000Z`);
  if (!Number.isFinite(date.getTime()) || date.toISOString().slice(0, 10) !== trimmed) throw new Error(`Invalid date: ${value}`);
  return date.toISOString();
}

export function naturalKey(row: object, dataset: Dataset): string {
  const value = row as Record<string, unknown>;
  if (dataset === 'options_chain') {
    return [value.ts, value.underlying, value.expiry, value.strike, value.right].join('|');
  }
  return [value.ts, value.symbol, value.interval ?? '', value.expiry ?? '', value.strike ?? '', value.right ?? ''].join('|');
}

export function deduplicateRows<T extends object>(rows: T[], dataset: Dataset): T[] {
  const unique = new Map<string, T>();
  for (const row of rows) unique.set(naturalKey(row, dataset), row);
  return [...unique.values()];
}

export interface DataStore {
  upsert<T extends object>(dataset: Dataset, rows: T[]): Promise<number>;
  query<T extends object>(dataset: Dataset, symbol: string, from: string, to: string): Promise<T[]>;
  coverage(dataset: Dataset, symbol: string): Promise<{ from: string | null; to: string | null }>;
}

export function decodePageCursor(cursor: string | undefined): { date: string; expiry: string; strike: number; right: string; contractId: string } | null {
  if (!cursor) return null;
  try {
    const value = JSON.parse(Buffer.from(cursor, 'base64url').toString('utf8')) as Record<string, unknown>;
    if (typeof value.date !== 'string' || typeof value.expiry !== 'string' || typeof value.strike !== 'number' || typeof value.right !== 'string' || typeof value.contractId !== 'string') return null;
    return { date: value.date, expiry: value.expiry, strike: value.strike, right: value.right, contractId: value.contractId };
  } catch {
    return null;
  }
}

export function encodePageCursor(value: { date: string; expiry: string; strike: number; right: string; contractId: string }): string {
  return Buffer.from(JSON.stringify(value)).toString('base64url');
}

export function chooseHistoricalSource(sources: HistoricalSource[], dataset: Dataset, symbol: string, from: string, to: string): HistoricalSource | null {
  const candidates = sources.filter((source) => source.supports(dataset) && source.meta.symbols.includes(symbol));
  const start = from.slice(0, 10);
  const end = to.slice(0, 10);
  const covered = candidates.filter((source) => {
    const coverage = source.meta.coverage;
    return /^\d{4}-\d{2}-\d{2}$/.test(coverage.from) && coverage.from <= start && coverage.to !== null && coverage.to >= end;
  });
  if (covered.length) return covered.sort((a, b) => coverageSpan(a.meta) - coverageSpan(b.meta))[0];
  const overlapping = candidates.filter((source) => {
    const coverage = source.meta.coverage;
    return /^\d{4}-\d{2}-\d{2}$/.test(coverage.from) && coverage.to !== null && coverage.from <= end && coverage.to >= start;
  });
  return overlapping.sort((a, b) => coverageOverlapDays(b.meta, start, end) - coverageOverlapDays(a.meta, start, end))[0] ?? null;
}

function coverageSpan(meta: SourceMeta): number {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(meta.coverage.from) || !meta.coverage.to) return Number.MAX_SAFE_INTEGER;
  return new Date(meta.coverage.to).getTime() - new Date(meta.coverage.from).getTime();
}

function coverageOverlapDays(meta: SourceMeta, from: string, to: string): number {
  if (!meta.coverage.to) return 0;
  const start = Math.max(new Date(meta.coverage.from).getTime(), new Date(from).getTime());
  const end = Math.min(new Date(meta.coverage.to).getTime(), new Date(to).getTime());
  return Math.max(0, end - start);
}

export function nextCursorFromRows(rows: Array<{ date: string; expiration: string; strike: number; type: string; contract_id: string }>): string | undefined {
  const last = rows.at(-1);
  if (!last) return undefined;
  return encodePageCursor({ date: last.date, expiry: last.expiration, strike: last.strike, right: last.type, contractId: last.contract_id });
}

