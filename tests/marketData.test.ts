import test from 'node:test';
import assert from 'node:assert/strict';
import { chooseHistoricalSource, dateOnlyUtc, decodePageCursor, deduplicateRows, encodePageCursor, normalizeUtc } from '../server/marketData/normalize.ts';
import { normalizeOptionCsv } from '../server/marketData/csvImport.ts';
import type { HistoricalSource, SourceMeta } from '../server/marketData/types.ts';

function source(id: string, from: string, to: string): HistoricalSource {
  const meta: SourceMeta = {
    id, name: id, datasets: ['options_chain'], symbols: ['QQQ'], coverage: { from, to }, license: 'mit',
    commercialUse: true, realtime: false, delayedMinutes: 0, availability: 'ready', note: '',
  };
  return { meta, supports: (dataset) => dataset === 'options_chain', healthCheck: async () => ({ ok: true, latencyMs: 0, checkedAt: '' }), fetchRange: async () => ({ rows: [], sourceId: id, fetchedAt: '', coverage: { from, to } }) };
}

test('normalizes timestamps and date-only values to UTC', () => {
  assert.equal(normalizeUtc('2024-01-02T05:30:00-05:00'), '2024-01-02T10:30:00.000Z');
  assert.equal(dateOnlyUtc('2024-01-02'), '2024-01-02T00:00:00.000Z');
});

test('deduplicates option rows by natural contract and session key', () => {
  const a = { ts: '2024-01-02T00:00:00.000Z', underlying: 'QQQ', expiry: '2024-01-05', strike: 400, right: 'C', bid: 1 };
  const b = { ...a, bid: 1.1 };
  const unique = deduplicateRows([a, b], 'options_chain');
  assert.equal(unique.length, 1);
  assert.equal(unique[0].bid, 1.1);
});

test('chooses the narrowest source covering the requested range and excludes unavailable fallback', () => {
  const broad = source('broad', '2010-01-01', '2025-12-31');
  const narrow = source('narrow', '2020-01-01', '2025-12-31');
  assert.equal(chooseHistoricalSource([broad, narrow], 'options_chain', 'QQQ', '2022-01-01', '2023-01-01')?.meta.id, 'narrow');
  assert.equal(chooseHistoricalSource([broad], 'options_chain', 'SPY', '2022-01-01', '2023-01-01'), null);
});

test('falls back to the source with the most overlap when no source covers the full range', () => {
  const short = source('short', '2024-01-01', '2024-12-31');
  const broad = source('broad-partial', '2020-01-01', '2025-12-31');
  assert.equal(chooseHistoricalSource([short, broad], 'options_chain', 'QQQ', '2023-01-01', '2026-01-01')?.meta.id, 'broad-partial');
});

test('round-trips the stable pagination cursor and normalizes imported option CSV', () => {
  const cursor = { date: '2024-01-02', expiry: '2024-01-05', strike: 400, right: 'call', contractId: 'QQQ-1' };
  assert.deepEqual(decodePageCursor(encodePageCursor(cursor)), cursor);
  const imported = normalizeOptionCsv('QUOTE_DATE,ROOT,EXPIRE_DATE,STRIKE,OPTION_TYPE,BID,ASK,OPEN_INT\n01/02/2024,QQQ,01/05/2024,400,CALL,1.2,1.3,42');
  assert.equal(imported.rows.length, 1);
  assert.equal(imported.rows[0].ts, '2024-01-02T00:00:00.000Z');
  assert.equal(imported.rows[0].right, 'C');
  assert.equal(imported.rows[0].openInterest, 42);
});

