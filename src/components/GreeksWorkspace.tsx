import { useMemo, useState } from 'react';
import { Activity, RefreshCw } from 'lucide-react';
import {
  resolveActiveGexView,
  type ChartTimezone,
  type GexExpiryFilter,
  type GexFeedMode,
  type HistoricalGexLookup,
  type PublicSnapshot,
} from '../lib/quantMath';
import { formatZoneStamp } from './chart/chartTimeAndSession';
import { CrossProxyBasisChart } from './CrossProxyBasisChart';
import { GexHeatmap3D } from './GexHeatmap3D';
import { GexProfileChart } from './GexProfileChart';
import { HistoricalGexPanel } from './HistoricalGexPanel';
import { OptionsChainMatrix } from './OptionsChainMatrix';
import { VixCorrelationChart } from './VixCorrelationChart';

export interface GreeksWorkspaceProps {
  symbol: string;
  snapshot: PublicSnapshot | null;
  timezone: ChartTimezone;
  gexFeedMode: GexFeedMode;
  onGexFeedModeChange: (mode: GexFeedMode) => void;
  gexExpiry: GexExpiryFilter;
  onGexExpiryChange: (exp: GexExpiryFilter) => void;
  onRefresh?: () => void;
  refreshing?: boolean;
  cloudPrefs?: Record<string, unknown>;
  onCloudPrefsChange?: (prefs: Record<string, unknown>) => void;
}

function fmtCompactMoney(val: number | null | undefined): string {
  if (val === null || val === undefined || !Number.isFinite(val)) return '—';
  const abs = Math.abs(val);
  const sign = val < 0 ? '-' : '+';
  if (abs >= 1_000_000_000) return `${sign}$${(abs / 1_000_000_000).toFixed(2)}B`;
  if (abs >= 1_000_000) return `${sign}$${(abs / 1_000_000).toFixed(2)}M`;
  if (abs >= 1_000) return `${sign}$${(abs / 1_000).toFixed(1)}K`;
  return `${sign}$${abs.toFixed(0)}`;
}

function fmtPrice(val: number | null | undefined): string {
  if (val === null || val === undefined || !Number.isFinite(val) || val === 0) return '—';
  const digits = Math.abs(val) < 10 ? 3 : 2;
  return val.toLocaleString(undefined, { minimumFractionDigits: digits, maximumFractionDigits: digits });
}

export function GreeksWorkspace({
  symbol,
  snapshot,
  timezone,
  gexFeedMode,
  onGexFeedModeChange,
  gexExpiry,
  onGexExpiryChange,
  onRefresh,
  refreshing = false,
  cloudPrefs,
  onCloudPrefsChange,
}: GreeksWorkspaceProps) {
  const [historicalGexReplay, setHistoricalGexReplay] = useState<HistoricalGexLookup | null>(null);
  const [show3dHeatmap, setShow3dHeatmap] = useState<boolean>(true);
  const [showGreekProfile, setShowGreekProfile] = useState<boolean>(true);
  const [showHistGex, setShowHistGex] = useState<boolean>(false);
  const [showBasisTracker, setShowBasisTracker] = useState<boolean>(true);
  const [showVixCorr, setShowVixCorr] = useState<boolean>(false);
  const [showChain, setShowChain] = useState<boolean>(false);

  const hasStrikeReplay = Boolean(historicalGexReplay && historicalGexReplay.gex_levels_top.length > 0);
  const correlatedGex = useMemo(() => resolveActiveGexView(snapshot, gexFeedMode), [snapshot, gexFeedMode]);
  const delayedView = useMemo(() => resolveActiveGexView(snapshot, 'delayed'), [snapshot]);
  const staticView = useMemo(() => resolveActiveGexView(snapshot, 'static'), [snapshot]);

  const mappedSpot =
    snapshot?.spots_by_symbol?.[symbol]?.price ||
    (snapshot?.active_symbol === symbol ? snapshot?.spots?.NQ?.price : 0) ||
    0;
  const underlyingSpot =
    snapshot?.active_symbol === symbol
      ? snapshot?.dealer_exposure?.spot_used || snapshot?.spots?.QQQ?.price || 0
      : 0;
  const activeMappedSpot = hasStrikeReplay && historicalGexReplay!.spot > 0 ? historicalGexReplay!.spot : mappedSpot;
  const activeCallWall = hasStrikeReplay ? historicalGexReplay!.call_wall_nq : correlatedGex.callWallNq;
  const activePutWall = hasStrikeReplay ? historicalGexReplay!.put_wall_nq : correlatedGex.putWallNq;
  const activeFlip = hasStrikeReplay ? historicalGexReplay!.gamma_flip_nq : correlatedGex.gammaFlipNq;
  const activeNetGex = hasStrikeReplay ? historicalGexReplay!.net_gex : correlatedGex.netGex;
  const activeNetDex = hasStrikeReplay ? historicalGexReplay!.net_dex : correlatedGex.netDex;
  const activeGexRows = hasStrikeReplay ? historicalGexReplay!.gex_levels_top : correlatedGex.gexLevelsTop;
  const activeGexSurface =
    hasStrikeReplay && historicalGexReplay!.gex_surface.length > 0
      ? historicalGexReplay!.gex_surface
      : correlatedGex.gexSurface;
  const activeFeedBadge = hasStrikeReplay ? 'HISTORICAL REPLAY' : correlatedGex.feedBadge;

  const gp = snapshot?.greeks_profile;
  const hasMarketExposure = activeGexRows.length > 0 || activeGexSurface.length > 0;
  const feedIssues = Object.entries(snapshot?.feed_health || {}).filter(([key, feed]) => feed.status !== 'ok' || (key.includes('cboe') && feed.records === 0));
  const hasCboeChain = Object.entries(snapshot?.feed_health || {}).some(([key, feed]) => key.includes('cboe') && feed.status === 'ok' && feed.records > 0);
  const isCustomFeedOrReplay = hasStrikeReplay || gexFeedMode === 'static';

  // Correlate higher-order Greek KPIs and expiry buckets directly with activeGexRows / activeGexSurface
  const derivedGreeks = useMemo(() => {
    const hasPerStrike = activeGexRows.some(
      (r) => typeof r.vanna === 'number' || typeof r.charm === 'number' || typeof r.speed === 'number',
    );
    const vannaNet = hasPerStrike
      ? activeGexRows.reduce((s, r) => s + (r.vanna ?? 0), 0)
      : isCustomFeedOrReplay
        ? null
        : (gp?.vanna_net ?? null);
    const charmNet = hasPerStrike
      ? activeGexRows.reduce((s, r) => s + (r.charm ?? 0), 0)
      : isCustomFeedOrReplay
        ? null
        : (gp?.charm_net ?? null);
    const speedNet = activeGexRows.some((r) => typeof r.speed === 'number')
      ? activeGexRows.reduce((s, r) => s + (r.speed ?? 0), 0)
      : isCustomFeedOrReplay
        ? null
        : (gp?.speed_net ?? null);

    let zeroDteGex: number | null = gp?.zero_dte_gex ?? null;
    let weeklyGex: number | null = gp?.weekly_gex ?? null;
    let monthlyGex: number | null = gp?.monthly_gex ?? null;
    if (activeGexSurface.length > 0) {
      zeroDteGex = 0;
      weeklyGex = 0;
      monthlyGex = 0;
      for (const pt of activeGexSurface) {
        if (pt.dte_days <= 1) {
          zeroDteGex = (zeroDteGex ?? 0) + pt.net_gex;
        } else if (pt.dte_days <= 8) {
          weeklyGex = (weeklyGex ?? 0) + pt.net_gex;
        } else {
          monthlyGex = (monthlyGex ?? 0) + pt.net_gex;
        }
      }
    } else if (isCustomFeedOrReplay) {
      zeroDteGex = null;
      weeklyGex = null;
      monthlyGex = null;
    }

    return { vannaNet, charmNet, speedNet, zeroDteGex, weeklyGex, monthlyGex };
  }, [activeGexRows, activeGexSurface, isCustomFeedOrReplay, gp]);

  const pressure = hasMarketExposure && typeof gp?.dealer_hedging_pressure === 'number' ? gp.dealer_hedging_pressure : null;
  const pressureClamped = pressure === null ? 0 : Math.max(-100, Math.min(100, pressure));
  const pressurePct = ((pressureClamped + 100) / 200) * 100;


  return (
    <div className="space-y-4">
      {hasCboeChain && !hasStrikeReplay && (
        <div className="inline-flex items-center gap-1.5 rounded border border-amber-400/30 bg-amber-400/10 px-2 py-1 text-[10px] font-semibold uppercase tracking-wide text-amber-300">
          Cboe options · Delayed 15m
        </div>
      )}
      {historicalGexReplay && (
        <div className="border border-purple-500/40 bg-purple-500/10 rounded px-4 py-2 text-xs flex flex-wrap items-center justify-between gap-3">
          <span className="font-mono text-purple-300">
            HISTORICAL REPLAY ·{' '}
            {formatZoneStamp(Date.parse(historicalGexReplay.resolved_iso) || historicalGexReplay.requested_ts, timezone)} ·{' '}
            {historicalGexReplay.source_label}
          </span>
          <button
            type="button"
            onClick={() => setHistoricalGexReplay(null)}
            className="px-2.5 py-1 rounded bg-purple-600 hover:bg-purple-500 text-white text-[11px] font-medium"
          >
            Back to Live Greeks
          </button>
        </div>
      )}

      {(!hasMarketExposure || feedIssues.length > 0) && (
        <section className="rounded border border-amber-500/30 bg-amber-500/5 px-3 py-2.5 text-[11px] text-slate-300">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <span>{!snapshot ? 'Waiting for a market snapshot.' : !hasMarketExposure ? 'Options and GEX data have not loaded. Missing values are shown as —.' : 'Some market data sources are unavailable.'}</span>
            {feedIssues.length > 0 && <span className="text-slate-500">{feedIssues.map(([key, feed]) => `${key}: ${feed.detail}`).join(' · ')}</span>}
          </div>
        </section>
      )}

      {/* Top Greeks KPI Strip + Dealer Hedging Pressure Gauge (#33, #34) */}
      <section className="dc-panel p-4 space-y-3">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div className="flex items-center gap-2">
            <Activity className="w-4 h-4 text-sky-400" />
            <div>
              <h2 className="text-sm font-semibold text-slate-100">
                Institutional Greeks &amp; Dealer Exposure Surface ({symbol})
              </h2>
              <p className="text-[11px] text-slate-400">
                Second-order dealer sensitivities (Vanna, Charm, Speed), live exposure &amp; cross-proxy basis.
              </p>
            </div>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            {onRefresh && (
              <button type="button" onClick={onRefresh} disabled={refreshing} className="inline-flex items-center gap-1.5 rounded border border-[var(--dc-border)] px-2.5 py-1.5 text-[11px] text-slate-200 hover:border-violet-400 disabled:opacity-50">
                <RefreshCw className={`h-3.5 w-3.5 ${refreshing ? 'animate-spin' : ''}`} />
                {refreshing ? 'Refreshing…' : 'Refresh data'}
              </button>
            )}
            {!hasStrikeReplay && (
              <div className="flex items-center gap-0.5 p-0.5 dc-subpanel border border-[var(--dc-border)] rounded">
                {(
                  [
                    { id: 'static', label: 'Static OI' },
                    { id: 'delayed', label: '15m · 1s' },
                    { id: 'both', label: 'Both' },
                  ] as const
                ).map((opt) => (
                  <button
                    key={opt.id}
                    type="button"
                    onClick={() => onGexFeedModeChange(opt.id)}
                    className={`px-2 py-1 text-[11px] font-mono rounded transition-colors ${
                      gexFeedMode === opt.id
                        ? 'bg-sky-600 text-white font-semibold'
                        : 'text-slate-400 hover:text-slate-200'
                    }`}
                  >
                    {opt.label}
                  </button>
                ))}
              </div>
            )}
            {!hasStrikeReplay && (
              <div className="flex items-center gap-0.5 p-0.5 dc-subpanel border border-[var(--dc-border)] rounded">
                {(
                  [
                    { id: 'all', label: 'All Exp' },
                    { id: '0dte', label: '0DTE' },
                    { id: 'weekly', label: 'Weekly' },
                  ] as const
                ).map((exp) => (
                  <button
                    key={exp.id}
                    type="button"
                    onClick={() => onGexExpiryChange(exp.id)}
                    className={`px-2 py-1 text-[11px] font-mono rounded transition-colors ${
                      gexExpiry === exp.id
                        ? 'bg-amber-500/20 text-amber-300 font-semibold'
                        : 'text-slate-400 hover:text-slate-200'
                    }`}
                  >
                    {exp.label}
                  </button>
                ))}
              </div>
            )}
          </div>
        </div>

        {/* Second-Order Greeks Ribbon */}
        <div className="grid grid-cols-2 sm:grid-cols-4 lg:grid-cols-8 border border-[var(--dc-border)] rounded overflow-hidden divide-y sm:divide-y-0 sm:divide-x divide-[var(--dc-border)] bg-[#0b0e14]">
          {[
            { label: 'Net Gamma (GEX)', val: fmtCompactMoney(hasMarketExposure ? activeNetGex : null), tone: (activeNetGex ?? 0) >= 0 ? 'text-emerald-400' : 'text-rose-400' },
            { label: 'Net Delta (DEX)', val: fmtCompactMoney(hasMarketExposure ? activeNetDex : null), tone: (activeNetDex ?? 0) >= 0 ? 'text-sky-400' : 'text-amber-400' },
            { label: 'Net Vanna', val: fmtCompactMoney(hasMarketExposure ? derivedGreeks.vannaNet : null), tone: (derivedGreeks.vannaNet ?? 0) >= 0 ? 'text-cyan-300' : 'text-rose-300' },
            { label: 'Net Charm / Day', val: fmtCompactMoney(hasMarketExposure ? derivedGreeks.charmNet : null), tone: (derivedGreeks.charmNet ?? 0) >= 0 ? 'text-violet-300' : 'text-orange-300' },
            { label: 'Net Speed', val: fmtCompactMoney(hasMarketExposure ? derivedGreeks.speedNet : null), tone: (derivedGreeks.speedNet ?? 0) >= 0 ? 'text-teal-300' : 'text-pink-300' },
            { label: '0DTE GEX', val: fmtCompactMoney(hasMarketExposure ? derivedGreeks.zeroDteGex : null), tone: (derivedGreeks.zeroDteGex ?? 0) >= 0 ? 'text-emerald-300' : 'text-rose-300' },
            { label: 'Weekly GEX', val: fmtCompactMoney(hasMarketExposure ? derivedGreeks.weeklyGex : null), tone: (derivedGreeks.weeklyGex ?? 0) >= 0 ? 'text-sky-300' : 'text-rose-300' },
            { label: 'Monthly GEX', val: fmtCompactMoney(hasMarketExposure ? derivedGreeks.monthlyGex : null), tone: (derivedGreeks.monthlyGex ?? 0) >= 0 ? 'text-indigo-300' : 'text-rose-300' },
          ].map((k) => (
            <div key={k.label} className="px-3 py-2.5 min-w-0">
              <div className="text-[10px] uppercase tracking-wider text-slate-500 truncate">{k.label}</div>
              <div className={`text-xs font-mono font-semibold tabular-nums mt-0.5 truncate ${k.tone}`}>{k.val}</div>
            </div>
          ))}
        </div>

        {/* Dealer Hedging Pressure Gauge (#33) & View Selector */}
        <div className="grid grid-cols-1 lg:grid-cols-12 gap-3 items-center pt-1">
          <div className="lg:col-span-5 p-3 rounded border border-[var(--dc-border)] bg-[#0b0e14] space-y-1.5">
            <div className="flex items-center justify-between text-[11px] font-mono">
              <span className="text-slate-400">Dealer Hedging Pressure Gauge</span>
              <span
                className={`font-semibold ${
                  pressureClamped >= 15
                    ? 'text-emerald-400'
                    : pressureClamped <= -15
                      ? 'text-rose-400'
                      : 'text-amber-300'
                }`}
              >
                {pressure === null ? '— · Waiting for Greek feed' : `${pressureClamped >= 0 ? '+' : ''}${pressureClamped.toFixed(1)} · ${gp?.dealer_hedging_regime || 'Balanced Regime'}`}
              </span>
            </div>
            <div className="relative h-2.5 rounded bg-[#141a25] overflow-hidden border border-[#1e2736]">
              <div
                className="absolute inset-y-0 left-0 bg-gradient-to-r from-rose-500 via-amber-400 to-emerald-500 opacity-30 w-full"
              />
              <div
                className="absolute top-0 bottom-0 w-1.5 bg-white shadow"
                style={{ left: `calc(${pressurePct.toFixed(1)}% - 3px)`, opacity: pressure === null ? 0.35 : 1 }}
              />
            </div>
            <div className="flex justify-between text-[10px] font-mono text-slate-500">
              <span>-100 Short-Gamma Chase</span>
              <span>0 Neutral</span>
              <span>+100 Mean-Reverting Pin</span>
            </div>
          </div>

          <div className="lg:col-span-7 flex flex-wrap items-center justify-between gap-2">
            <div className="flex flex-wrap items-center gap-1.5">
              {[
                { label: '3D GEX Heatmap', active: show3dHeatmap, toggle: () => setShow3dHeatmap((v) => !v) },
                { label: 'GEX · DEX Clouds', active: showGreekProfile, toggle: () => setShowGreekProfile((v) => !v) },
                { label: 'Cross-Proxy Basis', active: showBasisTracker, toggle: () => setShowBasisTracker((v) => !v) },
                { label: 'Historical GEX', active: showHistGex, toggle: () => setShowHistGex((v) => !v) },
                { label: 'VIX Corr', active: showVixCorr, toggle: () => setShowVixCorr((v) => !v) },
                { label: 'Options Chain', active: showChain, toggle: () => setShowChain((v) => !v) },
              ].map((m) => (
                <button
                  key={m.label}
                  type="button"
                  onClick={m.toggle}
                  className={`px-2.5 py-1 rounded border text-[11px] font-mono transition-colors ${
                    m.active
                      ? 'border-sky-500/60 bg-sky-500/15 text-sky-300'
                      : 'border-[var(--dc-border)] bg-[#0b0e14] text-slate-400 hover:text-slate-200'
                  }`}
                >
                  {m.label}
                </button>
              ))}
            </div>
          </div>
        </div>
      </section>

      {/* #41 Cross-Proxy Basis Tracker */}
      {showBasisTracker && (
        <CrossProxyBasisChart
          symbol={symbol}
          proxyLabel={snapshot?.dealer_exposure?.underlying || 'Proxy'}
          liveRatio={snapshot?.basis?.ratio}
          liveBasisPts={snapshot?.basis?.basis}
          liveSeries={gp?.cross_basis_series || []}
          timezone={timezone}
        />
      )}

      {show3dHeatmap && (
        <GexHeatmap3D
          surface={activeGexSurface}
          nqSpot={activeMappedSpot}
          callWallNq={activeCallWall}
          putWallNq={activePutWall}
          gammaFlipNq={activeFlip}
          symbolLabel={hasStrikeReplay ? `${symbol} (REPLAY)` : symbol}
          marketSymbol={symbol}
          priceTrail={hasStrikeReplay ? undefined : snapshot?.price_trail}
          netGex={activeNetGex}
          netDex={activeNetDex}
          vixSpot={snapshot?.volatility?.vix ?? null}
          feedModeBadge={activeFeedBadge}
          feedReason={hasStrikeReplay ? historicalGexReplay?.source_label : correlatedGex.reasonSummary}
        />
      )}

      {showGreekProfile && (
        <GexProfileChart
          rows={activeGexRows}
          surface={activeGexSurface}
          nqSpot={activeMappedSpot}
          callWallNq={activeCallWall}
          putWallNq={activePutWall}
          gammaFlipNq={activeFlip}
          chain={hasStrikeReplay ? [] : snapshot?.chain_sample || []}
          underlyingSpot={hasStrikeReplay ? activeMappedSpot : underlyingSpot}
          symbolLabel={hasStrikeReplay ? `${symbol} (REPLAY)` : symbol}
          feedModeBadge={activeFeedBadge}
          delayedData={
            hasStrikeReplay
              ? undefined
              : {
                  rows: delayedView.gexLevelsTop,
                  surface: delayedView.gexSurface,
                  callWallNq: delayedView.callWallNq,
                  putWallNq: delayedView.putWallNq,
                  gammaFlipNq: delayedView.gammaFlipNq,
                }
          }
          staticData={
            hasStrikeReplay
              ? undefined
              : {
                  rows: staticView.gexLevelsTop,
                  surface: staticView.gexSurface,
                  callWallNq: staticView.callWallNq,
                  putWallNq: staticView.putWallNq,
                  gammaFlipNq: staticView.gammaFlipNq,
                }
          }
          cloudPrefs={cloudPrefs}
          onCloudPrefsChange={onCloudPrefsChange}
        />
      )}

      {showHistGex && (
        <HistoricalGexPanel
          symbol={symbol}
          activeReplay={historicalGexReplay}
          onSelectReplay={setHistoricalGexReplay}
          timezone={timezone}
        />
      )}

      {showVixCorr && (
        <VixCorrelationChart
          symbol={symbol}
          liveAssetPrice={mappedSpot}
          liveVix={snapshot?.volatility.vix || 0}
          liveAssetIvPct={snapshot?.volatility.vxn_proxy || 0}
        />
      )}

      {showChain && (
        <OptionsChainMatrix
          chain={snapshot?.chain_sample || []}
          underlying={snapshot?.dealer_exposure.underlying || 'QQQ'}
          symbolLabel={symbol}
          underlyingSpot={underlyingSpot}
          mappedSpot={mappedSpot}
          ratio={snapshot?.basis.ratio || 1}
          basis={snapshot?.basis.basis || 0}
        />
      )}
    </div>
  );
}


