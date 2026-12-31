import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { Plus, RefreshCw, Trash2 } from 'lucide-react';
import {
  resolveActiveGexView,
  type ChartTimezone,
  type GexExpiryFilter,
  type GexFeedMode,
  type PublicSnapshot,
} from '../lib/quantMath';
import { MARKET_CATALOG } from '../lib/marketCatalog';
import { GexHeatmap3D } from './GexHeatmap3D';
import { GexProfileChart } from './GexProfileChart';
import { OptionsChainMatrix } from './OptionsChainMatrix';
import { VixCorrelationChart } from './VixCorrelationChart';
import { CrossProxyBasisChart } from './CrossProxyBasisChart';

type ChartKind = 'gex_clouds' | 'iv_walls' | 'gex_heatmap' | 'options_chain' | 'vix_correlation' | 'basis';
interface MonitorChart { id: string; symbol: string; kind: ChartKind; }
interface ChartSnapshotState { bySymbol: Record<string, PublicSnapshot>; errors: Record<string, string>; }

const STORAGE_KEY = 'quantlab_market_feed_chart_grid_v1';
const MAX_CHARTS = 10;
const CHART_KINDS: Array<{ id: ChartKind; label: string }> = [
  { id: 'gex_clouds', label: 'GEX / DEX Clouds' },
  { id: 'iv_walls', label: 'IV Walls' },
  { id: 'gex_heatmap', label: '3D GEX Heatmap' },
  { id: 'options_chain', label: 'Options Chain' },
  { id: 'vix_correlation', label: 'VIX / IV Correlation' },
  { id: 'basis', label: 'Cross-Proxy Basis' },
];

function defaultCharts(defaultSymbol: string): MonitorChart[] {
  const symbols = ['NQ', 'ES', 'GC', 'BTC'];
  if (!symbols.includes(defaultSymbol)) symbols[0] = defaultSymbol;
  return symbols.map<MonitorChart>((symbol, index) => ({ id: `default-${index + 1}`, symbol, kind: 'gex_clouds' }));
}

function readCharts(defaultSymbol: string): MonitorChart[] {
  if (typeof window === 'undefined') return defaultCharts(defaultSymbol);
  try {
    const parsed = JSON.parse(localStorage.getItem(STORAGE_KEY) || 'null');
    if (!Array.isArray(parsed)) return defaultCharts(defaultSymbol);
    const validSymbols = new Set(MARKET_CATALOG.map((item) => item.id));
    const validKinds = new Set(CHART_KINDS.map((item) => item.id));
    return parsed
      .filter((item): item is Record<string, unknown> => Boolean(item && typeof item === 'object'))
      .filter((item) => typeof item.id === 'string' && validSymbols.has(String(item.symbol)) && validKinds.has(item.kind as ChartKind))
      .slice(0, MAX_CHARTS)
      .map((item) => ({ id: String(item.id), symbol: String(item.symbol), kind: item.kind as ChartKind }));
  } catch {
    return defaultCharts(defaultSymbol);
  }
}

interface MarketFeedChartGridProps {
  defaultSymbol: string;
  snapshot: PublicSnapshot | null;
  timezone: ChartTimezone;
  gexFeedMode: GexFeedMode;
  gexExpiry: GexExpiryFilter;
}

export function MarketFeedChartGrid({
  defaultSymbol,
  snapshot,
  timezone,
  gexFeedMode,
  gexExpiry,
}: MarketFeedChartGridProps) {
  const [charts, setCharts] = useState<MonitorChart[]>(() => readCharts(defaultSymbol));
  const [snapshots, setSnapshots] = useState<ChartSnapshotState>({ bySymbol: {}, errors: {} });
  const snapshotRef = useRef(snapshot);
  snapshotRef.current = snapshot;

  useEffect(() => {
    try { localStorage.setItem(STORAGE_KEY, JSON.stringify(charts)); } catch { /* storage can be unavailable */ }
  }, [charts]);

  const symbolsKey = useMemo(() => [...new Set(charts.map((chart) => chart.symbol))].sort().join(','), [charts]);

  useEffect(() => {
    const controller = new AbortController();
    const symbols = symbolsKey ? symbolsKey.split(',') : [];
    const refresh = async () => {
      const activeSnapshot = snapshotRef.current;
      const needed = symbols.filter((symbol) => activeSnapshot?.active_symbol !== symbol);
      const results = await Promise.all(needed.map(async (symbol) => {
        try {
          const response = await fetch(
            `/api/live-public-snapshot?symbol=${encodeURIComponent(symbol)}&gexExpiry=${gexExpiry}`,
            { signal: controller.signal },
          );
          if (!response.ok) throw new Error(`HTTP ${response.status}`);
          return { symbol, snapshot: await response.json() as PublicSnapshot };
        } catch (error) {
          if (controller.signal.aborted) return { symbol, error: 'aborted' };
          return { symbol, error: error instanceof Error ? error.message : 'Snapshot unavailable' };
        }
      }));
      if (controller.signal.aborted) return;
      setSnapshots((previous) => {
        const bySymbol = { ...previous.bySymbol };
        const errors = { ...previous.errors };
        for (const result of results) {
          if ('snapshot' in result) {
            bySymbol[result.symbol] = result.snapshot;
            delete errors[result.symbol];
          } else if (result.error !== 'aborted') {
            errors[result.symbol] = result.error;
          }
        }
        return { bySymbol, errors };
      });
    };
    void refresh();
    const timer = window.setInterval(() => void refresh(), 45_000);
    return () => {
      window.clearInterval(timer);
      controller.abort();
    };
  }, [symbolsKey, gexExpiry]);

  const addChart = useCallback(() => {
    setCharts((current) => current.length >= MAX_CHARTS
      ? current
      : [...current, { id: `chart-${Date.now()}`, symbol: defaultSymbol, kind: 'gex_clouds' }]);
  }, [defaultSymbol]);

  const updateChart = (id: string, patch: Partial<MonitorChart>) => {
    setCharts((current) => current.map((chart) => chart.id === id ? { ...chart, ...patch } : chart));
  };

  const removeChart = (id: string) => setCharts((current) => current.filter((chart) => chart.id !== id));
  const rows = [charts.slice(0, 5), charts.slice(5, 10)];

  return (
    <section className="space-y-3">
      <header className="dc-panel flex flex-wrap items-center justify-between gap-3 px-4 py-3">
        <div>
          <h2 className="text-sm font-semibold text-slate-100">Market Feed Charts</h2>
          <p className="mt-1 text-[11px] text-slate-400">Choose a market and chart for each tile. Tiles refresh independently every 45 seconds.</p>
        </div>
        <div className="flex items-center gap-2">
          <span className="text-[11px] font-mono text-slate-400">{charts.length} / {MAX_CHARTS}</span>
          <button
            type="button"
            onClick={addChart}
            disabled={charts.length >= MAX_CHARTS}
            className="inline-flex items-center gap-1.5 rounded border border-violet-500/60 bg-violet-500/15 px-3 py-1.5 text-xs font-semibold text-violet-200 hover:bg-violet-500/25 disabled:cursor-not-allowed disabled:opacity-40"
          >
            <Plus className="h-3.5 w-3.5" /> Add chart
          </button>
        </div>
      </header>

      <div className="overflow-x-auto pb-2">
        <div className="min-w-[1320px] space-y-3">
          {rows.map((row, rowIndex) => (
            <div key={rowIndex} className="grid grid-cols-5 gap-3">
              {Array.from({ length: 5 }, (_, columnIndex) => {
                const chart = row[columnIndex];
                if (!chart) {
                  return (
                    <button
                      key={`empty-${rowIndex}-${columnIndex}`}
                      type="button"
                      onClick={addChart}
                      disabled={charts.length >= MAX_CHARTS}
                      className="flex h-[500px] flex-col items-center justify-center gap-2 rounded-lg border border-dashed border-[var(--dc-border)] bg-[#0d1118]/60 text-xs text-slate-500 hover:border-violet-500/50 hover:text-violet-200 disabled:cursor-not-allowed disabled:opacity-40"
                    >
                      <Plus className="h-5 w-5" /> Add chart
                    </button>
                  );
                }
                const tileSnapshot = snapshot?.active_symbol === chart.symbol ? snapshot : snapshots.bySymbol[chart.symbol];
                const chartError = chart.symbol === snapshot?.active_symbol ? '' : snapshots.errors[chart.symbol];
                return (
                  <MarketFeedChartTile
                    key={`${chart.id}-${chart.kind}`}
                    chart={chart}
                    snapshot={tileSnapshot}
                    error={chartError}
                    timezone={timezone}
                    gexFeedMode={gexFeedMode}
                    onSymbolChange={(symbol) => updateChart(chart.id, { symbol })}
                    onKindChange={(kind) => updateChart(chart.id, { kind })}
                    onRemove={() => removeChart(chart.id)}
                  />
                );
              })}
            </div>
          ))}
        </div>
      </div>
    </section>
  );
}

interface MarketFeedChartTileProps {
  chart: MonitorChart;
  snapshot?: PublicSnapshot;
  error?: string;
  timezone: ChartTimezone;
  gexFeedMode: GexFeedMode;
  onSymbolChange: (symbol: string) => void;
  onKindChange: (kind: ChartKind) => void;
  onRemove: () => void;
}

function MarketFeedChartTile({
  chart,
  snapshot,
  error,
  timezone,
  gexFeedMode,
  onSymbolChange,
  onKindChange,
  onRemove,
}: MarketFeedChartTileProps) {
  const [cloudPrefs, updateCloudPrefsState] = useState<Record<string, unknown>>(() => ({
    butterflyClouds: chart.kind === 'iv_walls' ? ['none', 'none', 'iv_walls'] : ['15m_gex', '15m_dex', 'iv_walls'],
  }));

  const mappedSpot = snapshot?.spots_by_symbol?.[chart.symbol]?.price
    || (snapshot?.active_symbol === chart.symbol ? snapshot?.spots?.NQ?.price : 0)
    || 0;
  const underlyingSpot = snapshot?.active_symbol === chart.symbol
    ? snapshot?.dealer_exposure?.spot_used || snapshot?.spots?.QQQ?.price || 0
    : 0;
  const active = useMemo(() => resolveActiveGexView(snapshot, gexFeedMode), [snapshot, gexFeedMode]);
  const delayed = useMemo(() => resolveActiveGexView(snapshot, 'delayed'), [snapshot]);
  const settled = useMemo(() => resolveActiveGexView(snapshot, 'static'), [snapshot]);

  const setCloudPrefs = (next: Record<string, unknown>) => updateCloudPrefsState((previous) => ({ ...previous, ...next }));

  const renderGexCloud = (onlyIv = false) => (
    <GexProfileChart
      rows={active.gexLevelsTop}
      surface={active.gexSurface}
      nqSpot={mappedSpot}
      callWallNq={active.callWallNq}
      putWallNq={active.putWallNq}
      gammaFlipNq={active.gammaFlipNq}
      chain={snapshot?.chain_sample || []}
      underlyingSpot={underlyingSpot}
      symbolLabel={chart.symbol}
      feedModeBadge={active.feedBadge}
      title={onlyIv ? 'IV Walls' : 'GEX / DEX Clouds'}
      delayedData={{
        rows: delayed.gexLevelsTop,
        surface: delayed.gexSurface,
        callWallNq: delayed.callWallNq,
        putWallNq: delayed.putWallNq,
        gammaFlipNq: delayed.gammaFlipNq,
      }}
      staticData={{
        rows: settled.gexLevelsTop,
        surface: settled.gexSurface,
        callWallNq: settled.callWallNq,
        putWallNq: settled.putWallNq,
        gammaFlipNq: settled.gammaFlipNq,
      }}
      cloudPrefs={cloudPrefs}
      onCloudPrefsChange={setCloudPrefs}
    />
  );

  const body = !snapshot ? (
    <div className="flex h-[420px] flex-col items-center justify-center gap-2 text-center text-[11px] text-slate-400">
      <RefreshCw className="h-4 w-4 animate-spin" />
      {error ? `No snapshot: ${error}` : `Loading ${chart.symbol}...`}
    </div>
  ) : chart.kind === 'gex_clouds' ? renderGexCloud()
    : chart.kind === 'iv_walls' ? renderGexCloud(true)
    : chart.kind === 'gex_heatmap' ? (
      <GexHeatmap3D
        surface={active.gexSurface}
        nqSpot={mappedSpot}
        callWallNq={active.callWallNq}
        putWallNq={active.putWallNq}
        gammaFlipNq={active.gammaFlipNq}
        symbolLabel={chart.symbol}
        marketSymbol={chart.symbol}
        priceTrail={snapshot.price_trail}
        netGex={active.netGex}
        netDex={active.netDex}
        vixSpot={snapshot.volatility.vix}
        feedModeBadge={active.feedBadge}
        feedReason={active.reasonSummary}
      />
    ) : chart.kind === 'options_chain' ? (
      <OptionsChainMatrix
        chain={snapshot.chain_sample || []}
        underlying={snapshot.dealer_exposure.underlying || chart.symbol}
        symbolLabel={chart.symbol}
        underlyingSpot={underlyingSpot}
        mappedSpot={mappedSpot}
        ratio={snapshot.basis.ratio || 1}
        basis={snapshot.basis.basis || 0}
      />
    ) : chart.kind === 'vix_correlation' ? (
      <VixCorrelationChart
        symbol={chart.symbol}
        liveAssetPrice={mappedSpot}
        liveVix={snapshot.volatility.vix || 0}
        liveAssetIvPct={snapshot.volatility.vxn_proxy || 0}
      />
    ) : (
      <CrossProxyBasisChart
        symbol={chart.symbol}
        proxyLabel={snapshot.market_labels?.etf || chart.symbol}
        liveRatio={snapshot.basis.ratio || 0}
        liveBasisPts={snapshot.basis.basis}
        timezone={timezone}
      />
    );

  return (
    <article className="min-w-0 overflow-hidden rounded-lg border border-[var(--dc-border)] bg-[#0b0f17]">
      <header className="flex flex-wrap items-center justify-between gap-1.5 border-b border-[var(--dc-border)] bg-[#111722] px-2 py-2">
        <div className="flex min-w-0 items-center gap-1">
          <select
            value={chart.symbol}
            onChange={(event) => onSymbolChange(event.target.value)}
            aria-label="Chart market"
            className="max-w-[100px] rounded border border-[var(--dc-border)] bg-[#0b0f17] px-1.5 py-1 text-[10px] font-semibold text-slate-100"
          >
            {MARKET_CATALOG.map((market) => <option key={market.id} value={market.id}>{market.id}</option>)}
          </select>
          <select
            value={chart.kind}
            onChange={(event) => onKindChange(event.target.value as ChartKind)}
            aria-label="Chart type"
            className="min-w-0 flex-1 rounded border border-[var(--dc-border)] bg-[#0b0f17] px-1.5 py-1 text-[10px] text-slate-100"
          >
            {CHART_KINDS.map((kind) => <option key={kind.id} value={kind.id}>{kind.label}</option>)}
          </select>
        </div>
        <button type="button" onClick={onRemove} title="Remove chart" aria-label={`Remove ${chart.symbol} chart`} className="rounded border border-rose-500/40 p-1 text-rose-300 hover:bg-rose-500/10">
          <Trash2 className="h-3 w-3" />
        </button>
      </header>
      <div className="h-[500px] overflow-auto p-1">
        {body}
      </div>
    </article>
  );
}
