interface Env {
  SNAPSHOTS: R2Bucket;
  ALPACA_API_KEY?: string;
  ALPACA_API_SECRET?: string;
  ACCESS_TOKEN?: string;
  SYMBOLS?: string;
  MAX_PAGES_PER_SYMBOL?: string;
}

interface R2Object { key: string; customMetadata?: Record<string, string>; }
interface R2ObjectBody extends R2Object { json<T = unknown>(): Promise<T>; }
interface R2Bucket {
  put(key: string, value: string, options?: { httpMetadata?: { contentType?: string }; customMetadata?: Record<string, string> }): Promise<unknown>;
  get(key: string): Promise<R2ObjectBody | null>;
  list(options: { prefix: string; limit?: number; startAfter?: string; cursor?: string }): Promise<{ objects: R2Object[]; truncated: boolean; cursor?: string }>;
  delete(key: string): Promise<void>;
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

async function collectSymbol(symbol: string, env: Env): Promise<{ contracts: number; pages: number }> {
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

  if (collected.length) {
    const key = `options/${symbol}/${capturedAt.replace(/[:.]/g, '-')}.json`;
    await env.SNAPSHOTS.put(key, JSON.stringify({ symbol, capturedAt, feed: 'indicative', delayedMinutes: 15, rows: collected }), {
      httpMetadata: { contentType: 'application/json' },
      customMetadata: { symbol, capturedAt, feed: 'indicative' },
    });
  }
  return { contracts: collected.length, pages };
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
  const appendObject = async (object: R2Object, startAt = 0): Promise<number> => {
    const datePart = object.customMetadata?.capturedAt?.slice(0, 10) ?? object.key.slice(prefix.length, prefix.length + 10);
    if (datePart < from || datePart > to) return 0;
    const snapshot = await env.SNAPSHOTS.get(object.key);
    if (!snapshot) return 0;
    const data = await snapshot.json() as { rows?: OptionRow[] };
    const objectRows = data.rows ?? [];
    for (let index = startAt; index < objectRows.length; index += 1) {
      rows.push(objectRows[index]);
      if (rows.length === limit) {
        const hasMoreInObject = index + 1 < objectRows.length;
        nextCursor = encodeCursor(object.key, hasMoreInObject ? index + 1 : Number.MAX_SAFE_INTEGER);
        break;
      }
    }
    return objectRows.length;
  };

  let startAfter = `${prefix}${from}`;
  if (cursor && cursor.row !== Number.MAX_SAFE_INTEGER) {
    const active = await env.SNAPSHOTS.get(cursor.key);
    if (active) {
      const payload = await active.json() as { rows?: OptionRow[] };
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
    let listCursor: string | undefined;
    do {
      const listing = await env.SNAPSHOTS.list({ prefix, limit: 1000, ...(listCursor ? { cursor: listCursor } : { startAfter }) });
      for (const object of listing.objects) {
        if (object.key <= startAfter) continue;
        const datePart = object.customMetadata?.capturedAt?.slice(0, 10) ?? object.key.slice(prefix.length, prefix.length + 10);
        if (datePart > to) return Response.json({ rows, sourceId: 'alpaca-indicative-collector', fetchedAt: new Date().toISOString(), nextCursor });
        await appendObject(object);
        startAfter = object.key;
        if (rows.length === limit) break;
      }
      if (rows.length === limit) break;
      listCursor = listing.truncated ? listing.cursor : undefined;
      if (!listing.truncated || !listing.objects.length) break;
    } while (true);
    if (!nextCursor && rows.length === limit) nextCursor = encodeCursor(startAfter, Number.MAX_SAFE_INTEGER);
  }
  return Response.json({ rows, sourceId: 'alpaca-indicative-collector', fetchedAt: new Date().toISOString(), nextCursor });
}

async function pruneSnapshots(env: Env, symbols: string[]): Promise<void> {
  const cutoff = new Date(Date.now() - 14 * 24 * 60 * 60_000).toISOString();
  for (const symbol of symbols) {
    let cursor: string | undefined;
    let keepListing = true;
    while (keepListing) {
      const listing = await env.SNAPSHOTS.list({ prefix: `options/${symbol}/`, limit: 1000, ...(cursor ? { cursor } : {}) });
      const expired = listing.objects.filter((object) => (object.customMetadata?.capturedAt ?? '').localeCompare(cutoff) < 0);
      if (expired.length) await Promise.all(expired.map((object) => env.SNAPSHOTS.delete(object.key)));
      const newestListed = listing.objects.at(-1)?.customMetadata?.capturedAt ?? '';
      if (!listing.truncated || newestListed >= cutoff || !listing.cursor) keepListing = false;
      else cursor = listing.cursor;
    }
  }
}

export default {
  async scheduled(_controller: ScheduledController, env: Env): Promise<void> {
    if (!env.ALPACA_API_KEY || !env.ALPACA_API_SECRET) {
      console.warn('Collector is paused until ALPACA_API_KEY and ALPACA_API_SECRET are added as Worker secrets.');
      return;
    }
    const nyNow = new Date(new Date().toLocaleString('en-US', { timeZone: 'America/New_York' }));
    const weekday = nyNow.getDay();
    const minuteOfDay = nyNow.getHours() * 60 + nyNow.getMinutes();
    if (weekday === 0 || weekday === 6 || minuteOfDay < 570 || minuteOfDay >= 960) return;
    const symbols = (env.SYMBOLS ?? 'SPY,QQQ,GLD').split(',').map((value) => value.trim().toUpperCase()).filter((value) => ['SPY', 'QQQ', 'GLD'].includes(value));
    const symbolIndex = Math.floor(nyNow.getMinutes() / 5) % symbols.length;
    const symbol = symbols[symbolIndex];
    try {
      const result = await collectSymbol(symbol, env);
      if (minuteOfDay === 570) await pruneSnapshots(env, symbols);
      console.log(JSON.stringify({ event: 'collector_run', symbol, completedAt: new Date().toISOString(), ...result }));
    } catch (error) {
      throw new Error(`${symbol}: ${error instanceof Error ? error.message : String(error)}`);
    }
  },

  async fetch(request: Request, env: Env): Promise<Response> {
    const url = new URL(request.url);
    if (url.pathname === '/health') {
      if (!authorized(request, env)) return new Response('Unauthorized', { status: 401 });
      return Response.json({ ok: true, provider: 'Alpaca indicative', delayedMinutes: 15, symbols: (env.SYMBOLS ?? 'SPY,QQQ,GLD').split(',') });
    }
    if (url.pathname === '/options-history') {
      if (!authorized(request, env)) return new Response('Unauthorized', { status: 401 });
      return handleHistory(request, env);
    }
    return new Response('Not found', { status: 404 });
  },
};

