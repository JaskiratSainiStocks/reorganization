import React, { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import {
  Activity,
  Anchor,
  BarChart2,
  CalendarRange,
  ChevronDown,
  ChevronLeft,
  Copy,
  Eye,
  EyeOff,
  Magnet,
  Maximize2,
  Minimize2,
  Minus,
  MousePointer2,
  Pause,
  PenTool,
  Play,
  RotateCcw,
  Ruler,
  Scissors,
  Search,
  Settings,
  SkipBack,
  SkipForward,
  Square,
  Trash2,
  TrendingDown,
  TrendingUp,
  Undo2,
  X,
  ZoomIn,
  ZoomOut,
} from 'lucide-react';
import {
  VP_DURATION_OPTIONS,
  VP_UNIT_OPTIONS,
  formatVpButterflyTf,
  getButterflyCloudMeta,
  readLocalVpButterflyTfs,
  readSavedButterflyPair,
  sanitizeVpButterflyTfTuple,
  vpTimeframeToMs,
  writeLocalButterflyPair,
  writeLocalVpButterflyTfs,
  type ButterflyCloudId,
  type ButterflyCloudPair,
  type VpButterflyTfTuple,
  type VpButterflyTimeframe,
  type VpButterflyUnit,
} from '../lib/butterflyCloudPrefs';
import { ButterflyCloudInlineSetup, ButterflyCloudSelectorInline } from './ButterflyCloudPicker';
import {
  resolveActiveGexView,
  type BacktestChartMarker,
  type ChartOverlaySeries,
  type ChartPriceLine,
  type ChartTimezone,
  type DataCoverageMetadata,
  type GexExpiryFilter,
  type GexFeedMode,
  type GexKeyLevel,
  type GexLevelStatus,
  type GexStrikeRow,
  type GexVaultSessionDay,
  type GexZoneFrame,
  type OrderflowCandle,
  type OrderflowCandleLevel,
  type OrderflowTimeframe,
  type PremarketStaticBaseline,
  type PublicSnapshot,
} from '../lib/quantMath';
import {
  loadCompressedDepthFrames,
  loadGexZoneFramesFromIdb,
  saveCompressedDepthFrames,
  saveGexZoneFramesToIdb,
} from '../lib/orderflowStorage';
import {
  CANDLE_COLORWAYS,
  DRAWING_COLORS,
  FIB_EXTENSION_LEVELS,
  FIB_LEVELS,
  TPO_LETTERS,
  type AnchoredVpCfg,
  type BubblesIndicatorCfg,
  type CandleColorway,
  type ChartDrawing,
  type ChartPositionZone,
  type ChartStyleCfg,
  type ChartTheme,
  type ColorwaySpec,
  type CompositeVpCfg,
  type CvdIndicatorCfg,
  type DeltaFlipCfg,
  type DepthHistoryFrame,
  type DomDepthCfg,
  type DrawingTemplate,
  type DrawingTool,
  type EmaIndicatorCfg,
  type EmaLineCfg,
  type FixedVpRange,
  type FixedVpSnapshot,
  type FootprintDisplayMode,
  type GexDisplayMode,
  type GexTrailCfg,
  type HvnIndicatorCfg,
  type IndicatorPanelView,
  type OrbCfg,
  type PoorHighLowCfg,
  type PriceSource,
  type ReplaySimPosition,
  type ReplaySimTrade,
  type RsiIndicatorCfg,
  type SelectedChartObject,
  type SessionLevelsCfg,
  type SimpleTpoCfg,
  type VwapIndicatorCfg,
} from './chart/chartTypes';
import {
  etWallTimeToUtcMs,
  formatChartCandleTime,
  formatDateTimeLocalValue,
  formatZoneStamp,
  formatZoneWindow,
  getEtParts,
  getEtSessionBoundsMs,
  getFuturesSessionDayKey,
  getTimezoneSuffix,
  getZoneParts,
  timeframeDurationMs,
} from './chart/chartTimeAndSession';
import {
  computeAbsorptionBubbleRadius,
  computeAnchoredVp,
  computeAutoSwingAvwaps,
  computeCompositeMultiDayVp,
  computeDeltaFlipSignals,
  computeDevelopingVaCurves,
  computeEmaSeries,
  computeHvnZones,
  computeOrbBoxes,
  computePoorHighLowZones,
  computeRsiSeries,
  computeSessionLevels,
  computeSimpleTpoProfile,
  computeVwapSeries,
  deriveCandleSummary,
  detectCandleAbsorptionBoxes,
  fmtAxisPrice,
  fmtCellQty,
  fmtCompactMoney,
  fmtDuration,
  fmtSummarySigned,
  fmtSummaryUnsigned,
  getUnitDivisor,
  hexToRgba,
  type DisplayClusterRow,
} from './chart/chartIndicators';
import {
  evaluatePineIndicator,
  loadSavedPineIndicators,
  parsePineHeader,
  PINE_V5_TEMPLATES,
  savePineIndicators,
  type SavedPineIndicator,
} from '../lib/pineV5Engine';

export { CANDLE_COLORWAYS };
export type { CandleColorway, ChartDrawing, ChartPositionZone, DepthHistoryFrame, FixedVpRange };

interface CachedCandleRows {
  barFootprintStep: number;
  displayRows: DisplayClusterRow[];
  localMaxTotal: number;
  avgCandleCellVol: number;
  isPureExactCandle: boolean;
}

const CANDLE_ROWS_CACHE = new WeakMap<OrderflowCandle, Map<string, CachedCandleRows>>();

interface CachedCandleSummary {
  v: number;
  c: number;
  h: number;
  l: number;
  lvlLen: number;
  summary: ReturnType<typeof deriveCandleSummary>;
}

const CANDLE_SUMMARY_CACHE = new WeakMap<OrderflowCandle, CachedCandleSummary>();

function findCandleIdxAtOrAfter(candles: OrderflowCandle[], targetTs: number): number {
  let lo = 0;
  let hi = candles.length;
  while (lo < hi) {
    const mid = (lo + hi) >> 1;
    if (candles[mid].t < targetTs) lo = mid + 1;
    else hi = mid;
  }
  return lo;
}

function findCandleIdxExact(candles: OrderflowCandle[], targetTs: number): number {
  const idx = findCandleIdxAtOrAfter(candles, targetTs);
  return idx < candles.length && candles[idx].t === targetTs ? idx : -1;
}

function sliceCandlesByTime(candles: OrderflowCandle[], loT: number, hiT: number): OrderflowCandle[] {
  if (!candles.length || hiT < loT) return [];
  const start = findCandleIdxAtOrAfter(candles, loT);
  if (start >= candles.length) return [];
  let lo = start;
  let hi = candles.length;
  while (lo < hi) {
    const mid = (lo + hi) >> 1;
    if (candles[mid].t <= hiT) lo = mid + 1;
    else hi = mid;
  }
  return lo > start ? candles.slice(start, lo) : [];
}

function lowerBoundGexFrame(frames: GexZoneFrame[], targetTs: number): number {
  let lo = 0;
  let hi = frames.length;
  while (lo < hi) {
    const mid = (lo + hi) >> 1;
    if (frames[mid].t < targetTs) lo = mid + 1;
    else hi = mid;
  }
  return lo;
}

function getGexSourceRank(src: GexZoneFrame['source']): number {
  if (src === 'chain_refresh') return 6;
  if (src === 'alpaca_5m') return 5.5;
  if (src === 'candle_close') return 5;
  if (src === 'candle_mid') return 4;
  if (src === '1s') return 3;
  if (src === 'eod_archive') return 2.5;
  if (src === 'vault' || src === 'deribit') return 2;
  return 1;
}

export interface OrderflowFootprintChartProps {
  symbol: string;
  candles: OrderflowCandle[];
  timeframe: OrderflowTimeframe;
  bucketStep: number;
  candleLimit: number;
  endTs: number | null;
  lastUpdatedMs: number;
  autoRefresh: boolean;
  marketOpen?: boolean;
  historyBarsCount: number;
  liveTicksCount: number;
  localCachedCount: number;
  historySource?: string;
  unavailableReason?: string;
  gexLevels?: GexStrikeRow[];
  gexKeyLevels?: GexKeyLevel[];
  liveSpot?: number;
  callWallNq?: number | null;
  putWallNq?: number | null;
  gammaFlipNq?: number | null;
  netGex?: number | null;
  netDex?: number | null;
  premarketStatic?: PremarketStaticBaseline | null;
  vixSpot?: number;
  gexFeedMode?: GexFeedMode;
  onGexFeedModeChange?: (mode: GexFeedMode) => void;
  gexExpiry?: GexExpiryFilter;
  onGexExpiryChange?: (exp: GexExpiryFilter) => void;
  dataCoverage?: DataCoverageMetadata;
  isLoadingOlder?: boolean;
  highlightedDomPrice?: number | null;
  domBids?: { price: number; size: number }[];
  domAsks?: { price: number; size: number }[];
  depthFrames?: DepthHistoryFrame[];
  externalGexZoneFrames?: GexZoneFrame[];
  overlaySeries?: ChartOverlaySeries[];
  timezone?: ChartTimezone;
  onTimezoneChange?: (tz: ChartTimezone) => void;
  tradeMarkers?: BacktestChartMarker[];
  priceLines?: ChartPriceLine[];
  positionZones?: ChartPositionZone[];
  preservePanOnEndTsChange?: boolean;
  showCvdPaneDefault?: boolean;
  showFootprint?: boolean;
  onShowFootprintChange?: (show: boolean) => void;
  defaultColorway?: CandleColorway;
  canvasHeightOverride?: number;
  syncHoverTs?: number | null;
  syncHoverPrice?: number | null;
  onHoverCandleTsChange?: (ts: number | null) => void;
  pinnedGammaStrikes?: number[];
  jumpToBarActive?: boolean;
  onBarClick?: (bar: OrderflowCandle, idx: number, price: number) => void;
  onMarkerClick?: (marker: BacktestChartMarker, idx: number) => void;
  onPriceLineChange?: (line: ChartPriceLine, newPrice: number) => void;
  onHoverPriceChange?: (price: number | null) => void;
  onTimeframeChange: (tf: OrderflowTimeframe) => void;
  onBucketStepChange: (step: number) => void;
  onCandleLimitChange: (limit: number) => void;
  onEndTsChange: (endTs: number | null) => void;
  onNeedOlderHistory?: (oldestTs: number) => void;
  onNeedWindowFootprint?: (windowEndTs: number) => void;
  onSyncArchive?: () => Promise<void>;
  isSyncingArchive?: boolean;
  archiveSyncNote?: string;
  cloudDrawings?: ChartDrawing[];
  cloudFixedVp?: FixedVpRange | null;
  onCloudChartStateChange?: (symbol: string, drawings: ChartDrawing[], fixedVp: FixedVpRange | null) => void;
  cloudPrefs?: Record<string, unknown>;
  onCloudPrefsChange?: (prefs: Record<string, unknown>) => void;
}

function FibIcon({ className }: { className?: string }) {
  return (
    <svg viewBox="0 0 16 16" fill="none" className={className} aria-hidden="true">
      <line x1="2" y1="3" x2="14" y2="3" stroke="currentColor" strokeWidth="1.4" strokeLinecap="round" />
      <line x1="2" y1="6.5" x2="14" y2="6.5" stroke="currentColor" strokeWidth="1.2" strokeDasharray="2 1.5" strokeLinecap="round" />
      <line x1="2" y1="9.5" x2="14" y2="9.5" stroke="currentColor" strokeWidth="1.2" strokeDasharray="2 1.5" strokeLinecap="round" />
      <line x1="2" y1="13" x2="14" y2="13" stroke="currentColor" strokeWidth="1.4" strokeLinecap="round" />
      <circle cx="4" cy="3" r="1.3" fill="currentColor" />
      <circle cx="12" cy="13" r="1.3" fill="currentColor" />
    </svg>
  );
}

const PRIMARY_TIMEFRAMES: OrderflowTimeframe[] = ['1m', '5m', '15m', '30m', '1h', '4h', '1d', '1w', '1M'];
const SUBMINUTE_TIMEFRAMES: OrderflowTimeframe[] = ['1s', '5s', '15s', '30s'];
const STEP_OPTIONS = [
  { label: 'Auto', value: 0 },
  { label: '0.05', value: 0.05 },
  { label: '0.10', value: 0.1 },
  { label: '0.25', value: 0.25 },
  { label: '0.50', value: 0.5 },
  { label: '1.00', value: 1 },
  { label: '2.00', value: 2 },
  { label: '5.00', value: 5 },
  { label: '10.0', value: 10 },
  { label: '25.0', value: 25 },
];

const CANVAS_TOTAL_H = 720;
const PAD_TOP = 24;
const LEFT_PRICE_W = 54;
const TIME_STRIP_H = 22;

function getColorwaySpec(id: CandleColorway): ColorwaySpec {
  return CANDLE_COLORWAYS.find((c) => c.id === id) || CANDLE_COLORWAYS[0];
}

function distPointToSegment(px: number, py: number, x1: number, y1: number, x2: number, y2: number): number {
  const dx = x2 - x1;
  const dy = y2 - y1;
  const lenSq = dx * dx + dy * dy;
  if (lenSq < 1e-6) return Math.hypot(px - x1, py - y1);
  const t = Math.max(0, Math.min(1, ((px - x1) * dx + (py - y1) * dy) / lenSq));
  return Math.hypot(px - (x1 + t * dx), py - (y1 + t * dy));
}

function drawButterflyBar(
  ctx: CanvasRenderingContext2D,
  zeroX: number,
  centerY: number,
  signedVal: number,
  maxAbs: number,
  halfW: number,
  barH: number,
  isLight: boolean,
  opts?: {
    direction?: 'left' | 'right';
    alpha?: number;
    isHighlighted?: boolean;
    posFill?: string;
    negFill?: string;
    highlightColor?: string;
  },
) {
  if (!Number.isFinite(signedVal) || Math.abs(signedVal) <= 1e-9 || halfW < 4) return;
  const ratio = Math.min(Math.abs(signedVal) / Math.max(maxAbs, 1e-9), 1);
  const len = Math.max(ratio * halfW, 4);
  const isPos = signedVal >= 0;
  const goRight = opts?.direction ? opts.direction === 'right' : isPos;
  const h = Math.max(barH, 2.5);
  const yTop = centerY - h * 0.5;
  const r = Math.min(h * 0.42, 3.5);
  const x0 = goRight ? zeroX : zeroX - len;
  const x1 = goRight ? zeroX + len : zeroX;

  ctx.save();
  if (opts?.alpha !== undefined) ctx.globalAlpha = opts.alpha;
  ctx.fillStyle = isPos
    ? opts?.posFill || (isLight ? 'rgba(5, 150, 105, 0.88)' : 'rgba(45, 212, 191, 0.88)')
    : opts?.negFill || (isLight ? 'rgba(220, 38, 38, 0.88)' : 'rgba(244, 63, 94, 0.88)');

  ctx.beginPath();
  if (goRight) {
    ctx.moveTo(x0, yTop);
    ctx.lineTo(Math.max(x0, x1 - r), yTop);
    ctx.arcTo(x1, yTop, x1, yTop + r, r);
    ctx.lineTo(x1, Math.max(yTop + r, yTop + h - r));
    ctx.arcTo(x1, yTop + h, Math.max(x0, x1 - r), yTop + h, r);
    ctx.lineTo(x0, yTop + h);
  } else {
    ctx.moveTo(x1, yTop);
    ctx.lineTo(Math.min(x1, x0 + r), yTop);
    ctx.arcTo(x0, yTop, x0, yTop + r, r);
    ctx.lineTo(x0, Math.max(yTop + r, yTop + h - r));
    ctx.arcTo(x0, yTop + h, Math.min(x1, x0 + r), yTop + h, r);
    ctx.lineTo(x1, yTop + h);
  }
  ctx.closePath();
  ctx.fill();

  if (opts?.isHighlighted) {
    ctx.strokeStyle = opts.highlightColor || '#D9B45B';
    ctx.lineWidth = 1.25;
    ctx.stroke();
  }

  if (len >= 12 && h >= 5.5) {
    const dotR = Math.min(Math.max(h * 0.18, 1.3), 2.1);
    const dotX = goRight ? x1 - dotR - 2 : x0 + dotR + 2;
    ctx.fillStyle = 'rgba(255, 255, 255, 0.9)';
    ctx.beginPath();
    ctx.arc(dotX, centerY, dotR, 0, Math.PI * 2);
    ctx.fill();
  }
  ctx.restore();
}

const EMPTY_GEX_LEVELS: GexStrikeRow[] = [];
const EMPTY_GEX_KEY_LEVELS: GexKeyLevel[] = [];
const EMPTY_DOM_LEVELS: { price: number; size: number }[] = [];
const EMPTY_DEPTH_FRAMES: DepthHistoryFrame[] = [];
const EMPTY_OVERLAY_SERIES: ChartOverlaySeries[] = [];
const EMPTY_TRADE_MARKERS: BacktestChartMarker[] = [];
const EMPTY_PRICE_LINES: ChartPriceLine[] = [];
const EMPTY_POSITION_ZONES: ChartPositionZone[] = [];
const EMPTY_PINNED_STRIKES: number[] = [];

export function OrderflowFootprintChart({
  symbol,
  candles,
  timeframe,
  bucketStep,
  candleLimit,
  endTs,
  lastUpdatedMs,
  autoRefresh,
  marketOpen = true,
  liveTicksCount,
  localCachedCount,
  unavailableReason = '',
  gexLevels = EMPTY_GEX_LEVELS,
  gexKeyLevels = EMPTY_GEX_KEY_LEVELS,
  liveSpot = 0,
  callWallNq = null,
  putWallNq = null,
  gammaFlipNq = null,
  netGex = null,
  netDex = null,
  premarketStatic = null,
  vixSpot = 0,
  gexFeedMode: gexFeedModeProp,
  onGexFeedModeChange,
  gexExpiry = 'all',
  onGexExpiryChange,
  dataCoverage,
  isLoadingOlder = false,
  highlightedDomPrice = null,
  domBids = EMPTY_DOM_LEVELS,
  domAsks = EMPTY_DOM_LEVELS,
  depthFrames = EMPTY_DEPTH_FRAMES,
  externalGexZoneFrames,
  overlaySeries: externalOverlaySeries = EMPTY_OVERLAY_SERIES,
  timezone: timezoneProp,
  onTimezoneChange,
  tradeMarkers = EMPTY_TRADE_MARKERS,
  priceLines = EMPTY_PRICE_LINES,
  positionZones = EMPTY_POSITION_ZONES,
  preservePanOnEndTsChange = false,
  showCvdPaneDefault = true,
  showFootprint: showFootprintProp,
  onShowFootprintChange,
  canvasHeightOverride,
  syncHoverTs = null,
  syncHoverPrice = null,
  onHoverCandleTsChange,
  pinnedGammaStrikes = EMPTY_PINNED_STRIKES,
  jumpToBarActive = false,
  onBarClick,
  onMarkerClick,
  onPriceLineChange,
  onHoverPriceChange,
  onTimeframeChange,
  onBucketStepChange,
  onCandleLimitChange,
  onEndTsChange,
  onNeedOlderHistory,
  onNeedWindowFootprint,
  onSyncArchive,
  isSyncingArchive = false,
  archiveSyncNote = '',
  cloudDrawings,
  cloudFixedVp,
  onCloudChartStateChange,
  cloudPrefs,
  onCloudPrefsChange,
}: OrderflowFootprintChartProps) {
  const wrapperRef = useRef<HTMLDivElement | null>(null);
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const crosshairCanvasRef = useRef<HTMLCanvasElement | null>(null);
  const containerRef = useRef<HTMLDivElement | null>(null);
  const pointerPosRef = useRef<{ x: number; y: number; snapped?: boolean } | null>(null);
  const rafDrawRef = useRef<number | null>(null);
  const dragRafRef = useRef<number | null>(null);
  const pendingDragRef = useRef<{
    panBars?: number;
    autoFitY?: boolean;
    yCenter?: number | null;
    ySpan?: number | null;
  } | null>(null);
  const liveDragViewportRef = useRef<{
    panBars?: number;
    autoFitY?: boolean;
    yCenter?: number | null;
    ySpan?: number | null;
  } | null>(null);
  const lastDragCommitRef = useRef<{
    panBars?: number;
    autoFitY?: boolean;
    yCenter?: number | null;
    ySpan?: number | null;
  } | null>(null);
  const drawMainChartRef = useRef<() => void>(() => {});
  const textWidthCacheRef = useRef<Map<string, number>>(new Map());
  const zoneSlicesCacheRef = useRef<{
    key: string;
    dayPeakGexMap: Map<string, number>;
    dayPeakDexMap: Map<string, number>;
    items: Array<{
      barIdx: number;
      isFirstSub: boolean;
      subFrac0: number;
      subFrac1: number;
      t: number;
      dayKey: string;
      source: GexZoneFrame['source'];
      cw: number | null;
      pw: number | null;
      flip: number | null;
      strikes: Array<{ s: number; g: number; d: number }>;
    }>;
  } | null>(null);
  const paintCrosshairOverlayRef = useRef<() => void>(() => {});
  const settingsRef = useRef<HTMLDivElement | null>(null);
  const lastSyncHoverTsRef = useRef<number | null>(null);

  const onCloudPrefsChangeRef = useRef(onCloudPrefsChange);
  onCloudPrefsChangeRef.current = onCloudPrefsChange;
  const onCloudChartStateChangeRef = useRef(onCloudChartStateChange);
  onCloudChartStateChangeRef.current = onCloudChartStateChange;
  const onNeedOlderHistoryRef = useRef(onNeedOlderHistory);
  onNeedOlderHistoryRef.current = onNeedOlderHistory;
  const onNeedWindowFootprintRef = useRef(onNeedWindowFootprint);
  onNeedWindowFootprintRef.current = onNeedWindowFootprint;
  const onCandleLimitChangeRef = useRef(onCandleLimitChange);
  onCandleLimitChangeRef.current = onCandleLimitChange;
  const onHoverCandleTsChangeRef = useRef(onHoverCandleTsChange);
  onHoverCandleTsChangeRef.current = onHoverCandleTsChange;
  const onHoverPriceChangeRef = useRef(onHoverPriceChange);
  onHoverPriceChangeRef.current = onHoverPriceChange;
  const onPriceLineChangeRef = useRef(onPriceLineChange);
  onPriceLineChangeRef.current = onPriceLineChange;
  const prefsMountedRef = useRef<boolean>(false);

  const baseDrawSym = useMemo(() => symbol.replace(/\s+(REPLAY|AUTO BACKTEST|SPLIT|REVIEW)$/i, '').trim() || symbol, [symbol]);
  const isExternalBacktestChart = useMemo(() => /\b(REPLAY|AUTO BACKTEST|SPLIT|REVIEW)\b/i.test(symbol), [symbol]);
  const savedPrefs = useMemo(() => {
    try {
      const raw = localStorage.getItem('deepgex_chart_prefs_v1');
      if (raw) return { ...(JSON.parse(raw) as Record<string, unknown>), ...(cloudPrefs || {}) };
    } catch {
      // ignore storage errors
    }
    return { ...(cloudPrefs || {}) } as Record<string, unknown>;
  }, [cloudPrefs]);

  const [internalTimezone, setInternalTimezone] = useState<ChartTimezone>(() => {
    const pTz = savedPrefs.timezone;
    if (pTz === 'ET' || pTz === 'UTC') return pTz;
    try {
      const stored = localStorage.getItem('deepgex_timezone_v1');
      if (stored === 'ET' || stored === 'UTC') return stored;
    } catch {
      // ignore storage errors
    }
    return 'ET';
  });
  const activeTz: ChartTimezone = timezoneProp || internalTimezone;
  const handleTimezoneSelect = useCallback(
    (tz: ChartTimezone) => {
      setInternalTimezone(tz);
      try {
        localStorage.setItem('deepgex_timezone_v1', tz);
      } catch {
        // ignore storage errors
      }
      onTimezoneChange?.(tz);
    },
    [onTimezoneChange],
  );

  const [isFullscreen, setIsFullscreen] = useState<boolean>(false);
  const [viewportH, setViewportH] = useState<number>(() => (typeof window !== 'undefined' ? window.innerHeight : 860));

  const chartTheme: ChartTheme = 'dark';
  const candleColorway: CandleColorway = 'purple_white';

  const summaryMode = 'compact' as const;
  const [minCellVol, setMinCellVol] = useState<number>(0);

  // TradingView-style 2D pan & zoom state
  const [panBars, setPanBars] = useState<number>(0);
  const [autoFitY, setAutoFitY] = useState<boolean>(true);
  const [yCenterOverride, setYCenterOverride] = useState<number | null>(null);
  const [ySpanOverride, setYSpanOverride] = useState<number | null>(null);
  const [isDragging, setIsDragging] = useState<boolean>(false);

  // Embedded Inside-Plot Profiles & Indicators Config
  const [showGexDeltaCol, setShowGexDeltaCol] = useState<boolean>(() =>
    typeof savedPrefs.showGexDeltaCol === 'boolean' ? savedPrefs.showGexDeltaCol : true,
  );
  const [showDomCol, setShowDomCol] = useState<boolean>(() =>
    typeof savedPrefs.showDomCol === 'boolean' ? savedPrefs.showDomCol : true,
  );
  const [domCfg, setDomCfg] = useState<DomDepthCfg>(() => {
    const raw = savedPrefs.domCfg as Partial<DomDepthCfg> | undefined;
    return {
      enabled: typeof savedPrefs.showDomCol === 'boolean' ? savedPrefs.showDomCol : raw?.enabled ?? true,
      visible: raw?.visible ?? true,
      labelMinSize: typeof raw?.labelMinSize === 'number' ? raw.labelMinSize : 25,
      maxWidthPx: typeof raw?.maxWidthPx === 'number' ? raw.maxWidthPx : 148,
      maxLevels: typeof raw?.maxLevels === 'number' ? Math.max(10, Math.min(200, raw.maxLevels)) : 120,
      minSizeFilter: typeof raw?.minSizeFilter === 'number' ? Math.max(0, raw.minSizeFilter) : 0,
      showPullStack: raw?.showPullStack ?? true,
      showSpoofAlerts: false,
      bidColor: raw?.bidColor ?? '#B69CFF',
      askColor: raw?.askColor ?? '#B69CFF',
      opacity: typeof raw?.opacity === 'number' ? Math.max(0.2, Math.min(1, raw.opacity)) : 0.9,
      showSpreadLines: raw?.showSpreadLines ?? true,
      barHeightPx: typeof raw?.barHeightPx === 'number' ? Math.max(1, Math.min(8, raw.barHeightPx)) : 2.6,
    };
  });
  const [showTpoCol, setShowTpoCol] = useState<boolean>(() => Boolean(savedPrefs.showTpoCol));
  const [showLeftVp, setShowLeftVp] = useState<boolean>(() =>
    typeof savedPrefs.showLeftVp === 'boolean' ? savedPrefs.showLeftVp : true,
  );
  const [showCvdPane, setShowCvdPane] = useState<boolean>(() =>
    typeof savedPrefs.showCvdPane === 'boolean' ? savedPrefs.showCvdPane : showCvdPaneDefault,
  );
  const [cvdVisible, setCvdVisible] = useState<boolean>(true);
  const [cvdCfg, setCvdCfg] = useState<CvdIndicatorCfg>(() => {
    const raw = savedPrefs.cvdCfg as Partial<CvdIndicatorCfg> | undefined;
    return {
      lineColor: raw?.lineColor ?? '#B69CFF',
      lineWidth: typeof raw?.lineWidth === 'number' ? Math.max(1, Math.min(4, raw.lineWidth)) : 1.6,
      posBarColor: raw?.posBarColor ?? '#2dd4bf',
      negBarColor: raw?.negBarColor ?? '#B69CFF',
      showHistogram: raw?.showHistogram ?? true,
      showDivergence: raw?.showDivergence ?? true,
      showZeroLine: raw?.showZeroLine ?? true,
      paneHeight: typeof raw?.paneHeight === 'number' ? Math.max(56, Math.min(180, raw.paneHeight)) : 82,
    };
  });
  const [emaCfg, setEmaCfg] = useState<EmaIndicatorCfg>(() => {
    const raw = savedPrefs.emaCfg as Partial<EmaIndicatorCfg> | undefined;
    const defaultLines: EmaLineCfg[] = [
      { id: 'ema1', enabled: true, period: 9, source: 'close', color: '#B69CFF', lineWidth: 1.5, lineStyle: 'solid' },
      { id: 'ema2', enabled: true, period: 21, source: 'close', color: '#D9B45B', lineWidth: 1.5, lineStyle: 'solid' },
      { id: 'ema3', enabled: false, period: 50, source: 'close', color: '#B69CFF', lineWidth: 1.75, lineStyle: 'dashed' },
    ];
    return {
      enabled: raw?.enabled ?? false,
      visible: raw?.visible ?? true,
      showLabels: raw?.showLabels ?? true,
      lines: Array.isArray(raw?.lines) && raw.lines.length > 0 ? raw.lines.slice(0, 4) : defaultLines,
    };
  });
  const [bubblesCfg, setBubblesCfg] = useState<BubblesIndicatorCfg>(() => {
    const raw = savedPrefs.bubblesCfg as Partial<BubblesIndicatorCfg> | undefined;
    return {
      enabled: raw?.enabled ?? false,
      visible: raw?.visible ?? true,
      showAbsorption: raw?.showAbsorption ?? true,
      showExhaustion: raw?.showExhaustion ?? false,
      bullColor: raw?.bullColor ?? '#B69CFF',
      bearColor: raw?.bearColor ?? '#B69CFF',
      minLots: typeof raw?.minLots === 'number' ? Math.max(1, raw.minLots) : 15,
      volRatio: typeof raw?.volRatio === 'number' ? Math.max(1.1, raw.volRatio) : 1.5,
      sizeScale: typeof raw?.sizeScale === 'number' ? Math.max(0.4, Math.min(2.5, raw.sizeScale)) : 1.0,
      opacity: typeof raw?.opacity === 'number' ? Math.max(0.2, Math.min(1, raw.opacity)) : 0.88,
    };
  });

  // Indicators Suite + Custom Style
  const [indicatorsTab, setIndicatorsTab] = useState<IndicatorPanelView>('all');
  // Custom PineScript v5 Indicators (shared with Auto Backtester via localStorage)
  const [savedPineScripts, setSavedPineScripts] = useState<SavedPineIndicator[]>(() => loadSavedPineIndicators());
  const [pineEditorId, setPineEditorId] = useState<string | null>(null);
  const [pineEditorName, setPineEditorName] = useState<string>('');
  const [pineEditorCode, setPineEditorCode] = useState<string>(PINE_V5_TEMPLATES[0].code);
  const [pineEditorNotice, setPineEditorNotice] = useState<string | null>(null);
  type GexStabilityCfg = {
    spotPct: number;
    wallPct: number;
    netGexPct: number;
    softRefreshSec: number;
    softSpotPct: number;
    softWallPct: number;
    softNetGexPct: number;
    checkIntervalSec: number;
  };
  const [gexStabCfg, setGexStabCfg] = useState<GexStabilityCfg>({
    spotPct: 0.12,
    wallPct: 0.10,
    netGexPct: 6,
    softRefreshSec: 45,
    softSpotPct: 0.05,
    softWallPct: 0.04,
    softNetGexPct: 2.5,
    checkIntervalSec: 3,
  });
  const [gexStabBusy, setGexStabBusy] = useState<boolean>(false);
  const [gexStabNote, setGexStabNote] = useState<string>('');
  const [gexStepStats, setGexStepStats] = useState<{ steps: number; total: number }>({ steps: 0, total: 0 });
  const gexStepStatsRef = useRef<{ steps: number; total: number }>({ steps: 0, total: 0 });
  const gexWallGateRef = useRef<{
    key: string;
    anchoredAtMs: number;
    spot: number;
    netGex: number;
    cw: number | null;
    pw: number | null;
    flip: number | null;
    rows: GexStrikeRow[];
  } | null>(null);
  const loadGexStabilityConfig = useCallback(async () => {
    try {
      const res = await fetch('/api/gex/stability-config');
      if (res.ok) {
        const data = await res.json();
        if (data?.config) setGexStabCfg(data.config);
      }
    } catch {
      // non-fatal
    }
  }, []);
  const saveGexStability = useCallback(async (patch: Partial<GexStabilityCfg> | { reset: true }) => {
    setGexStabBusy(true);
    setGexStabNote('');
    // Immediately clear client locks and cached ribbons so the new preset takes effect on the next frame
    touchLockRef.current = { sym: '', cw: null, pw: null, flip: null };
    gexWallGateRef.current = null;
    zoneSlicesCacheRef.current = null;
    try {
      const res = await fetch('/api/gex/stability-config', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(patch),
      });
      if (res.ok) {
        const data = await res.json();
        if (data?.config) setGexStabCfg(data.config);
        setGexStabNote('Saved — active now');
      } else {
        setGexStabNote('Save failed');
      }
    } catch {
      setGexStabNote('Network error');
    } finally {
      setGexStabBusy(false);
    }
  }, []);
  useEffect(() => {
    void loadGexStabilityConfig();
  }, [loadGexStabilityConfig]);
  const [indicatorSearch, setIndicatorSearch] = useState<string>('');
  const [styleCfg, setStyleCfg] = useState<ChartStyleCfg>(() => {
    const raw = savedPrefs.styleCfg as Partial<ChartStyleCfg> | undefined;
    return {
      candleOpacity: typeof raw?.candleOpacity === 'number' ? Math.max(0.15, Math.min(1, raw.candleOpacity)) : 1,
      wickOpacity: typeof raw?.wickOpacity === 'number' ? Math.max(0.15, Math.min(1, raw.wickOpacity)) : 0.9,
      cellTextOpacity: typeof raw?.cellTextOpacity === 'number' ? Math.max(0.25, Math.min(1, raw.cellTextOpacity)) : 1,
      showCountdown: raw?.showCountdown ?? true,
      sessionShading: raw?.sessionShading ?? true,
      footprintMode: (raw?.footprintMode as FootprintDisplayMode) ?? 'bid_ask',
    };
  });

  const [rsiCfg, setRsiCfg] = useState<RsiIndicatorCfg>(() => {
    const raw = savedPrefs.rsiCfg as Partial<RsiIndicatorCfg> | undefined;
    return {
      enabled: raw?.enabled ?? false,
      visible: raw?.visible ?? true,
      period: typeof raw?.period === 'number' ? Math.max(2, Math.min(100, raw.period)) : 14,
      source: (raw?.source as PriceSource) ?? 'close',
      ob: typeof raw?.ob === 'number' ? raw.ob : 70,
      os: typeof raw?.os === 'number' ? raw.os : 30,
      lineColor: raw?.lineColor ?? '#B69CFF',
      lineWidth: typeof raw?.lineWidth === 'number' ? Math.max(1, Math.min(4, raw.lineWidth)) : 1.65,
      obColor: raw?.obColor ?? '#B69CFF',
      osColor: raw?.osColor ?? '#B69CFF',
      showBandFill: raw?.showBandFill ?? true,
      showMidline: raw?.showMidline ?? true,
      paneHeight: typeof raw?.paneHeight === 'number' ? Math.max(52, Math.min(180, raw.paneHeight)) : 72,
    };
  });

  const [vwapCfg, setVwapCfg] = useState<VwapIndicatorCfg>(() => {
    const raw = savedPrefs.vwapCfg as Partial<VwapIndicatorCfg> | undefined;
    return {
      enabled: typeof raw?.enabled === 'boolean' ? raw.enabled : typeof savedPrefs.showVwap === 'boolean' ? savedPrefs.showVwap : true,
      visible: raw?.visible ?? true,
      anchor: raw?.anchor ?? 'daily',
      source: raw?.source ?? 'hlc3',
      lineColor: raw?.lineColor ?? '#B69CFF',
      lineWidth: typeof raw?.lineWidth === 'number' ? Math.max(1, Math.min(4, raw.lineWidth)) : 1.75,
      lineStyle: raw?.lineStyle === 'dashed' ? 'dashed' : 'solid',
      band1Enabled: raw?.band1Enabled ?? true,
      band1Mult: typeof raw?.band1Mult === 'number' ? raw.band1Mult : 1.0,
      band1Color: raw?.band1Color ?? '#B69CFF',
      band2Enabled: raw?.band2Enabled ?? true,
      band2Mult: typeof raw?.band2Mult === 'number' ? raw.band2Mult : 2.0,
      band2Color: raw?.band2Color ?? '#D9B45B',
      band3Enabled: raw?.band3Enabled ?? false,
      band3Mult: typeof raw?.band3Mult === 'number' ? raw.band3Mult : 3.0,
      band3Color: raw?.band3Color ?? '#B69CFF',
      fillBands: raw?.fillBands ?? true,
      showHistoric: raw?.showHistoric ?? true,
      autoSwingHigh: raw?.autoSwingHigh ?? false,
      autoSwingLow: raw?.autoSwingLow ?? false,
      swingLookback: typeof raw?.swingLookback === 'number' ? raw.swingLookback : 12,
      showBandLabels: raw?.showBandLabels ?? true,
    };
  });

  const [hvnCfg, setHvnCfg] = useState<HvnIndicatorCfg>(() => {
    const raw = savedPrefs.hvnCfg as Partial<HvnIndicatorCfg> | undefined;
    return {
      enabled: typeof raw?.enabled === 'boolean' ? raw.enabled : typeof savedPrefs.showHvn === 'boolean' ? savedPrefs.showHvn : true,
      visible: raw?.visible ?? true,
      minImbalancePct: typeof raw?.minImbalancePct === 'number' ? raw.minImbalancePct : 55,
      volRatioThreshold: typeof raw?.volRatioThreshold === 'number' ? raw.volRatioThreshold : 1.35,
      maxZones: typeof raw?.maxZones === 'number' ? raw.maxZones : 14,
      hideMitigated: raw?.hideMitigated ?? false,
      showBadges: raw?.showBadges ?? true,
      showHistoric: raw?.showHistoric ?? true,
      historicBars: typeof raw?.historicBars === 'number' ? Math.max(40, Math.min(3000, raw.historicBars)) : 400,
    };
  });

  const [anchoredVpCfg, setAnchoredVpCfg] = useState<AnchoredVpCfg>(() => {
    const raw = savedPrefs.anchoredVpCfg as Partial<AnchoredVpCfg> | undefined;
    return {
      enabled: raw?.enabled ?? true,
      visible: raw?.visible ?? true,
      anchor: raw?.anchor ?? 'daily',
      bars: typeof raw?.bars === 'number' ? Math.max(2, Math.min(500, raw.bars)) : 48,
      vaPct: typeof raw?.vaPct === 'number' ? Math.max(50, Math.min(95, raw.vaPct)) : 70,
      widthPct: typeof raw?.widthPct === 'number' ? Math.max(10, Math.min(65, raw.widthPct)) : 28,
      showPoc: raw?.showPoc ?? true,
      showVaLines: raw?.showVaLines ?? true,
      vaColor: raw?.vaColor ?? '#B69CFF',
      pocColor: raw?.pocColor ?? '#D9B45B',
      showDevelopingVa: raw?.showDevelopingVa ?? false,
      nodeColorMode: raw?.nodeColorMode ?? 'total',
    };
  });

  const [compositeVpCfg, setCompositeVpCfg] = useState<CompositeVpCfg>(() => {
    const raw = savedPrefs.compositeVpCfg as Partial<CompositeVpCfg> | undefined;
    return {
      enabled: raw?.enabled ?? false,
      visible: raw?.visible ?? true,
      lookbackDays: typeof raw?.lookbackDays === 'number' ? raw.lookbackDays : 5,
      vaPct: typeof raw?.vaPct === 'number' ? raw.vaPct : 70,
      widthPx: typeof raw?.widthPx === 'number' ? raw.widthPx : 92,
      showPoc: raw?.showPoc ?? true,
      showVaLines: raw?.showVaLines ?? true,
      vaColor: raw?.vaColor ?? '#B69CFF',
      pocColor: raw?.pocColor ?? '#D9B45B',
      nodeColorMode: raw?.nodeColorMode ?? 'total',
    };
  });

  const [simpleTpoCfg, setSimpleTpoCfg] = useState<SimpleTpoCfg>(() => {
    const raw = savedPrefs.simpleTpoCfg as Partial<SimpleTpoCfg> | undefined;
    return {
      enabled: raw?.enabled ?? false,
      visible: raw?.visible ?? true,
      anchor: raw?.anchor ?? 'daily',
      blockMinutes: typeof raw?.blockMinutes === 'number' ? raw.blockMinutes : 30,
      showPoc: raw?.showPoc ?? true,
      showVa: raw?.showVa ?? true,
      opacity: typeof raw?.opacity === 'number' ? raw.opacity : 0.72,
      color: raw?.color ?? '#B69CFF',
      pocColor: raw?.pocColor ?? '#D9B45B',
    };
  });

  const [deltaFlipCfg, setDeltaFlipCfg] = useState<DeltaFlipCfg>(() => {
    const raw = savedPrefs.deltaFlipCfg as Partial<DeltaFlipCfg> | undefined;
    return {
      enabled: raw?.enabled ?? false,
      visible: raw?.visible ?? true,
      minDeltaMag: typeof raw?.minDeltaMag === 'number' ? raw.minDeltaMag : 25,
      bullColor: raw?.bullColor ?? '#B69CFF',
      bearColor: raw?.bearColor ?? '#B69CFF',
      showLabels: raw?.showLabels ?? true,
    };
  });

  const [poorHlCfg, setPoorHlCfg] = useState<PoorHighLowCfg>(() => {
    const raw = savedPrefs.poorHlCfg as Partial<PoorHighLowCfg> | undefined;
    return {
      enabled: raw?.enabled ?? false,
      visible: raw?.visible ?? true,
      toleranceTicks: typeof raw?.toleranceTicks === 'number' ? raw.toleranceTicks : 2,
      hideMitigated: raw?.hideMitigated ?? false,
      highColor: raw?.highColor ?? '#D9B45B',
      lowColor: raw?.lowColor ?? '#B69CFF',
    };
  });

  const [orbCfg, setOrbCfg] = useState<OrbCfg>(() => {
    const raw = savedPrefs.orbCfg as Partial<OrbCfg> | undefined;
    return {
      enabled: raw?.enabled ?? false,
      visible: raw?.visible ?? true,
      durationMins: raw?.durationMins === 5 || raw?.durationMins === 15 || raw?.durationMins === 30 || raw?.durationMins === 60 ? raw.durationMins : 15,
      showMid: raw?.showMid ?? true,
      showTargets: raw?.showTargets ?? true,
      showHistoric: raw?.showHistoric ?? false,
      boxColor: raw?.boxColor ?? '#B69CFF',
    };
  });

  const [gexTrailCfg, setGexTrailCfg] = useState<GexTrailCfg>(() => {
    const raw = savedPrefs.gexTrailCfg as Partial<GexTrailCfg> | undefined;
    return {
      show15mTrail: raw?.show15mTrail ?? false,
      showDexZones: raw?.showDexZones ?? true,
      showTouchInteractions: false,
      touchLockRadiusMult: typeof raw?.touchLockRadiusMult === 'number' ? Math.max(0, Math.min(3, raw.touchLockRadiusMult)) : 1.0,
      cwColor: raw?.cwColor ?? '#B69CFF',
      pwColor: raw?.pwColor ?? '#B69CFF',
      flipColor: raw?.flipColor ?? '#B69CFF',
      lineWidth: typeof raw?.lineWidth === 'number' ? raw.lineWidth : 1.4,
      lineStyle: raw?.lineStyle === 'solid' ? 'solid' : 'dashed',
    };
  });
  // GEX highlights (zone ribbons behind candles) removed per design: stick cleanly to right-hand strike lines + butterfly clouds.
  const gexDisplayMode: GexDisplayMode = 'lines';
  const [gexLevelFilter, setGexLevelFilter] = useState<{
    showCw: boolean;
    showPw: boolean;
    showFlip: boolean;
    showGexPos: boolean;
    showGexNeg: boolean;
    showDexPos: boolean;
    showDexNeg: boolean;
    ranks: number[];
    hiddenStrikes: number[];
  }>(() => {
    const raw = savedPrefs.gexLevelFilter as
      | Partial<{
          showCw: boolean;
          showPw: boolean;
          showFlip: boolean;
          showGexPos: boolean;
          showGexNeg: boolean;
          showDexPos: boolean;
          showDexNeg: boolean;
          ranks: number[];
          hiddenStrikes: number[];
        }>
      | undefined;
    const ranks = Array.isArray(raw?.ranks)
      ? Array.from(new Set(raw!.ranks.map((n) => Math.max(1, Math.min(7, Math.round(Number(n))))).filter(Number.isFinite)))
      : [1, 2, 3, 4, 5, 6, 7];
    const hiddenStrikes = Array.isArray(raw?.hiddenStrikes)
      ? raw!.hiddenStrikes.map(Number).filter(Number.isFinite)
      : [];
    return {
      showCw: raw?.showCw !== false,
      showPw: raw?.showPw !== false,
      showFlip: raw?.showFlip !== false,
      showGexPos: raw?.showGexPos !== false,
      showGexNeg: raw?.showGexNeg !== false,
      showDexPos: raw?.showDexPos !== false,
      showDexNeg: raw?.showDexNeg !== false,
      ranks,
      hiddenStrikes,
    };
  });
  const showCountdownRef = useRef<boolean>(Boolean(styleCfg.showCountdown));
  showCountdownRef.current = Boolean(styleCfg.showCountdown);
  const [gexHistoricDays, setGexHistoricDays] = useState<number>(() => {
    if (typeof savedPrefs.gexHistoricDays === 'number' && Number.isFinite(savedPrefs.gexHistoricDays)) {
      if (savedPrefs.showHistoricDailyGex === false && savedPrefs.gexHistoricDays > 0) return 0;
      return Math.max(0, Math.min(7300, Math.round(savedPrefs.gexHistoricDays)));
    }
    return 1095;
  });

  const [sessionLevelsCfg, setSessionLevelsCfg] = useState<SessionLevelsCfg>(() => {
    const raw = savedPrefs.sessionLevelsCfg as Partial<SessionLevelsCfg> | undefined;
    return {
      enabled: raw?.enabled ?? true,
      visible: raw?.visible ?? true,
      showNakedPocs: raw?.showNakedPocs ?? true,
      showDevelopingVa: raw?.showDevelopingVa ?? true,
      showPriorDay: raw?.showPriorDay ?? true,
      showOvernight: raw?.showOvernight ?? true,
      showInitialBalance: raw?.showInitialBalance ?? true,
      showHistoric: raw?.showHistoric ?? false,
    };
  });

  const [internalShowFootprint, setInternalShowFootprint] = useState<boolean>(() =>
    typeof savedPrefs.showFootprint === 'boolean' ? savedPrefs.showFootprint : true,
  );
  const [exactTicksOnly, setExactTicksOnly] = useState<boolean>(() =>
    typeof savedPrefs.exactTicksOnly === 'boolean' ? savedPrefs.exactTicksOnly : false,
  );
  const effectiveShowFootprint = showFootprintProp !== undefined ? showFootprintProp : internalShowFootprint;
  const handleToggleFootprint = useCallback(
    (nextVal: boolean) => {
      setInternalShowFootprint(nextVal);
      onShowFootprintChange?.(nextVal);
    },
    [onShowFootprintChange],
  );

  const [gexVisible, setGexVisible] = useState<boolean>(true);
  const [localButterflyPair, setLocalButterflyPair] = useState<ButterflyCloudPair | null>(() =>
    readSavedButterflyPair(cloudPrefs),
  );
  const activeButterflyPair = useMemo<ButterflyCloudPair | null>(
    () => (cloudPrefs?.butterflyClouds ? readSavedButterflyPair(cloudPrefs) : localButterflyPair),
    [cloudPrefs, localButterflyPair],
  );
  const [localVpButterflyTfs, setLocalVpButterflyTfs] = useState<VpButterflyTfTuple>(() =>
    readLocalVpButterflyTfs(),
  );
  const vpButterflyTfs = useMemo<VpButterflyTfTuple>(() => {
    if (cloudPrefs?.vpButterflyTfs) {
      return sanitizeVpButterflyTfTuple(cloudPrefs.vpButterflyTfs);
    }
    return localVpButterflyTfs;
  }, [cloudPrefs, localVpButterflyTfs]);
  const [vpPickerState, setVpPickerState] = useState<
    Record<0 | 1 | 2, { step: 'unit' | 'amount' | 'done'; unit: VpButterflyUnit | null }>
  >(() => {
    const pair = readSavedButterflyPair(cloudPrefs);
    const tfs = cloudPrefs?.vpButterflyTfs
      ? sanitizeVpButterflyTfTuple(cloudPrefs.vpButterflyTfs)
      : readLocalVpButterflyTfs();
    const init = (slot: 0 | 1 | 2) => ({
      step: (pair?.[slot] === 'volume_delta' && !tfs[slot] ? 'unit' : 'done') as 'unit' | 'amount' | 'done',
      unit: null as VpButterflyUnit | null,
    });
    return { 0: init(0), 1: init(1), 2: init(2) };
  });
  const [vpLiveTick, setVpLiveTick] = useState<number>(0);
  const vpLastLiveSigRef = useRef<string>('');
  const handleButterflyPairChange = useCallback(
    (next: ButterflyCloudPair) => {
      const prev = activeButterflyPair;
      setVpPickerState((cur) => {
        const updated = { ...cur };
        ([0, 1, 2] as const).forEach((s) => {
          if (next[s] === 'volume_delta' && prev?.[s] !== 'volume_delta') {
            updated[s] = { step: 'unit', unit: null };
          } else if (next[s] !== 'volume_delta') {
            updated[s] = { step: 'done', unit: null };
          }
        });
        return updated;
      });
      setLocalButterflyPair(next);
      writeLocalButterflyPair(next);
      onCloudPrefsChangeRef.current?.({ butterflyClouds: next });
    },
    [activeButterflyPair],
  );
  const handleVpButterflyTfSelect = useCallback(
    (slot: 0 | 1 | 2, tf: VpButterflyTimeframe) => {
      const next: VpButterflyTfTuple = [vpButterflyTfs[0], vpButterflyTfs[1], vpButterflyTfs[2]];
      next[slot] = tf;
      setLocalVpButterflyTfs(next);
      writeLocalVpButterflyTfs(next);
      onCloudPrefsChangeRef.current?.({ vpButterflyTfs: next });
      setVpPickerState((cur) => ({ ...cur, [slot]: { step: 'done', unit: tf.unit } }));
    },
    [vpButterflyTfs],
  );
  const [wingHover, setWingHover] = useState<{
    cloudId: ButterflyCloudId;
    strikeKey: number;
    label: string;
    metric: 'gex' | 'dex' | 'vp_delta';
    strike: number;
    nqStrike: number;
    putVal: number | null;
    callVal: number | null;
    netVal: number;
    callOi: number;
    putOi: number;
    confPct: number | null;
    isCw: boolean;
    isPw: boolean;
    isFlip: boolean;
    isPeakPosDex?: boolean;
    isPeakNegDex?: boolean;
    isSpot?: boolean;
    vpVol?: number;
    vpDelta?: number;
    vpPosDelta?: number;
    vpNegDelta?: number;
    vpSide?: 'delta' | 'volume';
    vpIsPoc?: boolean;
    vpInVa?: boolean;
    vpTfLabel?: string;
    vpCandles?: number;
    x: number;
    y: number;
  } | null>(null);
  const [showGexLevelLines, setShowGexLevelLines] = useState<boolean>(() =>
    typeof savedPrefs.showGexLevelLines === 'boolean' ? savedPrefs.showGexLevelLines : true,
  );
  const [showWallLines, setShowWallLines] = useState<boolean>(() =>
    typeof savedPrefs.showWallLines === 'boolean' ? savedPrefs.showWallLines : true,
  );
  const [showGexZones, setShowGexZones] = useState<boolean>(() =>
    typeof savedPrefs.showGexZones === 'boolean' ? savedPrefs.showGexZones : true,
  );
  const [showDexZones, setShowDexZones] = useState<boolean>(() =>
    typeof savedPrefs.showDexZones === 'boolean' ? savedPrefs.showDexZones : true,
  );
  const [internalGexFeedMode, setInternalGexFeedMode] = useState<GexFeedMode>('delayed');
  const activeGexFeedMode: GexFeedMode =
    gexFeedModeProp === 'static' || gexFeedModeProp === 'delayed' || gexFeedModeProp === 'both'
      ? gexFeedModeProp
      : internalGexFeedMode;
  const setGexFeedMode = useCallback(
    (next: GexFeedMode) => {
      if (onGexFeedModeChange) onGexFeedModeChange(next);
      else setInternalGexFeedMode(next);
    },
    [onGexFeedModeChange],
  );

  const [showGex15mWalls, setShowGex15mWalls] = useState<boolean>(() =>
    typeof savedPrefs.showGex15mWalls === 'boolean' ? savedPrefs.showGex15mWalls : true,
  );
  const [showGexDailyWalls, setShowGexDailyWalls] = useState<boolean>(() =>
    typeof savedPrefs.showGexDailyWalls === 'boolean' ? savedPrefs.showGexDailyWalls : true,
  );
  const [vaultHistoryDays, setVaultHistoryDays] = useState<GexVaultSessionDay[]>([]);
  const [vaultHistoryMeta, setVaultHistoryMeta] = useState<{ total: number; earliestIso: string | null }>({
    total: 0,
    earliestIso: null,
  });
  const [gexFramesVersion, setGexFramesVersion] = useState<number>(0);
  const [gexZoneFramesMeta, setGexZoneFramesMeta] = useState<{ count: number; earliestIso: string | null }>({
    count: 0,
    earliestIso: null,
  });
  const gexZoneFramesRef = useRef<GexZoneFrame[]>([]);
  const dailyFramesCacheRef = useRef<Map<string, GexZoneFrame>>(new Map());
  const lastZoneVisualBumpRef = useRef<number>(0);
  const prevChainUpdatedMsRef = useRef<number>(0);
  const prevRecordedBarTRef = useRef<number | null>(null);
  const midCapturedBarTRef = useRef<number | null>(null);
  const lastIdbGexFlushRef = useRef<number>(0);
  const activeCandlesLatestRef = useRef<OrderflowCandle[]>([]);
  const liveGexLatestRef = useRef<{
    delayedRows: GexStrikeRow[];
    staticRows: GexStrikeRow[];
    delayedWalls: { cw: number | null; pw: number | null; flip: number | null; netGex: number | null; netDex: number | null };
    staticWalls: { cw: number | null; pw: number | null; flip: number | null; netGex: number | null; netDex: number | null };
    curSpot: number;
  } | null>(null);
  const touchLockRef = useRef<{
    sym: string;
    cw: number | null;
    pw: number | null;
    flip: number | null;
  }>({ sym: '', cw: null, pw: null, flip: null });
  const fetchedZonesSpanRef = useRef<{ sym: string; from: number; to: number; days: number }>({
    sym: '',
    from: 0,
    to: 0,
    days: -1,
  });
  const [showDex15mWalls, setShowDex15mWalls] = useState<boolean>(() =>
    typeof savedPrefs.showDex15mWalls === 'boolean' ? savedPrefs.showDex15mWalls : true,
  );
  const [showDexDailyWalls, setShowDexDailyWalls] = useState<boolean>(() =>
    typeof savedPrefs.showDexDailyWalls === 'boolean' ? savedPrefs.showDexDailyWalls : true,
  );

  const [vpSnapshots, setVpSnapshots] = useState<FixedVpSnapshot[]>(() => {
    try {
      const raw = localStorage.getItem(`deepgex_vp_snapshots_${baseDrawSym}`);
      if (raw) return JSON.parse(raw) as FixedVpSnapshot[];
    } catch {
      // ignore
    }
    return [];
  });
  const [snapshotNameDraft, setSnapshotNameDraft] = useState<string>('');
  const [drawingTemplates, setDrawingTemplates] = useState<DrawingTemplate[]>(() => {
    try {
      const raw = localStorage.getItem('deepgex_drawing_templates_v1');
      if (raw) return JSON.parse(raw) as DrawingTemplate[];
    } catch {
      // ignore
    }
    return [
      { id: 'tpl-key', name: 'Key Level Gold', color: '#D9B45B', lineWidth: 2, dashed: false },
      { id: 'tpl-liq', name: 'Liquidity Dashed', color: '#B69CFF', lineWidth: 1.5, dashed: true },
    ];
  });
  const [tplNameDraft, setTplNameDraft] = useState<string>('');

  const [drawingsDropdownOpen, setDrawingsDropdownOpen] = useState<boolean>(false);
  const drawingsDropdownRef = useRef<HTMLDivElement | null>(null);
  const [replayActive, setReplayActive] = useState<boolean>(false);
  const [replayPlaying, setReplayPlaying] = useState<boolean>(false);
  const [replayPickMode, setReplayPickMode] = useState<boolean>(false);
  const [replayBarIdx, setReplayBarIdx] = useState<number>(0);
  const [replaySpeed, setReplaySpeed] = useState<number>(1);
  const [replayGexSnap, setReplayGexSnap] = useState<{
    call_wall_nq: number | null;
    put_wall_nq: number | null;
    gamma_flip_nq: number | null;
    net_gex: number | null;
    net_dex: number | null;
    gex_levels_top: GexStrikeRow[];
    source_label: string;
    mode: string;
  } | null>(null);
  const replayGexCacheRef = useRef<
    Map<
      string,
      {
        call_wall_nq: number | null;
        put_wall_nq: number | null;
        gamma_flip_nq: number | null;
        net_gex: number | null;
        net_dex: number | null;
        gex_levels_top: GexStrikeRow[];
        source_label: string;
        mode: string;
      }
    >
  >(new Map());
  const replayDepthFramesRef = useRef<
    Array<{ t: number; mid: number; bids: { price: number; size: number }[]; asks: { price: number; size: number }[] }>
  >([]);
  const prevReplayBarIdxRef = useRef<number>(-1);

  // #6 Non-saving Replay Trading simulation state
  const [replayOrderQty, setReplayOrderQty] = useState<number>(1);
  const [replaySlPts, setReplaySlPts] = useState<number>(12);
  const [replayTpPts, setReplayTpPts] = useState<number>(24);
  const [replaySimPos, setReplaySimPos] = useState<ReplaySimPosition | null>(null);
  const [replaySimTrades, setReplaySimTrades] = useState<ReplaySimTrade[]>([]);
  const prevSimBarIdxRef = useRef<number>(-1);

  const replayPointMult = useMemo(() => {
    const up = baseDrawSym.toUpperCase();
    if (up === 'NQ') return 20;
    if (up === 'ES') return 50;
    if (up === 'GC') return 100;
    return 1;
  }, [baseDrawSym]);

  // Active candles factoring manual non-saving replay
  const activeCandles = useMemo(() => {
    if (!replayActive || candles.length === 0) return candles;
    const endIdx = Math.min(candles.length - 1, Math.max(0, replayBarIdx));
    return candles.slice(0, endIdx + 1);
  }, [candles, replayActive, replayBarIdx]);

  useEffect(() => {
    if (!replayActive) {
      setReplaySimPos(null);
      setReplaySimTrades([]);
      prevSimBarIdxRef.current = -1;
    }
  }, [replayActive]);

  useEffect(() => {
    if (!replayActive || isExternalBacktestChart) {
      prevSimBarIdxRef.current = replayBarIdx;
      return;
    }
    const prevIdx = prevSimBarIdxRef.current;
    prevSimBarIdxRef.current = replayBarIdx;
    if (!replaySimPos || prevIdx < 0 || replayBarIdx <= prevIdx) return;

    let pos: ReplaySimPosition | null = replaySimPos;
    const closedBatch: ReplaySimTrade[] = [];
    const maxCheck = Math.min(candles.length - 1, replayBarIdx);
    for (let i = prevIdx + 1; i <= maxCheck && pos; i++) {
      const b = candles[i];
      if (!b) continue;
      let exitPx: number | null = null;
      let reason: ReplaySimTrade['reason'] | null = null;
      if (pos.side === 'LONG') {
        if (pos.slPrice !== null && b.l <= pos.slPrice) {
          exitPx = pos.slPrice;
          reason = 'SL';
        } else if (pos.tpPrice !== null && b.h >= pos.tpPrice) {
          exitPx = pos.tpPrice;
          reason = 'TP';
        }
      } else {
        if (pos.slPrice !== null && b.h >= pos.slPrice) {
          exitPx = pos.slPrice;
          reason = 'SL';
        } else if (pos.tpPrice !== null && b.l <= pos.tpPrice) {
          exitPx = pos.tpPrice;
          reason = 'TP';
        }
      }
      if (exitPx !== null && reason) {
        const diff = pos.side === 'LONG' ? exitPx - pos.entryPrice : pos.entryPrice - exitPx;
        closedBatch.push({
          id: `rsim-${Date.now()}-${i}-${Math.random().toString(36).slice(2, 5)}`,
          side: pos.side,
          qty: pos.qty,
          entryPrice: pos.entryPrice,
          exitPrice: exitPx,
          entryTime: pos.entryTime,
          exitTime: b.t,
          pnlDollars: diff * pos.qty * replayPointMult,
          reason,
        });
        pos = null;
      }
    }
    if (closedBatch.length > 0) {
      setReplaySimTrades((prev) => [...prev, ...closedBatch]);
      setReplaySimPos(null);
    }
  }, [replayActive, isExternalBacktestChart, replayBarIdx, candles, replaySimPos, replayPointMult]);

  const executeReplayOrder = useCallback(
    (side: 'LONG' | 'SHORT') => {
      if (!replayActive || isExternalBacktestChart) return;
      const bar = activeCandles[activeCandles.length - 1];
      if (!bar || !Number.isFinite(bar.c) || bar.c <= 0) return;
      const qty = Math.max(1, Math.min(50, Math.round(replayOrderQty || 1)));
      const slPts = Math.max(0, replaySlPts || 0);
      const tpPts = Math.max(0, replayTpPts || 0);

      if (replaySimPos && replaySimPos.side !== side) {
        const diff = replaySimPos.side === 'LONG' ? bar.c - replaySimPos.entryPrice : replaySimPos.entryPrice - bar.c;
        setReplaySimTrades((prev) => [
          ...prev,
          {
            id: `rsim-${Date.now()}-${Math.random().toString(36).slice(2, 5)}`,
            side: replaySimPos.side,
            qty: replaySimPos.qty,
            entryPrice: replaySimPos.entryPrice,
            exitPrice: bar.c,
            entryTime: replaySimPos.entryTime,
            exitTime: bar.t,
            pnlDollars: diff * replaySimPos.qty * replayPointMult,
            reason: 'REVERSE',
          },
        ]);
      }

      const slPrice = slPts > 0 ? (side === 'LONG' ? bar.c - slPts : bar.c + slPts) : null;
      const tpPrice = tpPts > 0 ? (side === 'LONG' ? bar.c + tpPts : bar.c - tpPts) : null;
      setReplaySimPos({
        side,
        qty,
        entryPrice: bar.c,
        entryTime: bar.t,
        slPrice,
        tpPrice,
      });
    },
    [replayActive, isExternalBacktestChart, activeCandles, replayOrderQty, replaySlPts, replayTpPts, replaySimPos, replayPointMult],
  );

  const flattenReplayPos = useCallback(() => {
    if (!replayActive || isExternalBacktestChart || !replaySimPos) return;
    const bar = activeCandles[activeCandles.length - 1];
    if (!bar) return;
    const diff = replaySimPos.side === 'LONG' ? bar.c - replaySimPos.entryPrice : replaySimPos.entryPrice - bar.c;
    setReplaySimTrades((prev) => [
      ...prev,
      {
        id: `rsim-${Date.now()}-${Math.random().toString(36).slice(2, 5)}`,
        side: replaySimPos.side,
        qty: replaySimPos.qty,
        entryPrice: replaySimPos.entryPrice,
        exitPrice: bar.c,
        entryTime: replaySimPos.entryTime,
        exitTime: bar.t,
        pnlDollars: diff * replaySimPos.qty * replayPointMult,
        reason: 'MANUAL',
      },
    ]);
    setReplaySimPos(null);
  }, [replayActive, isExternalBacktestChart, replaySimPos, activeCandles, replayPointMult]);

  const effectivePositionZones = useMemo<ChartPositionZone[]>(() => {
    if (!replayActive || isExternalBacktestChart || !replaySimPos) return positionZones;
    const curPx = activeCandles[activeCandles.length - 1]?.c || replaySimPos.entryPrice;
    const unrl =
      (replaySimPos.side === 'LONG' ? curPx - replaySimPos.entryPrice : replaySimPos.entryPrice - curPx) *
      replaySimPos.qty *
      replayPointMult;
    return [
      ...positionZones,
      {
        id: 'replay-sim-active',
        side: replaySimPos.side,
        entryPrice: replaySimPos.entryPrice,
        entryTime: replaySimPos.entryTime,
        slPrice: replaySimPos.slPrice,
        tpPrice: replaySimPos.tpPrice,
        qty: replaySimPos.qty,
        pointMultiplier: replayPointMult,
        unrealizedDollars: unrl,
      },
    ];
  }, [replayActive, isExternalBacktestChart, replaySimPos, positionZones, activeCandles, replayPointMult]);

  const effectiveTradeMarkers = useMemo<BacktestChartMarker[]>(() => {
    if (!replayActive || isExternalBacktestChart) return tradeMarkers;
    const simMarkers: BacktestChartMarker[] = [];
    for (const tr of replaySimTrades) {
      simMarkers.push({
        time: tr.entryTime,
        price: tr.entryPrice,
        side: tr.side === 'LONG' ? 'BUY' : 'SELL',
        label: `REPLAY ${tr.side} ${tr.qty}`,
        tradeId: tr.id,
      });
      simMarkers.push({
        time: tr.exitTime,
        price: tr.exitPrice,
        side: 'EXIT',
        label: `${tr.reason} ${tr.pnlDollars >= 0 ? '+' : ''}$${Math.round(tr.pnlDollars)}`,
        tradeId: tr.id,
      });
    }
    if (replaySimPos) {
      simMarkers.push({
        time: replaySimPos.entryTime,
        price: replaySimPos.entryPrice,
        side: replaySimPos.side === 'LONG' ? 'BUY' : 'SELL',
        label: `${replaySimPos.side} ${replaySimPos.qty}`,
      });
    }
    return [...tradeMarkers, ...simMarkers];
  }, [replayActive, isExternalBacktestChart, tradeMarkers, replaySimTrades, replaySimPos]);

  useEffect(() => {
    if (!replayActive || !replayPlaying || candles.length === 0) return;
    const intervalMs = Math.max(90, 1000 / replaySpeed);
    const timer = setInterval(() => {
      setReplayBarIdx((idx) => {
        if (idx >= candles.length - 1) {
          setReplayPlaying(false);
          return idx;
        }
        return idx + 1;
      });
    }, intervalMs);
    return () => clearInterval(timer);
  }, [replayActive, replayPlaying, replaySpeed, candles.length]);

  // Fetch recorded L2 depth frames once when Replay activates so historical depth replays natively when available
  useEffect(() => {
    if (!replayActive || isExternalBacktestChart || candles.length === 0) {
      if (!replayActive) replayDepthFramesRef.current = [];
      return;
    }
    let cancelled = false;
    const fromTs = candles[0].t;
    const toTs = candles[candles.length - 1].T || candles[candles.length - 1].t;
    fetch(`/api/orderflow/depth-history?symbol=${encodeURIComponent(baseDrawSym)}&from=${fromTs}&to=${toTs}`)
      .then((r) => (r.ok ? r.json() : null))
      .then((data) => {
        if (!cancelled && data && Array.isArray(data.frames)) {
          replayDepthFramesRef.current = data.frames;
        }
      })
      .catch(() => {
        // Fallback deterministic replay book handles missing L2 frames cleanly
      });
    return () => {
      cancelled = true;
    };
  }, [replayActive, isExternalBacktestChart, baseDrawSym, candles.length > 0 ? candles[0].t : 0]);

  // Sync GEX/DEX snapshot strictly to the active Replay candle timestamp (preferring hydrated historical frames for instant zero-lag replay)
  useEffect(() => {
    if (!replayActive || isExternalBacktestChart) {
      setReplayGexSnap(null);
      return;
    }
    const bar = activeCandles[activeCandles.length - 1];
    if (!bar) return;
    const barTs = bar.T || bar.t;

    // 1. Fast causal lookup in hydrated gexZoneFramesRef (live 1s, alpaca_5m, vault, eod_archive, deribit)
    const frames = gexZoneFramesRef.current;
    if (frames.length > 0) {
      let lo = 0;
      let hi = frames.length - 1;
      let matchIdx = -1;
      while (lo <= hi) {
        const mid = (lo + hi) >>> 1;
        if (frames[mid].t <= barTs) {
          matchIdx = mid;
          lo = mid + 1;
        } else {
          hi = mid - 1;
        }
      }
      if (matchIdx >= 0) {
        const f = frames[matchIdx];
        const ageMs = barTs - f.t;
        const isIntraday =
          f.feed === '15M' ||
          f.source === '1s' ||
          f.source === 'chain_refresh' ||
          f.source === 'candle_close' ||
          f.source === 'candle_mid' ||
          f.source === 'alpaca_5m' ||
          f.source === 'vault';
        const isFreshEnough = isIntraday ? ageMs <= 4 * 3_600_000 : ageMs <= 36 * 3_600_000;
        if (isFreshEnough && Array.isArray(f.strikes) && f.strikes.length > 0) {
          const modeStr =
            f.source === 'deribit'
              ? 'deribit_flow'
              : f.source === 'eod_archive'
                ? 'eod_archive'
                : 'vault_exact';
          const srcLbl =
            f.source === 'alpaca_5m'
              ? 'Alpaca 5m Intraday Options'
              : f.source === 'vault'
                ? 'Recorded Vault Snapshot'
                : f.source === 'deribit'
                  ? 'Deribit Historical Flow'
                  : f.source === 'eod_archive'
                    ? 'EOD Option Archive'
                    : 'Recorded Live Frame';
          setReplayGexSnap({
            call_wall_nq: f.call_wall_nq,
            put_wall_nq: f.put_wall_nq,
            gamma_flip_nq: f.gamma_flip_nq,
            net_gex: f.net_gex,
            net_dex: typeof f.net_dex === 'number' && Number.isFinite(f.net_dex) ? f.net_dex : null,
            gex_levels_top: f.strikes.map((st) => ({
              strike: st.s,
              nq_strike: st.s,
              gex: st.g,
              dex: st.d ?? 0,
              call_oi: 0,
              put_oi: 0,
              call_vol: 0,
              put_vol: 0,
            })),
            source_label: srcLbl,
            mode: modeStr,
          });
          return;
        }
      }
    }

    const bucketKey = `${baseDrawSym}:${Math.floor(bar.t / 300_000)}`;
    const cached = replayGexCacheRef.current.get(bucketKey);
    if (cached) {
      setReplayGexSnap(cached);
      return;
    }
    let cancelled = false;
    const timer = window.setTimeout(() => {
      fetch(`/api/gex/at?symbol=${encodeURIComponent(baseDrawSym)}&ts=${bar.t}&include_bsm=1`)
        .then((r) => (r.ok ? r.json() : null))
        .then((data) => {
          if (cancelled || !data) return;
          const snap = {
            call_wall_nq: typeof data.call_wall_nq === 'number' ? data.call_wall_nq : null,
            put_wall_nq: typeof data.put_wall_nq === 'number' ? data.put_wall_nq : null,
            gamma_flip_nq: typeof data.gamma_flip_nq === 'number' ? data.gamma_flip_nq : null,
            net_gex: typeof data.net_gex === 'number' ? data.net_gex : null,
            net_dex: typeof data.net_dex === 'number' ? data.net_dex : null,
            gex_levels_top: Array.isArray(data.gex_levels_top) ? (data.gex_levels_top as GexStrikeRow[]) : [],
            source_label: typeof data.source_label === 'string' ? data.source_label : 'Replay GEX',
            mode: typeof data.mode === 'string' ? data.mode : 'bsm',
          };
          replayGexCacheRef.current.set(bucketKey, snap);
          if (replayGexCacheRef.current.size > 160) {
            const firstKey = replayGexCacheRef.current.keys().next().value;
            if (firstKey) replayGexCacheRef.current.delete(firstKey);
          }
          setReplayGexSnap(snap);
        })
        .catch(() => {});
    }, replayPlaying ? 180 : 40);
    return () => {
      cancelled = true;
      window.clearTimeout(timer);
    };
  }, [replayActive, replayPlaying, isExternalBacktestChart, activeCandles, baseDrawSym]);

  useEffect(() => {
    if (!gexVisible || !isExternalBacktestChart || gexHistoricDays <= 0) {
      setVaultHistoryDays([]);
      return;
    }
    let cancelled = false;
    const loadVault = () => {
      fetch(`/api/gex/vault-history?symbol=${encodeURIComponent(baseDrawSym)}&days=${gexHistoricDays}`)
        .then((res) => (res.ok ? res.json() : null))
        .then((data) => {
          if (cancelled || !data) return;
          setVaultHistoryMeta({
            total: Number(data.vault_total_snapshots || 0),
            earliestIso: typeof data.vault_earliest_iso === 'string' ? data.vault_earliest_iso : null,
          });
          setVaultHistoryDays(Array.isArray(data.recorded_days) ? data.recorded_days : []);
        })
        .catch(() => {});
    };
    loadVault();
    if (!marketOpen) {
      return () => {
        cancelled = true;
      };
    }
    const timer = window.setInterval(() => {
      if (typeof document !== 'undefined' && document.hidden) return;
      loadVault();
    }, 120_000);
    return () => {
      cancelled = true;
      window.clearInterval(timer);
    };
  }, [gexVisible, baseDrawSym, gexHistoricDays, marketOpen]);

  // When the 2-cloud butterfly is active, horizontal chart lines, axis flags & readouts sync strictly to those exact 2 clouds
  const hasButterflySync = Boolean(gexVisible && showGexDeltaCol && activeButterflyPair);
  const bfHasGexDaily = Boolean(activeButterflyPair?.includes('daily_gex'));
  const bfHasGex15m = Boolean(activeButterflyPair?.includes('15m_gex'));
  const bfHasDexDaily = Boolean(activeButterflyPair?.includes('daily_dex'));
  const bfHasDex15m = Boolean(activeButterflyPair?.includes('15m_dex'));
  const allowDailyFeed = hasButterflySync ? (bfHasGexDaily || bfHasDexDaily) : activeGexFeedMode !== 'delayed';
  const allow15mFeed = hasButterflySync ? (bfHasGex15m || bfHasDex15m) : activeGexFeedMode !== 'static';
  const effectiveGexDaily = gexVisible && (hasButterflySync ? bfHasGexDaily : showGexZones && allowDailyFeed && (activeGexFeedMode === 'static' || showGexDailyWalls));
  const effectiveGex15m = gexVisible && (hasButterflySync ? bfHasGex15m : showGexZones && allow15mFeed && (activeGexFeedMode === 'delayed' || showGex15mWalls));
  const effectiveDexDaily = gexVisible && (hasButterflySync ? bfHasDexDaily : showDexZones && allowDailyFeed && (activeGexFeedMode === 'static' || showDexDailyWalls));
  const effectiveDex15m = gexVisible && (hasButterflySync ? bfHasDex15m : showDexZones && allow15mFeed && (activeGexFeedMode === 'delayed' || showDex15mWalls));
  const effectiveShowGex = effectiveGexDaily || effectiveGex15m;
  const effectiveShowDex = effectiveDexDaily || effectiveDex15m;
  const effectiveDomActive = showDomCol && domCfg.enabled && domCfg.visible;
  const activeGexLegendMeta = useMemo(() => {
    if (!hasButterflySync || !activeButterflyPair) {
      const feedLabel = activeGexFeedMode === 'static' ? 'Daily' : activeGexFeedMode === 'both' ? 'Both' : '15m';
      return {
        shortLabel: `GEX/DEX(${feedLabel})`,
        subtitle: `${activeGexFeedMode === 'static' ? 'Static OI Daily' : activeGexFeedMode === 'both' ? 'Static + 15m · 1s' : '15m · 1s'} · ${(gexExpiry || 'all').toUpperCase()}`,
      };
    }
    const labels: string[] = [];
    if (activeButterflyPair[0] !== 'none') labels.push(getButterflyCloudMeta(activeButterflyPair[0]).shortLabel);
    if (activeButterflyPair[1] !== 'none') labels.push(getButterflyCloudMeta(activeButterflyPair[1]).shortLabel);
    if (activeButterflyPair[2] !== 'none') labels.push(getButterflyCloudMeta(activeButterflyPair[2]).shortLabel);
    if (labels.length === 0) {
      return {
        shortLabel: 'GEX/DEX(Empty)',
        subtitle: `Empty · ${(gexExpiry || 'all').toUpperCase()}`,
      };
    }
    const joined = labels.join(' + ');
    return {
      shortLabel: joined,
      subtitle: `${joined} · ${(gexExpiry || 'all').toUpperCase()}`,
    };
  }, [hasButterflySync, activeButterflyPair, activeGexFeedMode, gexExpiry]);

  // Clear stale hover tooltip whenever the active butterfly pair, symbol, or visibility changes
  useEffect(() => {
    setWingHover(null);
  }, [activeButterflyPair, baseDrawSym, gexVisible, showGexDeltaCol]);

  const [fixedVpRange, setFixedVpRange] = useState<FixedVpRange | null>(() => {
    if (cloudFixedVp && Number.isFinite(cloudFixedVp.t1) && Number.isFinite(cloudFixedVp.t2)) {
      return cloudFixedVp;
    }
    try {
      const raw = localStorage.getItem(`deepgex_fixed_vp_${baseDrawSym}`);
      if (raw) {
        const p = JSON.parse(raw) as FixedVpRange;
        if (p && Number.isFinite(p.t1) && Number.isFinite(p.t2)) return p;
      }
    } catch {
      // ignore storage errors
    }
    return null;
  });
  const [draftVpRange, setDraftVpRange] = useState<FixedVpRange | null>(null);
  const [hoveredVpEdge, setHoveredVpEdge] = useState<'left' | 'right' | null>(null);

  const [vpBins, setVpBins] = useState<number>(() => (typeof savedPrefs.vpBins === 'number' ? savedPrefs.vpBins : 84));
  const [vpVaPct, setVpVaPct] = useState<number>(() => (typeof savedPrefs.vpVaPct === 'number' ? savedPrefs.vpVaPct : 0.7));
  const [settingsOpen, setSettingsOpen] = useState<boolean>(false);
  const [popoverCoords, setPopoverCoords] = useState<{
    indicators?: React.CSSProperties;
    drawings?: React.CSSProperties;
  }>({});
  const [minuteClockMs, setMinuteClockMs] = useState<number>(() => Math.floor(Date.now() / 60_000) * 60_000);
  const [containerWidth, setContainerWidth] = useState<number>(1120);
  const [hoveredPriceLineId, setHoveredPriceLineId] = useState<string | null>(null);
  const [draggingLineOverride, setDraggingLineOverride] = useState<{ id: string; price: number } | null>(null);

  // Drawings Tool + Magnet Snap + Single-Click Object Inspector
  const [activeTool, setActiveTool] = useState<DrawingTool>('pan');
  const [magnetEnabled, setMagnetEnabled] = useState<boolean>(() => Boolean(savedPrefs.magnetEnabled));
  const [drawColor, setDrawColor] = useState<string>('#B69CFF');
  const [drawings, setDrawings] = useState<ChartDrawing[]>([]);
  const [draftDrawing, setDraftDrawing] = useState<ChartDrawing | null>(null);
  const [selectedObject, setSelectedObject] = useState<SelectedChartObject>(null);
  const selectedDrawingId = selectedObject?.kind === 'drawing' ? selectedObject.id : null;
  const [hoveredDrwCursor, setHoveredDrwCursor] = useState<'ns-resize' | 'ew-resize' | 'move' | null>(null);

  // Resting Order Book, Pull/Stack Diff, Spoof Detection & Compressed IDB Depth State
  const liveSpotRef = useRef<number>(liveSpot);
  liveSpotRef.current = replayActive ? activeCandles[activeCandles.length - 1]?.c || 0 : liveSpot;
  const domBookRef = useRef<{
    bids: Map<string, { price: number; size: number }>;
    asks: Map<string, { price: number; size: number }>;
  }>({ bids: new Map(), asks: new Map() });
  const domDiffMapRef = useRef<Map<string,