interface Env {
  SNAPSHOTS: KVNamespace;
  ALPACA_API_KEY?: string;
  ALPACA_API_SECRET?: string;
  ACCESS_TOKEN?: string;
  SYMBOLS?: string;
  MAX_PAGES_PER_SYMBOL?: string;
  DURABLE_MAX_BYTES?: string;
  MAX_AGG_PAGES_PER_RUN?: string;
  MAX_FOOTPRINT_BYTES?: string;
  MAX_BTC_GREEK_BYTES?: string;
  MAX_BTC_BAR_BYTES?: string;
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
const OPTION_SYMBOLS = ['SPY', 'QQQ', 'GLD', 'BTC'] as const;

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

interface DeribitSummary {
  instrument_name?: string;
  underlying_price?: number;
  mark_iv?: number;
  mark_price?: number;
  open_interest?: number;
  volume?: number;
  volume_usd?: number;
}

function parseDeribitOption(value: string): { expiry: string; right: 'C' | 'P'; strike: number } | null {
  const match = value.match(/^BTC-(\d{1,2})(JAN|FEB|MAR|APR|MAY|JUN|JUL|AUG|SEP|OCT|NOV|DEC)(\d{2})-(\d+(?:\.\d+)?)-([CP])$/);
  if (!match) return null;
  const months: Record<string, string> = { JAN: '01', FEB: '02', MAR: '03', APR: '04', MAY: '05', JUN: '06', JUL: '07', AUG: '08', SEP: '09', OCT: '10', NOV: '11', DEC: '12' };
  return {
    expiry: `20${match[3]}-${months[match[2]]}-${match[1].padStart(2, '0')}`,
    right: match[5] as 'C' | 'P',
    strike: Number(match[4]),
  };
}

function normalPdf(x: number): number { return Math.exp(-0.5 * x * x) / Math.sqrt(2 * Math.PI); }
function normalCdf(x: number): number {
  const sign = x < 0 ? -1 : 1;
  const z = Math.abs(x) / Math.SQRT2;
  const t = 1 / (1 + 0.3275911 * z);
  const erf = 1 - (((((1.061405429 * t - 1.453152027) * t + 1.421413741) * t - 0.284496736) * t + 0.254829592) * t) * Math.exp(-z * z);
  return 0.5 * (1 + sign * erf);
}

function deriveBtcGreeks(spot: number, strike: number, tau: number, iv: number, right: 'C' | 'P') {
  const t = Math.max(tau, 1 / (365 * 24));
  const sigma = Math.max(0.0001, iv);
  const root = Math.sqrt(t);
  const d1 = (Math.log(spot / strike) + 0.5 * sigma * sigma * t) / (sigma * root);
  const delta = right === 'C' ? normalCdf(d1) : normalCdf(d1) - 1;
  const gamma = normalPdf(d1) / (spot * sigma * root);
  const vega = spot * normalPdf(d1) * root * 0.01;
  const theta = -(spot * normalPdf(d1) * sigma) / (2 * root * 365);
  return { delta, gamma, vega, theta };
}

async function collectDeribitBtcOptions(env: Env, state: CollectorState): Promise<{ contracts: number; saved: boolean; stopped?: boolean }> {
  const now = new Date();
  if (now.getUTCHours() !== 23 || now.getUTCMinutes() < 55) return { contracts: 0, saved: false };
  const day = now.toISOString().slice(0, 10);
  const key = `options/BTC/${day}-daily.json`;
  if (await env.SNAPSHOTS.get(key, 'json')) return { contracts: 0, saved: true };
  const response = await fetch('https://www.deribit.com/api/v2/public/get_book_summary_by_currency?currency=BTC&kind=option');
  if (!response.ok) throw new Error(`Deribit BTC option summary: HTTP ${response.status}`);
  const payload = await response.json() as { result?: DeribitSummary[]; error?: { message?: string } };
  if (!Array.isArray(payload.result)) throw new Error(payload.error?.message || 'Deribit returned no BTC option summaries.');
  const capturedAt = now.toISOString();
  const rows: OptionRow[] = [];
  for (const item of payload.result) {
    const parsed = parseDeribitOption(String(item.instrument_name || ''));
    const spot = Number(item.underlying_price);
    const ivRaw = Number(item.mark_iv);
    if (!parsed || !(spot > 0) || !(parsed.strike > 0) || !(ivRaw > 0)) continue;
    const iv = ivRaw > 5 ? ivRaw / 100 : ivRaw;
    if (iv > 5) continue;
    const expiryMs = Date.parse(`${parsed.expiry}T08:00:00Z`);
    const tau = (expiryMs - now.getTime()) / (365 * 86_400_000);
    if (tau <= 0) continue;
    const greeks = deriveBtcGreeks(spot, parsed.strike, tau, iv, parsed.right);
    rows.push({
      ts: capturedAt, underlying: 'BTC', expiry: parsed.expiry, strike: parsed.strike, right: parsed.right,
      bid: null, ask: null, last: numeric(item.mark_price), volume: numeric(item.volume ?? item.volume_usd),
      openInterest: numeric(item.open_interest), iv, delta: greeks.delta, gamma: greeks.gamma, theta: greeks.theta, vega: greeks.vega,
    });
  }
  if (!rows.length) throw new Error('Deribit BTC summary contained no valid option contracts.');
  const data = JSON.stringify({ symbol: 'BTC', capturedAt, source: 'Deribit public options summary', greeksMethod: 'Black-Scholes derived from mark IV and underlying index', rows });
  const cap = Math.min(Math.max(Number(env.MAX_BTC_GREEK_BYTES) || 100_000_000, 50_000_000), 150_000_000);
  const counter = await env.SNAPSHOTS.get<{ bytes?: number }>('meta/durable-btc-greek-bytes', 'json');
  const used = Number(counter?.bytes) || 0;
  const bytes = new TextEncoder().encode(data).byteLength;
  if (used + bytes > cap) {
    state.status = { ...(state.status ?? {}), btcGreeks: { ok: false, completedAt: capturedAt, error: 'Free storage cap reached; daily BTC Greek snapshots paused.', detail: { usedBytes: used, capBytes: cap } } };
    return { contracts: rows.length, saved: false, stopped: true };
  }
  await env.SNAPSHOTS.put(key, data);
  await env.SNAPSHOTS.put('meta/durable-btc-greek-bytes', JSON.stringify({ bytes: used + bytes, updatedAt: capturedAt }));
  state.options = state.options ?? {};
  const coverage = state.options.BTC ?? {};
  state.options.BTC = {
    firstDate: coverage.firstDate && coverage.firstDate < day ? coverage.firstDate : day,
    latestDate: coverage.latestDate && coverage.latestDate > day ? coverage.latestDate : day,
    durableDays: (Number(coverage.durableDays) || 0) + 1,
    lastPollAt: capturedAt,
  };
  return { contracts: rows.length, saved: true };
}

function authorized(request: Request, env: Env): boolean {
  return Boolean(env.ACCESS_TOKEN) && request.headers.get('authorization') === `Bearer ${env.ACCESS_TOKEN}`;
}

async function collectSymbol(symbol: string, env: Env, state: CollectorState, saveDaily = false): Promise<{ contracts: number; pages: number; durableSaved?: boolean }> {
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
  let durableDayWasNew = false;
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
        const configuredCap = Number(env.DURABLE_MAX_BYTES) || 350_000_000;
        const cap = Math.min(Math.max(configuredCap, 50_000_000), 500_000_000);
        if (used + payloadBytes <= cap) {
          await env.SNAPSHOTS.put(dailyKey, payload);
          await env.SNAPSHOTS.put('meta/durable-bytes', JSON.stringify({ bytes: used + payloadBytes, updatedAt: new Date().toISOString() }));
          durableSaved = true;
          durableDayWasNew = true;
        } else {
          console.warn(JSON.stringify({ event: 'durable_archive_cap_reached', usedBytes: used, capBytes: cap }));
        }
      } else durableSaved = true;
      if (durableSaved) {
        state.options = state.options ?? {};
        const coverage = state.options[symbol] ?? {};
        state.options[symbol] = {
          firstDate: coverage.firstDate && coverage.firstDate < day ? coverage.firstDate : day,
          latestDate: coverage.latestDate && coverage.latestDate > day ? coverage.latestDate : day,
          durableDays: (Number(coverage.durableDays) || 0) + (durableDayWasNew ? 1 : 0),
          lastPollAt: capturedAt,
        };
      }
    } else {
      state.options = state.options ?? {};
      state.options[symbol] = { ...(state.options[symbol] ?? {}), lastPollAt: capturedAt };
    }
  }
  return { contracts: collected.length, pages, durableSaved };
}

interface CollectorState {
  btcBarsFrom?: number;
  btcBarsTo?: number;
  btcBarsRows?: number;
  btcBarsBytes?: number;
  btcBarsStopped?: boolean;
  btcBarsLastPoll?: string;
  btcLastAggId?: number;
  btcFootprintFrom?: number;
  btcFootprintTo?: number;
  btcFootprintRows?: number;
  btcFootprintBytes?: number;
  btcFootprintLastPoll?: string;
  btcFootprintStopped?: boolean;
  options?: Record<string, { firstDate?: string; latestDate?: string; durableDays?: number; lastPollAt?: string }>;
  status?: Record<string, { ok: boolean; completedAt: string; error?: string; detail?: unknown }>;
}

async function collectBtcBars(env: Env, state: CollectorState): Promise<{ bars: number; stored: boolean; stopped?: boolean }> {
  if (state.btcBarsStopped) return { bars: 0, stored: false, stopped: true };
  const lastOpen = Number(state.btcBarsTo) || 0;
  const url = new URL('https://data-api.binance.vision/api/v3/klines');
  url.searchParams.set('symbol', 'BTCUSDT');
  url.searchParams.set('interval', '1m');
  url.searchParams.set('limit', lastOpen ? '1000' : '6');
  if (lastOpen) url.searchParams.set('startTime', String(lastOpen + 60_000));
  const response = await fetch(url);
  if (!response.ok) throw new Error(`Binance BTC 1m: HTTP ${response.status}`);
  const raw = await response.json() as unknown[][];
  const now = Date.now();
  const bars = raw
    .filter((row) => Number(row[6]) < now)
    .map((row) => ({
      t: Number(row[0]), T: Number(row[6]), o: Number(row[1]), h: Number(row[2]),
      l: Number(row[3]), c: Number(row[4]), v: Number(row[5]), n: Number(row[8] ?? 0),
      quoteVol: Number(row[7] ?? 0), takerBuyQuoteVol: Number(row[10] ?? 0),
    }))
    .filter((bar) => Number.isFinite(bar.t) && Number.isFinite(bar.c) && bar.c > 0 && bar.t > lastOpen);
  if (!bars.length) {
    state.btcBarsLastPoll = new Date().toISOString();
    return { bars: 0, stored: false };
  }
  const firstOpen = bars[0].t;
  const finalOpen = bars[bars.length - 1].t;
  const key = `bars/BTCUSDT/1m/${new Date(firstOpen).toISOString().replace(/[:.]/g, '-')}.json`;
  const payload = JSON.stringify({ source: 'binance_spot_1m', venue: 'Binance', bars, capturedAt: new Date().toISOString() });
  const bytes = new TextEncoder().encode(payload).byteLength;
  const cap = Math.min(Math.max(Number(env.MAX_BTC_BAR_BYTES) || 200_000_000, 50_000_000), 250_000_000);
  const used = Number(state.btcBarsBytes) || 0;
  if (used + bytes > cap) {
    state.btcBarsStopped = true;
    state.status = { ...(state.status ?? {}), btcBars: { ok: false, completedAt: new Date().toISOString(), error: 'Free storage cap reached; BTC candle collection paused without advancing the last saved minute.', detail: { usedBytes: used, capBytes: cap } } };
    return { bars: 0, stored: false, stopped: true };
  }
  await env.SNAPSHOTS.put(key, payload);
  state.btcBarsBytes = used + bytes;
  state.btcBarsFrom = Math.min(Number(state.btcBarsFrom) || firstOpen, firstOpen);
  state.btcBarsTo = finalOpen;
  state.btcBarsRows = (Number(state.btcBarsRows) || 0) + bars.length;
  state.btcBarsLastPoll = new Date().toISOString();
  return { bars: bars.length, stored: true };
}

interface BinanceAggTrade { a: number; p: string; q: string; T: number; m: boolean; }
interface BtcFootprintRow { t: number; price: number; buyVolume: number; sellVolume: number; tradeCount: number; }

async function collectBtcAggTrades(env: Env, state: CollectorState): Promise<{ trades: number; levels: number; stored: boolean; stopped?: boolean }> {
  if (state.btcFootprintStopped) return { trades: 0, levels: 0, stored: false, stopped: true };
  const maxPages = Math.min(Math.max(Number(env.MAX_AGG_PAGES_PER_RUN) || 3, 1), 20);
  let lastId = Number(state.btcLastAggId);
  let pages = 0;
  const collected: BinanceAggTrade[] = [];
  while (pages < maxPages) {
    const url = new URL('https://data-api.binance.vision/api/v3/aggTrades');
    url.searchParams.set('symbol', 'BTCUSDT');
    url.searchParams.set('limit', '1000');
    if (Number.isFinite(lastId) && lastId > 0) url.searchParams.set('fromId', String(lastId + 1));
    const response = await fetch(url);
    if (!response.ok) throw new Error(`Binance BTC aggregate trades: HTTP ${response.status}`);
    const page = await response.json() as BinanceAggTrade[];
    pages += 1;
    if (!Array.isArray(page) || page.length === 0) break;
    collected.push(...page);
    lastId = Number(page[page.length - 1].a);
    if (page.length < 1000) break;
  }
  if (!collected.length) {
    state.btcFootprintLastPoll = new Date().toISOString();
    return { trades: 0, levels: 0, stored: false };
  }

  const byHour = new Map<string, Map<string, BtcFootprintRow>>();
  for (const trade of collected) {
    const time = Number(trade.T);
    const price = Number(trade.p);
    const quantity = Number(trade.q);
    if (!Number.isFinite(time) || !Number.isFinite(price) || !Number.isFinite(quantity) || quantity <= 0) continue;
    const hour = new Date(time).toISOString().slice(0, 13).replace('T', '/');
    const minute = Math.floor(time / 60_000) * 60_000;
    const rowKey = `${minute}|${price}`;
    let levels = byHour.get(hour);
    if (!levels) { levels = new Map(); byHour.set(hour, levels); }
    const row = levels.get(rowKey) || { t: minute, price, buyVolume: 0, sellVolume: 0, tradeCount: 0 };
    // Buyer-is-maker means the taker aggressor was selling.
    if (trade.m) row.sellVolume += quantity;
    else row.buyVolume += quantity;
    row.tradeCount += 1;
    levels.set(rowKey, row);
  }

  const maxBytes = Math.min(Math.max(Number(env.MAX_FOOTPRINT_BYTES) || 150_000_000, 50_000_000), 200_000_000);
  let nextBytes = Number(state.btcFootprintBytes) || 0;
  let newLevels = 0;
  const pendingWrites: Array<{ key: string; payload: string }> = [];
  for (const [hour, batch] of byHour) {
    const key = `footprint/BTCUSDT/1m/${hour}.json`;
    const current = await env.SNAPSHOTS.get<{ rows?: BtcFootprintRow[] }>(key, 'json');
    const merged = new Map<string, BtcFootprintRow>();
    for (const row of current?.rows ?? []) merged.set(`${row.t}|${row.price}`, row);
    for (const [rowKey, row] of batch) {
      const previous = merged.get(rowKey);
      if (previous) {
        previous.buyVolume += row.buyVolume;
        previous.sellVolume += row.sellVolume;
        previous.tradeCount += row.tradeCount;
      } else {
        merged.set(rowKey, row);
        newLevels += 1;
      }
    }
    const rows = [...merged.values()].sort((a, b) => a.t - b.t || a.price - b.price);
    const payload = JSON.stringify({ source: 'binance_spot_agg_trades', venue: 'Binance Spot', interval: '1m', day, rows, updatedAt: new Date().toISOString() });
    const oldBytes = current ? new TextEncoder().encode(JSON.stringify(current)).byteLength : 0;
    const newBytes = new TextEncoder().encode(payload).byteLength;
    nextBytes += newBytes - oldBytes;
    pendingWrites.push({ key, payload });
  }
  if (nextBytes > maxBytes) {
    state.btcFootprintStopped = true;
    state.btcFootprintLastPoll = new Date().toISOString();
    state.status = { ...(state.status ?? {}), btcFootprint: { ok: false, completedAt: new Date().toISOString(), error: 'Free storage cap reached; footprint collection paused without advancing the trade cursor.', detail: { usedBytes: Number(state.btcFootprintBytes) || 0, capBytes: maxBytes } } };
    return { trades: 0, levels: 0, stored: false, stopped: true };
  }
  for (const item of pendingWrites) await env.SNAPSHOTS.put(item.key, item.payload);

  const firstTime = Number(collected[0].T);
  const lastTrade = collected[collected.length - 1];
  const lastTime = Number(lastTrade.T);
  state.btcFootprintFrom = Math.min(Number(state.btcFootprintFrom) || firstTime, firstTime);
  state.btcFootprintTo = Math.max(Number(state.btcFootprintTo) || lastTime, lastTime);
  state.btcFootprintRows = (Number(state.btcFootprintRows) || 0) + newLevels;
  state.btcFootprintBytes = nextBytes;
  state.btcLastAggId = Number(lastTrade.a);
  state.btcFootprintLastPoll = new Date().toISOString();
  return { trades: collected.length, levels: newLevels, stored: true };
}

async function buildCoverage(env: Env) {
  const state = await env.SNAPSHOTS.get<CollectorState>('meta/collector-state', 'json') ?? {};
  const optionCoverage: Record<string, unknown> = {};
  for (const symbol of OPTION_SYMBOLS) {
    const prefix = `options/${symbol}/`;
    const dates: string[] = [];
    let cursor: string | undefined;
    do {
      const page = await env.SNAPSHOTS.list({ prefix, limit: 1000, cursor });
      for (const item of page.keys) {
        const match = item.name.match(/\/(\d{4}-\d{2}-\d{2})-daily\.json$/);
        if (match) dates.push(match[1]);
      }
      cursor = page.list_complete ? undefined : page.cursor;
    } while (cursor);
    dates.sort();
    optionCoverage[symbol] = {
      firstDate: dates[0] ?? null,
      latestDate: dates[dates.length - 1] ?? null,
      durableDays: dates.length,
      lastPollAt: state.options?.[symbol]?.lastPollAt ?? null,
      greekFields: ['iv', 'delta', 'gamma', 'theta', 'vega'],
      feed: symbol === 'BTC' ? 'Deribit public options; Black-Scholes Greeks derived from mark IV' : 'Alpaca indicative snapshots',
      delayedMinutes: symbol === 'BTC' ? 0 : 15,
    };
  }
  const date = (value?: number) => value ? new Date(value).toISOString() : null;
  return {
    checkedAt: new Date().toISOString(),
    btcSpotBars1m: { from: date(state.btcBarsFrom), to: date(state.btcBarsTo), rows: state.btcBarsRows ?? 0, bytes: state.btcBarsBytes ?? 0, capBytes: Math.min(Math.max(Number(env.MAX_BTC_BAR_BYTES) || 200_000_000, 50_000_000), 250_000_000), stoppedAtStorageCap: state.btcBarsStopped ?? false, lastCollectedAt: state.btcBarsLastPoll ?? null },
    btcSpotFootprint1m: { from: date(state.btcFootprintFrom), to: date(state.btcFootprintTo), priceLevels: state.btcFootprintRows ?? 0, lastCollectedAt: state.btcFootprintLastPoll ?? null, stoppedAtStorageCap: state.btcFootprintStopped ?? false },
    optionGreeksCoverage: optionCoverage,
    durableOptionBytes: (await env.SNAPSHOTS.get<{ bytes?: number }>('meta/durable-bytes', 'json'))?.bytes ?? 0,
    durableOptionCapBytes: Math.min(Math.max(Number(env.DURABLE_MAX_BYTES) || 350_000_000, 50_000_000), 500_000_000),
    durableFootprintBytes: state.btcFootprintBytes ?? 0,
    durableFootprintCapBytes: Math.min(Math.max(Number(env.MAX_FOOTPRINT_BYTES) || 150_000_000, 50_000_000), 200_000_000),
    durableBtcGreekBytes: (await env.SNAPSHOTS.get<{ bytes?: number }>('meta/durable-btc-greek-bytes', 'json'))?.bytes ?? 0,
    durableBtcGreekCapBytes: Math.min(Math.max(Number(env.MAX_BTC_GREEK_BYTES) || 100_000_000, 50_000_000), 150_000_000),
    status: state.status ?? {},
  };
}

async function handleBtcFootprintHistory(request: Request, env: Env): Promise<Response> {
  const url = new URL(request.url);
  const from = url.searchParams.get('from') ?? '1970-01-01';
  const to = url.searchParams.get('to') ?? '9999-12-31';
  const limit = Math.min(Math.max(Number(url.searchParams.get('limit')) || 500, 1), MAX_LIMIT);
  const cursor = decodeCursor(url.searchParams.get('cursor'));
  if (!/^\d{4}-\d{2}-\d{2}$/.test(from) || !/^\d{4}-\d{2}-\d{2}$/.test(to) || from > to) {
    return Response.json({ error: 'Use valid from/to dates in YYYY-MM-DD format.' }, { status: 400 });
  }
  const prefix = 'footprint/BTCUSDT/1m/';
  const keys: Array<{ name: string }> = [];
  let listCursor: string | undefined;
  do {
    const page = await env.SNAPSHOTS.list({ prefix, limit: 1000, cursor: listCursor });
    keys.push(...page.keys.filter((item) => {
      const day = item.name.slice(prefix.length, prefix.length + 10);
      return day >= from && day <= to;
    }));
    listCursor = page.list_complete ? undefined : page.cursor;
  } while (listCursor);
  const rows: BtcFootprintRow[] = [];
  let nextCursor: string | undefined;
  for (const item of keys) {
    if (cursor && item.name < cursor.key) continue;
    if (cursor && item.name === cursor.key && cursor.row === Number.MAX_SAFE_INTEGER) continue;
    const payload = await env.SNAPSHOTS.get<{ rows?: BtcFootprintRow[] }>(item.name, 'json');
    const storedRows = payload?.rows ?? [];
    const startAt = cursor?.key === item.name && cursor.row !== Number.MAX_SAFE_INTEGER ? cursor.row : 0;
    for (let index = startAt; index < storedRows.length; index += 1) {
      rows.push(storedRows[index]);
      if (rows.length === limit) {
        nextCursor = index + 1 < storedRows.length
          ? encodeCursor(item.name, index + 1)
          : encodeCursor(item.name, Number.MAX_SAFE_INTEGER);
        break;
      }
    }
    if (rows.length === limit) break;
  }
  return Response.json({ rows, sourceId: 'binance-btc-worker-footprint', venue: 'Binance Spot', interval: '1m', fetchedAt: new Date().toISOString(), nextCursor });
}

async function handleBtcFootprintHistory(request: Request, env: Env): Promise<Response> {
  const url = new URL(request.url);
  const from = url.searchParams.get('from') ?? '1970-01-01';
  const to = url.searchParams.get('to') ?? '9999-12-31';
  const limit = Math.min(Math.max(Number(url.searchParams.get('limit')) || 500, 1), MAX_LIMIT);
  const cursor = decodeCursor(url.searchParams.get('cursor'));
  if (!/^\\d{4}-\\d{2}-\\d{2}$/.test(from) || !/^\\d{4}-\\d{2}-\\d{2}$/.test(to) || from > to) {
    return Response.json({ error: 'Use valid from/to dates in YYYY-MM-DD format.' }, { status: 400 });
  }
  const prefix = 'footprint/BTCUSDT/1m/';
  const keys: Array<{ name: string }> = [];
  let listCursor: string | undefined;
  do {
    const page = await env.SNAPSHOTS.list({ prefix, limit: 1000, cursor: listCursor });
    keys.push(...page.keys.filter((item) => {
      const day = item.name.slice(prefix.length, prefix.length + 10);
      return day >= from && day <= to;
    }));
    listCursor = page.list_complete ? undefined : page.cursor;
  } while (listCursor);
  const rows: BtcFootprintRow[] = [];
  let nextCursor: string | undefined;
  for (const item of keys) {
    if (cursor && item.name < cursor.key) continue;
    if (cursor && item.name === cursor.key && cursor.row === Number.MAX_SAFE_INTEGER) continue;
    const payload = await env.SNAPSHOTS.get<{ rows?: BtcFootprintRow[] }>(item.name, 'json');
    const storedRows = payload?.rows ?? [];
    const startAt = cursor?.key === item.name && cursor.row !== Number.MAX_SAFE_INTEGER ? cursor.row : 0;
    for (let index = startAt; index < storedRows.length; index += 1) {
      rows.push(storedRows[index]);
      if (rows.length === limit) {
        nextCursor = index + 1 < storedRows.length
          ? encodeCursor(item.name, index + 1)
          : encodeCursor(item.name, Number.MAX_SAFE_INTEGER);
        break;
      }
    }
    if (rows.length === limit) break;
  }
  return Response.json({ rows, sourceId: 'binance-btc-worker-footprint', venue: 'Binance Spot', interval: '1m', fetchedAt: new Date().toISOString(), nextCursor });
}

async function handleBtcHistory(request: Request, env: Env): Promise<Response> {
  const url = new URL(request.url);
  const from = url.searchParams.get('from') ?? '1970-01-01';
  const to = url.searchParams.get('to') ?? '9999-12-31';
  const limit = Math.min(Math.max(Number(url.searchParams.get('limit')) || 500, 1), MAX_LIMIT);
  const cursor = decodeCursor(url.searchParams.get('cursor'));
  if (!/^\d{4}-\d{2}-\d{2}$/.test(from) || !/^\d{4}-\d{2}-\d{2}$/.test(to) || from > to) {
    return Response.json({ error: 'Use valid from/to dates in YYYY-MM-DD format.' }, { status: 400 });
  }
  const prefix = 'bars/BTCUSDT/1m/';
  const keys: Array<{ name: string }> = [];
  let listCursor: string | undefined;
  do {
    const page = await env.SNAPSHOTS.list({ prefix, limit: 1000, cursor: listCursor, ...(!listCursor ? { start: `${prefix}${from}` } : {}) });
    keys.push(...page.keys.filter((item) => {
      const day = item.name.slice(prefix.length, prefix.length + 10);
      return day >= from && day <= to;
    }));
    listCursor = page.list_complete ? undefined : page.cursor;
  } while (listCursor);
  const rows: Array<Record<string, number>> = [];
  let nextCursor: string | undefined;
  for (let fileIndex = 0; fileIndex < keys.length; fileIndex += 1) {
    const key = keys[fileIndex].name;
    if (cursor && key < cursor.key) continue;
    if (cursor && key === cursor.key && cursor.row === Number.MAX_SAFE_INTEGER) continue;
    const payload = await env.SNAPSHOTS.get<{ bars?: Array<Record<string, number>> }>(key, 'json');
    const bars = payload?.bars ?? [];
    const startAt = cursor?.key === key && cursor.row !== Number.MAX_SAFE_INTEGER ? cursor.row : 0;
    for (let index = startAt; index < bars.length; index += 1) {
      const bar = bars[index];
      const day = new Date(Number(bar.t)).toISOString().slice(0, 10);
      if (day >= from && day <= to) rows.push(bar);
      if (rows.length === limit) {
        const hasMoreInFile = bars.slice(index + 1).some((item) => {
          const itemDay = new Date(Number(item.t)).toISOString().slice(0, 10);
          return itemDay >= from && itemDay <= to;
        });
        if (hasMoreInFile) nextCursor = encodeCursor(key, index + 1);
        else if (fileIndex + 1 < keys.length) nextCursor = encodeCursor(keys[fileIndex + 1].name, 0);
        break;
      }
    }
    if (rows.length === limit) break;
  }
  rows.sort((a, b) => Number(a.t) - Number(b.t));
  return Response.json({ rows, sourceId: 'binance-btc-worker', venue: 'Binance Spot', interval: '1m', fetchedAt: new Date().toISOString(), nextCursor });
}
async function handleHistory(request: Request, env: Env): Promise<Response> {
  const url = new URL(request.url);
  const symbol = (url.searchParams.get('symbol') ?? '').toUpperCase();
  const from = url.searchParams.get('from') ?? '1970-01-01';
  const to = url.searchParams.get('to') ?? '9999-12-31';
  const limit = Math.min(Math.max(Number(url.searchParams.get('limit')) || 500, 1), MAX_LIMIT);
  const cursor = decodeCursor(url.searchParams.get('cursor'));
  if (!OPTION_SYMBOLS.includes(symbol as typeof OPTION_SYMBOLS[number])) return Response.json({ error: 'Supported symbols: SPY, QQQ, GLD, BTC.' }, { status: 400 });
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
  return Response.json({ rows, sourceId: symbol === 'BTC' ? 'deribit-btc-model-greeks' : 'alpaca-indicative-collector', fetchedAt: new Date().toISOString(), nextCursor });
}

export default {
  async scheduled(_controller: ScheduledController, env: Env): Promise<void> {
    const state = await env.SNAPSHOTS.get<CollectorState>('meta/collector-state', 'json') ?? {};
    state.status = state.status ?? {};
    const completedAt = () => new Date().toISOString();
    try {
      const result = await collectBtcBars(env, state);
      if (!result.stopped) state.status.btcBars = { ok: true, completedAt: completedAt(), detail: result };
      console.log(JSON.stringify({ event: 'btc_bar_collector_run', completedAt: completedAt(), ...result }));
    } catch (error) {
      const detail = error instanceof Error ? error.message : String(error);
      state.status.btcBars = { ok: false, completedAt: completedAt(), error: detail };
      console.warn(`BTC collector: ${detail}`);
    }
    try {
      const result = await collectBtcAggTrades(env, state);
      if (!result.stopped) state.status.btcFootprint = { ok: true, completedAt: completedAt(), detail: result };
      console.log(JSON.stringify({ event: 'btc_footprint_collector_run', completedAt: completedAt(), ...result }));
    } catch (error) {
      const detail = error instanceof Error ? error.message : String(error);
      state.status.btcFootprint = { ok: false, completedAt: completedAt(), error: detail };
      console.warn(`BTC footprint collector: ${detail}`);
    }

    try {
      const result = await collectDeribitBtcOptions(env, state);
      if (!result.stopped) state.status.btcGreeks = { ok: true, completedAt: completedAt(), detail: result };
      console.log(JSON.stringify({ event: 'btc_greeks_daily_run', completedAt: completedAt(), ...result }));
    } catch (error) {
      const detail = error instanceof Error ? error.message : String(error);
      state.status.btcGreeks = { ok: false, completedAt: completedAt(), error: detail };
      console.warn(`Deribit BTC Greek collector: ${detail}`);
    }

    if (env.ALPACA_API_KEY && env.ALPACA_API_SECRET) {
      const nyNow = new Date(new Date().toLocaleString('en-US', { timeZone: 'America/New_York' }));
      const weekday = nyNow.getDay();
      const minuteOfDay = nyNow.getHours() * 60 + nyNow.getMinutes();
      if (weekday !== 0 && weekday !== 6 && minuteOfDay >= 570 && minuteOfDay < 960) {
        const dailyWindow = minuteOfDay >= 950 && minuteOfDay < 955;
        const symbols = dailyWindow
          ? ['SPY', 'QQQ', 'GLD']
          : (env.SYMBOLS ?? 'SPY,QQQ,GLD').split(',').map((value) => value.trim().toUpperCase()).filter((value) => ['SPY', 'QQQ', 'GLD'].includes(value)).slice(0, 3);
        const selected = dailyWindow
          ? symbols
          : [symbols.length ? symbols[Math.floor(nyNow.getMinutes() / 5) % symbols.length] : 'SPY'];
        for (const symbol of selected) {
          try {
            const result = await collectSymbol(symbol, env, state, dailyWindow);
            state.status[`options-${symbol}`] = { ok: true, completedAt: completedAt(), detail: result };
            console.log(JSON.stringify({ event: dailyWindow ? 'daily_option_snapshot' : 'collector_run', symbol, completedAt: completedAt(), ...result }));
          } catch (error) {
            const detail = error instanceof Error ? error.message : String(error);
            state.status[`options-${symbol}`] = { ok: false, completedAt: completedAt(), error: detail };
            console.warn(`Alpaca ${symbol} collector: ${detail}`);
          }
        }
      }
    } else {
      state.status.options = { ok: false, completedAt: completedAt(), error: 'Alpaca Worker secrets are not configured.' };
    }
    await env.SNAPSHOTS.put('meta/collector-state', JSON.stringify(state));
  },
  async fetch(request: Request, env: Env): Promise<Response> {
    const url = new URL(request.url);
    if (url.pathname === '/health') {
      if (!authorized(request, env)) return new Response('Unauthorized', { status: 401 });
      const coverage = await buildCoverage(env);
      return Response.json({
        ok: true,
        provider: 'Alpaca indicative ETF Greeks + Deribit BTC options Greeks + Binance BTC spot candles and trade footprint',
        delayedMinutes: 15,
        symbols: ['SPY', 'QQQ', 'GLD', 'BTC'],
        coverage,
      });
    }
    if (url.pathname === '/options-history') {
      if (!authorized(request, env)) return new Response('Unauthorized', { status: 401 });
      return handleHistory(request, env);
    }
    if (url.pathname === '/btc-history') {
      if (!authorized(request, env)) return new Response('Unauthorized', { status: 401 });
      return handleBtcHistory(request, env);
    }
    if (url.pathname === '/btc-footprint-history') {
      if (!authorized(request, env)) return new Response('Unauthorized', { status: 401 });
      return handleBtcFootprintHistory(request, env);
    }
    return new Response('Not found', { status: 404 });
  },
};

