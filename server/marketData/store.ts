import fs from 'node:fs';
import path from 'node:path';
import zlib from 'node:zlib';
import crypto from 'node:crypto';
import { DATA_ROOT } from '../dataPaths.ts';
import { dateOnlyUtc, decodePageCursor, deduplicateRows, nextCursorFromRows } from './normalize.ts';
import { normalizeOptionCsv } from './csvImport.ts';
import type { OptionChainRow } from './types.ts';

const IMPORT_DIR = path.join(DATA_ROOT, 'MarketData', 'Options');
const IMPORT_FILE = path.join(IMPORT_DIR, 'manual_imports.json.gz');
const MANIFEST_FILE = path.join(IMPORT_DIR, 'manifest.json');
const MAX_ARCHIVE_ROWS = 1_000_000;

export function importOptionCsv(csv: string, sourceId = 'offline-csv-import'): { added: number; total: number; warnings: string[]; file: string } {
  const parsed = normalizeOptionCsv(csv, sourceId);
  if (!parsed.rows.length) throw new Error('The CSV did not contain any valid option rows.');
  fs.mkdirSync(IMPORT_DIR, { recursive: true });
  let previous: OptionChainRow[] = [];
  if (fs.existsSync(IMPORT_FILE)) {
    try { previous = JSON.parse(zlib.gunzipSync(fs.readFileSync(IMPORT_FILE)).toString('utf8')) as OptionChainRow[]; }
    catch { throw new Error('Existing manual import archive could not be read; it was left unchanged.'); }
  }
  const combined = deduplicateRows([...previous, ...parsed.rows], 'options_chain');
  if (combined.length > MAX_ARCHIVE_ROWS) throw new Error('Import would exceed the 1,000,000-row local archive safety limit.');
  const tempFile = `${IMPORT_FILE}.tmp`;
  const compressed = zlib.gzipSync(JSON.stringify(combined), { level: 6 });
  fs.writeFileSync(tempFile, compressed);
  fs.renameSync(tempFile, IMPORT_FILE);
  const sortedDates = combined.map((row) => row.ts.slice(0, 10)).sort();
  fs.writeFileSync(MANIFEST_FILE, JSON.stringify({
    sourceId, importedAt: new Date().toISOString(), rowCount: combined.length,
    addedRows: combined.length - previous.length,
    coverage: { from: sortedDates[0] ?? null, to: sortedDates.at(-1) ?? null },
    checksumSha256: crypto.createHash('sha256').update(compressed).digest('hex'),
  }, null, 2));
  return { added: combined.length - previous.length, total: combined.length, warnings: parsed.warnings, file: path.relative(DATA_ROOT, IMPORT_FILE).replace(/\\/g, '/') };
}

export function queryImportedOptions(input: {
  symbol: string; from: string; to: string; expiry?: string; strikeMin?: number; strikeMax?: number; limit?: number; cursor?: string;
}): { rows: OptionChainRow[]; nextCursor?: string; coverage: { from: string; to: string }; sourceId: string; fetchedAt: string; degraded: boolean } | null {
  if (!fs.existsSync(IMPORT_FILE)) return null;
  let stored: OptionChainRow[];
  try { stored = JSON.parse(zlib.gunzipSync(fs.readFileSync(IMPORT_FILE)).toString('utf8')) as OptionChainRow[]; }
  catch { return null; }
  const from = dateOnlyUtc(input.from).slice(0, 10);
  const to = dateOnlyUtc(input.to).slice(0, 10);
  const symbol = input.symbol.toUpperCase();
  const matched = stored.filter((row) => row.underlying === symbol && row.ts.slice(0, 10) >= from && row.ts.slice(0, 10) <= to
    && (!input.expiry || row.expiry === input.expiry)
    && (input.strikeMin === undefined || row.strike >= input.strikeMin)
    && (input.strikeMax === undefined || row.strike <= input.strikeMax));
  if (!matched.length) return null;
  const sorted = matched.sort((a, b) => a.ts.localeCompare(b.ts) || a.expiry.localeCompare(b.expiry) || a.strike - b.strike || a.right.localeCompare(b.right));
  const cursor = decodePageCursor(input.cursor);
  const afterCursor = cursor ? sorted.filter((row) => {
    const tuple = [row.ts.slice(0, 10), row.expiry, row.strike, row.right, `${row.underlying}|${row.ts}|${row.expiry}|${row.strike}|${row.right}`];
    const after = [cursor.date, cursor.expiry, cursor.strike, cursor.right, cursor.contractId];
    for (let index = 0; index < tuple.length; index++) {
      if (tuple[index] === after[index]) continue;
      return tuple[index] > after[index];
    }
    return false;
  }) : sorted;
  const limit = Math.min(Math.max(Number(input.limit) || 500, 1), 2_000);
  const page = afterCursor.slice(0, limit + 1);
  const hasMore = page.length > limit;
  const rows = page.slice(0, limit);
  const cursorRows = rows.map((row) => ({
    date: row.ts.slice(0, 10), expiration: row.expiry, strike: row.strike, type: row.right,
    contract_id: `${row.underlying}|${row.ts}|${row.expiry}|${row.strike}|${row.right}`,
  }));
  const dates = sorted.map((row) => row.ts.slice(0, 10));
  return {
    rows, nextCursor: hasMore ? nextCursorFromRows(cursorRows) : undefined,
    coverage: { from: dates[0], to: dates.at(-1) ?? dates[0] }, sourceId: 'offline-csv-import',
    fetchedAt: new Date().toISOString(), degraded: dates[0] > from || (dates.at(-1) ?? from) < to,
  };
}

