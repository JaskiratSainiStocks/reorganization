import type { ChartOverlaySeries, ChartTimezone } from '../../lib/quantMath';

export type DrawingTool =
  | 'pan'
  | 'vp_range'
  | 'trendline'
  | 'hline'
  | 'rect'
  | 'fib'
  | 'avwap'
  | 'measure'
  | 'date_price_range'
  | 'long_pos'
  | 'short_pos';

export type ChartTheme = 'classic' | 'dark';

export type GexDisplayMode = 'lines' | 'zones' | 'both';

export type FootprintDisplayMode = 'bid_ask' | 'volume' | 'delta' | 'bid_ask_hist';

export interface FixedVpRange {
  t1: number;
  t2: number;
}

export interface FixedVpSnapshot {
  id: string;
  name: string;
  t1: number;
  t2: number;
  visible: boolean;
  color: string;
}

export interface DrawingTemplate {
  id: string;
  name: string;
  color: string;
  lineWidth: number;
  dashed: boolean;
}

export interface ChartDrawing {
  id: string;
  type: 'trendline' | 'hline' | 'rect' | 'fib' | 'avwap' | 'measure' | 'date_price_range' | 'long_pos' | 'short_pos';
  t1: number;
  p1: number;
  t2?: number;
  p2?: number;
  p3?: number;
  color: string;
  lineWidth?: number;
  dashed?: boolean;
  showExtensions?: boolean;
}

export type SelectedChartObject = { kind: 'drawing'; id: string } | { kind: 'vp_range' } | null;

export type IndicatorPanelView =
  | 'all'
  | 'vwap'
  | 'rsi'
  | 'cvd'
  | 'ema'
  | 'dom'
  | 'style';

export interface ChartStyleCfg {
  candleOpacity: number;
  wickOpacity: number;
  cellTextOpacity: number;
  showCountdown: boolean;
  sessionShading: boolean;
  footprintMode: FootprintDisplayMode;
}

export interface VwapIndicatorCfg {
  enabled: boolean;
  visible: boolean;
  anchor: 'session' | 'daily' | 'weekly' | 'monthly';
  source: 'hlc3' | 'ohlc4' | 'hl2' | 'close';
  lineColor: string;
  lineWidth?: number;
  lineStyle?: 'solid' | 'dashed';
  band1Enabled: boolean;
  band1Mult: number;
  band1Color: string;
  band2Enabled: boolean;
  band2Mult: number;
  band2Color: string;
  band3Enabled: boolean;
  band3Mult: number;
  band3Color: string;
  fillBands: boolean;
  showHistoric: boolean;
  autoSwingHigh: boolean;
  autoSwingLow: boolean;
  swingLookback: number;
  showBandLabels: boolean;
}

export type PriceSource = 'close' | 'open' | 'high' | 'low' | 'hl2' | 'hlc3' | 'ohlc4';

export interface EmaLineCfg {
  id: string;
  enabled: boolean;
  period: number;
  source: PriceSource;
  color: string;
  lineWidth: number;
  lineStyle: 'solid' | 'dashed';
}

export interface EmaIndicatorCfg {
  enabled: boolean;
  visible: boolean;
  showLabels: boolean;
  lines: EmaLineCfg[];
}

export interface RsiIndicatorCfg {
  enabled: boolean;
  visible: boolean;
  period: number;
  source: PriceSource;
  ob: number;
  os: number;
  lineColor: string;
  lineWidth: number;
  obColor: string;
  osColor: string;
  showBandFill: boolean;
  showMidline: boolean;
  paneHeight: number;
}

export interface CvdIndicatorCfg {
  lineColor: string;
  lineWidth: number;
  posBarColor: string;
  negBarColor: string;
  showHistogram: boolean;
  showDivergence: boolean;
  showZeroLine: boolean;
  paneHeight: number;
}

export interface HvnIndicatorCfg {
  enabled: boolean;
  visible: boolean;
  minImbalancePct: number;
  volRatioThreshold: number;
  maxZones: number;
  hideMitigated: boolean;
  showBadges: boolean;
  showHistoric: boolean;
  historicBars: number;
}

export interface AnchoredVpCfg {
  enabled: boolean;
  visible: boolean;
  anchor: 'hourly' | 'daily' | 'weekly' | 'monthly';
  bars: number;
  vaPct: number;
  widthPct: number;
  showPoc: boolean;
  showVaLines: boolean;
  vaColor: string;
  pocColor: string;
  showDevelopingVa: boolean;
  nodeColorMode: 'total' | 'bid_ask' | 'delta';
}

export interface CompositeVpCfg {
  enabled: boolean;
  visible: boolean;
  lookbackDays: number;
  vaPct: number;
  widthPx: number;
  showPoc: boolean;
  showVaLines: boolean;
  vaColor: string;
  pocColor: string;
  nodeColorMode: 'total' | 'bid_ask' | 'delta';
}

export interface SimpleTpoCfg {
  enabled: boolean;
  visible: boolean;
  anchor: 'daily' | 'session';
  blockMinutes: number;
  showPoc: boolean;
  showVa: boolean;
  opacity: number;
  color: string;
  pocColor: string;
}

export interface DeltaFlipCfg {
  enabled: boolean;
  visible: boolean;
  minDeltaMag: number;
  bullColor: string;
  bearColor: string;
  showLabels: boolean;
}

export interface PoorHighLowCfg {
  enabled: boolean;
  visible: boolean;
  toleranceTicks: number;
  hideMitigated: boolean;
  highColor: string;
  lowColor: string;
}

export interface OrbCfg {
  enabled: boolean;
  visible: boolean;
  durationMins: 5 | 15 | 30 | 60;
  showMid: boolean;
  showTargets: boolean;
  showHistoric: boolean;
  boxColor: string;
}

export interface GexTrailCfg {
  show15mTrail: boolean;
  showDexZones?: boolean;
  showTouchInteractions?: boolean;
  touchLockRadiusMult?: number;
  cwColor: string;
  pwColor: string;
  flipColor: string;
  lineWidth: number;
  lineStyle: 'solid' | 'dashed';
}

export interface BubblesIndicatorCfg {
  enabled: boolean;
  visible: boolean;
  showAbsorption: boolean;
  showExhaustion: boolean;
  bullColor: string;
  bearColor: string;
  minLots: number;
  volRatio: number;
  sizeScale: number;
  opacity: number;
}

export interface DomDepthCfg {
  enabled: boolean;
  visible: boolean;
  labelMinSize: number;
  maxWidthPx: number;
  maxLevels: number;
  minSizeFilter: number;
  showPullStack: boolean;
  showSpoofAlerts: boolean;
  bidColor?: string;
  askColor?: string;
  opacity?: number;
  showSpreadLines?: boolean;
  barHeightPx?: number;
}

export interface SessionLevelsCfg {
  enabled: boolean;
  visible: boolean;
  showNakedPocs: boolean;
  showDevelopingVa: boolean;
  showPriorDay: boolean;
  showOvernight: boolean;
  showInitialBalance: boolean;
  showHistoric: boolean;
}

export interface DepthHistoryFrame {
  t: number;
  mid: number;
  bids: { price: number; size: number }[];
  asks: { price: number; size: number }[];
}

export interface ReplaySimPosition {
  side: 'LONG' | 'SHORT';
  qty: number;
  entryPrice: number;
  entryTime: number;
  slPrice: number | null;
  tpPrice: number | null;
}

export interface ReplaySimTrade {
  id: string;
  side: 'LONG' | 'SHORT';
  qty: number;
  entryPrice: number;
  exitPrice: number;
  entryTime: number;
  exitTime: number;
  pnlDollars: number;
  reason: 'TP' | 'SL' | 'MANUAL' | 'REVERSE';
}

export interface ChartPositionZone {
  id: string;
  side: 'LONG' | 'SHORT';
  entryPrice: number;
  entryTime: number;
  tpPrice?: number | null;
  tp1Price?: number | null;
  slPrice?: number | null;
  qty: number;
  pointMultiplier?: number;
  unrealizedDollars?: number;
}

export type CandleColorway =
  | 'red_green'
  | 'purple_white'
  | 'white_black'
  | 'white_gold'
  | 'emerald_coral'
  | 'cyan_magenta';

export interface ColorwaySpec {
  id: CandleColorway;
  label: string;
  bullFill: string;
  bearFill: string;
  bullBorderDark: string;
  bearBorderDark: string;
  bullBorderLight: string;
  bearBorderLight: string;
  bullHeatDark: [string, string, string];
  bearHeatDark: [string, string, string];
  bullHeatLight: [string, string, string];
  bearHeatLight: [string, string, string];
}

export const CANDLE_COLORWAYS: ColorwaySpec[] = [
  {
    id: 'purple_white',
    label: 'White & Lavender',
    bullFill: '#F7F7FA',
    bearFill: '#B69CFF',
    bullBorderDark: '#F7F7FA',
    bearBorderDark: '#B69CFF',
    bullBorderLight: '#F7F7FA',
    bearBorderLight: '#B69CFF',
    bullHeatDark: ['rgba(247,247,250,0.10)', 'rgba(247,247,250,0.20)', 'rgba(247,247,250,0.34)'],
    bearHeatDark: ['rgba(182,156,255,0.14)', 'rgba(182,156,255,0.28)', 'rgba(182,156,255,0.46)'],
    bullHeatLight: ['rgba(247,247,250,0.10)', 'rgba(247,247,250,0.20)', 'rgba(247,247,250,0.34)'],
    bearHeatLight: ['rgba(182,156,255,0.14)', 'rgba(182,156,255,0.28)', 'rgba(182,156,255,0.46)'],
  },
];

export const FIB_LEVELS = [0, 0.236, 0.382, 0.5, 0.618, 0.786, 1];
export const FIB_EXTENSION_LEVELS = [1.272, 1.618, 2.0, 2.618];
export const TPO_LETTERS = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz';
export const DRAWING_COLORS = ['#B69CFF', '#F7F7FA', '#D9B45B'];

export type { ChartOverlaySeries, ChartTimezone };

