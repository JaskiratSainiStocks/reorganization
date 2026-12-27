import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
const EMPTY_LIST: never[] = [];
import {
  ArrowLeft,
  MoveVertical,
  Play,
  Plus,
  RotateCcw,
  Settings2,
  ShieldCheck,
  Trash2,
  X,
} from 'lucide-react';
import type {
  BacktestChartMarker,
  ChartPriceLine,
  ChartTimezone,
  DataCoverageMetadata,
  DrawdownMode,
  GexKeyLevel,
  GexStrikeRow,
  MultiTpLevel,
  OrderflowCandle,
  OrderflowTimeframe,
  PublicSnapshot,
} from '../lib/quantMath';
import { MARKET_CATALOG } from '../lib/marketCatalog';
import { loadOrderflowCandlesFromIdb, mergeCandleSeries, saveOrderflowCandlesToIdb } from '../lib/orderflowStorage';
import { formatZoneStamp, getFuturesSessionDayKey, getTimezoneSuffix } from './chart/chartTimeAndSession';
import { TradeAnalyticsPanel } from './TradeAnalyticsPanel';
import {
  type CandleColorway,
  type ChartDrawing,
  type ChartPositionZone,
  type FixedVpRange,
  OrderflowFootprintChart,
} from './OrderflowFootprintChart';
import { VerticalDomLadder } from './VerticalDomLadder';
import { guardedFetch } from '../lib/fetchGuard';

const LEGACY_STORAGE_KEY = 'deepgex_papertrade_v1';
const SESSIONS_STORAGE_KEY = 'deepgex_papertrade_sessions_v2';
const PAPER_SETUP_TAGS = ['Untagged', 'Absorption', 'GEX Wall Fade', 'Flip Break', 'DOM Sweep', 'Trend'];

const SYMBOL_MULTIPLIER: Record<string, number> = {
  NQ: 20,
  ES: 50,
  GC: 100,
  BTC: 1,
};

export interface PaperCopyAccount {
  id: string;
  name: string;
  enabled: boolean;
  multiplier: number;
}

export interface PaperPosition {
  id: string;
  symbol: string;
  side: 'LONG' | 'SHORT';
  qty: number;
  initialQty?: number;
  entryPrice: number;
  entryTime: number;
  slPrice: number | null;
  tpPrice: number | null;
  tpLevels?: MultiTpLevel[];
}

export interface PaperLimitOrder {
  id: string;
  symbol: string;
  side: 'BUY' | 'SELL';
  qty: number;
  limitPrice: number;
  slPts: number;
  tpPts: number;
  tp2Pts?: number;
  createdAt: number;
}

export interface PaperClosedTrade {
  id: string;
  symbol: string;
  side: 'LONG' | 'SHORT';
  qty: number;
  entryPrice: number;
  exitPrice: number;
  entryTime: number;
  exitTime: number;
  pnlDollars: number;
  pnlPoints: number;
  commission?: number;
  reason: 'MANUAL' | 'TP' | 'SL' | 'REVERSE' | 'FLATTEN';
  setupTag?: string;
  note?: string;
}

export type SessionAccountMode = 'standard' | 'prop_eval';

export interface PaperSession {
  id: string;
  name: string;
  notes: string;
  createdAt: number;
  updatedAt: number;
  accountMode: SessionAccountMode;
  drawdownMode: DrawdownMode;
  defaultSymbol: string;
  startingBalance: number;
  peakEquity: number;
  eodPeakEquity: number;
  lastEodDayKey: string;
  profitTargetDollars: number;
  maxDrawdownDollars: number;
  dailyKillSwitchEnabled: boolean;
  dailyMaxLossDollars: number;
  copyAccounts: PaperCopyAccount[];
  commissionPerUnit: number;
  defaultQty: number;
  defaultSlPts: number;
  defaultTpPts: number;
  defaultTimeframe: OrderflowTimeframe;
  colorway: CandleColorway;
  cashBalance: number;
  archivedRealizedPnl: number;
  archivedWinCount: number;
  archivedClosedCount: number;
  positions: PaperPosition[];
  pendingOrders: PaperLimitOrder[];
  closedTrades: PaperClosedTrade[];
}

interface SessionDraft {
  id?: string;
  name: string;
  notes: string;
  accountMode: SessionAccountMode;
  drawdownMode: DrawdownMode;
  defaultSymbol: string;
  startingBalance: number;
  profitTargetDollars: number;
  maxDrawdownDollars: number;
  dailyKillSwitchEnabled: boolean;
  dailyMaxLossDollars: number;
  commissionPerUnit: number;
  defaultQty: number;
  defaultSlPts: number;
  defaultTpPts: number;
  defaultTimeframe: OrderflowTimeframe;
  colorway: CandleColorway;
}

const MAX_STORED_CLOSED_TRADES = 300;

function appendClosedTradesCapped(
  existing: PaperClosedTrade[],
  added: PaperClosedTrade[],
  prev: Pick<PaperSession, 'archivedRealizedPnl' | 'archivedWinCount' | 'archivedClosedCount'>,
) {
  const combined = [...added, ...existing];
  if (combined.length <= MAX_STORED_CLOSED_TRADES) {
    return {
      closedTrades: combined,
      archivedRealizedPnl: prev.archivedRealizedPnl || 0,
      archivedWinCount: prev.archivedWinCount || 0,
      archivedClosedCount: prev.archivedClosedCount || 0,
    };
  }
  const kept = combined.slice(0, MAX_STORED_CLOSED_TRADES);
  const overflow = combined.slice(MAX_STORED_CLOSED_TRADES);
  let overflowPnl = 0;
  let overflowWins = 0;
  for (const t of overflow) {
    overflowPnl += t.pnlDollars || 0;
    if (t.pnlDollars > 0) overflowWins += 1;
  }
  return {
    closedTrades: kept,
    archivedRealizedPnl: (prev.archivedRealizedPnl || 0) + overflowPnl,
    archivedWinCount: (prev.archivedWinCount || 0) + overflowWins,
    archivedClosedCount: (prev.archivedClosedCount || 0) + overflow.length,
  };
}

const DEFAULT_COPY_ACCOUNTS: PaperCopyAccount[] = [
  { id: 'copy_1', name: 'Follower #1', enabled: false, multiplier: 1 },
  { id: 'copy_2', name: 'Follower #2', enabled: false, multiplier: 1 },
  { id: 'copy_3', name: 'Follower #3', enabled: false, multiplier: 2 },
];

function makeDefaultSession(overrides?: Partial<PaperSession>): PaperSession {
  const now = Date.now();
  const startBal = overrides?.startingBalance ?? 100_000;
  const cashBal = overrides?.cashBalance ?? startBal;
  const todayEt = getFuturesSessionDayKey(now);
  return {
    id: `sess-${now}-${Math.random().toString(36).slice(2, 7)}`,
    name: 'NY Session — NQ Prop $100k',
    notes: 'Orderflow absorption + GEX wall mean-reversion playbook.',
    createdAt: now,
    updatedAt: now,
    accountMode: 'prop_eval',
    drawdownMode: 'static',
    defaultSymbol: 'NQ',
    startingBalance: startBal,
    peakEquity: Math.max(startBal, cashBal, overrides?.peakEquity ?? startBal),
    eodPeakEquity: Math.max(startBal, cashBal, overrides?.eodPeakEquity ?? startBal),
    lastEodDayKey: overrides?.lastEodDayKey ?? todayEt,
    profitTargetDollars: 6_000,
    maxDrawdownDollars: 3_000,
    dailyKillSwitchEnabled: overrides?.dailyKillSwitchEnabled ?? false,
    dailyMaxLossDollars: overrides?.dailyMaxLossDollars ?? 1_500,
    copyAccounts: Array.isArray(overrides?.copyAccounts) && overrides.copyAccounts.length > 0
      ? overrides.copyAccounts
      : DEFAULT_COPY_ACCOUNTS.map((a) => ({ ...a })),
    commissionPerUnit: 2.5,
    defaultQty: 1,
    defaultSlPts: 20,
    defaultTpPts: 40,
    defaultTimeframe: '1m',
    colorway: 'purple_white',
    cashBalance: cashBal,
    archivedRealizedPnl: 0,
    archivedWinCount: 0,
    archivedClosedCount: 0,
    positions: [],
    pendingOrders: [],
    closedTrades: [],
    ...overrides,
  };
}

function loadPaperSessions(): PaperSession[] {
  try {
    const rawV2 = localStorage.getItem(SESSIONS_STORAGE_KEY);
    if (rawV2) {
      const parsed = JSON.parse(rawV2);
      if (Array.isArray(parsed) && parsed.length > 0) {
        return parsed.map((s: any) =>
          makeDefaultSession({
            ...s,
            positions: Array.isArray(s.positions) ? s.positions : [],
            pendingOrders: Array.isArray(s.pendingOrders) ? s.pendingOrders : [],
            closedTrades: Array.isArray(s.closedTrades) ? s.closedTrades : [],
          }),
        );
      }
      if (Array.isArray(parsed) && parsed.length === 0) {
        return [];
      }
    }

    // Migrate legacy v1 single account if it had activity
    const rawV1 = localStorage.getItem(LEGACY_STORAGE_KEY);
    if (rawV1) {
      const parsedV1 = JSON.parse(rawV1);
      if (parsedV1 && typeof parsedV1.cashBalance === 'number') {
        const hasActivity =
          parsedV1.cashBalance !== 100_000 ||
          (Array.isArray(parsedV1.positions) && parsedV1.positions.length > 0) ||
          (Array.isArray(parsedV1.pendingOrders) && parsedV1.pendingOrders.length > 0) ||
          (Array.isArray(parsedV1.closedTrades) && parsedV1.closedTrades.length > 0);
        if (hasActivity) {
          return [
            makeDefaultSession({
              name: 'Imported Paper Session',
              notes: 'Migrated automatically from previous account state.',
              cashBalance: parsedV1.cashBalance,
              positions: Array.isArray(parsedV1.positions) ? parsedV1.positions : [],
              pendingOrders: Array.isArray(parsedV1.pendingOrders) ? parsedV1.pendingOrders : [],
              closedTrades: Array.isArray(parsedV1.closedTrades) ? parsedV1.closedTrades : [],
            }),
          ];
        }
      }
    }
  } catch {
    // ignore storage errors
  }
  return [makeDefaultSession()];
}

function fmtMoney(v: number): string {
  const sign = v < 0 ? '-' : v > 0 ? '+' : '';
  return `${sign}$${Math.abs(v).toLocaleString(undefined, { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;
}

function fmtMoneyCompact(v: number): string {
  const sign = v < 0 ? '-' : v > 0 ? '+' : '';
  return `${sign}$${Math.round(Math.abs(v)).toLocaleString()}`;
}

function fmtCurrency(v: number): string {
  return `$${v.toLocaleString(undefined, { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;
}

function fmtPrice(v: number | null | undefined): string {
  if (v === null || v === undefined || !Number.isFinite(v) || v <= 0) return '—';
  const digits = Math.abs(v) >= 1000 ? 2 : Math.abs(v) >= 10 ? 2 : 4;
  return v.toLocaleString(undefined, { minimumFractionDigits: digits, maximumFractionDigits: digits });
}

interface PapertradeWorkspaceProps {
  symbol: string;
  snapshot: PublicSnapshot | null;
  autoRefresh: boolean;
  onSymbolChange?: (nextSymbol: string) => void;
  cloudSessions?: PaperSession[];
  onSyncSessionToCloud?: (sess: PaperSession) => void;
  onDeleteSessionFromCloud?: (sessionId: string) => void;
  cloudDrawingsBySym?: Record<string, ChartDrawing[]>;
  cloudFixedVpBySym?: Record<string, FixedVpRange | null>;
  onCloudChartStateChange?: (symbol: string, drawings: ChartDrawing[], fixedVp: FixedVpRange | null) => void;
  cloudPrefs?: Record<string, unknown>;
  onCloudPrefsChange?: (prefs: Record<string, unknown>) => void;
  timezone?: ChartTimezone;
  onTimezoneChange?: (tz: ChartTimezone) => void;
}

export function PapertradeWorkspace({
  symbol,
  snapshot,
  autoRefresh,
  onSymbolChange,
  cloudSessions,
  onSyncSessionToCloud,
  onDeleteSessionFromCloud,
  cloudDrawingsBySym,
  cloudFixedVpBySym,
  onCloudChartStateChange,
  cloudPrefs,
  onCloudPrefsChange,
  timezone = 'ET',
  onTimezoneChange,
}: PapertradeWorkspaceProps) {
  const [sessions, setSessions] = useState<PaperSession[]>(() => loadPaperSessions());
  // Always land on the Sessions Lobby first so opening Papertrade never jumps straight to the chart
  const [activeSessionId, setActiveSessionId] = useState<string | null>(null);

  // Create / Customize session modal state
  const [modalOpen, setModalOpen] = useState<boolean>(false);
  const [draft, setDraft] = useState<SessionDraft>(() => ({
    name: '',
    notes: '',
    accountMode: 'prop_eval',
    drawdownMode: 'static',
    defaultSymbol: symbol || 'NQ',
    startingBalance: 100_000,
    profitTargetDollars: 6_000,
    maxDrawdownDollars: 3_000,
    dailyKillSwitchEnabled: false,
    dailyMaxLossDollars: 1_500,
    commissionPerUnit: 2.5,
    defaultQty: 1,
    defaultSlPts: 20,
    defaultTpPts: 40,
    defaultTimeframe: '1m',
    colorway: 'purple_white',
  }));
  const [confirmDeleteId, setConfirmDeleteId] = useState<string | null>(null);

  const activeSession = useMemo(
    () => sessions.find((s) => s.id === activeSessionId) || null,
    [sessions, activeSessionId],
  );

  // Hydrate cloud sessions when signed in
  const lastCloudSyncUpdatedRef = useRef<Record<string, number>>({});
  useEffect(() => {
    if (!cloudSessions || cloudSessions.length === 0) return;
    setSessions((prev) => {
      const map = new Map(prev.map((s) => [s.id, s]));
      for (const cs of cloudSessions) {
        const local = map.get(cs.id);
        if (!local || (cs.updatedAt || 0) > (local.updatedAt || 0)) {
          map.set(cs.id, makeDefaultSession(cs));
          lastCloudSyncUpdatedRef.current[cs.id] = cs.updatedAt || Date.now();
        }
      }
      return Array.from(map.values()).sort((a, b) => (b.updatedAt || 0) - (a.updatedAt || 0));
    });
  }, [cloudSessions]);

  // Persist sessions immediately to localStorage + debounced Firestore sync
  useEffect(() => {
    try {
      localStorage.setItem(SESSIONS_STORAGE_KEY, JSON.stringify(sessions));
    } catch {
      // ignore quota errors
    }
    if (!onSyncSessionToCloud) return;
    const timer = setTimeout(() => {
      for (const s of sessions) {
        if ((lastCloudSyncUpdatedRef.current[s.id] ?? 0) < (s.updatedAt || 0)) {
          lastCloudSyncUpdatedRef.current[s.id] = s.updatedAt || Date.now();
          onSyncSessionToCloud(s);
        }
      }
    }, 1800);
    return () => clearTimeout(timer);
  }, [sessions, onSyncSessionToCloud]);

  const updateActiveSession = useCallback(
    (updater: (prev: PaperSession) => PaperSession) => {
      if (!activeSessionId) return;
      setSessions((prevList) => {
        let listChanged = false;
        const next = prevList.map((s) => {
          if (s.id !== activeSessionId) return s;
          const updated = updater(s);
          if (updated === s) return s;
          listChanged = true;
          return { ...updated, updatedAt: Date.now() };
        });
        return listChanged ? next : prevList;
      });
    },
    [activeSessionId],
  );

  // Chart & Ticket state for active trading terminal
  const [timeframe, setTimeframe] = useState<OrderflowTimeframe>('1m');
  const [bucketStep, setBucketStep] = useState<number>(0);
  const [candleLimit, setCandleLimit] = useState<number>(18);
  const [endTs, setEndTs] = useState<number | null>(null);
  const [candles, setCandles] = useState<OrderflowCandle[]>([]);
  const [historyBarsCount, setHistoryBarsCount] = useState<number>(0);
  const [liveTicksCount, setLiveTicksCount] = useState<number>(0);
  const [localCachedCount, setLocalCachedCount] = useState<number>(0);
  const [historySource, setHistorySource] = useState<string>('');
  const [lastUpdatedMs, setLastUpdatedMs] = useState<number>(0);
  const [isLoadingOlder, setIsLoadingOlder] = useState<boolean>(false);
  const [candleCoverage, setCandleCoverage] = useState<Partial<DataCoverageMetadata> | null>(null);

  // Order ticket controls
  const [orderType, setOrderType] = useState<'MARKET' | 'LIMIT'>('MARKET');
  const [qty, setQty] = useState<number>(1);
  const [limitPriceStr, setLimitPriceStr] = useState<string>('');
  const [slPtsStr, setSlPtsStr] = useState<string>('20');
  const [tpPtsStr, setTpPtsStr] = useState<string>('40');
  const [tp2PtsStr, setTp2PtsStr] = useState<string>('0');
  const [showDomLadder, setShowDomLadder] = useState<boolean>(false);
  const [showFootprint, setShowFootprint] = useState<boolean>(() => {
    try {
      const v = localStorage.getItem('deepgex_show_footprint_v1');
      return v === null ? true : v === 'true';
    } catch {
      return true;
    }
  });
  useEffect(() => {
    try {
      localStorage.setItem('deepgex_show_footprint_v1', String(showFootprint));
    } catch {
      // ignore storage errors
    }
  }, [showFootprint]);
  const [bottomTab, setBottomTab] = useState<'open' | 'ledger'>('open');

  const inFlightRef = useRef<boolean>(false);
  const olderInFlightRef = useRef<boolean>(false);
  const candlesRef = useRef<OrderflowCandle[]>(candles);
  candlesRef.current = candles;
  const activeKeyRef = useRef<string>(`${symbol}|${timeframe}|${bucketStep}|${endTs ?? 'live'}`);
  activeKeyRef.current = `${symbol}|${timeframe}|${bucketStep}|${endTs ?? 'live'}`;

  const openCreateModal = () => {
    setDraft({
      name: `Session ${sessions.length + 1} — ${symbol}`,
      notes: '',
      accountMode: 'prop_eval',
      drawdownMode: 'static',
      defaultSymbol: symbol || 'NQ',
      startingBalance: 100_000,
      profitTargetDollars: 6_000,
      maxDrawdownDollars: 3_000,
      dailyKillSwitchEnabled: false,
      dailyMaxLossDollars: 1_500,
      commissionPerUnit: 2.5,
      defaultQty: 1,
      defaultSlPts: 20,
      defaultTpPts: 40,
      defaultTimeframe: '1m',
      colorway: 'purple_white',
    });
    setModalOpen(true);
  };

  const openEditModal = (sess: PaperSession) => {
    setDraft({
      id: sess.id,
      name: sess.name,
      notes: sess.notes,
      accountMode: sess.accountMode,
      drawdownMode: sess.drawdownMode || 'static',
      defaultSymbol: sess.defaultSymbol,
      startingBalance: sess.startingBalance,
      profitTargetDollars: sess.profitTargetDollars,
      maxDrawdownDollars: sess.maxDrawdownDollars,
      dailyKillSwitchEnabled: Boolean(sess.dailyKillSwitchEnabled),
      dailyMaxLossDollars: sess.dailyMaxLossDollars ?? 1_500,
      commissionPerUnit: sess.commissionPerUnit,
      defaultQty: sess.defaultQty,
      defaultSlPts: sess.defaultSlPts,
      defaultTpPts: sess.defaultTpPts,
      defaultTimeframe: sess.defaultTimeframe,
      colorway: sess.colorway,
    });
    setModalOpen(true);
  };

  const handleSaveModal = (openAfterSave: boolean) => {
    const cleanName = draft.name.trim() || `${draft.defaultSymbol} Paper Session`;
    const cleanStart = Math.max(100, Number(draft.startingBalance) || 100_000);
    const cleanTarget = Math.max(0, Number(draft.profitTargetDollars) || 0);
    const cleanDd = Math.max(0, Number(draft.maxDrawdownDollars) || 0);
    const cleanDailyMaxLoss = Math.max(0, Number(draft.dailyMaxLossDollars) || 0);
    const cleanComm = Math.max(0, Number(draft.commissionPerUnit) || 0);
    const cleanQty = Math.max(0.01, Number(draft.defaultQty) || 1);
    const cleanSl = Math.max(0, Number(draft.defaultSlPts) || 0);
    const cleanTp = Math.max(0, Number(draft.defaultTpPts) || 0);

    if (draft.id) {
      setSessions((prev) =>
        prev.map((s) => {
          if (s.id !== draft.id) return s;
          const balanceDelta = cleanStart - s.startingBalance;
          const nextCash = Number((s.cashBalance + balanceDelta).toFixed(2));
          return {
            ...s,
            name: cleanName,
            notes: draft.notes.trim(),
            accountMode: draft.accountMode,
            drawdownMode: draft.drawdownMode,
            defaultSymbol: draft.defaultSymbol,
            startingBalance: cleanStart,
            cashBalance: nextCash,
            peakEquity: Math.max(cleanStart, nextCash, (s.peakEquity || cleanStart) + balanceDelta),
            eodPeakEquity: Math.max(cleanStart, nextCash, (s.eodPeakEquity || cleanStart) + balanceDelta),
            profitTargetDollars: cleanTarget,
            maxDrawdownDollars: cleanDd,
            dailyKillSwitchEnabled: Boolean(draft.dailyKillSwitchEnabled),
            dailyMaxLossDollars: cleanDailyMaxLoss,
            commissionPerUnit: cleanComm,
            defaultQty: cleanQty,
            defaultSlPts: cleanSl,
            defaultTpPts: cleanTp,
            defaultTimeframe: draft.defaultTimeframe,
            colorway: draft.colorway,
            updatedAt: Date.now(),
          };
        }),
      );
      if (activeSessionId === draft.id) {
        setQty(cleanQty);
        setSlPtsStr(String(cleanSl));
        setTpPtsStr(String(cleanTp));
        setTimeframe(draft.defaultTimeframe);
        if (onSymbolChange && draft.defaultSymbol !== symbol) {
          onSymbolChange(draft.defaultSymbol);
        }
      }
      setModalOpen(false);
    } else {
      const created = makeDefaultSession({
        name: cleanName,
        notes: draft.notes.trim(),
        accountMode: draft.accountMode,
        drawdownMode: draft.drawdownMode,
        defaultSymbol: draft.defaultSymbol,
        startingBalance: cleanStart,
        cashBalance: cleanStart,
        peakEquity: cleanStart,
        eodPeakEquity: cleanStart,
        profitTargetDollars: cleanTarget,
        maxDrawdownDollars: cleanDd,
        dailyKillSwitchEnabled: Boolean(draft.dailyKillSwitchEnabled),
        dailyMaxLossDollars: cleanDailyMaxLoss,
        commissionPerUnit: cleanComm,
        defaultQty: cleanQty,
        defaultSlPts: cleanSl,
        defaultTpPts: cleanTp,
        defaultTimeframe: draft.defaultTimeframe,
        colorway: draft.colorway,
      });
      setSessions((prev) => [created, ...prev]);
      setModalOpen(false);
      if (openAfterSave) {
        enterSession(created);
      }
    }
  };

  const enterSession = (sess: PaperSession) => {
    setActiveSessionId(sess.id);
    setQty(sess.defaultQty);
    setSlPtsStr(String(sess.defaultSlPts));
    setTpPtsStr(String(sess.defaultTpPts));
    setTimeframe(sess.defaultTimeframe);
    setLimitPriceStr('');
    setEndTs(null);
    if (onSymbolChange && sess.defaultSymbol && sess.defaultSymbol !== symbol) {
      onSymbolChange(sess.defaultSymbol);
    }
  };

  const resetSession = (sessId: string) => {
    const todayEt = getFuturesSessionDayKey(Date.now());
    setSessions((prev) =>
      prev.map((s) =>
        s.id === sessId
          ? {
              ...s,
              cashBalance: s.startingBalance,
              peakEquity: s.startingBalance,
              eodPeakEquity: s.startingBalance,
              lastEodDayKey: todayEt,
              archivedRealizedPnl: 0,
              archivedWinCount: 0,
              archivedClosedCount: 0,
              positions: [],
              pendingOrders: [],
              closedTrades: [],
              updatedAt: Date.now(),
            }
          : s,
      ),
    );
  };

  const deleteSession = (sessId: string) => {
    setSessions((prev) => prev.filter((s) => s.id !== sessId));
    if (activeSessionId === sessId) {
      setActiveSessionId(null);
    }
    setConfirmDeleteId(null);
    onDeleteSessionFromCloud?.(sessId);
  };

  // ==================== ACTIVE TERMINAL DATA FETCHING & MULTI-SYMBOL QUOTES ====================
  const [quotesBySymbol, setQuotesBySymbol] = useState<
    Record<string, { price: number; bid: number; ask: number; source?: string }>
  >({});

  useEffect(() => {
    if (!snapshot) return;
    setQuotesBySymbol((prev) => {
      const next = { ...prev };
      if (snapshot.spots_by_symbol) {
        for (const [sym, q] of Object.entries(snapshot.spots_by_symbol)) {
          if (q && Number.isFinite(q.price) && q.price > 0) {
            next[sym] = q;
          }
        }
      }
      const activeSnapSym = snapshot.active_symbol || symbol;
      const primary = snapshot.spots?.NQ;
      if (primary && Number.isFinite(primary.price) && primary.price > 0) {
        next[activeSnapSym] = {
          price: primary.price,
          bid: snapshot.orderflow?.best_bid || primary.bid || primary.price,
          ask: snapshot.orderflow?.best_ask || primary.ask || primary.price,
          source: primary.source,
        };
      }
      return next;
    });
  }, [snapshot, symbol]);

  const hasOtherSymbolExposure = useMemo(() => {
    if (!activeSession) return false;
    return (
      activeSession.positions.some((p) => p.symbol !== symbol) ||
      activeSession.pendingOrders.some((o) => o.symbol !== symbol)
    );
  }, [activeSession, symbol]);

  const sseSpotsRef = useRef<PublicSnapshot['spots_by_symbol']>(snapshot?.spots_by_symbol);
  sseSpotsRef.current = snapshot?.spots_by_symbol;
  const exposedOtherSymbolsRef = useRef<string[]>([]);
  exposedOtherSymbolsRef.current = useMemo(() => {
    if (!activeSession) return [];
    const set = new Set<string>();
    for (const p of activeSession.positions) {
      if (p.symbol !== symbol) set.add(p.symbol);
    }
    for (const o of activeSession.pendingOrders) {
      if (o.symbol !== symbol) set.add(o.symbol);
    }
    return Array.from(set);
  }, [activeSession, symbol]);

  useEffect(() => {
    if (!activeSessionId || !hasOtherSymbolExposure || !autoRefresh) return;
    let cancelled = false;
    const pollQuotes = async () => {
      const spots = sseSpotsRef.current;
      const others = exposedOtherSymbolsRef.current;
      if (
        others.length > 0 &&
        spots &&
        others.every((sym) => {
          const q = spots[sym];
          return Boolean(q && Number.isFinite(q.price) && q.price > 0);
        })
      ) {
        return; // live SSE already supplies fresh quotes for all exposed symbols
      }
      try {
        const res = await guardedFetch('/api/quotes');
        if (!res || !res.ok || cancelled) return;
        const data = await res.json();
        if (data?.quotes && typeof data.quotes === 'object' && !cancelled) {
          setQuotesBySymbol((prev) => ({ ...prev, ...data.quotes }));
        }
      } catch {
        // ignore transient quote poll errors
      }
    };
    void pollQuotes();
    const timer = setInterval(() => {
      if (typeof document !== 'undefined' && document.hidden) return;
      void pollQuotes();
    }, 12_000);
    return () => {
      cancelled = true;
      clearInterval(timer);
    };
  }, [activeSessionId, hasOtherSymbolExposure, autoRefresh]);

  const multiplier = SYMBOL_MULTIPLIER[symbol] ?? 1;
  const activeQuote =
    snapshot?.spots_by_symbol?.[symbol] ??
    (snapshot?.active_symbol === symbol || !snapshot?.active_symbol ? snapshot?.spots?.NQ : undefined) ??
    quotesBySymbol[symbol];
  const spotPrice = activeQuote?.price || (candles.length ? candles[candles.length - 1].c : 0);
  const bestBid =
    snapshot?.active_symbol === symbol || !snapshot?.active_symbol
      ? snapshot?.orderflow?.best_bid || activeQuote?.bid || spotPrice
      : activeQuote?.bid || spotPrice;
  const bestAsk =
    snapshot?.active_symbol === symbol || !snapshot?.active_symbol
      ? snapshot?.orderflow?.best_ask || activeQuote?.ask || spotPrice
      : activeQuote?.ask || spotPrice;

  const getQuoteForSymbol = useCallback(
    (sym: string): { price: number; bid: number; ask: number } | null => {
      if (sym === symbol && spotPrice > 0) {
        return {
          price: spotPrice,
          bid: bestBid > 0 ? bestBid : spotPrice,
          ask: bestAsk > 0 ? bestAsk : spotPrice,
        };
      }
      const q = snapshot?.spots_by_symbol?.[sym] ?? quotesBySymbol[sym];
      if (!q || !Number.isFinite(q.price) || q.price <= 0) return null;
      return {
        price: q.price,
        bid: Number.isFinite(q.bid) && q.bid > 0 ? q.bid : q.price,
        ask: Number.isFinite(q.ask) && q.ask > 0 ? q.ask : q.price,
      };
    },
    [symbol, spotPrice, bestBid, bestAsk, snapshot?.spots_by_symbol, quotesBySymbol],
  );

  const gexLevels: GexStrikeRow[] = snapshot?.gex_levels_top || EMPTY_LIST;
  const gexKeyLevels: GexKeyLevel[] = snapshot?.gex_key_levels || EMPTY_LIST;
  const callWallNq = snapshot?.dealer_exposure?.call_wall_nq ?? null;
  const putWallNq = snapshot?.dealer_exposure?.put_wall_nq ?? null;
  const gammaFlipNq = snapshot?.dealer_exposure?.gamma_flip_nq ?? null;

  useEffect(() => {
    setEndTs(null);
    setLimitPriceStr('');
  }, [symbol]);

  useEffect(() => {
    if (!activeSessionId) return;
    let cancelled = false;
    const reqKey = `${symbol}|${timeframe}|${bucketStep}|${endTs ?? 'live'}`;
    void loadOrderflowCandlesFromIdb(symbol, timeframe).then((stored) => {
      if (cancelled || activeKeyRef.current !== reqKey) return;
      setLocalCachedCount(stored.length);
      setCandles(endTs === null ? stored : stored.filter((c) => c.t <= endTs));
    });
    return () => {
      cancelled = true;
    };
  }, [activeSessionId, symbol, timeframe, bucketStep, endTs]);

  const fetchCandles = useCallback(
    async (isDeepLoad: boolean) => {
      if (!activeSessionId) return;
      if (!isDeepLoad && inFlightRef.current) return;
      inFlightRef.current = true;
      const reqKey = `${symbol}|${timeframe}|${bucketStep}|${endTs ?? 'live'}`;
      try {
        const fetchLimit = endTs !== null ? 600 : isDeepLoad ? 950 : 30;
        const focusArg = `&focus=${Math.min(Math.max(candleLimit, 12), 48)}`;
        const url = `/api/orderflow/candles?symbol=${encodeURIComponent(symbol)}&timeframe=${encodeURIComponent(timeframe)}&bucket=${bucketStep}&limit=${fetchLimit}${focusArg}${endTs !== null ? `&endTs=${endTs}` : ''}`;
        const res = await guardedFetch(url);
        if (!res || !res.ok) return;
        const data = await res.json();
        if (activeKeyRef.current !== reqKey) return;
        if (Array.isArray(data.candles)) {
          const incoming: OrderflowCandle[] = data.candles;
          setHistoryBarsCount(Number(data.history_bars_count || incoming.length));
          setLiveTicksCount(Number(data.live_ticks_count || 0));
          if (typeof data.history_source === 'string') setHistorySource(data.history_source);
          if (data.data_coverage && typeof data.data_coverage === 'object') setCandleCoverage(data.data_coverage);
          setLastUpdatedMs(Date.now());
          if (incoming.length > 0) {
            const nextMerged = endTs !== null ? incoming : mergeCandleSeries(candlesRef.current, incoming, 6000, timeframe);
            setCandles(nextMerged);
            if (isDeepLoad) {
              const stored = await saveOrderflowCandlesToIdb(symbol, timeframe, incoming);
              if (activeKeyRef.current === reqKey) setLocalCachedCount(stored.length);
            }
          }
        }
      } catch {
        // retain buffered candles
      } finally {
        inFlightRef.current = false;
      }
    },
    [activeSessionId, symbol, timeframe, bucketStep, endTs, candleLimit],
  );

  useEffect(() => {
    if (!activeSessionId) return;
    void fetchCandles(true);
  }, [activeSessionId, fetchCandles]);

  useEffect(() => {
    if (!activeSessionId || !autoRefresh || endTs !== null) return;
    const timer = setInterval(() => {
      if (typeof document !== 'undefined' && document.hidden) return;
      void fetchCandles(false);
    }, 8_000);
    return () => clearInterval(timer);
  }, [activeSessionId, autoRefresh, endTs, fetchCandles]);

  const handleNeedOlderHistory = useCallback(
    async (oldestTs: number) => {
      if (!activeSessionId || olderInFlightRef.current || endTs !== null) return;
      olderInFlightRef.current = true;
      setIsLoadingOlder(true);
      const reqKey = `${symbol}|${timeframe}|${bucketStep}|live`;
      try {
        const url = `/api/orderflow/candles?symbol=${encodeURIComponent(symbol)}&timeframe=${encodeURIComponent(timeframe)}&bucket=${bucketStep}&limit=480&focus=${Math.min(Math.max(candleLimit, 12), 48)}&endTs=${oldestTs - 1}`;
        const res = await guardedFetch(url);
        if (!res || !res.ok) return;
        const data = await res.json();
        if (activeKeyRef.current !== reqKey) return;
        if (Array.isArray(data.candles) && data.candles.length > 0) {
          setCandles((prev) => mergeCandleSeries(prev, data.candles, 5000, timeframe));
        }
      } catch {
        // ignore
      } finally {
        olderInFlightRef.current = false;
        setIsLoadingOlder(false);
      }
    },
    [activeSessionId, symbol, timeframe, bucketStep, endTs, candleLimit],
  );

  // ==================== LIVE STATIC SL / MULTI-TP & PENDING LIMIT TICK ENGINE (NEVER AUTO-MOVES SL/TP) ====================
  useEffect(() => {
    if (!activeSessionId) return;
    updateActiveSession((prev) => {
      let changed = false;
      let cash = prev.cashBalance;
      const now = Date.now();
      const todayEt = getFuturesSessionDayKey(now);
      const nextPositions: PaperPosition[] = [];
      const newlyClosed: PaperClosedTrade[] = [];

      for (const pos of prev.positions) {
        const q = getQuoteForSymbol(pos.symbol);
        if (!q) {
          nextPositions.push(pos);
          continue;
        }
        const mult = SYMBOL_MULTIPLIER[pos.symbol] ?? 1;
        const mark = pos.side === 'LONG' ? q.bid : q.ask;
        const curSl = pos.slPrice;
        let remQty = pos.qty;
        const initQty = pos.initialQty ?? pos.qty;

        // 1) Check static Stop Loss hit
        const slHit =
          curSl !== null &&
          (pos.side === 'LONG' ? mark <= curSl : mark >= curSl);
        if (slHit && curSl !== null) {
          changed = true;
          const pts = pos.side === 'LONG' ? curSl - pos.entryPrice : pos.entryPrice - curSl;
          const comm = (prev.commissionPerUnit || 0) * remQty * 2;
          const pnl = pts * remQty * mult - comm;
          cash += pnl;
          newlyClosed.push({
            id: `${pos.id}-sl-${now}`,
            symbol: pos.symbol,
            side: pos.side,
            qty: remQty,
            entryPrice: pos.entryPrice,
            exitPrice: curSl,
            entryTime: pos.entryTime,
            exitTime: now,
            pnlDollars: pnl,
            pnlPoints: pts,
            commission: comm,
            reason: 'SL',
            setupTag: 'Untagged',
            note: '',
          });
          continue;
        }

        // 2) Check Multi-TP levels (#91) — partial exits without ever moving SL or remaining TPs
        const tpLevels: MultiTpLevel[] =
          pos.tpLevels && pos.tpLevels.length > 0
            ? pos.tpLevels.map((t) => ({ ...t }))
            : pos.tpPrice !== null
              ? [{ id: 'tp1', price: pos.tpPrice, closePct: 100, hit: false, label: 'TP1' }]
              : [];

        for (let ti = 0; ti < tpLevels.length; ti++) {
          const tp = tpLevels[ti];
          if (tp.hit || remQty <= 1e-6) continue;
          const tpHit = pos.side === 'LONG' ? mark >= tp.price : mark <= tp.price;
          if (!tpHit) continue;
          changed = true;
          tp.hit = true;
          const isLastActive = tpLevels.slice(ti + 1).every((nxt) => nxt.hit);
          const rawClose = isLastActive ? remQty : Number(((initQty * tp.closePct) / 100).toFixed(4));
          const closeQty = Math.min(remQty, Math.max(0.01, rawClose));
          const pts = pos.side === 'LONG' ? tp.price - pos.entryPrice : pos.entryPrice - tp.price;
          const comm = (prev.commissionPerUnit || 0) * closeQty * 2;
          const pnl = pts * closeQty * mult - comm;
          cash += pnl;
          remQty = Number((remQty - closeQty).toFixed(4));
          newlyClosed.push({
            id: `${pos.id}-${tp.id}-${now}`,
            symbol: pos.symbol,
            side: pos.side,
            qty: closeQty,
            entryPrice: pos.entryPrice,
            exitPrice: tp.price,
            entryTime: pos.entryTime,
            exitTime: now,
            pnlDollars: pnl,
            pnlPoints: pts,
            commission: comm,
            reason: 'TP',
            setupTag: 'Untagged',
            note: tp.label || '',
          });
        }

        if (remQty <= 1e-6) {
          continue;
        }
        const activeTps = tpLevels.filter((t) => !t.hit);
        const primaryTp = activeTps.length > 0 ? activeTps[activeTps.length - 1].price : null;
        nextPositions.push({
          ...pos,
          qty: remQty,
          initialQty: initQty,
          tpLevels: tpLevels.length > 0 ? tpLevels : undefined,
          tpPrice: primaryTp,
        });
      }

      // Compute live equity & check Prop Eval / Daily Kill Switch lock BEFORE filling new pending limits
      let allUnrealized = 0;
      for (const p of nextPositions) {
        const q = getQuoteForSymbol(p.symbol);
        if (!q) continue;
        const mark = p.side === 'LONG' ? q.bid : q.ask;
        const pts = p.side === 'LONG' ? mark - p.entryPrice : p.entryPrice - mark;
        allUnrealized += pts * p.qty * (SYMBOL_MULTIPLIER[p.symbol] ?? 1);
      }
      const equityBeforeLimits = cash + allUnrealized;
      const baseHwmForLock =
        prev.drawdownMode === 'trailing_hwm' || prev.drawdownMode === 'trailing_unrealized'
          ? Math.max(prev.startingBalance, prev.peakEquity || prev.startingBalance, equityBeforeLimits)
          : prev.drawdownMode === 'trailing_eod'
            ? Math.max(prev.startingBalance, prev.eodPeakEquity || prev.startingBalance)
            : prev.startingBalance;
      const lockFloor =
        prev.accountMode === 'prop_eval' && prev.maxDrawdownDollars > 0
          ? baseHwmForLock - prev.maxDrawdownDollars
          : null;
      const isBreachedNow = lockFloor !== null && equityBeforeLimits <= lockFloor;
      const todayRealizedNow = [...newlyClosed, ...prev.closedTrades]
        .filter((t) => getFuturesSessionDayKey(t.exitTime) === todayEt)
        .reduce((s, t) => s + t.pnlDollars, 0);
      const isDailyLockedNow =
        Boolean(prev.dailyKillSwitchEnabled) &&
        prev.dailyMaxLossDollars > 0 &&
        todayRealizedNow + allUnrealized <= -Math.abs(prev.dailyMaxLossDollars);
      const blockNewEntries = isBreachedNow || isDailyLockedNow;

      const remainingOrders: PaperLimitOrder[] = [];
      for (const ord of prev.pendingOrders) {
        const q = getQuoteForSymbol(ord.symbol);
        if (!q || blockNewEntries) {
          remainingOrders.push(ord);
          continue;
        }
        const triggered = ord.side === 'BUY' ? q.ask <= ord.limitPrice : q.bid >= ord.limitPrice;
        if (!triggered) {
          remainingOrders.push(ord);
          continue;
        }
        changed = true;
        const side: 'LONG' | 'SHORT' = ord.side === 'BUY' ? 'LONG' : 'SHORT';
        const slPrice =
          ord.slPts > 0 ? (side === 'LONG' ? ord.limitPrice - ord.slPts : ord.limitPrice + ord.slPts) : null;
        const tpPrice1 =
          ord.tpPts > 0
            ? Number((side === 'LONG' ? ord.limitPrice + ord.tpPts : ord.limitPrice - ord.tpPts).toFixed(2))
            : null;
        const tpPrice2 =
          ord.tp2Pts && ord.tp2Pts > 0
            ? Number((side === 'LONG' ? ord.limitPrice + ord.tp2Pts : ord.limitPrice - ord.tp2Pts).toFixed(2))
            : null;
        const tpLevels: MultiTpLevel[] = [];
        if (tpPrice1 !== null && tpPrice2 !== null) {
          tpLevels.push({ id: 'tp1', price: tpPrice1, closePct: 50, hit: false, label: 'TP1' });
          tpLevels.push({ id: 'tp2', price: tpPrice2, closePct: 50, hit: false, label: 'TP2' });
        } else if (tpPrice1 !== null) {
          tpLevels.push({ id: 'tp1', price: tpPrice1, closePct: 100, hit: false, label: 'TP1' });
        }
        const finalTp = tpPrice2 ?? tpPrice1;
        nextPositions.push({
          id: `pos-${now}-${Math.random().toString(36).slice(2, 6)}`,
          symbol: ord.symbol,
          side,
          qty: ord.qty,
          initialQty: ord.qty,
          entryPrice: ord.limitPrice,
          entryTime: now,
          slPrice,
          tpPrice: finalTp,
          tpLevels: tpLevels.length > 0 ? tpLevels : undefined,
        });
      }

      // Compute High-Water Mark & true End-Of-Day Trailing Peak (EOD only ratchets on session day rollover)
      let finalUnrealized = 0;
      for (const p of nextPositions) {
        const q = getQuoteForSymbol(p.symbol);
        if (!q) continue;
        const mark = p.side === 'LONG' ? q.bid : q.ask;
        const pts = p.side === 'LONG' ? mark - p.entryPrice : p.entryPrice - mark;
        finalUnrealized += pts * p.qty * (SYMBOL_MULTIPLIER[p.symbol] ?? 1);
      }
      const nextPeak = Math.max(prev.peakEquity || prev.startingBalance, cash + finalUnrealized);
      if (nextPeak > (prev.peakEquity || prev.startingBalance) + 0.01) {
        changed = true;
      }

      let nextEodPeak = prev.eodPeakEquity || prev.startingBalance;
      let nextEodDay = prev.lastEodDayKey || todayEt;
      if (todayEt !== nextEodDay) {
        nextEodPeak = Math.max(nextEodPeak, cash);
        nextEodDay = todayEt;
        changed = true;
      }

      if (!changed) return prev;
      const capped = appendClosedTradesCapped(prev.closedTrades, newlyClosed, prev);
      return {
        ...prev,
        cashBalance: cash,
        peakEquity: nextPeak,
        eodPeakEquity: nextEodPeak,
        lastEodDayKey: nextEodDay,
        positions: nextPositions,
        pendingOrders: remainingOrders,
        ...capped,
      };
    });
  }, [activeSessionId, getQuoteForSymbol, updateActiveSession]);

  // ==================== ORDER EXECUTION ACTIONS ====================
  const placeDomLimitOrder = useCallback(
    (action: 'BUY' | 'SELL', price: number) => {
      if (!activeSession || !Number.isFinite(price) || price <= 0) return;
      const cleanQty = Math.max(0.01, Number(qty) || 1);
      const slPts = Math.max(0, Number(slPtsStr) || 0);
      const tpPts = Math.max(0, Number(tpPtsStr) || 0);
      const tp2Pts = Math.max(0, Number(tp2PtsStr) || 0);
      const now = Date.now();
      const todayEt = getFuturesSessionDayKey(now);
      updateActiveSession((prev) => {
        let uPnl = 0;
        for (const p of prev.positions) {
          const q = getQuoteForSymbol(p.symbol);
          if (!q) continue;
          const m = p.side === 'LONG' ? q.bid : q.ask;
          uPnl += (p.side === 'LONG' ? m - p.entryPrice : p.entryPrice - m) * p.qty * (SYMBOL_MULTIPLIER[p.symbol] ?? 1);
        }
        const eq = prev.cashBalance + uPnl;
        const hwm =
          prev.drawdownMode === 'trailing_hwm' || prev.drawdownMode === 'trailing_unrealized'
            ? Math.max(prev.startingBalance, prev.peakEquity || prev.startingBalance, eq)
            : prev.drawdownMode === 'trailing_eod'
              ? Math.max(prev.startingBalance, prev.eodPeakEquity || prev.startingBalance)
              : prev.startingBalance;
        const breached = prev.accountMode === 'prop_eval' && prev.maxDrawdownDollars > 0 && eq <= hwm - prev.maxDrawdownDollars;
        const dayReal = prev.closedTrades
          .filter((t) => getFuturesSessionDayKey(t.exitTime) === todayEt)
          .reduce((s, t) => s + t.pnlDollars, 0);
        const dailyLocked =
          Boolean(prev.dailyKillSwitchEnabled) &&
          prev.dailyMaxLossDollars > 0 &&
          dayReal + uPnl <= -Math.abs(prev.dailyMaxLossDollars);
        if (breached || dailyLocked) return prev;
        return {
          ...prev,
          pendingOrders: [
            {
              id: `lim-${now}-${Math.random().toString(36).slice(2, 6)}`,
              symbol,
              side: action,
              qty: cleanQty,
              limitPrice: price,
              slPts,
              tpPts,
              tp2Pts: tp2Pts > 0 ? tp2Pts : undefined,
              createdAt: now,
            },
            ...prev.pendingOrders,
          ],
        };
      });
    },
    [activeSession, qty, slPtsStr, tpPtsStr, tp2PtsStr, symbol, getQuoteForSymbol, updateActiveSession],
  );

  const cancelPendingOrder = useCallback(
    (orderId: string) => {
      updateActiveSession((prev) => ({
        ...prev,
        pendingOrders: prev.pendingOrders.filter((o) => o.id !== orderId),
      }));
    },
    [updateActiveSession],
  );

  const submitOrder = (action: 'BUY' | 'SELL') => {
    if (!activeSession) return;
    const cleanQty = Math.max(0.01, Number(qty) || 1);
    const slPts = Math.max(0, Number(slPtsStr) || 0);
    const tpPts = Math.max(0, Number(tpPtsStr) || 0);
    const tp2Pts = Math.max(0, Number(tp2PtsStr) || 0);
    const now = Date.now();
    const todayEt = getFuturesSessionDayKey(now);

    if (orderType === 'LIMIT') {
      const lpx = Number(limitPriceStr) || spotPrice;
      if (!Number.isFinite(lpx) || lpx <= 0) return;
      placeDomLimitOrder(action, lpx);
      return;
    }

    const fillPx = action === 'BUY' ? (bestAsk > 0 ? bestAsk : spotPrice) : bestBid > 0 ? bestBid : spotPrice;
    if (fillPx <= 0) return;
    const incomingSide: 'LONG' | 'SHORT' = action === 'BUY' ? 'LONG' : 'SHORT';

    updateActiveSession((prev) => {
      let uPnl = 0;
      for (const p of prev.positions) {
        const q = getQuoteForSymbol(p.symbol);
        if (!q) continue;
        const m = p.side === 'LONG' ? q.bid : q.ask;
        uPnl += (p.side === 'LONG' ? m - p.entryPrice : p.entryPrice - m) * p.qty * (SYMBOL_MULTIPLIER[p.symbol] ?? 1);
      }
      const eq = prev.cashBalance + uPnl;
      const hwm =
        prev.drawdownMode === 'trailing_hwm' || prev.drawdownMode === 'trailing_unrealized'
          ? Math.max(prev.startingBalance, prev.peakEquity || prev.startingBalance, eq)
          : prev.drawdownMode === 'trailing_eod'
            ? Math.max(prev.startingBalance, prev.eodPeakEquity || prev.startingBalance)
            : prev.startingBalance;
      const breached = prev.accountMode === 'prop_eval' && prev.maxDrawdownDollars > 0 && eq <= hwm - prev.maxDrawdownDollars;
      const dayReal = prev.closedTrades
        .filter((t) => getFuturesSessionDayKey(t.exitTime) === todayEt)
        .reduce((s, t) => s + t.pnlDollars, 0);
      const dailyLocked =
        Boolean(prev.dailyKillSwitchEnabled) &&
        prev.dailyMaxLossDollars > 0 &&
        dayReal + uPnl <= -Math.abs(prev.dailyMaxLossDollars);
      if (breached || dailyLocked) return prev;

      let cash = prev.cashBalance;
      const otherPositions = prev.positions.filter((p) => p.symbol !== symbol);
      const symPositions = prev.positions.filter((p) => p.symbol === symbol);
      const newlyClosed: PaperClosedTrade[] = [];

      let remQty = cleanQty;
      const keptSymPositions: PaperPosition[] = [];

      for (const pos of symPositions) {
        if (pos.side === incomingSide || remQty <= 0) {
          keptSymPositions.push(pos);
          continue;
        }
        const closeQty = Math.min(pos.qty, remQty);
        const pts = pos.side === 'LONG' ? fillPx - pos.entryPrice : pos.entryPrice - fillPx;
        const comm = (prev.commissionPerUnit || 0) * closeQty * 2;
        const pnl = pts * closeQty * multiplier - comm;
        cash += pnl;
        const reason: PaperClosedTrade['reason'] = closeQty < pos.qty ? 'MANUAL' : 'REVERSE';
        newlyClosed.push({
          id: `${pos.id}-rev-${now}`,
          symbol,
          side: pos.side,
          qty: closeQty,
          entryPrice: pos.entryPrice,
          exitPrice: fillPx,
          entryTime: pos.entryTime,
          exitTime: now,
          pnlDollars: pnl,
          pnlPoints: pts,
          commission: comm,
          reason,
          setupTag: 'Untagged',
          note: '',
        });
        remQty -= closeQty;
        if (pos.qty - closeQty > 1e-6) {
          const leftQty = Number((pos.qty - closeQty).toFixed(4));
          keptSymPositions.push({
            ...pos,
            qty: leftQty,
            initialQty: Math.min(pos.initialQty ?? pos.qty, leftQty),
          });
        }
      }

      if (remQty > 1e-6) {
        const slPrice = slPts > 0 ? (incomingSide === 'LONG' ? fillPx - slPts : fillPx + slPts) : null;
        const tpPrice1 = tpPts > 0 ? Number((incomingSide === 'LONG' ? fillPx + tpPts : fillPx - tpPts).toFixed(2)) : null;
        const tpPrice2 = tp2Pts > 0 ? Number((incomingSide === 'LONG' ? fillPx + tp2Pts : fillPx - tp2Pts).toFixed(2)) : null;
        const tpLevels: MultiTpLevel[] = [];
        if (tpPrice1 !== null && tpPrice2 !== null) {
          tpLevels.push({ id: 'tp1', price: tpPrice1, closePct: 50, hit: false, label: 'TP1' });
          tpLevels.push({ id: 'tp2', price: tpPrice2, closePct: 50, hit: false, label: 'TP2' });
        } else if (tpPrice1 !== null) {
          tpLevels.push({ id: 'tp1', price: tpPrice1, closePct: 100, hit: false, label: 'TP1' });
        }
        const finalTp = tpPrice2 ?? tpPrice1;
        keptSymPositions.push({
          id: `pos-${now}-${Math.random().toString(36).slice(2, 6)}`,
          symbol,
          side: incomingSide,
          qty: Number(remQty.toFixed(4)),
          initialQty: Number(remQty.toFixed(4)),
          entryPrice: fillPx,
          entryTime: now,
          slPrice,
          tpPrice: finalTp,
          tpLevels: tpLevels.length > 0 ? tpLevels : undefined,
        });
      }

      const capped = appendClosedTradesCapped(prev.closedTrades, newlyClosed, prev);
      return {
        ...prev,
        cashBalance: cash,
        positions: [...otherPositions, ...keptSymPositions],
        ...capped,
      };
    });
  };

  // #91 Manual Partial TP / Close (25%, 50%, 75%, 100%)
  const closePosition = (posId: string, closeFraction = 1) => {
    updateActiveSession((prev) => {
      const target = prev.positions.find((p) => p.id === posId);
      if (!target) return prev;
      const q = getQuoteForSymbol(target.symbol);
      const fillExit = q
        ? target.side === 'LONG'
          ? q.bid
          : q.ask
        : target.entryPrice;
      const mult = SYMBOL_MULTIPLIER[target.symbol] ?? 1;
      const closeQty =
        closeFraction >= 0.999
          ? target.qty
          : Math.min(target.qty, Math.max(0.01, Number((target.qty * closeFraction).toFixed(4))));
      const remQty = Number((target.qty - closeQty).toFixed(4));
      const pts = target.side === 'LONG' ? fillExit - target.entryPrice : target.entryPrice - fillExit;
      const comm = (prev.commissionPerUnit || 0) * closeQty * 2;
      const pnl = pts * closeQty * mult - comm;
      const now = Date.now();
      const closedEntry: PaperClosedTrade = {
        id: `${target.id}-manual-${now}`,
        symbol: target.symbol,
        side: target.side,
        qty: closeQty,
        entryPrice: target.entryPrice,
        exitPrice: fillExit,
        entryTime: target.entryTime,
        exitTime: now,
        pnlDollars: pnl,
        pnlPoints: pts,
        commission: comm,
        reason: 'MANUAL',
        note: closeFraction < 0.999 ? `Partial ${Math.round(closeFraction * 100)}%` : undefined,
      };
      const capped = appendClosedTradesCapped(prev.closedTrades, [closedEntry], prev);
      return {
        ...prev,
        cashBalance: prev.cashBalance + pnl,
        positions:
          remQty > 1e-6
            ? prev.positions.map((p) => (p.id === posId ? { ...p, qty: remQty } : p))
            : prev.positions.filter((p) => p.id !== posId),
        ...capped,
      };
    });
  };

  const moveSlToBreakeven = (posId: string) => {
    updateActiveSession((prev) => ({
      ...prev,
      positions: prev.positions.map((p) => (p.id === posId ? { ...p, slPrice: p.entryPrice } : p)),
    }));
  };

  const updatePositionBracket = (posId: string, field: 'slPrice' | 'tpPrice', price: number | null) => {
    updateActiveSession((prev) => ({
      ...prev,
      positions: prev.positions.map((p) => {
        if (p.id !== posId) return p;
        if (field === 'slPrice') return { ...p, slPrice: price };
        const nextLevels =
          price === null
            ? undefined
            : p.tpLevels && p.tpLevels.length > 0
              ? p.tpLevels.map((t, idx) => (idx === p.tpLevels!.length - 1 ? { ...t, price } : t))
              : [{ id: 'tp1', price, closePct: 100, hit: false, label: 'TP1' }];
        return { ...p, tpPrice: price, tpLevels: nextLevels };
      }),
    }));
  };

  const addPositionTpLevel = (posId: string) => {
    updateActiveSession((prev) => ({
      ...prev,
      positions: prev.positions.map((p) => {
        if (p.id !== posId) return p;
        const existing: MultiTpLevel[] =
          p.tpLevels && p.tpLevels.length > 0
            ? [...p.tpLevels]
            : p.tpPrice !== null
              ? [{ id: 'tp1', price: p.tpPrice, closePct: 50, hit: false, label: 'TP1' }]
              : [];
        const stepOffset = Math.max(Number(tpPtsStr) || prev.defaultTpPts || 20, 10) * 0.5;
        const lastPx = existing.length > 0 ? existing[existing.length - 1].price : p.entryPrice;
        const nextPx = Number((p.side === 'LONG' ? lastPx + stepOffset : lastPx - stepOffset).toFixed(2));
        const nextNum = existing.length + 1;
        const pct = Math.max(25, Math.floor(100 / nextNum));
        const updated = [
          ...existing.map((t) => (!t.hit && t.closePct === 100 ? { ...t, closePct: 50 } : t)),
          { id: `tp${nextNum}-${Date.now().toString().slice(-3)}`, price: nextPx, closePct: pct, hit: false, label: `TP${nextNum}` },
        ];
        return { ...p, tpLevels: updated, tpPrice: nextPx };
      }),
    }));
  };

  const updatePositionTpLevel = (posId: string, tpId: string, patch: { price?: number; closePct?: number }) => {
    updateActiveSession((prev) => ({
      ...prev,
      positions: prev.positions.map((p) => {
        if (p.id !== posId) return p;
        const base =
          p.tpLevels && p.tpLevels.length > 0
            ? p.tpLevels
            : p.tpPrice !== null
              ? [{ id: 'tp1', price: p.tpPrice, closePct: 100, hit: false, label: 'TP1' }]
              : [];
        const next = base.map((t) => (t.id === tpId ? { ...t, ...patch } : t));
        const active = next.filter((t) => !t.hit);
        return { ...p, tpLevels: next, tpPrice: active.length ? active[active.length - 1].price : null };
      }),
    }));
  };

  const removePositionTpLevel = (posId: string, tpId: string) => {
    updateActiveSession((prev) => ({
      ...prev,
      positions: prev.positions.map((p) => {
        if (p.id !== posId || !p.tpLevels) return p;
        const next = p.tpLevels.filter((t) => t.id !== tpId);
        const active = next.filter((t) => !t.hit);
        return { ...p, tpLevels: next.length ? next : undefined, tpPrice: active.length ? active[active.length - 1].price : null };
      }),
    }));
  };

  const handleChartPriceLineChange = useCallback(
    (line: ChartPriceLine, newPrice: number) => {
      if (!line.positionId || !Number.isFinite(newPrice) || newPrice <= 0) return;
      updateActiveSession((prev) => {
        if (line.kind === 'TP') {
          const tpPrefix = `tplvl-${line.positionId}-`;
          if (line.id && line.id.startsWith(tpPrefix)) {
            const tpId = line.id.slice(tpPrefix.length);
            return {
              ...prev,
              positions: prev.positions.map((p) => {
                if (p.id !== line.positionId || !p.tpLevels) return p;
                const next = p.tpLevels.map((t) => (t.id === tpId ? { ...t, price: newPrice } : t));
                const active = next.filter((t) => !t.hit);
                return { ...p, tpLevels: next, tpPrice: active.length ? active[active.length - 1].price : newPrice };
              }),
            };
          }
          return {
            ...prev,
            positions: prev.positions.map((p) => {
              if (p.id !== line.positionId) return p;
              const next = p.tpLevels?.map((t, idx) =>
                idx === (p.tpLevels?.length ?? 1) - 1 ? { ...t, price: newPrice } : t,
              );
              return { ...p, tpPrice: newPrice, tpLevels: next };
            }),
          };
        }
        if (line.kind === 'SL') {
          return {
            ...prev,
            positions: prev.positions.map((p) => (p.id === line.positionId ? { ...p, slPrice: newPrice } : p)),
          };
        }
        if (line.kind === 'LIMIT') {
          return {
            ...prev,
            pendingOrders: prev.pendingOrders.map((o) => (o.id === line.positionId ? { ...o, limitPrice: newPrice } : o)),
          };
        }
        return prev;
      });
    },
    [updateActiveSession],
  );

  const flattenSymbol = () => {
    updateActiveSession((prev) => {
      const targetList = prev.positions.filter((p) => p.symbol === symbol);
      const keepList = prev.positions.filter((p) => p.symbol !== symbol);
      const now = Date.now();
      let cash = prev.cashBalance;
      const closed: PaperClosedTrade[] = [];
      for (const pos of targetList) {
        const q = getQuoteForSymbol(pos.symbol);
        const rawExit = q
          ? pos.side === 'LONG'
            ? q.bid
            : q.ask
          : pos.side === 'LONG'
            ? (bestBid > 0 ? bestBid : spotPrice)
            : bestAsk > 0
              ? bestAsk
              : spotPrice;
        const exitPx = Number.isFinite(rawExit) && rawExit > 0 ? rawExit : pos.entryPrice;
        const pts = pos.side === 'LONG' ? exitPx - pos.entryPrice : pos.entryPrice - exitPx;
        const comm = (prev.commissionPerUnit || 0) * pos.qty * 2;
        const pnl = pts * pos.qty * (SYMBOL_MULTIPLIER[pos.symbol] ?? 1) - comm;
        cash += pnl;
        closed.push({
          id: `${pos.id}-flat-${now}`,
          symbol,
          side: pos.side,
          qty: pos.qty,
          entryPrice: pos.entryPrice,
          exitPrice: exitPx,
          entryTime: pos.entryTime,
          exitTime: now,
          pnlDollars: pnl,
          pnlPoints: pts,
          commission: comm,
          reason: 'FLATTEN',
        });
      }
      const capped = appendClosedTradesCapped(prev.closedTrades, closed, prev);
      return {
        ...prev,
        cashBalance: cash,
        positions: keepList,
        pendingOrders: prev.pendingOrders.filter((o) => o.symbol !== symbol),
        ...capped,
      };
    });
  };

  // ==================== ACTIVE PORTFOLIO METRICS & CHART LINES ====================
  const unrealizedPnl = useMemo(() => {
    if (!activeSession) return 0;
    return activeSession.positions.reduce((acc, pos) => {
      const q = getQuoteForSymbol(pos.symbol);
      if (!q) return acc;
      const mark = pos.side === 'LONG' ? q.bid : q.ask;
      const pts = pos.side === 'LONG' ? mark - pos.entryPrice : pos.entryPrice - mark;
      return acc + pts * pos.qty * (SYMBOL_MULTIPLIER[pos.symbol] ?? 1);
    }, 0);
  }, [activeSession, getQuoteForSymbol]);

  const realizedPnl = useMemo(
    () =>
      activeSession
        ? (activeSession.archivedRealizedPnl || 0) +
          activeSession.closedTrades.reduce((acc, t) => acc + t.pnlDollars, 0)
        : 0,
    [activeSession],
  );
  const totalEquity = (activeSession?.cashBalance ?? 0) + unrealizedPnl;
  const executedCount = activeSession
    ? (activeSession.archivedClosedCount || 0) + activeSession.closedTrades.length
    : 0;
  const winCount = useMemo(
    () =>
      activeSession
        ? (activeSession.archivedWinCount || 0) + activeSession.closedTrades.filter((t) => t.pnlDollars > 0).length
        : 0,
    [activeSession],
  );
  const winRatePct = executedCount > 0 ? (winCount / executedCount) * 100 : 0;

  const symPositions = useMemo(
    () => (activeSession ? activeSession.positions.filter((p) => p.symbol === symbol) : []),
    [activeSession, symbol],
  );
  const symPending = useMemo(
    () => (activeSession ? activeSession.pendingOrders.filter((o) => o.symbol === symbol) : []),
    [activeSession, symbol],
  );

  // Build interactive green Multi-TP & red SL draggable chart lines (#91)
  const chartPriceLines = useMemo<ChartPriceLine[]>(() => {
    const lines: ChartPriceLine[] = [];
    for (const p of symPositions) {
      const mult = SYMBOL_MULTIPLIER[p.symbol] ?? 1;
      lines.push({
        id: `entry-${p.id}`,
        price: p.entryPrice,
        label: `${p.side} ×${p.qty}`,
        color: '#38bdf8',
        draggable: false,
        kind: 'ENTRY',
        positionId: p.id,
      });
      const activeTps = (p.tpLevels && p.tpLevels.length > 0
        ? p.tpLevels
        : p.tpPrice !== null
          ? [{ id: 'tp1', price: p.tpPrice, closePct: 100, hit: false, label: 'TP1' }]
          : []
      ).filter((t) => !t.hit);

      activeTps.forEach((tp, idx) => {
        const tpPts = p.side === 'LONG' ? tp.price - p.entryPrice : p.entryPrice - tp.price;
        const tpDollars = tpPts * p.qty * (tp.closePct / 100) * mult;
        lines.push({
          id: `tplvl-${p.id}-${tp.id}`,
          price: tp.price,
          label: `${tp.label || `TP${idx + 1}`} (${tp.closePct}%)`,
          subtitle: fmtMoneyCompact(tpDollars),
          color: idx === 0 && activeTps.length > 1 ? '#22d3ee' : '#10b981',
          dashed: true,
          draggable: true,
          kind: 'TP',
          positionId: p.id,
        });
      });
      if (p.slPrice !== null) {
        const slPts = p.side === 'LONG' ? p.slPrice - p.entryPrice : p.entryPrice - p.slPrice;
        const slDollars = slPts * p.qty * mult;
        lines.push({
          id: `sl-${p.id}`,
          price: p.slPrice,
          label: 'SL',
          subtitle: fmtMoneyCompact(slDollars),
          color: '#ef4444',
          dashed: true,
          draggable: true,
          kind: 'SL',
          positionId: p.id,
        });
      }
    }
    for (const o of symPending) {
      lines.push({
        id: `lim-${o.id}`,
        price: o.limitPrice,
        label: `LMT ${o.side} ×${o.qty}`,
        color: '#f59e0b',
        dashed: true,
        draggable: true,
        kind: 'LIMIT',
        positionId: o.id,
      });
    }
    return lines;
  }, [symPositions, symPending]);

  const paperPositionZones = useMemo<ChartPositionZone[]>(
    () =>
      symPositions.map((p) => ({
        id: p.id,
        side: p.side,
        entryPrice: p.entryPrice,
        entryTime: p.entryTime,
        tpPrice: p.tpPrice,
        slPrice: p.slPrice,
        qty: p.qty,
        pointMultiplier: SYMBOL_MULTIPLIER[p.symbol] ?? 1,
      })),
    [symPositions],
  );

  const chartMarkers = useMemo<BacktestChartMarker[]>(() => {
    if (!activeSession) return [];
    const markers: BacktestChartMarker[] = [];
    for (const p of symPositions) {
      markers.push({
        time: p.entryTime,
        price: p.entryPrice,
        side: p.side === 'LONG' ? 'BUY' : 'SELL',
        label: `${p.side === 'LONG' ? 'BUY' : 'SELL'} ×${p.qty}`,
      });
    }
    for (const t of activeSession.closedTrades.filter((c) => c.symbol === symbol).slice(0, 40)) {
      markers.push({
        time: t.entryTime,
        price: t.entryPrice,
        side: t.side === 'LONG' ? 'BUY' : 'SELL',
      });
      markers.push({
        time: t.exitTime,
        price: t.exitPrice,
        side: 'EXIT',
        label: fmtMoney(t.pnlDollars),
      });
    }
    return markers;
  }, [activeSession, symPositions, symbol]);

  const mergedCoverage = snapshot?.data_coverage
    ? {
        ...snapshot.data_coverage,
        orderflow_ticks: candleCoverage?.orderflow_ticks || snapshot.data_coverage.orderflow_ticks,
        candles: candleCoverage?.candles || snapshot.data_coverage.candles,
      }
    : (candleCoverage as DataCoverageMetadata | undefined);

  const slNum = Math.max(0, Number(slPtsStr) || 0);
  const tpNum = Math.max(0, Number(tpPtsStr) || 0);
  const estRiskDollars = slNum * Math.max(Number(qty) || 1, 0.01) * multiplier;
  const estRewardDollars = tpNum * Math.max(Number(qty) || 1, 0.01) * multiplier;

  const cwKey = gexKeyLevels.find((k) => k.kind === 'CALL_WALL');
  const flipKey = gexKeyLevels.find((k) => k.kind === 'GAMMA_FLIP');
  const pwKey = gexKeyLevels.find((k) => k.kind === 'PUT_WALL');

  // Lobby aggregate metrics
  const lobbyTotals = useMemo(() => {
    let totalCash = 0;
    let totalStart = 0;
    let totalTrades = 0;
    let totalOpenPos = 0;
    for (const s of sessions) {
      totalCash += s.cashBalance;
      totalStart += s.startingBalance;
      totalTrades += (s.archivedClosedCount || 0) + s.closedTrades.length;
      totalOpenPos += s.positions.length;
    }
    return {
      count: sessions.length,
      totalCash,
      netRealized: totalCash - totalStart,
      totalTrades,
      totalOpenPos,
    };
  }, [sessions]);

  // ==================== CUSTOMIZABLE SESSION MODAL ====================
  const renderSessionModal = () => {
    if (!modalOpen) return null;
    const isEditing = Boolean(draft.id);
    return (
      <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/75 backdrop-blur-sm p-4 overflow-y-auto">
        <div className="dc-panel w-full max-w-2xl border border-[var(--dc-border)] shadow-2xl overflow-hidden my-4">
          <div className="px-5 py-3.5 border-b border-[var(--dc-border)] flex items-center justify-between">
            <div>
              <h3 className="text-sm font-semibold text-slate-100">
                {isEditing ? 'Customize Papertrade Session' : 'Create New Papertrade Session'}
              </h3>
              <p className="text-[11px] text-slate-400">
                Configure balance, account rules, risk defaults, and visual chart style. Saved locally across reloads.
              </p>
            </div>
            <button
              type="button"
              onClick={() => setModalOpen(false)}
              className="p-1.5 rounded text-slate-400 hover:text-slate-100 hover:bg-slate-800/60"
              aria-label="Close session settings"
            >
              <X className="w-4 h-4" />
            </button>
          </div>

          <div className="p-5 space-y-4 text-xs">
            {/* Row 1: Name & Market */}
            <div className="grid grid-cols-1 sm:grid-cols-[1fr_200px] gap-3">
              <div className="space-y-1">
                <label className="text-[11px] font-medium text-slate-300 block">Session Name</label>
                <input
                  type="text"
                  value={draft.name}
                  onChange={(e) => setDraft((d) => ({ ...d, name: e.target.value }))}
                  placeholder="e.g. NQ London Open Scalps"
                  className="w-full px-3 py-2 rounded border border-[var(--dc-border)] bg-[#0b0e14] text-slate-100 focus:outline-none focus:ring-1 focus:ring-sky-500"
                />
              </div>

              <div className="space-y-1">
                <label className="text-[11px] font-medium text-slate-300 block">Default Market</label>
                <select
                  value={draft.defaultSymbol}
                  onChange={(e) => setDraft((d) => ({ ...d, defaultSymbol: e.target.value }))}
                  className="w-full px-3 py-2 rounded border border-[var(--dc-border)] bg-[#0b0e14] font-mono text-slate-100 focus:outline-none focus:ring-1 focus:ring-sky-500"
                >
                  {MARKET_CATALOG.map((m) => (
                    <option key={m.id} value={m.id}>
                      {m.id} — {m.futureLabel}
                    </option>
                  ))}
                </select>
              </div>
            </div>

            {/* Row 2: Account Mode & Starting Capital */}
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
              <div className="space-y-1">
                <label className="text-[11px] font-medium text-slate-300 block">Account Mode</label>
                <div className="grid grid-cols-2 gap-1 p-0.5 dc-subpanel">
                  {[
                    { id: 'prop_eval' as const, label: 'Prop Evaluation' },
                    { id: 'standard' as const, label: 'Standard Cash' },
                  ].map((mode) => (
                    <button
                      key={mode.id}
                      type="button"
                      onClick={() => setDraft((d) => ({ ...d, accountMode: mode.id }))}
                      className={`py-1.5 rounded text-xs font-medium transition-colors ${
                        draft.accountMode === mode.id
                          ? 'bg-sky-600 text-white'
                          : 'text-slate-400 hover:text-slate-200'
                      }`}
                    >
                      {mode.label}
                    </button>
                  ))}
                </div>
                {draft.accountMode === 'prop_eval' && (
                  <div className="space-y-2 pt-1.5">
                    <div className="flex items-center justify-between gap-2">
                      <span className="text-[10.5px] text-slate-400">Drawdown Mode (#88)</span>
                      <div className="grid grid-cols-3 gap-1 p-0.5 dc-subpanel">
                        {[
                          { id: 'static' as const, label: 'Static' },
                          { id: 'trailing_unrealized' as const, label: 'Trailing Unrl' },
                          { id: 'trailing_eod' as const, label: 'EOD Trail' },
                        ].map((dm) => {
                          const isSelected =
                            draft.drawdownMode === dm.id ||
                            (dm.id === 'trailing_unrealized' && draft.drawdownMode === 'trailing_hwm');
                          return (
                            <button
                              key={dm.id}
                              type="button"
                              onClick={() => setDraft((d) => ({ ...d, drawdownMode: dm.id }))}
          