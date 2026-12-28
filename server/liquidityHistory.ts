import fs from 'fs';
import path from 'path';
import zlib from 'zlib';
import { DATA_ROOT, ensureDataDirs, sanitizeToken } from './dataPaths.ts';
import type { DepthHistoryFrame } from '../src/lib/quantMath.ts';

const SAVED_LEVELS_PER_SIDE = 12;
const MAX_QUERY_DAYS = 2_000;

export interface SavedLiquidityDepthFrame extends DepthHistoryFrame {
  source: string;
}

export interface LiquidityHistoryCoverage {
  symbol: string;
  days: string[];
  frame_count: number;
  verified_frame_count: number;
  earliest_date: string | null;
  latest_date: string | null;
  source_note: string;
}

function getSymbolDir(symbol: string): string {
  return path.join(DATA_ROOT, 'LiquidityHistory', sanitizeToken(symbol) || 'OTHER');
}

function getDayPath(symbol: string, date: string, compressed: boolean): string {
  return path.join(getSymbolDir(symbol), `${sanitizeToken(symbol)}_depth_${date}.jsonl${compressed ? '.gz' : ''}`);
}

function isDate(value: string): boolean {
  return /^\d{4}-\d{2}-\d{2}$/.test(value);
}

function readDay(symbol: string, date: string, maxFrames = 2_000): SavedLiquidityDepthFrame[] {
  if (!isDate(date)) return [];
  const gzPath = getDayPath(symbol, date, true);
  const plainPath = getDayPath(symbol, date, false);
  try {
    const raw = fs.existsSync(gzPath)
      ? zlib.gunzipSync(fs.readFileSync(gzPath)).toString('utf8')
      : fs.existsSync(plainPath)
        ? fs.readFileSync(plainPath, 'utf8')
        : '';
    const frames: SavedLiquidityDepthFrame[] = [];
    for (const line of raw.split('\n')) {
      if (!line) continue;
      try {
        const frame = JSON.parse(line) as SavedLiquidityDepthFrame;
        if (Number.isFinite(frame.t) && Array.isArray(frame.bids) && Array.isArray(frame.asks)) frames.push(frame);
      } catch {
        // Ignore a partially written final line and continue with valid samples.
      }
    }
    const boundedMax = Math.max(1, Math.floor(maxFrames));
    if (frames.length <= boundedMax) return frames;
    if (boundedMax === 1) return [frames[frames.length - 1]];
    const step = (frames.length - 1) / (boundedMax - 1);
    return Array.from({ length: boundedMax }, (_, index) => frames[Math.round(index * step)]);
  } catch {
    return [];
  }
}

export function getLiquidityHistoryCoverage(symbol: string): LiquidityHistoryCoverage {
  ensureDataDirs();
  const normalized = sanitizeToken(symbol);
  const dir = getSymbolDir(normalized);
  const dates = new Set<string>();
  const framesByDate = new Map<string, SavedLiquidityDepthFrame[]>();
  if (fs.existsSync(dir)) {
    for (const name of fs.readdirSync(dir)) {
      const match = new RegExp(`^${normalized}_depth_(\\d{4}-\\d{2}-\\d{2})\\.jsonl(?:\\.gz)?$`).exec(name);
      if (!match) continue;
      dates.add(match[1]);
      framesByDate.set(match[1], readDay(normalized, match[1], 100_000));
    }
  }

  // DOM exports are saved separately from the normalized LiquidityHistory archive.
  // Include their dates too, preferring the larger frame set if both formats exist.
  const domDir = path.join(DATA_ROOT, 'DOM', normalized);
  if (fs.existsSync(domDir)) {
    for (const name of fs.readdirSync(domDir)) {
      const match = new RegExp(`^${normalized}_dom_depth_(\\d{4}-\\d{2}-\\d{2})\\.(json|json\\.gz|csv)$`, 'i').exec(name);
      if (!match) continue;
      const date = match[1];
      if (!isDate(date)) continue;
      dates.add(date);
      if (match[2].toLowerCase() === 'csv') {
        if (!framesByDate.has(date)) framesByDate.set(date, []);
        continue;
      }
      try {
        const fullPath = path.join(domDir, name);
        const raw = name.toLowerCase().endsWith('.gz')
          ? zlib.gunzipSync(fs.readFileSync(fullPath)).toString('utf8')
          : fs.readFileSync(fullPath, 'utf8');
        const parsed = JSON.parse(raw) as Record<string, unknown>;
        const history = Array.isArray(parsed.history_frames) ? parsed.history_frames : null;
        const domFrames: SavedLiquidityDepthFrame[] = (history || [parsed]).flatMap((entry) => {
          if (!entry || typeof entry !== 'object') return [];
          const candidate = entry as Record<string, unknown>;
          const toLevels = (rows: unknown): Array<[number, number]> => Array.isArray(rows)
            ? rows.flatMap((row) => {
                if (Array.isArray(row) && Number.isFinite(Number(row[0])) && Number.isFinite(Number(row[1]))) {
                  return [[Number(row[0]), Number(row[1])]];
                }
                if (row && typeof row === 'object') {
                  const level = row as Record<string, unknown>;
                  const price = Number(level.price);
                  const size = Number(level.size ?? level.quantity ?? level.qty);
                  if (Number.isFinite(price) && Number.isFinite(size)) return [[price, size]];
                }
                return [];
              })
            : [];
          const bids = toLevels(candidate.bids);
          const asks = toLevels(candidate.asks);
          const timestamp = Number(candidate.t ?? candidate.timestamp_ms ?? candidate.ts ?? Date.parse(`${date}T12:00:00Z`));
          if (!Number.isFinite(timestamp) || (!bids.length && !asks.length)) return [];
          return [{ t: timestamp, bids, asks, source: typeof candidate.source === 'string' ? candidate.source : 'archive-source-unrecorded' }];
        });
        const existing = framesByDate.get(date) || [];
        if (domFrames.length > existing.length) framesByDate.set(date, domFrames);
        else if (!existing.length && !domFrames.length) framesByDate.set(date, []);
      } catch {
        // Ignore malformed exports; the dated filename still records that an export exists.
      }
    }
  }

  const sortedDays = [...dates].sort();
  const frames = sortedDays.flatMap((date) => framesByDate.get(date) || []);
  const verifiedFrameCount = frames.filter((frame) =>
    frame.source === 'Binance Spot L2' || frame.source === 'NinjaTrader CME L2',
  ).length;
  const unverifiedFrameCount = frames.length - verifiedFrameCount;
  const sourceNote = unverifiedFrameCount > 0
    ? `${unverifiedFrameCount.toLocaleString()} snapshot(s) have no verified feed-source metadata.`
    : verifiedFrameCount > 0
      ? 'Feed source is recorded for every snapshot.'
      : 'No stored depth snapshots.';

  return {
    symbol: normalized,
    days: sortedDays,
    frame_count: frames.length,
    verified_frame_count: verifiedFrameCount,
    earliest_date: sortedDays[0] || null,
    latest_date: sortedDays[sortedDays.length - 1] || null,
    source_note: sourceNote,
  };
}

export function saveLiquidityDepthSample(
  symbol: string,
  frame: DepthHistoryFrame,
  source: string,
): boolean {
  if (!Number.isFinite(frame.t) || (!frame.bids?.length && !frame.asks?.length)) return false;
  ensureDataDirs();
  const date = new Date(frame.t).toISOString().slice(0, 10);
  const dir = getSymbolDir(symbol);
  fs.mkdirSync(dir, { recursive: true });
  const compressedPath = getDayPath(symbol, date, true);
  const plainPath = getDayPath(symbol, date, false);
  if (fs.existsSync(compressedPath)) return false;

  const sample: SavedLiquidityDepthFrame = {
    t: frame.t,
    source,
    bids: frame.bids.slice(0, SAVED_LEVELS_PER_SIDE),
    asks: frame.asks.slice(0, SAVED_LEVELS_PER_SIDE),
  };
  try {
    fs.appendFileSync(plainPath, `${JSON.stringify(sample)}\n`, 'utf8');
    return true;
  } catch {
    return false;
  }
}

function compressCompletedDay(symbol: string, date: string): void {
  if (!isDate(date)) return;
  const plainPath = getDayPath(symbol, date, false);
  const compressedPath = getDayPath(symbol, date, true);
  if (!fs.existsSync(plainPath) || fs.existsSync(compressedPath)) return;
  try {
    const bytes = zlib.gzipSync(fs.readFileSync(plainPath), { level: 6 });
    fs.writeFileSync(compressedPath, bytes);
    fs.unlinkSync(plainPath);
  } catch {
    // Preserve the plain file if compression fails; readers support both formats.
  }
}

export function finalizePreviousLiquidityDay(symbol: string, currentDate: string): void {
  if (!isDate(currentDate)) return;
  const previous = new Date(`${currentDate}T00:00:00.000Z`);
  previous.setUTCDate(previous.getUTCDate() - 1);
  compressCompletedDay(symbol, previous.toISOString().slice(0, 10));
}

export function loadLiquidityDepthHistory(
  symbol: string,
  fromTs?: number,
  toTs?: number,
  maxFrames = 20_000,
): SavedLiquidityDepthFrame[] {
  ensureDataDirs();
  const now = Date.now();
  const lo = Number.isFinite(fromTs) ? Math.max(0, Number(fromTs)) : now - 2_000 * 86_400_000;
  const hi = Number.isFinite(toTs) ? Math.min(now + 60_000, Number(toTs)) : now;
  if (hi < lo) return [];
  const first = new Date(lo).toISOString().slice(0, 10);
  const last = new Date(hi).toISOString().slice(0, 10);
  const firstMs = Date.parse(`${first}T00:00:00.000Z`);
  const dayCount = Math.min(MAX_QUERY_DAYS + 1, Math.floor((Date.parse(`${last}T00:00:00.000Z`) - firstMs) / 86_400_000) + 1);
  const boundedMax = Math.max(1, Math.min(100_000, Math.floor(maxFrames)));
  const perDayMax = Math.max(1, Math.ceil(boundedMax / Math.max(1, dayCount)));
  const sampled: SavedLiquidityDepthFrame[] = [];
  for (let index = 0; index < dayCount; index += 1) {
    const date = new Date(firstMs + index * 86_400_000).toISOString().slice(0, 10);
    for (const frame of readDay(symbol, date, perDayMax)) {
      if (frame.t >= lo && frame.t <= hi) sampled.push(frame);
    }
  }
  sampled.sort((a, b) => a.t - b.t);
  if (sampled.length <= boundedMax) return sampled;
  if (boundedMax === 1) return [sampled[sampled.length - 1]];
  const step = (sampled.length - 1) / (boundedMax - 1);
  return Array.from({ length: boundedMax }, (_, index) => sampled[Math.round(index * step)]);
}


