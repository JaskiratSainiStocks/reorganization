import { dateOnlyUtc } from './normalize.ts';
import type { OptionChainRow } from './types.ts';

export function parseCsv(text: string): string[][] {
  const rows: string[][] = [];
  let row: string[] = [];
  let field = '';
  let quoted = false;
  for (let index = 0; index < text.length; index++) {
    const char = text[index];
    if (quoted && char === '"' && text[index + 1] === '"') { field += '"'; index++; }
    else if (char === '"') quoted = !quoted;
    else if (char === ',' && !quoted) { row.push(field); field = ''; }
    else if ((char === '\n' || char === '\r') && !quoted) {
      if (char === '\r' && text[index + 1] === '\n') index++;
      row.push(field); field = '';
      if (row.some((cell) => cell.length > 0)) rows.push(row);
      row = [];
    } else field += char;
  }
  if (quoted) throw new Error('CSV has an unclosed quoted field.');
  if (field.length || row.length) { row.push(field); rows.push(row); }
  return rows;
}

function columnIndex(headers: string[], names: string[]): number {
  return headers.findIndex((header) => names.includes(header.trim().toLowerCase().replace(/[\s_-]+/g, '')));
}

function optionalNumber(value: string | undefined): number | null {
  if (!value?.trim()) return null;
  const number = Number(value);
  return Number.isFinite(number) ? number : null;
}

function normalizeDate(value: string): string {
  const trimmed = value.trim();
  if (/^\d{8}$/.test(trimmed)) return dateOnlyUtc(`${trimmed.slice(0, 4)}-${trimmed.slice(4, 6)}-${trimmed.slice(6, 8)}`);
  const usDate = trimmed.match(/^(\d{1,2})\/(\d{1,2})\/(\d{4})$/);
  if (usDate) return dateOnlyUtc(`${usDate[3]}-${usDate[1].padStart(2, '0')}-${usDate[2].padStart(2, '0')}`);
  return dateOnlyUtc(trimmed.slice(0, 10));
}

export function normalizeOptionCsv(text: string, sourceId = 'offline-csv-import'): { rows: OptionChainRow[]; sourceId: string; warnings: string[] } {
  const matrix = parseCsv(text);
  if (!matrix.length) return { rows: [], sourceId, warnings: ['CSV is empty.'] };
  const headers = matrix[0].map((header) => header.trim().toLowerCase().replace(/[\s_-]+/g, ''));
  const indexes = {
    date: columnIndex(headers, ['date', 'timestamp', 'ts', 'quotedate']), underlying: columnIndex(headers, ['underlying', 'underlyingsymbol', 'symbol', 'ticker', 'root']),
    expiry: columnIndex(headers, ['expiry', 'expiration', 'expirationdate', 'expiredate']), strike: columnIndex(headers, ['strike']),
    right: columnIndex(headers, ['right', 'type', 'optiontype']), bid: columnIndex(headers, ['bid']), ask: columnIndex(headers, ['ask']),
    last: columnIndex(headers, ['last', 'lastprice']), volume: columnIndex(headers, ['volume']),
    openInterest: columnIndex(headers, ['openinterest', 'openint', 'oi']), iv: columnIndex(headers, ['iv', 'impliedvolatility']),
    delta: columnIndex(headers, ['delta']), gamma: columnIndex(headers, ['gamma']), theta: columnIndex(headers, ['theta']), vega: columnIndex(headers, ['vega']),
  };
  if (indexes.date < 0 || indexes.underlying < 0 || indexes.expiry < 0 || indexes.strike < 0 || indexes.right < 0) {
    throw new Error('CSV needs date, underlying, expiration, strike, and call/put columns.');
  }
  const rows: OptionChainRow[] = [];
  const warnings: string[] = [];
  for (const cells of matrix.slice(1)) {
    try {
      const rightText = String(cells[indexes.right] ?? '').trim().toLowerCase();
      const right = rightText.startsWith('c') ? 'C' : rightText.startsWith('p') ? 'P' : null;
      const strike = Number(cells[indexes.strike]);
      if (!right || !Number.isFinite(strike) || strike <= 0) continue;
      const ts = normalizeDate(String(cells[indexes.date] ?? ''));
      rows.push({
        ts, underlying: String(cells[indexes.underlying] ?? '').trim().toUpperCase(),
        expiry: normalizeDate(String(cells[indexes.expiry] ?? '')).slice(0, 10), strike, right,
        bid: optionalNumber(cells[indexes.bid]), ask: optionalNumber(cells[indexes.ask]), last: optionalNumber(cells[indexes.last]),
        volume: optionalNumber(cells[indexes.volume]), openInterest: optionalNumber(cells[indexes.openInterest]),
        iv: optionalNumber(cells[indexes.iv]), delta: optionalNumber(cells[indexes.delta]), gamma: optionalNumber(cells[indexes.gamma]),
        theta: optionalNumber(cells[indexes.theta]), vega: optionalNumber(cells[indexes.vega]),
      });
    } catch {
      warnings.push(`Skipped malformed row ${rows.length + 2}.`);
    }
  }
  return { rows, sourceId, warnings: [...new Set(warnings)].slice(0, 20) };
}

