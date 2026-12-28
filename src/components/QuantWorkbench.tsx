import { useEffect, useMemo, useState } from 'react';
import { Activity, BarChart3, BookmarkPlus, Briefcase, Calculator, Search, Trash2 } from 'lucide-react';
import {
  computeBsmGreeks,
  solveBsmIv,
  yearsToExpiry,
  type BacktestRunResult,
  type OptionRow,
  type PublicSnapshot,
} from '../lib/quantMath';
import { average, blackScholesPrice, correlation, linearRegression, returnsFromValues, sampleStdDev, valueAtRiskAndExpectedShortfall } from '../lib/quantAnalytics';
import { loadStoredBacktestRuns } from './BacktestingWorkspace';
import { QuantEquations } from './QuantEquations';

type QuantSection = 'options' | 'risk' | 'statistics' | 'strategy';
export interface QuantPreset {
  id: string;
  name: string;
  section: QuantSection;
  symbol: string;
  optionSymbol: string;
  quantity: number;
  priceShock: number;
  ivShock: number;
  seriesX: string;
  seriesY: string;
  runId: string;
}

const PRESETS_KEY = 'quantlab_saved_calculations_v1';

export function loadSavedQuantPresets(): QuantPreset[] {
  try {
    const value = JSON.parse(localStorage.getItem(PRESETS_KEY) || '[]') as QuantPreset[];
    return Array.isArray(value) ? value : [];
  } catch {
    return [];
  }
}

function parseSeries(value: string): number[] {
  return value
    .split(/[\s,;]+/)
    .filter((part) => part.trim().length > 0)
    .map(Number)
    .filter(Number.isFinite);
}

function money(value: number): string {
  if (!Number.isFinite(value)) return '—';
  return `${value < 0 ? '-' : ''}$${Math.abs(value).toLocaleString(undefined, { maximumFractionDigits: 2 })}`;
}

function Metric({ label, value, note }: { label: string; value: string; note?: string }) {
  return <div className="dc-subpanel min-w-0 rounded p-2.5"><div className="truncate text-[10px] text-slate-500">{label}</div><div className="mt-1 truncate font-mono text-sm font-semibold text-slate-100">{value}</div>{note && <div className="mt-1 text-[9px] leading-snug text-slate-500">{note}</div>}</div>;
}

export function QuantWorkbench({
  symbol,
  snapshot,
  cloudRuns = [],
}: {
  symbol: string;
  snapshot: PublicSnapshot | null;
  cloudRuns?: BacktestRunResult[];
}) {
  const [section, setSection] = useState<QuantSection>('options');
  const [optionSymbol, setOptionSymbol] = useState('');
  const [quantity, setQuantity] = useState(1);
  const [priceShock, setPriceShock] = useState(1);
  const [ivShock, setIvShock] = useState(1);
  const [seriesX, setSeriesX] = useState('100, 102, 101, 104, 103, 106');
  const [seriesY, setSeriesY] = useState('98, 100, 101, 101, 104, 105');
  const [presetName, setPresetName] = useState('My calculation');
  const [presets, setPresets] = useState<QuantPreset[]>(loadSavedQuantPresets);
  const [selectedPresetId, setSelectedPresetId] = useState('');
  const [runId, setRunId] = useState('');
  const [toolSearch, setToolSearch] = useState('');
  const [toast, setToast] = useState('');

  const currentSnapshot = snapshot?.active_symbol === symbol ? snapshot : null;
  const options = currentSnapshot?.chain_sample || [];
  const selectedOption = options.find((row) => row.option_symbol === optionSymbol) || options[0] || null;
  const localRuns = useMemo(() => loadStoredBacktestRuns(), []);
  const runs = useMemo(() => {
    const map = new Map<string, BacktestRunResult>();
    for (const run of [...localRuns, ...cloudRuns]) map.set(run.id, run);
    return [...map.values()].sort((a, b) => b.createdAt - a.createdAt);
  }, [cloudRuns, localRuns]);
  const run = runs.find((item) => item.id === runId) || runs[0] || null;

  const optionMetrics = useMemo(() => {
    if (!selectedOption || !currentSnapshot) return null;
    const spot = currentSnapshot.spots_by_symbol?.[symbol]?.price || currentSnapshot.dealer_exposure.spot_used || currentSnapshot.spots.NQ.price;
    if (!(spot > 0) || !(selectedOption.strike > 0)) return null;
    const tau = yearsToExpiry(selectedOption.expiration);
    const rate = currentSnapshot.rates.rf_3m || 0.04;
    const yieldRate = currentSnapshot.rates.qqq_div_yield || 0;
    const rowIv = selectedOption.iv > 3 ? selectedOption.iv / 100 : selectedOption.iv;
    const solvedIv = solveBsmIv(selectedOption.mid, spot, selectedOption.strike, tau, selectedOption.right === 'C', rate, yieldRate);
    const iv = rowIv > 0 ? rowIv : Number.isFinite(solvedIv) && solvedIv > 0 ? solvedIv : 0.25;
    const greeks = computeBsmGreeks(spot, selectedOption.strike, tau, iv, selectedOption.right === 'C', rate, yieldRate);
    const theo = blackScholesPrice(spot, selectedOption.strike, tau, iv, selectedOption.right === 'C', rate, yieldRate);
    const pair = options.find((row) => row.expiration === selectedOption.expiration && row.strike === selectedOption.strike && row.right !== selectedOption.right);
    const call = selectedOption.right === 'C' ? selectedOption : pair;
    const put = selectedOption.right === 'P' ? selectedOption : pair;
    const parityResidual = call && put
      ? call.mid - put.mid - (spot * Math.exp(-yieldRate * tau) - selectedOption.strike * Math.exp(-rate * tau))
      : null;
    const pairedIv = pair ? (pair.iv > 3 ? pair.iv / 100 : pair.iv) : 0;
    const skew = pair ? (selectedOption.right === 'P' ? iv - pairedIv : pairedIv - iv) * 100 : null;
    const scenario = (greeks.delta * priceShock + 0.5 * greeks.gamma * priceShock * priceShock + greeks.vega * ivShock + greeks.theta) * quantity * 100;
    return { spot, tau, iv, solvedIv, rate, greeks, theo, parityResidual, skew, expectedMove: spot * iv * Math.sqrt(tau), scenario };
  }, [currentSnapshot, ivShock, options, priceShock, quantity, selectedOption, symbol]);

  const stats = useMemo(() => {
    const xs = parseSeries(seriesX);
    const ys = parseSeries(seriesY);
    const count = Math.min(xs.length, ys.length);
    const pairedX = xs.slice(0, count);
    const pairedY = ys.slice(0, count);
    const last = pairedX[pairedX.length - 1];
    const mean = average(pairedX);
    const deviation = sampleStdDev(pairedX);
    const returns = returnsFromValues(pairedX);
    const rollingReturns = returns.slice(-20);
    const fit = linearRegression(pairedX, pairedY);
    return {
      count,
      mean,
      deviation,
      zScore: deviation && last !== undefined ? (last - mean) / deviation : 0,
      annualizedVol: sampleStdDev(returns) * Math.sqrt(252) * 100,
      rollingVol: sampleStdDev(rollingReturns) * Math.sqrt(252) * 100,
      cumulativeReturn: pairedX.length > 1 && pairedX[0] > 0 && last !== undefined ? ((last / pairedX[0]) - 1) * 100 : 0,
      corr: correlation(pairedX, pairedY),
      fit,
    };
  }, [seriesX, seriesY]);

  const hasLiveExposure = Boolean(
    currentSnapshot && (
      currentSnapshot.gex_levels_top.length > 0 ||
      (currentSnapshot.gex_surface?.length || 0) > 0
    ),
  );

  const tradeRisk = useMemo(() => run ? valueAtRiskAndExpectedShortfall(run.trades.map((trade) => trade.pnlDollars), 0.95) : null, [run]);

  const savePreset = () => {
    const preset: QuantPreset = {
      id: crypto.randomUUID(), name: presetName.trim() || 'Saved calculation', section, symbol,
      optionSymbol: selectedOption?.option_symbol || optionSymbol, quantity, priceShock, ivShock, seriesX, seriesY, runId,
    };
    const next = [preset, ...presets].slice(0, 40);
    setPresets(next);
    setSelectedPresetId(preset.id);
    try {
      localStorage.setItem(PRESETS_KEY, JSON.stringify(next));
      setToast(`Saved “${preset.name}”.`);
    } catch {
      setToast('Browser storage is unavailable. This preset could not be saved.');
    }
  };

  const loadPreset = (preset: QuantPreset) => {
    setSection(preset.section);
    setOptionSymbol(preset.optionSymbol);
    setQuantity(preset.quantity);
    setPriceShock(preset.priceShock);
    setIvShock(preset.ivShock);
    setSeriesX(preset.seriesX);
    setSeriesY(preset.seriesY);
    setRunId(preset.runId || '');
    setPresetName(preset.name);
    setToast(`Loaded “${preset.name}”.`);
  };

  const deletePreset = (id: string) => {
    const next = presets.filter((preset) => preset.id !== id);
    setPresets(next);
    setSelectedPresetId((current) => current === id ? '' : current);
    try {
      localStorage.setItem(PRESETS_KEY, JSON.stringify(next));
      setToast('Preset deleted.');
    } catch {
      setToast('Browser storage is unavailable. The preset could not be deleted.');
    }
  };

  const sections: Array<{ id: QuantSection; label: string; description: string; tools: string; Icon: typeof Calculator }> = [
    { id: 'options', label: 'Options & Volatility', description: 'Price contracts and inspect volatility sensitivities.', tools: 'Pricing · IV · Greeks · Expected move · Skew · Parity · Scenario P&L', Icon: Activity },
    { id: 'risk', label: 'Portfolio & Risk', description: 'Review exposure and historical loss tails.', tools: 'Net Greeks · GEX / DEX · VaR · Expected shortfall · Drawdown', Icon: Briefcase },
    { id: 'statistics', label: 'Statistics', description: 'Measure return behavior and relationships between series.', tools: 'Returns · Volatility · Z-score · Correlation · Regression', Icon: BarChart3 },
    { id: 'strategy', label: 'Strategy Metrics', description: 'Compare realized performance from saved backtests.', tools: 'Sharpe · Sortino · Profit factor · Expectancy · Costs', Icon: Calculator },
  ];
  const visibleSections = sections.filter((item) => `${item.label} ${item.description} ${item.tools}`.toLowerCase().includes(toolSearch.trim().toLowerCase()));
  const selectedPreset = presets.find((preset) => preset.id === selectedPresetId);
  useEffect(() => {
    if (visibleSections.length && !visibleSections.some((item) => item.id === section)) setSection(visibleSections[0].id);
  }, [section, visibleSections]);

  return (
    <div className="space-y-4">
      <QuantEquations />
      <section className="dc-panel p-4 space-y-4">
        <div className="flex flex-wrap items-start justify-between gap-3">
          <div>
            <h2 className="text-sm font-semibold text-slate-100">Quant Workbench</h2>
            <p className="mt-1 text-[11px] text-slate-500">Find a tool, choose its inputs, and reuse saved setups from one workspace.</p>
          </div>
          <div className="flex flex-wrap items-center gap-2">
            <input value={presetName} onChange={(event) => setPresetName(event.target.value)} className="w-36 rounded border border-[var(--dc-border)] bg-[#0d1118] px-2 py-1.5 text-xs text-slate-200" aria-label="Calculation preset name" />
            <button type="button" onClick={savePreset} className="inline-flex items-center gap-1 rounded bg-sky-600 px-2.5 py-1.5 text-xs font-semibold text-white hover:bg-sky-500"><BookmarkPlus className="h-3.5 w-3.5" /> Save setup</button>
          </div>
        </div>

        <div className="grid gap-2 lg:grid-cols-[minmax(220px,0.8fr)_minmax(0,1.4fr)]">
          <label className="flex items-center gap-2 rounded border border-[var(--dc-border)] bg-[#0d1118] px-2.5">
            <Search className="h-3.5 w-3.5 shrink-0 text-slate-500" />
            <input value={toolSearch} onChange={(event) => setToolSearch(event.target.value)} placeholder="Find a calculator or metric" aria-label="Find Quant tools" className="min-w-0 flex-1 bg-transparent py-2 text-xs text-slate-100 outline-none placeholder:text-slate-600" />
          </label>
          <div className="flex min-w-0 items-center gap-2 rounded border border-[var(--dc-border)] bg-[#0d1118] px-2.5 py-1.5">
            <span className="shrink-0 text-[10px] text-slate-500">Saved setups</span>
            <select value={selectedPresetId} onChange={(event) => { const preset = presets.find((item) => item.id === event.target.value); setSelectedPresetId(event.target.value); if (preset) loadPreset(preset); }} disabled={!presets.length} className="min-w-0 flex-1 bg-transparent text-xs text-slate-200 outline-none disabled:text-slate-600" aria-label="Load a saved Quant setup">
              <option value="">{presets.length ? 'Choose a setup…' : 'No saved setups yet'}</option>
              {presets.map((preset) => <option key={preset.id} value={preset.id}>{preset.name} · {sections.find((item) => item.id === preset.section)?.label}</option>)}
            </select>
            <button type="button" onClick={() => selectedPreset && deletePreset(selectedPreset.id)} disabled={!selectedPreset} aria-label="Delete selected setup" title="Delete selected setup" className="rounded p-1 text-slate-500 hover:text-rose-400 disabled:opacity-30"><Trash2 className="h-3.5 w-3.5" /></button>
          </div>
        </div>

        <div className="grid gap-2 sm:grid-cols-2 xl:grid-cols-4" aria-label="Quant calculator categories">
          {visibleSections.map((item) => {
            const Icon = item.Icon;
            return <button key={item.id} type="button" aria-pressed={section === item.id} onClick={() => setSection(item.id)} className={`rounded border p-3 text-left transition-colors ${section === item.id ? 'border-sky-500/60 bg-sky-500/10 ring-1 ring-sky-500/20' : 'border-[var(--dc-border)] dc-subpanel hover:border-slate-500'}`}>
              <span className="flex items-center gap-2 text-xs font-semibold text-slate-100"><Icon className={`h-4 w-4 ${section === item.id ? 'text-sky-300' : 'text-slate-500'}`} />{item.label}</span>
              <span className="mt-1.5 block text-[10px] leading-relaxed text-slate-500">{item.description}</span>
              <span className="mt-2 block text-[9px] leading-relaxed text-slate-400">{item.tools}</span>
            </button>;
          })}
        </div>
        {!visibleSections.length && <p className="rounded border border-dashed border-[var(--dc-border)] p-4 text-center text-xs text-slate-500">No Quant category matches “{toolSearch}”. Try Greeks, risk, volatility, statistics, or strategy.</p>}
        {toast && <div role="status" className="text-[10px] text-emerald-400">{toast}</div>}
        <div className="flex flex-wrap items-center gap-x-4 gap-y-1 border-t border-[var(--dc-border)] pt-2 text-[10px] text-slate-500">
          <span>{symbol} · {options.length} option contracts in current snapshot</span>
          <span>{runs.length} saved backtest{runs.length === 1 ? '' : 's'}</span>
          {run && <label className="ml-auto flex items-center gap-2">Active vault run
            <select value={run.id} onChange={(event) => setRunId(event.target.value)} className="max-w-[260px] rounded border border-[var(--dc-border)] bg-[#0d1118] px-2 py-1 text-[10px] text-slate-200">
              {runs.map((item) => <option key={item.id} value={item.id}>{item.name} · {item.symbol}</option>)}
            </select>
          </label>}
        </div>
      </section>

      {section === 'options' && (
        <section className="dc-panel p-4 space-y-4">
          <div className="flex flex-wrap items-center gap-3 text-xs">
            <label className="flex items-center gap-2 text-slate-400">Contract<select value={selectedOption?.option_symbol || ''} onChange={(event) => setOptionSymbol(event.target.value)} className="max-w-[360px] rounded border border-[var(--dc-border)] bg-[#0d1118] px-2 py-1.5 text-slate-100"><option value="">Select contract</option>{options.map((row) => <option key={row.option_symbol} value={row.option_symbol}>{row.option_symbol} · {row.right} {row.strike}</option>)}</select></label>
            <label className="flex items-center gap-2 text-slate-400">Contracts<input type="number" min={1} value={quantity} onChange={(event) => setQuantity(Math.max(1, Number(event.target.value) || 1))} className="w-20 rounded border border-[var(--dc-border)] bg-[#0d1118] px-2 py-1.5 text-slate-100" /></label>
          </div>
          {!selectedOption || !optionMetrics ? <p className="py-8 text-center text-xs text-slate-500">No option chain snapshot is available for {symbol} yet.</p> : <>
            <div className="grid grid-cols-2 gap-2 sm:grid-cols-4 lg:grid-cols-6">
              <Metric label="Underlying" value={`${optionMetrics.spot.toFixed(2)} ${symbol}`} />
              <Metric label="Market mid" value={money(selectedOption.mid)} />
              <Metric label="Model value" value={money(optionMetrics.theo)} note="Black–Scholes–Merton" />
              <Metric label="Implied volatility" value={`${(optionMetrics.iv * 100).toFixed(2)}%`} note={selectedOption.iv > 0 ? 'Chain IV' : 'Solved from market mid'} />
              <Metric label="Expected move" value={`±${optionMetrics.expectedMove.toFixed(2)}`} note="1σ to expiry" />
              <Metric label="Put / call skew" value={optionMetrics.skew === null ? '—' : `${optionMetrics.skew.toFixed(2)} IV pts`} />
            </div>
            <div className="grid grid-cols-2 gap-2 sm:grid-cols-3 lg:grid-cols-6">
              <Metric label="Delta" value={optionMetrics.greeks.delta.toFixed(4)} />
              <Metric label="Gamma" value={optionMetrics.greeks.gamma.toFixed(6)} />
              <Metric label="Vega / 1 vol pt" value={money(optionMetrics.greeks.vega)} />
              <Metric label="Theta / day" value={money(optionMetrics.greeks.theta)} />
              <Metric label="Vanna" value={optionMetrics.greeks.vanna.toFixed(5)} />
              <Metric label="Charm" value={optionMetrics.greeks.charm.toFixed(5)} />
            </div>
            <div className="grid gap-3 rounded border border-[var(--dc-border)] p-3 md:grid-cols-[1fr_1fr_1.2fr]">
              <label className="text-[10px] text-slate-500">Underlying move (points)<input type="number" value={priceShock} onChange={(event) => setPriceShock(Number(event.target.value) || 0)} className="mt-1 w-full rounded border border-[var(--dc-border)] bg-[#0d1118] px-2 py-1.5 text-xs text-slate-100" /></label>
              <label className="text-[10px] text-slate-500">IV move (vol points)<input type="number" value={ivShock} onChange={(event) => setIvShock(Number(event.target.value) || 0)} className="mt-1 w-full rounded border border-[var(--dc-border)] bg-[#0d1118] px-2 py-1.5 text-xs text-slate-100" /></label>
              <div className="flex items-end justify-between gap-2 text-xs"><span className="text-slate-400">Approx. scenario P&amp;L × {quantity} contract{quantity === 1 ? '' : 's'}</span><strong className={optionMetrics.scenario >= 0 ? 'font-mono text-emerald-400' : 'font-mono text-rose-400'}>{money(optionMetrics.scenario)}</strong></div>
            </div>
            <div className="text-[10px] text-slate-500">Put–call parity residual at matching strike/expiry: {optionMetrics.parityResidual === null ? 'no matching pair in current chain' : money(optionMetrics.parityResidual)}. Model outputs depend on European exercise, constant volatility/rates, and chain quality.</div>
          </>}
        </section>
      )}

      {section === 'risk' && (
        <section className="dc-panel p-4 space-y-4">
          <div><h3 className="text-xs font-semibold text-slate-200">Portfolio &amp; risk calculations</h3><p className="mt-1 text-[10px] text-slate-500">Live contract exposures use the selected option; tail metrics use the active vault run above.</p></div>
          <div className="grid grid-cols-2 gap-2 sm:grid-cols-3 lg:grid-cols-6">
            <Metric label="Net delta shares" value={optionMetrics ? (optionMetrics.greeks.delta * quantity * 100).toFixed(1) : '—'} note="Selected option × contract multiplier" />
            <Metric label="Net gamma" value={optionMetrics ? (optionMetrics.greeks.gamma * quantity * 100).toFixed(5) : '—'} />
            <Metric label="Net vega / pt" value={optionMetrics ? money(optionMetrics.greeks.vega * quantity * 100) : '—'} />
            <Metric label="95% VaR" value={tradeRisk ? money(tradeRisk.var) : '—'} note="Historical per-trade tail" />
            <Metric label="Expected shortfall" value={tradeRisk ? money(tradeRisk.expectedShortfall) : '—'} note="Average loss beyond VaR" />
            <Metric label="Max drawdown" value={run ? `${run.maxDrawdownPct.toFixed(2)}%` : '—'} note={run?.name} />
          </div>
          <div className="grid grid-cols-2 gap-2 sm:grid-cols-3 lg:grid-cols-4">
            <Metric label="Live net GEX" value={hasLiveExposure ? money(currentSnapshot!.dealer_exposure.net_gex) : '—'} note="Current dealer gamma exposure" />
            <Metric label="Live net DEX" value={hasLiveExposure ? money(currentSnapshot!.dealer_exposure.net_dex) : '—'} note="Current dealer delta exposure" />
            <Metric label="Vanna net" value={hasLiveExposure && currentSnapshot?.greeks_profile ? currentSnapshot.greeks_profile.vanna_net.toFixed(3) : '—'} />
            <Metric label="Charm net" value={hasLiveExposure && currentSnapshot?.greeks_profile ? currentSnapshot.greeks_profile.charm_net.toFixed(3) : '—'} />
          </div>
          <p className="text-[10px] leading-relaxed text-slate-500">The option sensitivity is approximate: ΔP ≈ Δ·ΔS + ½Γ·(ΔS)² + Vega·ΔIV + Theta·Δt. Contract multiplier is 100. Futures positions and strategy-level portfolio aggregation are not inferred from option-chain rows.</p>
        </section>
      )}

      {section === 'statistics' && (
        <section className="dc-panel p-4 space-y-4">
          <div><h3 className="text-xs font-semibold text-slate-200">Series statistics</h3><p className="mt-1 text-[10px] text-slate-500">Enter paired numeric series separated by commas. Regression estimates Y = intercept + slope × X.</p></div>
          <div className="grid gap-3 md:grid-cols-2"><label className="text-[10px] text-slate-500">Series X<textarea value={seriesX} onChange={(event) => setSeriesX(event.target.value)} className="mt-1 min-h-24 w-full rounded border border-[var(--dc-border)] bg-[#0d1118] p-2 font-mono text-xs text-slate-200" /></label><label className="text-[10px] text-slate-500">Series Y<textarea value={seriesY} onChange={(event) => setSeriesY(event.target.value)} className="mt-1 min-h-24 w-full rounded border border-[var(--dc-border)] bg-[#0d1118] p-2 font-mono text-xs text-slate-200" /></label></div>
          {stats.count < 2 && <p className="rounded border border-amber-500/30 bg-amber-500/5 p-2 text-[10px] text-amber-200">Enter at least two valid values in both series to calculate paired statistics.</p>}
          <div className="grid grid-cols-2 gap-2 sm:grid-cols-3 lg:grid-cols-6"><Metric label="Paired observations" value={`${stats.count}`} /><Metric label="Mean X" value={stats.count ? stats.mean.toFixed(4) : '—'} /><Metric label="Std dev X" value={stats.count > 1 ? stats.deviation.toFixed(4) : '—'} /><Metric label="Last X z-score" value={stats.count > 1 ? stats.zScore.toFixed(3) : '—'} /><Metric label="Annualized realized vol" value={stats.count > 1 ? `${stats.annualizedVol.toFixed(2)}%` : '—'} /><Metric label="Rolling 20-return vol" value={stats.count > 1 ? `${stats.rollingVol.toFixed(2)}%` : '—'} /></div>
          <div className="grid grid-cols-2 gap-2 sm:grid-cols-3"><Metric label="Series return" value={stats.count > 1 ? `${stats.cumulativeReturn.toFixed(2)}%` : '—'} /><Metric label="Correlation" value={stats.count > 1 ? stats.corr.toFixed(4) : '—'} /><Metric label="Observations" value={`${stats.count}`} /></div>
          <div className="grid grid-cols-2 gap-2 sm:grid-cols-3"><Metric label="OLS slope" value={stats.count > 1 ? stats.fit.slope.toFixed(5) : '—'} /><Metric label="OLS intercept" value={stats.count > 1 ? stats.fit.intercept.toFixed(5) : '—'} /><Metric label="R²" value={stats.count > 1 ? stats.fit.rSquared.toFixed(4) : '—'} /></div>
        </section>
      )}

      {section === 'strategy' && (
        <section className="dc-panel p-4 space-y-4">
          <div><h3 className="text-xs font-semibold text-slate-200">Strategy metrics</h3><p className="mt-1 text-[10px] text-slate-500">Metrics reuse the active vault run’s realized trades, costs, and equity curve.</p></div>
          {!run ? <p className="py-6 text-center text-xs text-slate-500">Save a manual or PineScript run in the Backtest Vault to see strategy metrics.</p> : <>
            <div className="grid grid-cols-2 gap-2 sm:grid-cols-3 lg:grid-cols-6"><Metric label="Net P&amp;L" value={money(run.netPnl)} /><Metric label="Return" value={`${run.returnPct.toFixed(2)}%`} /><Metric label="Sharpe" value={run.sharpeRatio.toFixed(3)} /><Metric label="Sortino" value={run.sortinoRatio.toFixed(3)} /><Metric label="Profit factor" value={Number.isFinite(run.profitFactor) ? run.profitFactor.toFixed(3) : '∞'} /><Metric label="Expectancy / trade" value={money(run.expectancyDollars)} /></div>
            <div className="grid grid-cols-2 gap-2 sm:grid-cols-4"><Metric label="Win rate" value={`${run.winRatePct.toFixed(1)}%`} /><Metric label="Average win" value={money(run.avgWin)} /><Metric label="Average loss" value={money(-run.avgLoss)} /><Metric label="Recorded commissions" value={money(run.trades.reduce((sum, trade) => sum + (trade.commissionPaid || 0), 0))} /></div>
          </>}
        </section>
      )}
      <div className="flex items-center gap-1.5 text-[10px] text-slate-500"><Calculator className="h-3.5 w-3.5" /> Presets are saved in this browser. Formula assumptions and input units are shown beside each calculation.</div>
    </div>
  );
}

