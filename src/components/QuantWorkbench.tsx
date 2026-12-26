import { useMemo, useState } from 'react';
import { BookmarkPlus, Calculator, Trash2 } from 'lucide-react';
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
  return value.split(/[\s,;]+/).map(Number).filter(Number.isFinite);
}

function money(value: number): string {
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
  const [runId, setRunId] = useState('');
  const [toast, setToast] = useState('');

  const options = snapshot?.chain_sample || [];
  const selectedOption = options.find((row) => row.option_symbol === optionSymbol) || options[0] || null;
  const localRuns = useMemo(() => loadStoredBacktestRuns(), []);
  const runs = useMemo(() => {
    const map = new Map<string, BacktestRunResult>();
    for (const run of [...localRuns, ...cloudRuns]) map.set(run.id, run);
    return [...map.values()].sort((a, b) => b.createdAt - a.createdAt);
  }, [cloudRuns, localRuns]);
  const run = runs.find((item) => item.id === runId) || runs[0] || null;

  const optionMetrics = useMemo(() => {
    if (!selectedOption || !snapshot) return null;
    const spot = snapshot.spots_by_symbol?.[symbol]?.price || snapshot.dealer_exposure.spot_used || snapshot.spots.NQ.price;
    const tau = yearsToExpiry(selectedOption.expiration);
    const rate = snapshot.rates.rf_3m || 0.04;
    const yieldRate = snapshot.rates.qqq_div_yield || 0;
    const rowIv = selectedOption.iv > 3 ? selectedOption.iv / 100 : selectedOption.iv;
    const solvedIv = solveBsmIv(selectedOption.mid, spot, selectedOption.strike, tau, selectedOption.right === 'C', rate, yieldRate);
    const iv = rowIv > 0 ? rowIv : solvedIv;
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
  }, [ivShock, options, priceShock, quantity, selectedOption, snapshot, symbol]);

  const stats = useMemo(() => {
    const xs = parseSeries(seriesX);
    const ys = parseSeries(seriesY);
    const returns = returnsFromValues(xs);
    const last = xs[xs.length - 1] || 0;
    const mean = average(xs);
    const deviation = sampleStdDev(xs);
    const rollingReturns = returns.slice(-20);
    const fit = linearRegression(xs, ys);
    return {
      count: Math.min(xs.length, ys.length),
      mean,
      deviation,
      zScore: deviation ? (last - mean) / deviation : 0,
      annualizedVol: sampleStdDev(returns) * Math.sqrt(252) * 100,
      rollingVol: sampleStdDev(rollingReturns) * Math.sqrt(252) * 100,
      cumulativeReturn: xs[0] > 0 ? ((last / xs[0]) - 1) * 100 : 0,
      corr: correlation(xs, ys),
      fit,
    };
  }, [seriesX, seriesY]);

  const tradeRisk = useMemo(() => run ? valueAtRiskAndExpectedShortfall(run.trades.map((trade) => trade.pnlDollars), 0.95) : null, [run]);

  const savePreset = () => {
    const preset: QuantPreset = {
      id: crypto.randomUUID(), name: presetName.trim() || 'Saved calculation', section, symbol,
      optionSymbol: selectedOption?.option_symbol || optionSymbol, quantity, priceShock, ivShock, seriesX, seriesY, runId,
    };
    const next = [preset, ...presets].slice(0, 40);
    setPresets(next);
    localStorage.setItem(PRESETS_KEY, JSON.stringify(next));
    setToast(`Saved “${preset.name}”.`);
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
    localStorage.setItem(PRESETS_KEY, JSON.stringify(next));
  };

  const sections: Array<{ id: QuantSection; label: string }> = [
    { id: 'options', label: 'Options & Volatility' },
    { id: 'risk', label: 'Portfolio & Risk' },
    { id: 'statistics', label: 'Statistics' },
    { id: 'strategy', label: 'Strategy Metrics' },
  ];

  return (
    <div className="space-y-4">
      <section className="dc-panel p-4 space-y-3">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div><h2 className="text-sm font-semibold text-slate-100">Quant Workbench</h2><p className="mt-1 text-[11px] text-slate-500">Reusable calculations using live chain data and saved backtest runs.</p></div>
          <div className="flex items-center gap-2"><input value={presetName} onChange={(event) => setPresetName(event.target.value)} className="w-36 rounded border border-[var(--dc-border)] bg-[#0d1118] px-2 py-1.5 text-xs text-slate-200" aria-label="Calculation preset name" /><button type="button" onClick={savePreset} className="inline-flex items-center gap-1 rounded bg-sky-600 px-2.5 py-1.5 text-xs font-semibold text-white"><BookmarkPlus className="h-3.5 w-3.5" /> Save preset</button></div>
        </div>
        <div className="flex flex-wrap gap-1.5">{sections.map((item) => <button key={item.id} type="button" onClick={() => setSection(item.id)} className={`rounded px-2.5 py-1.5 text-[11px] font-medium ${section === item.id ? 'bg-sky-600 text-white' : 'dc-subpanel text-slate-400 hover:text-slate-100'}`}>{item.label}</button>)}</div>
        {toast && <div className="text-[10px] text-emerald-400">{toast}</div>}
        {presets.length > 0 && <div className="flex flex-wrap items-center gap-1.5"><span className="mr-1 text-[10px] text-slate-500">Saved:</span>{presets.map((preset) => <span key={preset.id} className="inline-flex items-center gap-1 rounded border border-[var(--dc-border)] px-1.5 py-1"><button type="button" onClick={() => loadPreset(preset)} className="max-w-[160px] truncate text-[10px] text-sky-300">{preset.name}</button><button type="button" onClick={() => deletePreset(preset.id)} aria-label={`Delete ${preset.name}`} className="text-slate-500 hover:text-rose-400"><Trash2 className="h-3 w-3" /></button></span>)}</div>}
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
          <div className="flex flex-wrap items-center justify-between gap-2"><div><h3 className="text-xs font-semibold text-slate-200">Portfolio &amp; risk calculations</h3><p className="mt-1 text-[10px] text-slate-500">Live contract exposures use the selected option; tail metrics use the selected saved backtest’s trade P&amp;L.</p></div><select value={run?.id || ''} onChange={(event) => setRunId(event.target.value)} className="max-w-[340px] rounded border border-[var(--dc-border)] bg-[#0d1118] px-2 py-1.5 text-xs text-slate-100"><option value="">Select a vault run</option>{runs.map((item) => <option key={item.id} value={item.id}>{item.name} · {item.symbol}</option>)}</select></div>
          <div className="grid grid-cols-2 gap-2 sm:grid-cols-3 lg:grid-cols-6">
            <Metric label="Net delta shares" value={optionMetrics ? (optionMetrics.greeks.delta * quantity * 100).toFixed(1) : '—'} note="Selected option × contract multiplier" />
            <Metric label="Net gamma" value={optionMetrics ? (optionMetrics.greeks.gamma * quantity * 100).toFixed(5) : '—'} />
            <Metric label="Net vega / pt" value={optionMetrics ? money(optionMetrics.greeks.vega * quantity * 100) : '—'} />
            <Metric label="95% VaR" value={tradeRisk ? money(tradeRisk.var) : '—'} note="Historical per-trade tail" />
            <Metric label="Expected shortfall" value={tradeRisk ? money(tradeRisk.expectedShortfall) : '—'} note="Average loss beyond VaR" />
            <Metric label="Max drawdown" value={run ? `${run.maxDrawdownPct.toFixed(2)}%` : '—'} note={run?.name} />
          </div>
          <div className="grid grid-cols-2 gap-2 sm:grid-cols-3 lg:grid-cols-4">
            <Metric label="Live net GEX" value={snapshot ? money(snapshot.dealer_exposure.net_gex) : '—'} note="Current dealer gamma exposure" />
            <Metric label="Live net DEX" value={snapshot ? money(snapshot.dealer_exposure.net_dex) : '—'} note="Current dealer delta exposure" />
            <Metric label="Vanna net" value={snapshot?.greeks_profile ? snapshot.greeks_profile.vanna_net.toFixed(3) : '—'} />
            <Metric label="Charm net" value={snapshot?.greeks_profile ? snapshot.greeks_profile.charm_net.toFixed(3) : '—'} />
          </div>
          <p className="text-[10px] leading-relaxed text-slate-500">The option sensitivity is approximate: ΔP ≈ Δ·ΔS + ½Γ·(ΔS)² + Vega·ΔIV + Theta·Δt. Contract multiplier is 100. Futures positions and strategy-level portfolio aggregation are not inferred from option-chain rows.</p>
        </section>
      )}

      {section === 'statistics' && (
        <section className="dc-panel p-4 space-y-4">
          <div><h3 className="text-xs font-semibold text-slate-200">Series statistics</h3><p className="mt-1 text-[10px] text-slate-500">Enter paired numeric series separated by commas. Regression estimates Y = intercept + slope × X.</p></div>
          <div className="grid gap-3 md:grid-cols-2"><label className="text-[10px] text-slate-500">Series X<textarea value={seriesX} onChange={(event) => setSeriesX(event.target.value)} className="mt-1 min-h-24 w-full rounded border border-[var(--dc-border)] bg-[#0d1118] p-2 font-mono text-xs text-slate-200" /></label><label className="text-[10px] text-slate-500">Series Y<textarea value={seriesY} onChange={(event) => setSeriesY(event.target.value)} className="mt-1 min-h-24 w-full rounded border border-[var(--dc-border)] bg-[#0d1118] p-2 font-mono text-xs text-slate-200" /></label></div>
          <div className="grid grid-cols-2 gap-2 sm:grid-cols-3 lg:grid-cols-6"><Metric label="Paired observations" value={`${stats.count}`} /><Metric label="Mean X" value={stats.mean.toFixed(4)} /><Metric label="Std dev X" value={stats.deviation.toFixed(4)} /><Metric label="Last X z-score" value={stats.zScore.toFixed(3)} /><Metric label="Annualized realized vol" value={`${stats.annualizedVol.toFixed(2)}%`} /><Metric label="Rolling 20-return vol" value={`${stats.rollingVol.toFixed(2)}%`} /></div>
          <div className="grid grid-cols-2 gap-2 sm:grid-cols-3"><Metric label="Series return" value={`${stats.cumulativeReturn.toFixed(2)}%`} /><Metric label="Correlation" value={stats.corr.toFixed(4)} /><Metric label="Observations" value={`${stats.count}`} /></div>
          <div className="grid grid-cols-2 gap-2 sm:grid-cols-3"><Metric label="OLS slope" value={stats.fit.slope.toFixed(5)} /><Metric label="OLS intercept" value={stats.fit.intercept.toFixed(5)} /><Metric label="R²" value={stats.fit.rSquared.toFixed(4)} /></div>
        </section>
      )}

      {section === 'strategy' && (
        <section className="dc-panel p-4 space-y-4">
          <div className="flex flex-wrap items-center justify-between gap-2"><div><h3 className="text-xs font-semibold text-slate-200">Strategy metrics</h3><p className="mt-1 text-[10px] text-slate-500">Metrics reuse the backtest’s realized trades, costs, and equity curve.</p></div><select value={run?.id || ''} onChange={(event) => setRunId(event.target.value)} className="max-w-[340px] rounded border border-[var(--dc-border)] bg-[#0d1118] px-2 py-1.5 text-xs text-slate-100"><option value="">Select a vault run</option>{runs.map((item) => <option key={item.id} value={item.id}>{item.name} · {item.symbol}</option>)}</select></div>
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
