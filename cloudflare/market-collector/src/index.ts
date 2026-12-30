interface Env {
  SNAPSHOTS: KVNamespace;
  ALPACA_API_KEY?: string;
  ALPACA_API_SECRET?: string;
  ACCESS_TOKEN?: string;
  SYMBOLS?: string;
  MAX_PAGES_PER_SYMBOL?: string;
  DURABLE_MAX_BYTES?: string;
}

interface KVNamespace {
  put(key: string, value: string, options?: { expirationTtl?: number }): Promise<void>;
  get<T = unknown>(key: string, type: 'json'): Promise<T | null>;
  list(options: { prefix: string; limit?: number; cursor?: string; start?: string }): Promise<{ keys: Array<{ name: string }>; list_complete: boolean; cursor?: string }>;
}
interface ScheduledController { cron: string; scheduledTime: number; }

interface AlpacaSnapshot {
  latestQuote?: { bp?: number; ap?: number; bid_price?: number; ask_price?: number; t?: string; };
  latestTrade?: { p?: number; price?: number; t?: string; };
  greeks?: { delta?: number; gamma?: number; theta?: number; vega?: number; rho?: number; };
  impliedVolatility?: number;
  iv?: number;
}

interface AlpacaPage {
  snapshots?: Record<string, AlpacaSnapshot>;
  next_page_token?: string | null;
}

interface OptionRow {
  ts: string;
  underlying: string;
  expiry: string;
  strike: number;
  right: 'C' | 'P';
  bid: number | null;
  ask: number | null;
  last: number | null;
  volume: number | null;
  openInterest: number | null;
  iv: number | null;
  delta: number | null;
  gamma: number | null;
  theta: number | null;
  vega: number | null;
}

const API_ROOT = 'https://data.alpaca.markets/v1beta1/options/snapshots';
const MAX_LIMIT = 2_000;

function numeric(value: unknown): number | null {
  if (value === null || value === undefined || value === '') return null;
  const result = Number(value);
  return Number.isFinite(result) ? result : null;
}

function encodeCursor(key: string, row: number): string {
  return btoa(JSON.stringify({ key, row }));
}

function decodeCursor(value: string | null): { key: string; row: number } | null {
  if (!value) return null;
  try {
    const parsed = JSON.parse(atob(value)) as { key?: unknown; row?: unknown };
    return typeof parsed.key === 'string' && Number.isInteger(parsed.row)
      ? { key: parsed.key, row: Number(parsed.row) }
      : null;
  } catch { return null; }
}

function parseOptionSymbol(value: string): { expiry: string; right: 'C' | 'P'; strike: number } | null {
  const match = value.match(/^[A-Z.]{1,6}(\d{6})([CP])(\d{8})$/);
  if (!match) return null;
  const date = match[1];
  return {
    expiry: `20${date.slice(0, 2)}-${date.slice(2, 4)}-${date.slice(4, 6)}`,
    right: match[2] as 'C' | 'P',
    strike: Number(match[3]) / 1_000,
  };
}

function rowsFromPage(symbol: string, page: AlpacaPage, capturedAt: string): OptionRow[] {
  const rows: OptionRow[] = [];
  for (const [contract, snapshot] of Object.entries(page.snapshots ?? {})) {
    const parsed = parseOptionSymbol(contract);
    if (!parsed) continue;
    const quote = snapshot.latestQuote;
    const trade = snapshot.latestTrade;
    const greeks = snapshot.greeks;
    rows.push({
      ts: quote?.t ?? trade?.t ?? capturedAt,
      underlying: symbol,
      expiry: parsed.expiry,
      strike: parsed.strike,
      right: parsed.right,
      bid: numeric(quote?.bp ?? quote?.bid_price),
      ask: numeric(quote?.ap ?? quote?.ask_price),
      last: numeric(trade?.p ?? trade?.price),
      volume: null,
      openInterest: null,
      iv: numeric(snapshot.impliedVolatility ?? snapshot.iv),
      delta: numeric(greeks?.delta),
      gamma: numeric(greeks?.gamma),
      theta: numeric(greeks?.theta),
      vega: numeric(greeks?.vega),
    });
  }
  return rows;
}

function authorized(request: Request, env: Env): boolean {
  return Boolean(env.ACCESS_TOKEN) && request.headers.get('authorization') === `Bearer ${env.ACCESS_TOKEN}`;
}

async function collectSymbol(symbol: string, env: Env, saveDaily = false): Promise<{ contracts: number; pages: number; durableSaved?: boolean }> {
  if (!env.ALPACA_API_KEY || !env.ALPACA_API_SECRET) throw new Error('Alpaca credentials are not configured.');
  const capturedAt = new Date().toISOString();
  const collected: OptionRow[] = [];
  let pageToken: string | null = null;
  const maxPages = Math.min(Math.max(Number(env.MAX_PAGES_PER_SYMBOL) || 5, 1), 20);
  let pages = 0;
  while (pages < maxPages) {
    const url = new URL(`${API_ROOT}/${encodeURIComponent(symbol)}`);
    url.searchParams.set('feed', 'indicative');
    url.searchParams.set('limit', '1000');
    if (pageToken) url.searchParams.set('page_token', pageToken);
    const response = await fetch(url, {
      headers: { 'APCA-API-KEY-ID': env.ALPACA_API_KEY, 'APCA-API-SECRET-KEY': env.ALPACA_API_SECRET },
    });
    if (!response.ok) throw new Error(`Alpaca ${symbol}: HTTP ${response.status}`);
    const payload = await response.json() as AlpacaPage;
    pages += 1;
    collected.push(...rowsFromPage(symbol, payload, capturedAt));
    pageToken = payload.next_page_token ?? null;
    if (!pageToken) break;
  }

  let durableSaved = false;
  if (collected.length) {
    const payload = JSON.stringify({ symbol, capturedAt, feed: 'indicative', delayedMinutes: 15, rows: collected });
    const key = `options/${symbol}/${capturedAt.replace(/[:.]/g, '-')}.json`;
    await env.SNAPSHOTS.put(key, payload, { expirationTtl: 14 * 24 * 60 * 60 });
    if (saveDaily) {
      const day = capturedAt.slice(0, 10);
      const dailyKey = `options/${symbol}/${day}-daily.json`;
      if (!await env.SNAPSHOTS.get(dailyKey, 'json')) {
        const counter = await env.SNAPSHOTS.get<{ bytes?: number }>('meta/durable-bytes', 'json');
        const used = Number(counter?.bytes) || 0;
        const payloadBytes = new TextEncoder().encode(payload).byteLength;
        const configuredCap = Number(env.DURABLE_MAX_BYTES) || 700_000_000;
        const cap = Math.min(Math.max(configuredCap, 50_000_000), 750_000_000);
        if (used + payloadBytes <= cap) {
          await env.SNAPSHOTS.put(dailyKey, payload);
          await env.SNAPSHOTS.put('meta/durable-bytes', JSON.stringify({ bytes: used + payloadBytes, updatedAt: new Date().toISOString() }));
          durableSaved = true;
        } else {
          console.warn(JSON.stringify({ event: 'durable_archive_cap_reached', usedBytes: used, capBytes: cap }));
        }
      } else durableSaved = true;
    }
  }
  return { contracts: collected.length, pages, durableSaved };
}

async function collectBtcBars(env: Env): Promise<{ bars: number; stored: boolean }> {
  const response = await fetch('https://data-api.binance.vision/api/v3/klines?symbol=BTCUSDT&interval=1m&limit=6');
  if (!response.ok) throw new Error(`Binance BTC 1m: HTTP ${response.status}`);
  const raw = await response.json() as unknown[][];
  const now = Date.now();
  const lastSaved = await env.SNAPSHOTS.get<{ t?: number }>('meta/btc-last-open', 'json');
  const bars = raw
    .filter((row) => Number(row[6]) < now)
    .map((row) => ({
      t: Number(row[0]), T: Number(row[6]), o: Number(row[1]), h: Number(row[2]),
      l: Number(row[3]), c: Number(row[4]), v: Number(row[5]), n: Number(row[8] ?? 0),
      quoteVol: Number(row[7] ?? 0), takerBuyQuoteVol: Number(row[10] ?? 0),
    }))
    .filter((bar) => Number.isFinite(bar.t) && Number.isFinite(bar.c) && bar.c > 0 && bar.t > (Number(lastSaved?.t) || 0));
  if (!bars.length) return { bars: 0, stored: false };
  const lastOpen = bars[bars.length - 1].t;
  const key = `bars/BTCUSDT/1m/${new Date(lastOpen).toISOString().replace(/[:.]/g, '-')}.json`;
  await env.SNAPSHOTS.put(key, JSON.stringify({ source: 'binance_spot_1m', venue: 'Binance', bars, capturedAt: new Date().toISOString() }));
  await env.SNAPSHOTS.put('meta/btc-last-open', JSON.stringify({ t: lastOpen }));
  return { bars: bars.length, stored: true };
}

async function handleBtcHistory(request: Request, env: Env): Promise<Response> {
  const url = new URL(request.url);
  const from = url.searchParams.get('from') ?? '1970-01-01';
  const to = url.searchParams.get('to') ?? '9999-12-31';
  const limit = Math.min(Math.max(Number(url.searchParams.get('limit')) || 500, 1), MAX_LIMIT);
  const cursor = url.searchParams.get('cursor') ?? undefined;
  if (!/^\\d{4}-\\d{2}-\\d{2}$/.test(from) || !/^\\d{4}-\\d{2}-\\d{2}$/.test(to) || from > to) {
    return Response.json({ error: 'Use valid from/to dates in YYYY-MM-DD format.' }, { status: 400 });
  }
  const prefix = 'bars/BTCUSDT/1m/';
  const listing = await env.SNAPSHOTS.list({ prefix, limit: Math.max(1, Math.ceil(limit / 6) + 1), cursor, ...(!cursor ? { start: `${prefix}${from}` } : {}) });
  const rows: Array<Record<string, number>> = [];
  for (const item of listing.keys) {
    const day = item.name.slice(prefix.length, prefix.length + 10);
    if (day < from || day > to) continue;
    const payload = await env.SNAPSHOTS.get<{ bars?: Array<Record<string, number>> }>(item.name, 'json');
    for (const bar of payload?.bars ?? []) {
      const barDay = new Date(Number(bar.t)).toISOString().slice(0, 10);
      if (barDay >= from && barDay <= to) rows.push(bar);
      if (rows.length >= limit) break;
    }
    if (rows.length >= limit) break;
  }
  rows.sort((a, b) => Number(a.t) - Number(b.t));
  return Response.json({ rows, sourceId: 'binance-btc-worker', venue: 'Binance Spot', interval: '1m', fetchedAt: new Date().toISOString(), nextCursor: listing.list_complete ? undefined : listing.cursor });
}

async function handleHistory(request: Request, env: Env): Promise<Response> {
  const url = new URL(request.url);
  const symbol = (url.searchParams.get('symbol') ?? '').toUpperCase();
  const from = url.searchParams.get('from') ?? '1970-01-01';
  const to = url.searchParams.get('to') ?? '9999-12-31';
  const limit = Math.min(Math.max(Number(url.searchParams.get('limit')) || 500, 1), MAX_LIMIT);
  const cursor = decodeCursor(url.searchParams.get('cursor'));
  if (!['SPY', 'QQQ', 'GLD'].includes(symbol)) return Response.json({ error: 'Supported symbols: SPY, QQQ, GLD.' }, { status: 400 });
  if (!/^\d{4}-\d{2}-\d{2}$/.test(from) || !/^\d{4}-\d{2}-\d{2}$/.test(to) || from > to) {
    return Response.json({ error: 'Use valid from/to dates in YYYY-MM-DD format.' }, { status: 400 });
  }

  const prefix = `options/${symbol}/`;
  const rows: OptionRow[] = [];
  let nextCursor: string | undefined;
  const appendObject = async (key: string, startAt = 0): Promise<number> => {
    const datePart = key.slice(prefix.length, prefix.length + 10);
    if (datePart < from || datePart > to) return 0;
    const data = await env.SNAPSHOTS.get<{ rows?: OptionRow[] }>(key, 'json');
    const objectRows = data?.rows ?? [];
    for (let index = startAt; index < objectRows.length; index += 1) {
      rows.push(objectRows[index]);
      if (rows.length === limit) {
        const hasMoreInObject = index + 1 < objectRows.length;
        nextCursor = encodeCursor(key, hasMoreInObject ? index + 1 : Number.MAX_SAFE_INTEGER);
        break;
      }
    }
    return objectRows.length;
  };

  let startAfter = cursor?.key ?? '';
  if (cursor && cursor.row !== Number.MAX_SAFE_INTEGER) {
    const payload = await env.SNAPSHOTS.get<{ rows?: OptionRow[] }>(cursor.key, 'json');
    if (payload) {
      const objectRows = payload.rows ?? [];
      for (let index = cursor.row; index < objectRows.length && rows.length < limit; index += 1) rows.push(objectRows[index]);
      if (rows.length === limit) {
        const nextRow = cursor.row + rows.length;
        nextCursor = encodeCursor(cursor.key, nextRow < objectRows.length ? nextRow : Number.MAX_SAFE_INTEGER);
      }
    }
    startAfter = cursor.key;
  }

  if (rows.length < limit) {
    const listing = await env.SNAPSHOTS.list({ prefix, limit: 1000 });
    for (const item of listing.keys) {
      if (item.name <= startAfter) continue;
      const datePart = item.name.slice(prefix.length, prefix.length + 10);
      if (datePart > to) break;
      await appendObject(item.name);
      startAfter = item.name;
      if (rows.length === limit) break;
    }
    if (!nextCursor && rows.length === limit) nextCursor = encodeCursor(startAfter, Number.MAX_SAFE_INTEGER);
  }
  return Response.json({ rows, sourceId: 'alpaca-indicative-collector', fetchedAt: new Date().toISOString(), nextCursor });
}

export default {
  async scheduled(_controller: ScheduledController, env: Env): Promise<void> {
    try {
      const btc = await collectBtcBars(env);
      console.log(JSON.stringify({ event: 'btc_bar_collector_run', completedAt: new Date().toISOString(), ...btc }));
    } catch (error) {
      console.warn(`BTC collector: ${error instanceof Error ? error.message : String(error)}`);
    }
    if (!env.ALPACA_API_KEY || !env.ALPACA_API_SECRET) {
      console.warn('Alpaca option collection is paused until its Worker secrets are configured; BTC capture remains active.');
      return;
    }
    const nyNow = new Date(new Date().toLocaleString('en-US', { timeZone: 'America/New_York' }));
    const weekday = nyNow.getDay();
    const minuteOfDay = nyNow.getHours() * 60 + nyNow.getMinutes();
    if (weekday === 0 || weekday === 6 || minuteOfDay < 570 || minuteOfDay >= 960) return;
    try {
      if (minuteOfDay >= 950 && minuteOfDay < 955) {
        for (const symbol of ['SPY', 'QQQ', 'GLD']) {
          const result = await collectSymbol(symbol, env, true);
          console.log(JSON.stringify({ event: 'daily_option_snapshot', symbol, completedAt: new Date().toISOString(), ...result }));
        }
        return;
      }
      const symbols = (env.SYMBOLS ?? 'SPY,QQQ,GLD').split(',').map((value) => value.trim().toUpperCase()).filter((value) => ['SPY', 'QQQ', 'GLD'].includes(value));
      const symbol = symbols[Math.floor(nyNow.getMinutes() / 5) % symbols.length];
      const result = await collectSymbol(symbol, env);
      console.log(JSON.stringify({ event: 'collector_run', symbol, completedAt: new Date().toISOString(), ...result }));
    } catch (error) {
      throw new Error(`Collector: ${error instanceof Error ? error.message : String(error)}`);
    }
  },

  async fetch(request: Request, env: Env): Promise<Response> {
    const url = new URL(request.url);
    if (url.pathname === '/health') {
      if (!authorized(request, env)) return new Response('Unauthorized', { status: 401 });
      return Response.json({ ok: true, provider: 'Alpaca indicative + Binance BTC spot bars', delayedMinutes: 15, symbols: [...(env.SYMBOLS ?? 'SPY,QQQ,GLD').split(','), 'BTC'] });
    }
    if (url.pathname === '/options-history') {
      if (!authorized(request, env)) return new Response('Unauthorized', { status: 401 });
      return handleHistory(request, env);
    }
    if (url.pathname === '/btc-history') {
      if (!authorized(request, env)) return new Response('Unauthorized', { status: 401 });
      return handleBtcHistory(request, env);
    }
    return new Response('Not found', { status: 404 });
  },
};

