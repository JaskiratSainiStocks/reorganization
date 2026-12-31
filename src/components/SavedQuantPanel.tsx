import { useMemo, useState } from 'react';
import { computeBsmGreeks, solveBsmIv, yearsToExpiry, type PublicSnapshot } from '../lib/quantMath';
import { average, correlation, sampleStdDev, valueAtRiskAndExpectedShortfall } from '../lib/quantAnalytics';
import { loadStoredBacktestRuns } from './BacktestingWorkspace';
import { loadSavedQuantPresets, type QuantPreset } from './QuantWorkbench';

function parse(value: string): number[] {
  return value.split(/[\s,;]+/).map(Number).filter(Number.isFinite);
}

export function SavedQuantPanel({ symbol, snapshot, paneId }: { symbol: string; snapshot?: PublicSnapshot | null; paneId: string }) {
  const [presets] = useState<QuantPreset[]>(loadSavedQuantPresets);
  const [selectedId, setSelectedId] = useState(() => localStorage.getItem(`quantlab_pane_preset_${paneId}`) || '');
  const preset = presets.find((item) => item.id === selectedId) || presets[0];
  const runs = useMemo(() => loadStoredBacktestRuns(), []);
  const selectedRun = preset?.runId ? runs.find((run) => run.id === preset.runId) : runs[0];
  const row = snapshot?.chain_sample.find((option) => option.option_symbol === preset?.optionSymbol)
    || snapshot?.chain_sample[0];
  const metrics = useMemo(() => {
    if (!row || !snapshot) return null;
    const spot = snapshot.spots_by_symbol?.[symbol]?.price || snapshot.dealer_exposure.spot_used || snapshot.spots.NQ.price;
    const tau = yearsToExpiry(row.expiration);
    const ivRaw = row.iv > 3 ? row.iv / 100 : row.iv;
    const iv = ivRaw || solveBsmIv(row.mid, spot, row.strike, tau, row.right === 'C', snapshot.rates.rf_3m, snapshot.rates.qqq_div_yield);
    return { spot, iv, greeks: computeBsmGreeks(spot, row.strike, tau, iv, row.right === 'C', snapshot.rates.rf_3m, snapshot.rates.qqq_div_yield) };
  }, [row, snapshot, symbol]);
  const seriesX = preset ? parse(preset.seriesX) : [];
  const seriesY = preset ? parse(preset.seriesY) : [];
  const pnlRisk = selectedRun ? valueAtRiskAndExpectedShortfall(selectedRun.trades.map((trade) => trade.pnlDollars)) : null;

  if (!presets.length || !preset) {
    return <div className="p-4 text-xs text-slate-500">Save a calculation in Quant, then select it here.</div>;
  }

  const selectPreset = (id: string) => {
    setSelectedId(id);
    localStorage.setItem(`quantlab_pane_preset_${paneId}`, id);
  };

  return (
    <div className="flex min-h-[180px] flex-col gap-3 p-3">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <span className="text-[10px] font-semibold uppercase tracking-wide text-slate-400">Saved Quant Calculation</span>
        <select value={preset.id} onChange={(event) => selectPreset(event.target.value)} className="max-w-[180px] rounded border border-[var(--dc-border)] bg-surface-0 px-1.5 py-1 text-[10px] text-slate-200">
          {presets.map((item) => <option key={item.id} value={item.id}>{item.name}</option>)}
        </select>
      </div>
      <div className="text-[10px] text-slate-500">{preset.section.replace('_', ' ')} · saved for {preset.symbol} · current pane {symbol}</div>
      {preset.section === 'options' && metrics ? (
        <div className="grid grid-cols-2 gap-2 text-[10px]">
          <div><span className="text-slate-500">Contract</span><div className="truncate font-mono text-slate-200">{row?.option_symbol || '—'}</div></div>
          <div><span className="text-slate-500">Spot / IV</span><div className="font-mono text-slate-200">{metrics.spot.toFixed(2)} / {(metrics.iv * 100).toFixed(2)}%</div></div>
          <div><span className="text-slate-500">Delta × qty</span><div className="font-mono text-sky-300">{(metrics.greeks.delta * preset.quantity * 100).toFixed(2)}</div></div>
          <div><span className="text-slate-500">Gamma × qty</span><div className="font-mono text-sky-300">{(metrics.greeks.gamma * preset.quantity * 100).toFixed(5)}</div></div>
          <div><span className="text-slate-500">Vega / point</span><div className="font-mono text-sky-300">${(metrics.greeks.vega * preset.quantity * 100).toFixed(2)}</div></div>
          <div><span className="text-slate-500">Theta / day</span><div className="font-mono text-amber-300">${(metrics.greeks.theta * preset.quantity * 100).toFixed(2)}</div></div>
        </div>
      ) : preset.section === 'statistics' ? (
        <div className="grid grid-cols-2 gap-2 text-[10px]">
          <div><span className="text-slate-500">Mean X</span><div className="font-mono text-slate-200">{average(seriesX).toFixed(3)}</div></div>
          <div><span className="text-slate-500">Std dev X</span><div className="font-mono text-slate-200">{sampleStdDev(seriesX).toFixed(3)}</div></div>
          <div><span className="text-slate-500">Correlation</span><div className="font-mono text-sky-300">{correlation(seriesX, seriesY).toFixed(3)}</div></div>
          <div><span className="text-slate-500">Pairs</span><div className="font-mono text-slate-200">{Math.min(seriesX.length, seriesY.length)}</div></div>
        </div>
      ) : selectedRun ? (
        <div className="grid grid-cols-2 gap-2 text-[10px]">
          <div><span className="text-slate-500">Vault run</span><div className="truncate text-slate-200">{selectedRun.name}</div></div>
          <div><span className="text-slate-500">Net P&amp;L</span><div className="font-mono text-slate-200">${selectedRun.netPnl.toFixed(0)}</div></div>
          <div><span className="text-slate-500">Sharpe / PF</span><div className="font-mono text-sky-300">{selectedRun.sharpeRatio.toFixed(2)} / {selectedRun.profitFactor.toFixed(2)}</div></div>
          <div><span className="text-slate-500">95% tail loss</span><div className="font-mono text-rose-300">${pnlRisk?.expectedShortfall.toFixed(0) || '0'}</div></div>
        </div>
      ) : <div className="text-xs text-slate-500">Saved setup. Open Quant for the full calculation view.</div>}
      <div className="mt-auto border-t border-[var(--dc-border)] pt-2 text-[9px] text-slate-500">Reuses saved inputs with the latest available chain and local vault data.</div>
    </div>
  );
}
