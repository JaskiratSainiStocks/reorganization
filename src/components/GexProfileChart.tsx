import { useMemo, useState, type MouseEvent } from 'react';
import { computeStrikeGexAndDexAccuracyPct, type GexStrikeRow, type GexSurfacePoint, type OptionRow } from '../lib/quantMath';
import {
  getButterflyCloudMeta,
  readSavedButterflyPair,
  writeLocalButterflyPair,
  isButterflyCloudId,
  DEFAULT_MARKET_FEED_BUTTERFLY_CLOUDS,
  readLocalMarketFeedButterflyClouds,
  writeLocalMarketFeedButterflyClouds,
  sanitizeButterflyCloudList,
  type ButterflyCloudId,
  type ButterflyCloudPair,
} from '../lib/butterflyCloudPrefs';
import { ButterflyCloudInlineSetup, ButterflyCloudListManagerInline, ButterflyCloudSelectorInline } from './ButterflyCloudPicker';

type ProfileHorizon = 'all' | '2' | '7' | '30' | '90';

interface FeedProfileData {
  rows: GexStrikeRow[];
  surface?: GexSurfacePoint[];
  callWallNq: number | null;
  putWallNq: number | null;
  gammaFlipNq: number | null;
}

interface GexProfileChartProps {
  rows: GexStrikeRow[];
  surface?: GexSurfacePoint[];
  nqSpot: number;
  callWallNq: number | null;
  putWallNq: number | null;
  gammaFlipNq: number | null;
  chain?: OptionRow[];
  underlyingSpot?: number;
  symbolLabel?: string;
  feedModeBadge?: string;
  title?: string;
  delayedData?: FeedProfileData;
  staticData?: FeedProfileData;
  cloudPrefs?: Record<string, unknown>;
  onCloudPrefsChange?: (prefs: Record<string, unknown>) => void;
  maxClouds?: number;
}

const PUT_COLOR = '#a855f7'; // Purple (Put Gamma / - Delta)
const CALL_COLOR = '#fcd34d'; // Warm gold/cream (Call Gamma / + Delta)
const NET_COLOR = '#e11d48'; // Crimson/pink (Net Gamma / Net Delta)

function formatStrikePrice(px: number): string {
  if (Math.abs(px) >= 1000) return px.toLocaleString(undefined, { minimumFractionDigits: 0, maximumFractionDigits: 1 });
  return px.toLocaleString(undefined, { minimumFractionDigits: 2, maximumFractionDigits: 2 });
}

function formatSignedCompact(val: number): string {
  const abs = Math.abs(val);
  const sign = val < 0 ? '-' : val > 0 ? '+' : '';
  if (abs >= 1_000_000_000) return `${sign}${(abs / 1_000_000_000).toFixed(abs >= 10_000_000_000 ? 1 : 2)}B`;
  if (abs >= 1_000_000) return `${sign}${(abs / 1_000_000).toFixed(abs >= 100_000_000 ? 0 : abs >= 10_000_000 ? 1 : 2)}M`;
  if (abs >= 1_000) return `${sign}${(abs / 1_000).toFixed(abs >= 100_000 ? 0 : 1)}K`;
  if (abs === 0) return '0';
  return `${sign}${abs.toFixed(0)}`;
}

function accuracyColorClass(pct: number): string {
  if (pct >= 85) return 'text-emerald-400';
  if (pct >= 70) return 'text-sky-400';
  return 'text-amber-400';
}

interface ButterflyRowItem {
  key: string;
  strike: number;
  nqStrike: number;
  putVal: number | null;
  callVal: number | null;
  netVal: number;
  callOi: number;
  putOi: number;
  accPct: number;
  accReason: string;
  isSpot: boolean;
  isCw: boolean;
  isPw: boolean;
  isFlip: boolean;
}

interface ButterflyPanelProps {
  cloudId: ButterflyCloudId;
  symbolLabel: string;
  putLabel: string;
  callLabel: string;
  netLabel: string;
  items: ButterflyRowItem[];
}

function ExposureButterflyPanel({
  cloudId,
  symbolLabel,
  putLabel,
  callLabel,
  netLabel,
  items,
}: ButterflyPanelProps) {
  const [hovered, setHovered] = useState<{ item: ButterflyRowItem; x: number; y: number } | null>(null);
  const meta = getButterflyCloudMeta(cloudId);

  const hasSplitLegs = useMemo(
    () => items.some((it) => it.putVal !== null || it.callVal !== null),
    [items],
  );

  const maxAbs = useMemo(() => {
    let m = 1;
    for (const it of items) {
      if (it.putVal !== null) m = Math.max(m, Math.abs(it.putVal));
      if (it.callVal !== null) m = Math.max(m, Math.abs(it.callVal));
      m = Math.max(m, Math.abs(it.netVal));
    }
    return m * 1.02;
  }, [items]);

  const toPct = (v: number) => Math.max(0, Math.min(49.5, (Math.abs(v) / maxAbs) * 49.5));

  const onRowMove = (item: ButterflyRowItem, e: MouseEvent<HTMLDivElement>) => {
    setHovered({ item, x: e.clientX, y: e.clientY });
  };

  return (
    <div className="relative rounded-lg border border-[#1f2937] bg-[#131823] text-slate-100 overflow-hidden">
      {/* Minimal clean header (no numbers or clutter on bars) */}
      <div className="px-2.5 pt-2 pb-1 flex flex-wrap items-center justify-between gap-1.5 border-b border-[#1c2534]">
        <span className="text-[11px] font-semibold tracking-tight text-slate-100 truncate">
          {meta.label} — {symbolLabel}
        </span>
        <div className="flex items-center gap-2 text-[9px] text-slate-300 whitespace-nowrap">
          {hasSplitLegs && (
            <>
              <span className="inline-flex items-center gap-1">
                <span className="w-1.5 h-1.5 rounded-full inline-block" style={{ backgroundColor: PUT_COLOR }} />
                {putLabel}
              </span>
              <span className="inline-flex items-center gap-1">
                <span className="w-1.5 h-1.5 rounded-full inline-block" style={{ backgroundColor: CALL_COLOR }} />
                {callLabel}
              </span>
            </>
          )}
          <span className="inline-flex items-center gap-1">
            <span className="w-1.5 h-1.5 rounded-full inline-block" style={{ backgroundColor: NET_COLOR }} />
            {netLabel}
          </span>
        </div>
      </div>

      {/* Pure zero-text butterfly cloud plot */}
      <div
        className="px-1.5 pb-2 pt-1"
        onMouseLeave={() => setHovered(null)}
      >
        <div className="relative max-h-[540px] overflow-y-auto">
          {/* Thin center zero spine */}
          <div
            className="absolute top-0 bottom-0 w-px bg-slate-500/45 pointer-events-none z-10"
            style={{ left: '50%' }}
          />
          {items.length === 0 ? (
            <div className="flex min-h-28 items-center justify-center px-4 text-center text-[11px] text-slate-400">
              {cloudId === 'iv_walls'
                ? 'No option-chain IV rows are available for this market and snapshot. IV Walls needs option-chain data with implied volatility.'
                : 'No data is available for this butterfly cloud in the selected snapshot.'}
            </div>
          ) : items.map((it) => {
            const isHov = hovered?.item.key === it.key;
            const minDrawVal = maxAbs * 0.001;
            const putW = it.putVal !== null && it.putVal < -minDrawVal ? toPct(it.putVal) : 0;
            const callW = it.callVal !== null && it.callVal > minDrawVal ? toPct(it.callVal) : 0;
            const netW = Math.abs(it.netVal) > minDrawVal ? toPct(it.netVal) : 0;
            const netNeg = it.netVal < 0;

            return (
              <div
                key={it.key}
                onMouseEnter={(e) => onRowMove(it, e)}
                onMouseMove={(e) => onRowMove(it, e)}
                className={`relative h-[11px] w-full flex items-center cursor-crosshair transition-colors ${
                  isHov ? 'bg-white/[0.10]' : it.isSpot ? 'bg-sky-400/[0.10]' : ''
                }`}
              >
                {/* Put wing (LEFT of 0, purple — thin & long) */}
                {putW > 0 && (
                  <div
                    className="absolute h-[5.5px] rounded-l-[1px]"
                    style={{
                      right: '50%',
                      width: `${putW}%`,
                      backgroundColor: PUT_COLOR,
                      opacity: isHov ? 1 : 0.9,
                    }}
                  />
                )}

                {/* Call wing (RIGHT of 0, warm gold — thin & long) */}
                {callW > 0 && (
                  <div
                    className="absolute h-[5.5px] rounded-r-[1px]"
                    style={{
                      left: '50%',
                      width: `${callW}%`,
                      backgroundColor: CALL_COLOR,
                      opacity: isHov ? 1 : 0.92,
                    }}
                  />
                )}

                {/* Net overlay bar (crisp crimson bar matching exact reference height) */}
                {netW > 0 && (
                  <div
                    className={`absolute h-[5.5px] ${netNeg ? 'rounded-l-[1px]' : 'rounded-r-[1px]'}`}
                    style={{
                      ...(netNeg ? { right: '50%' } : { left: '50%' }),
                      width: `${netW}%`,
                      backgroundColor: NET_COLOR,
                      opacity: isHov ? 1 : 0.98,
                    }}
                  />
                )}
              </div>
            );
          })}
        </div>
      </div>

      {/* Hover-only floating tooltip (all numbers/letters appear strictly on hover!) */}
      {hovered && (
        <div
          className="fixed z-[130] pointer-events-none rounded-lg border border-slate-600/80 bg-[#0b0f17]/95 backdrop-blur-sm px-3 py-2 text-[10.5px] font-mono tabular-nums shadow-2xl min-w-[205px]"
          style={{
            left: Math.min(typeof window !== 'undefined' ? window.innerWidth - 230 : hovered.x + 14, hovered.x + 14),
            top: Math.max(12, Math.min(typeof window !== 'undefined' ? window.innerHeight - 140 : hovered.y - 24, hovered.y - 24)),
          }}
        >
          <div className="flex items-center justify-between gap-2 pb-1 mb-1 border-b border-slate-700/70">
            <span className="font-semibold text-slate-100">{meta.label}</span>
            <span className="text-slate-300">
              {formatStrikePrice(hovered.item.nqStrike)}
              <span className="text-slate-500 ml-1">({hovered.item.strike})</span>
            </span>
          </div>
          <div className="space-y-0.5">
            {hovered.item.isCw && <div className="text-[9.5px] text-emerald-400 font-semibold">Call Wall</div>}
            {hovered.item.isPw && <div className="text-[9.5px] text-rose-400 font-semibold">Put Wall</div>}
            {hovered.item.isFlip && <div className="text-[9.5px] text-amber-400 font-semibold">Gamma Flip</div>}
            {hovered.item.isSpot && <div className="text-[9.5px] text-sky-400 font-semibold">Nearest to Spot</div>}
            {hovered.item.putVal !== null && (
              <div className="flex justify-between gap-3">
                <span style={{ color: '#c084fc' }}>{putLabel}</span>
                <span className="text-slate-100">{cloudId === 'iv_walls' ? `${Math.abs(hovered.item.putVal).toFixed(1)}%` : formatSignedCompact(hovered.item.putVal)}</span>
              </div>
            )}
            {hovered.item.callVal !== null && (
              <div className="flex justify-between gap-3">
                <span style={{ color: '#fcd34d' }}>{callLabel}</span>
                <span className="text-slate-100">{cloudId === 'iv_walls' ? `${hovered.item.callVal.toFixed(1)}%` : formatSignedCompact(hovered.item.callVal)}</span>
              </div>
            )}
            <div className="flex justify-between gap-3">
              <span style={{ color: '#fb7185' }}>{netLabel}</span>
              <span className="text-slate-100 font-semibold">{cloudId === 'iv_walls' ? `${hovered.item.netVal > 0 ? '+' : ''}${hovered.item.netVal.toFixed(1)} pp` : formatSignedCompact(hovered.item.netVal)}</span>
            </div>
            <div className="flex justify-between gap-3 pt-1 mt-1 border-t border-slate-800 text-slate-400">
              <span>OI C:{hovered.item.callOi.toLocaleString()} P:{hovered.item.putOi.toLocaleString()}</span>
              {cloudId !== 'iv_walls' && (
                <span className={accuracyColorClass(hovered.item.accPct)}>{hovered.item.accPct.toFixed(0)}%</span>
              )}
            </div>
          </div>
        </div>
      )}
    </div>
  );
}

function applyHorizon(
  base: FeedProfileData,
  dteHorizon: ProfileHorizon,
  nqSpot: number,
): FeedProfileData {
  const surface = base.surface || [];
  if (dteHorizon === 'all' || !surface.length) return base;
  const maxDte = Number(dteHorizon);
  const filteredPts = surface.filter((p) => Number.isFinite(p.dte_days) && p.dte_days <= maxDte);
  if (filteredPts.length < 4) return base;

  const baseByStrike = new Map<number, GexStrikeRow>();
  for (const r of base.rows) baseByStrike.set(Math.round(r.strike * 100), r);
  const byStrike = new Map<number, GexStrikeRow>();
  for (const p of filteredPts) {
    const k = Math.round(p.strike * 100);
    const b = baseByStrike.get(k);
    const cur = byStrike.get(k);
    const dexVal =
      typeof p.net_dex === 'number' && Number.isFinite(p.net_dex)
        ? p.net_dex
        : b && Math.abs(b.gex) > 1
          ? p.net_gex * Math.max(-8, Math.min(8, b.dex / b.gex))
          : 0;
    if (!cur) {
      byStrike.set(k, {
        strike: p.strike,
        nq_strike: p.nq_strike,
        call_oi: p.call_oi,
        put_oi: p.put_oi,
        gex: p.net_gex,
        dex: dexVal,
        status: b?.status,
      });
    } else {
      cur.call_oi += p.call_oi;
      cur.put_oi += p.put_oi;
      cur.gex += p.net_gex;
      cur.dex += dexVal;
    }
  }
  const agg = [...byStrike.values()].sort((a, b) => a.nq_strike - b.nq_strike);
  let cw: number | null = null;
  let maxPos = 0;
  let pw: number | null = null;
  let maxNeg = 0;
  let flip: number | null = null;
  for (let i = 0; i < agg.length; i++) {
    const r = agg[i];
    if (r.gex > maxPos) {
      maxPos = r.gex;
      cw = r.nq_strike;
    }
    if (r.gex < maxNeg) {
      maxNeg = r.gex;
      pw = r.nq_strike;
    }
    if (i > 0) {
      const prev = agg[i - 1];
      if ((prev.gex < 0 && r.gex >= 0) || (prev.gex > 0 && r.gex <= 0)) {
        const denom = r.gex - prev.gex;
        const t = Math.abs(denom) > 1e-6 ? -prev.gex / denom : 0.5;
        const cand = prev.nq_strike + (r.nq_strike - prev.nq_strike) * t;
        if (flip === null || (nqSpot > 0 && Math.abs(cand - nqSpot) < Math.abs(flip - nqSpot))) {
          flip = Number(cand.toFixed(2));
        }
      }
    }
  }
  return { rows: agg, surface, callWallNq: cw, putWallNq: pw, gammaFlipNq: flip };
}

function buildButterflyItems(
  feed: FeedProfileData,
  metric: 'gex' | 'dex',
  maxRows: number,
  nqSpot: number,
  chain: OptionRow[],
  underlyingSpot: number,
): ButterflyRowItem[] {
  const wallTol = Math.max(nqSpot * 0.0005, 0.05);
  const rows = feed.rows || [];
  if (!rows.length) return [];

  const byDistance =
    nqSpot > 0
      ? [...rows].sort((a, b) => {
          const isKeyA =
            (feed.callWallNq !== null && Math.abs(a.nq_strike - feed.callWallNq) <= wallTol) ||
            (feed.putWallNq !== null && Math.abs(a.nq_strike - feed.putWallNq) <= wallTol);
          const isKeyB =
            (feed.callWallNq !== null && Math.abs(b.nq_strike - feed.callWallNq) <= wallTol) ||
            (feed.putWallNq !== null && Math.abs(b.nq_strike - feed.putWallNq) <= wallTol);
          if (isKeyA !== isKeyB) return isKeyA ? -1 : 1;
          return Math.abs(a.nq_strike - nqSpot) - Math.abs(b.nq_strike - nqSpot);
        })
      : [...rows];
  const ordered = byDistance.slice(0, maxRows).sort((a, b) => b.nq_strike - a.nq_strike);

  const contractsByStrike = new Map<number, OptionRow[]>();
  for (const c of chain) {
    const key = Math.round(c.strike * 100);
    const arr = contractsByStrike.get(key);
    if (arr) arr.push(c);
    else contractsByStrike.set(key, [c]);
  }

  let spotRowKey = '';
  if (nqSpot > 0 && ordered.length) {
    let best = ordered[0];
    let bestDist = Math.abs(best.nq_strike - nqSpot);
    for (const r of ordered) {
      const d = Math.abs(r.nq_strike - nqSpot);
      if (d < bestDist) {
        bestDist = d;
        best = r;
      }
    }
    spotRowKey = `${best.strike}-${best.nq_strike}`;
  }

  let flipRowKey = '';
  if (feed.gammaFlipNq !== null && ordered.length) {
    let best = ordered[0];
    let bestDist = Math.abs(best.nq_strike - feed.gammaFlipNq);
    for (const r of ordered) {
      const d = Math.abs(r.nq_strike - feed.gammaFlipNq);
      if (d < bestDist) {
        bestDist = d;
        best = r;
      }
    }
    const maxTol = nqSpot > 0 ? nqSpot * 0.03 : 25;
    if (bestDist <= maxTol) flipRowKey = `${best.strike}-${best.nq_strike}`;
  }

  return ordered.map((row) => {
    const key = `${row.strike}-${row.nq_strike}`;
    const matching = contractsByStrike.get(Math.round(row.strike * 100)) || [];
    const local = computeStrikeGexAndDexAccuracyPct(row, nqSpot, matching, underlyingSpot);
    const isGex = metric === 'gex';
    const hasLegSplit = isGex
      ? typeof row.call_gex === 'number' || typeof row.put_gex === 'number'
      : typeof row.call_dex === 'number' || typeof row.put_dex === 'number';

    return {
      key,
      strike: row.strike,
      nqStrike: row.nq_strike,
      putVal: hasLegSplit ? (isGex ? (row.put_gex ?? 0) : (row.put_dex ?? 0)) : null,
      callVal: hasLegSplit ? (isGex ? (row.call_gex ?? 0) : (row.call_dex ?? 0)) : null,
      netVal: isGex ? row.gex : row.dex,
      callOi: row.call_oi,
      putOi: row.put_oi,
      accPct: isGex ? (row.gex_confidence_pct ?? local.gexPct) : (row.dex_confidence_pct ?? local.dexPct),
      accReason: isGex ? (row.confidence_reason || local.gexReason) : local.dexReason,
      isSpot: key === spotRowKey,
      isCw: isGex && feed.callWallNq !== null && Math.abs(row.nq_strike - feed.callWallNq) <= wallTol,
      isPw: isGex && feed.putWallNq !== null && Math.abs(row.nq_strike - feed.putWallNq) <= wallTol,
      isFlip: isGex && key === flipRowKey,
    };
  });
}


function buildIvWallButterflyItems(
  feed: FeedProfileData,
  maxRows: number,
  nqSpot: number,
  chain: OptionRow[],
): ButterflyRowItem[] {
  const rows = feed.rows || [];
  if (!rows.length || !chain.length) return [];

  const ivByStrike = new Map<number, {
    callSum: number; callWeight: number; callOi: number;
    putSum: number; putWeight: number; putOi: number;
  }>();
  for (const contract of chain) {
    if (!Number.isFinite(contract.iv) || contract.iv <= 0) continue;
    const key = Math.round(contract.strike * 100);
    const values = ivByStrike.get(key) || {
      callSum: 0, callWeight: 0, callOi: 0,
      putSum: 0, putWeight: 0, putOi: 0,
    };
    const ivPct = contract.iv <= 5 ? contract.iv * 100 : contract.iv;
    const oi = Number.isFinite(contract.open_interest) ? Math.max(0, contract.open_interest) : 0;
    const weight = oi > 0 ? oi : 1;
    if (contract.right === 'C') {
      values.callSum += ivPct * weight;
      values.callWeight += weight;
      values.callOi += oi;
    } else {
      values.putSum += ivPct * weight;
      values.putWeight += weight;
      values.putOi += oi;
    }
    ivByStrike.set(key, values);
  }

  const available = rows.filter((row) => {
    const iv = ivByStrike.get(Math.round(row.strike * 100));
    return Boolean(iv && (iv.callWeight > 0 || iv.putWeight > 0));
  });
  const byDistance = nqSpot > 0
    ? [...available].sort((a, b) => Math.abs(a.nq_strike - nqSpot) - Math.abs(b.nq_strike - nqSpot))
    : [...available];
  const ordered = byDistance.slice(0, maxRows).sort((a, b) => b.nq_strike - a.nq_strike);
  if (!ordered.length) return [];

  let spotRowKey = '';
  if (nqSpot > 0) {
    const nearest = ordered.reduce((best, row) =>
      Math.abs(row.nq_strike - nqSpot) < Math.abs(best.nq_strike - nqSpot) ? row : best
    );
    spotRowKey = `${nearest.strike}-${nearest.nq_strike}`;
  }

  const items = ordered.map((row) => {
    const key = `${row.strike}-${row.nq_strike}`;
    const iv = ivByStrike.get(Math.round(row.strike * 100))!;
    const putIv = iv.putWeight > 0 ? iv.putSum / iv.putWeight : null;
    const callIv = iv.callWeight > 0 ? iv.callSum / iv.callWeight : null;
    return {
      key,
      strike: row.strike,
      nqStrike: row.nq_strike,
      putVal: putIv === null ? null : -putIv,
      callVal: callIv,
      netVal: (callIv ?? 0) - (putIv ?? 0),
      callOi: iv.callOi || row.call_oi,
      putOi: iv.putOi || row.put_oi,
      accPct: 0,
      accReason: 'Option-chain implied volatility',
      isSpot: key === spotRowKey,
      isCw: false,
      isPw: false,
      isFlip: false,
    };
  });

  let callWallIndex = -1;
  let putWallIndex = -1;
  let maxCallIv = Number.NEGATIVE_INFINITY;
  let maxPutIv = Number.NEGATIVE_INFINITY;
  items.forEach((item, index) => {
    if (item.callVal !== null && item.callVal > maxCallIv) {
      maxCallIv = item.callVal;
      callWallIndex = index;
    }
    if (item.putVal !== null && -item.putVal > maxPutIv) {
      maxPutIv = -item.putVal;
      putWallIndex = index;
    }
  });
  if (callWallIndex >= 0) items[callWallIndex].isCw = true;
  if (putWallIndex >= 0) items[putWallIndex].isPw = true;
  return items;
}

function buildVolumeDeltaButterflyItems(
  feed: FeedProfileData,
  maxRows: number,
  nqSpot: number,
  chain: OptionRow[],
): ButterflyRowItem[] {
  const rows = feed.rows || [];
  if (!rows.length) return [];

  const byDistance =
    nqSpot > 0
      ? [...rows].sort((a, b) => Math.abs(a.nq_strike - nqSpot) - Math.abs(b.nq_strike - nqSpot))
      : [...rows];
  const ordered = byDistance.slice(0, maxRows).sort((a, b) => b.nq_strike - a.nq_strike);

  const volByStrike = new Map<number, { callVol: number; putVol: number }>();
  let anyOptVol = false;
  for (const c of chain) {
    const key = Math.round(c.strike * 100);
    const cur = volByStrike.get(key) || { callVol: 0, putVol: 0 };
    const v = Number.isFinite(c.volume) ? Math.max(0, c.volume) : 0;
    if (v > 0) anyOptVol = true;
    if (c.right === 'C') cur.callVol += v;
    else cur.putVol += v;
    volByStrike.set(key, cur);
  }

  let spotRowKey = '';
  if (nqSpot > 0 && ordered.length) {
    let best = ordered[0];
    let bestDist = Math.abs(best.nq_strike - nqSpot);
    for (const r of ordered) {
      const d = Math.abs(r.nq_strike - nqSpot);
      if (d < bestDist) {
        bestDist = d;
        best = r;
      }
    }
    spotRowKey = `${best.strike}-${best.nq_strike}`;
  }

  return ordered.map((row) => {
    const key = `${row.strike}-${row.nq_strike}`;
    const vEntry = volByStrike.get(Math.round(row.strike * 100));
    const callMag = anyOptVol ? (vEntry?.callVol ?? 0) : Math.max(0, row.call_oi || 0);
    const putMag = anyOptVol ? (vEntry?.putVol ?? 0) : Math.max(0, row.put_oi || 0);
    return {
      key,
      strike: row.strike,
      nqStrike: row.nq_strike,
      putVal: -putMag,
      callVal: callMag,
      netVal: callMag - putMag,
      callOi: row.call_oi,
      putOi: row.put_oi,
      accPct: row.overall_confidence_pct ?? 90,
      accReason: anyOptVol ? 'Options volume skew (Call vs Put)' : 'Open Interest skew (Call vs Put)',
      isSpot: key === spotRowKey,
      isCw: false,
      isPw: false,
      isFlip: false,
    };
  });
}

export function GexProfileChart({
  rows,
  surface = [],
  nqSpot,
  callWallNq,
  putWallNq,
  gammaFlipNq,
  chain = [],
  underlyingSpot = 0,
  symbolLabel = 'NQ',
  title = 'Butterfly Clouds',
  delayedData,
  staticData,
  cloudPrefs,
  onCloudPrefsChange,
  maxClouds = 3,
}: GexProfileChartProps) {
  const [maxRows, setMaxRows] = useState<30 | 45 | 60>(45);
  const [dteHorizon, setDteHorizon] = useState<ProfileHorizon>('all');
  const [localPair, setLocalPair] = useState<ButterflyCloudPair | null>(() => readSavedButterflyPair(cloudPrefs));
  const activePair = useMemo<ButterflyCloudPair | null>(
    () => (cloudPrefs?.butterflyClouds ? readSavedButterflyPair(cloudPrefs) : localPair),
    [cloudPrefs, localPair],
  );
  const [localMarketFeedClouds, setLocalMarketFeedClouds] = useState<ButterflyCloudId[]>(() => {
    const saved = sanitizeButterflyCloudList(cloudPrefs?.marketFeedButterflyClouds, 10);
    return saved ?? readLocalMarketFeedButterflyClouds() ?? DEFAULT_MARKET_FEED_BUTTERFLY_CLOUDS;
  });
  const activeCloudIds = maxClouds > 3
    ? sanitizeButterflyCloudList(cloudPrefs?.marketFeedButterflyClouds, maxClouds) ?? localMarketFeedClouds.slice(0, maxClouds)
    : (activePair || []).filter((id): id is ButterflyCloudId => id !== 'none');


  const handlePairChange = (next: ButterflyCloudPair) => {
    setLocalPair(next);
    writeLocalButterflyPair(next);
    onCloudPrefsChange?.({ butterflyClouds: next });
  };

  const handleCloudListChange = (next: ButterflyCloudId[]) => {
    const limited = next.filter(isButterflyCloudId).slice(0, Math.max(1, Math.min(10, maxClouds)));
    setLocalMarketFeedClouds(limited);
    writeLocalMarketFeedButterflyClouds(limited);
    onCloudPrefsChange?.({ marketFeedButterflyClouds: limited });
  };

  const handleShowIvWalls = () => {
    if (maxClouds > 3) {
      if (activeCloudIds.includes('iv_walls')) return;
      const next = activeCloudIds.length < maxClouds
        ? [...activeCloudIds, 'iv_walls']
        : [...activeCloudIds.slice(0, maxClouds - 1), 'iv_walls'];
      handleCloudListChange(next);
      return;
    }
    const pair: ButterflyCloudPair = activePair ?? ['15m_gex', '15m_dex', 'iv_walls'];
    const first = pair[0] === 'iv_walls' ? '15m_gex' : pair[0];
    const second = pair[1] === 'iv_walls' ? '15m_dex' : pair[1];
    handlePairChange([first, second, 'iv_walls']);
  };

  const fallbackFeed = useMemo<FeedProfileData>(
    () => ({ rows, surface, callWallNq, putWallNq, gammaFlipNq }),
    [rows, surface, callWallNq, putWallNq, gammaFlipNq],
  );

  const resolvedDelayed = useMemo(
    () => applyHorizon(delayedData || fallbackFeed, dteHorizon, nqSpot),
    [delayedData, fallbackFeed, dteHorizon, nqSpot],
  );
  const resolvedStatic = useMemo(
    () => applyHorizon(staticData || fallbackFeed, dteHorizon, nqSpot),
    [staticData, fallbackFeed, dteHorizon, nqSpot],
  );

  const buildSlotItems = (slotId: ButterflyCloudId): ButterflyRowItem[] => {
    const meta = getButterflyCloudMeta(slotId);
    const feed = meta.feed === 'daily' ? resolvedStatic : resolvedDelayed;
    if (slotId === 'volume_delta' || meta.metric === 'vp_delta') {
      return buildVolumeDeltaButterflyItems(feed, maxRows, nqSpot, chain);
    }
    if (slotId === 'iv_walls') {
      return buildIvWallButterflyItems(feed, maxRows, nqSpot, chain);
    }
    return buildButterflyItems(feed, meta.metric as 'gex' | 'dex', maxRows, nqSpot, chain, underlyingSpot);
  };

  const activePanels = activeCloudIds.map((slot) => ({
    slot,
    meta: getButterflyCloudMeta(slot),
    items: buildSlotItems(slot),
  }));
  const hasSurface = (delayedData?.surface?.length || staticData?.surface?.length || surface.length) > 0;

  return (
    <div className="dc-panel overflow-hidden">
      {/* Top Toolbar: always displays all 3 user-selected butterfly clouds */}
      <div className="flex flex-wrap items-center justify-between gap-2 px-3 py-2 border-b border-[var(--dc-border)] bg-slate-50/70 dark:bg-[#10141c]">
        <div className="flex flex-wrap items-center gap-2.5">
          <h3 className="text-xs font-semibold text-slate-900 dark:text-slate-100 uppercase tracking-wider">
            {title} — {symbolLabel}
          </h3>
          {maxClouds > 3 ? (
            <button
              type="button"
              onClick={handleShowIvWalls}
              className="rounded border border-violet-500/60 bg-violet-500/10 px-2 py-1 text-[10px] font-semibold text-violet-200 hover:bg-violet-500/20"
              title="Add IV Walls to the Market Feed cloud list"
            >
              Add IV Walls
            </button>
          ) : (
            <>
              <ButterflyCloudSelectorInline compact value={activePair} onChange={handlePairChange} />
              <button
                type="button"
                onClick={handleShowIvWalls}
                className="rounded border border-violet-500/60 bg-violet-500/10 px-2 py-1 text-[10px] font-semibold text-violet-200 hover:bg-violet-500/20"
                title="Show IV Walls in the third butterfly cloud"
              >
                IV Walls
              </button>
            </>
          )}
        </div>

        <div className="flex flex-wrap items-center gap-1.5 text-[10.5px]">
          {hasSurface && (
            <div className="flex items-center gap-0.5 p-0.5 bg-slate-200/70 dark:bg-slate-800 rounded-md">
              {(
                [
                  { id: 'all', label: 'All' },
                  { id: '2', label: '≤2D' },
                  { id: '7', label: '≤7D' },
                  { id: '30', label: '≤30D' },
                  { id: '90', label: '≤90D' },
                ] as const
              ).map((opt) => (
                <button
                  key={opt.id}
                  type="button"
                  onClick={() => setDteHorizon(opt.id)}
                  className={`px-1.5 py-0.5 rounded font-mono transition-colors ${
                    dteHorizon === opt.id
                      ? 'bg-sky-600 text-white font-semibold'
                      : 'text-slate-500 dark:text-slate-400 hover:text-slate-900 dark:hover:text-slate-200'
                  }`}
                >
                  {opt.label}
                </button>
              ))}
            </div>
          )}

          <div className="flex items-center gap-0.5 p-0.5 bg-slate-200/70 dark:bg-slate-800 rounded-md">
            {([30, 45, 60] as const).map((n) => (
              <button
                key={n}
                type="button"
                onClick={() => setMaxRows(n)}
                className={`px-1.5 py-0.5 rounded font-mono transition-colors ${
                  maxRows === n
                    ? 'bg-white dark:bg-slate-900 text-slate-900 dark:text-slate-100 font-semibold'
                    : 'text-slate-500 dark:text-slate-400 hover:text-slate-900 dark:hover:text-slate-200'
                }`}
              >
                {n}
              </button>
            ))}
          </div>
        </div>
      </div>

      {maxClouds > 3 && (
        <div className="border-b border-[var(--dc-border)] bg-[#10141c] px-3 py-3">
          <ButterflyCloudListManagerInline value={activeCloudIds} onChange={handleCloudListChange} max={maxClouds} />
        </div>
      )}

      <div className="p-2 bg-[#0c1018]">
        {maxClouds <= 3 && !activePair ? (
          <div className="py-6">
            <ButterflyCloudInlineSetup onConfirm={handlePairChange} />
          </div>
        ) : activePanels.length === 0 ? (
          <div className="py-10 text-center text-xs font-mono text-slate-400">
            No butterfly cloud selected. Use Add butterfly above to choose cloud types.
          </div>
        ) : (
          <div
            className={maxClouds > 3
              ? 'grid grid-cols-1 gap-2 sm:grid-cols-2 xl:grid-cols-5'
              : `grid grid-cols-1 gap-1.5 ${
                  activePanels.length >= 3
                    ? 'lg:grid-cols-3'
                    : activePanels.length === 2
                      ? 'lg:grid-cols-2'
                      : ''
                }`}
          >
            {activePanels.map(({ slot, meta, items }, idx) => {
              const isVp = slot === 'volume_delta' || meta.metric === 'vp_delta';
              return (
                <ExposureButterflyPanel
                  key={`${slot}-${idx}`}
                  cloudId={slot}
                  symbolLabel={symbolLabel}
                  putLabel={isVp ? 'Put Vol/OI' : slot === 'iv_walls' ? 'Put IV' : meta.metric === 'gex' ? 'Put γ' : '- Δ'}
                  callLabel={isVp ? 'Call Vol/OI' : slot === 'iv_walls' ? 'Call IV' : meta.metric === 'gex' ? 'Call γ' : '+ Δ'}
                  netLabel={isVp ? 'Net' : slot === 'iv_walls' ? 'IV Skew' : meta.metric === 'gex' ? 'Net γ' : 'Net Δ'}
                  items={items}
                />
              );
            })}
          </div>
        )}
      </div>
    </div>
  );
}
