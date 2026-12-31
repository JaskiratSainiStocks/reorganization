import { useMemo, useState } from 'react';
import { Activity, ShieldAlert } from 'lucide-react';
import type { BacktestRunResult } from '../lib/quantMath';
import { average, quantile, valueAtRiskAndExpectedShortfall } from '../lib/quantAnalytics';
import { loadStoredBacktestRuns } from './BacktestingWorkspace';

function money(value: number): string {
  return `${value < 0 ? '-' : ''}$${Math.abs(value).toLocaleString(undefined, { maximumFractionDigits: 0 })}`;
}

function summarizeTrades(trades: BacktestRunResult['trades']) {
  const pnls = trades.map((trade) => trade.pnlDollars);
  let lossStreak = 0;
  let maxLossStreak = 0;
  for (const trade of trades) {
    lossStreak = trade.pnlDollars < 0 ? lossStreak + 1 : 0;
    maxLossStreak = Math.max(maxLossStreak, lossStreak);
  }
  const losses = pnls.filter((pnl) => pnl < 0);
  const wins = pnls.filter((pnl) => pnl > 0);
  const tail = valueAtRiskAndExpectedShortfall(pnls, 0.95);
  const worstTrade = pnls.reduce((worst, pnl) => Math.min(worst, pnl), Infinity);
  const bestTrade = pnls.reduce((best, pnl) => Math.max(best, pnl), -Infinity);
  return {
    pnls,
    tail,
    worstTrade: pnls.length ? worstTrade : 0,
    bestTrade: pnls.length ? bestTrade : 0,
    avgLoss: average(losses),
    avgWin: average(wins),
    maxLossStreak,
    p5Trade: quantile(pnls, 0.05),
  };
}

export function RiskEngineWorkspace({ cloudRuns = [] }: { cloudRuns?: BacktestRunResult[] }) {
  const [localRuns] = useState<BacktestRunResult[]>(() => loadStoredBacktestRuns());
  const runs = useMemo(() => {
    const all = new Map<string, BacktestRunResult>();
    for (const run of [...localRuns, ...cloudRuns]) all.set(run.id, run);
    return [...all.values()].sort((a, b) => b.createdAt - a.createdAt);
  }, [cloudRuns, localRuns]);
  const [runId, setRunId] = useState(() => loadStoredBacktestRuns()[0]?.id || '');
  const run = runs.find((item) => item.id === runId) || runs[0];
  const risk = useMemo(() => run ? summarizeTrades(run.trades) : null, [run]);

  if (!run || !risk || run.trades.length === 0) {
    return (
      <section className="dc-panel p-8 text-center space-y-3">
        <ShieldAlert className="mx-auto h-8 w-8 text-amber-400" />
        <h2 className="text-sm font-semibold text-slate-100">Risk Engine Needs a Vault Run</h2>
        <p className="mx-auto max-w-lg text-xs leading-relaxed text-slate-400">Save a manual or PineScript backtest to the Backtest Vault, then select it here for trade-level and whole-run risk analysis.</p>
      </section>
    );
  }

  const recentTrades = run.trades.slice(-20);
  const recentPnls = recentTrades.map((trade) => trade.pnlDollars);
  const recentTail = valueAtRiskAndExpectedShortfall(recentPnls, 0.95);
  const worstDrawdown = run.equityCurve.reduce((worst, point) => Math.max(worst, point.drawdownPct), run.maxDrawdownPct);
  const lastTrade = run.trades[run.trades.length - 1];
  const recentAverage = average(recentPnls);
  const maxBar = Math.max(1, risk.pnls.reduce((maximum, pnl) => Math.max(maximum, Math.abs(pnl)), 0));
  const chartTrades = run.trades.slice(-80);

  return (
    <div className="space-y-4">
      <section className="dc-panel p-4 space-y-3">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div>
            <h2 className="text-sm font-semibold text-slate-100">Backtest Risk Engine</h2>
            <p className="mt-1 text-[11px] text-slate-400">Trade-level tails, recent behavior, and full-run drawdown from a selected saved backtest.</p>
          </div>
          <label className="flex items-center gap-2 text-[11px] text-slate-400">
            Vault run
            <select value={run.id} onChange={(event) => setRunId(event.target.value)} className="max-w-[320px] rounded border border-[var(--dc-border)] bg-surface-1 px-2 py-1.5 text-xs text-slate-100">
              {runs.map((item) => <option key={item.id} value={item.id}>{item.name} · {item.symbol} · {item.totalTrades} trades</option>)}
            </select>
          </label>
        </div>
        <div className="text-[10px] font-mono text-slate-500">{run.symbol} · {run.timeframe} · {run.startDate} → {run.endDate} · {run.totalTrades} completed trades</div>
      </section>

      <section className="grid grid-cols-2 gap-2 sm:grid-cols-3 xl:grid-cols-6">
        {[
          { name: '95% trade VaR', value: money(risk.tail.var), hint: 'Historical loss threshold' },
          { name: '95% expected shortfall', value: money(risk.tail.expectedShortfall), hint: 'Average tail loss' },
          { name: 'Worst trade', value: money(risk.worstTrade), hint: 'Largest observed loss' },
          { name: '5th percentile trade', value: money(risk.p5Trade), hint: 'Lower-tail trade P&L' },
          { name: 'Max drawdown', value: `${worstDrawdown.toFixed(2)}%`, hint: 'Peak-to-trough equity' },
          { name: 'Loss streak', value: `${risk.maxLossStreak}`, hint: 'Longest consecutive losses' },
        ].map((item) => (
          <div key={item.name} className="dc-panel min-w-0 p-3">
            <div className="truncate text-[10px] text-slate-500">{item.name}</div>
            <div className="mt-1 truncate font-mono text-base font-semibold text-slate-100">{item.value}</div>
            <div className="mt-1 text-[9px] text-slate-500">{item.hint}</div>
          </div>
        ))}
      </section>

      <div className="grid gap-4 xl:grid-cols-[1.35fr_0.65fr]">
        <section className="dc-panel p-4 space-y-2">
          <div className="flex items-center gap-2 text-xs font-semibold text-slate-200"><Activity className="h-4 w-4 text-sky-400" /> Trade P&amp;L exposure (latest 80)</div>
          <svg viewBox="0 0 820 190" className="h-48 w-full" role="img" aria-label="Latest trade profit and loss bars">
            <line x1="10" y1="95" x2="810" y2="95" stroke="#66718C" strokeDasharray="4 4" />
            {chartTrades.map((trade, index) => {
              const slot = 800 / Math.max(chartTrades.length, 1);
              const height = Math.max(1, Math.abs(trade.pnlDollars) / maxBar * 78);
              return <rect key={trade.id} x={10 + index * slot} y={trade.pnlDollars >= 0 ? 95 - height : 95} width={Math.max(2, slot - 2)} height={height} rx="1" fill={trade.pnlDollars >= 0 ? '#2FE6B8' : '#FF5478'} opacity="0.82" />;
            })}
          </svg>
          <p className="text-[10px] text-slate-500">Green bars are winning trades; red bars are losing trades. Historical sample, not a forecast.</p>
        </section>
        <section className="dc-panel p-4 space-y-3">
          <h3 className="text-xs font-semibold text-slate-200">Recent vs full-run risk</h3>
          <div className="grid grid-cols-2 gap-2 text-[11px]">
            <div className="dc-subpanel rounded p-2.5"><div className="text-slate-500">Last 20 avg P&amp;L</div><div className={recentAverage >= 0 ? 'mt-1 font-mono font-semibold text-emerald-400' : 'mt-1 font-mono font-semibold text-rose-400'}>{money(recentAverage)}</div></div>
            <div className="dc-subpanel rounded p-2.5"><div className="text-slate-500">Full-run expectancy</div><div className={run.expectancyDollars >= 0 ? 'mt-1 font-mono font-semibold text-emerald-400' : 'mt-1 font-mono font-semibold text-rose-400'}>{money(run.expectancyDollars)}</div></div>
            <div className="dc-subpanel rounded p-2.5"><div className="text-slate-500">Last 20 tail loss</div><div className="mt-1 font-mono font-semibold text-rose-400">{money(recentTail.expectedShortfall)}</div></div>
            <div className="dc-subpanel rounded p-2.5"><div className="text-slate-500">Full-run win / loss</div><div className="mt-1 font-mono font-semibold text-slate-100">{run.avgWin.toFixed(0)} / {run.avgLoss.toFixed(0)}</div></div>
            <div className="dc-subpanel rounded p-2.5"><div className="text-slate-500">Worst trade</div><div className="mt-1 font-mono font-semibold text-rose-400">{money(risk.worstTrade)}</div></div>
            <div className="dc-subpanel rounded p-2.5"><div className="text-slate-500">Latest outcome</div><div className={lastTrade.pnlDollars >= 0 ? 'mt-1 font-mono font-semibold text-emerald-400' : 'mt-1 font-mono font-semibold text-rose-400'}>{money(lastTrade.pnlDollars)}</div></div>
          </div>
          <p className="text-[10px] leading-relaxed text-slate-500">VaR and expected shortfall use the historical trade P&amp;L distribution. They do not estimate gaps, liquidity, or future regime changes.</p>
        </section>
      </div>

      <section className="dc-panel overflow-x-auto">
        <div className="border-b border-[var(--dc-border)] px-4 py-3 text-xs font-semibold text-slate-200">Per-trade risk details</div>
        <table className="w-full min-w-[720px] text-left text-[11px]">
          <thead className="text-slate-500"><tr><th className="px-3 py-2">#</th><th className="px-3 py-2">Entry time</th><th className="px-3 py-2">Side</th><th className="px-3 py-2">Net P&amp;L</th><th className="px-3 py-2">MAE pts</th><th className="px-3 py-2">MFE pts</th><th className="px-3 py-2">MFE / MAE</th><th className="px-3 py-2">Reason</th></tr></thead>
          <tbody>{run.trades.slice().reverse().slice(0, 100).map((trade, index) => {
            const mae = Math.abs(trade.maePoints || 0);
            const mfe = Math.max(0, trade.mfePoints || 0);
            return <tr key={trade.id} className="border-t border-[var(--dc-border)]/70 text-slate-300"><td className="px-3 py-2 font-mono">{run.trades.length - index}</td><td className="px-3 py-2 font-mono">{new Date(trade.entryTime).toLocaleString()}</td><td className="px-3 py-2">{trade.side}</td><td className={`px-3 py-2 font-mono ${trade.pnlDollars >= 0 ? 'text-emerald-400' : 'text-rose-400'}`}>{money(trade.pnlDollars)}</td><td className="px-3 py-2 font-mono">{mae ? mae.toFixed(2) : '—'}</td><td className="px-3 py-2 font-mono">{mfe ? mfe.toFixed(2) : '—'}</td><td className="px-3 py-2 font-mono">{mae ? (mfe / mae).toFixed(2) : '—'}</td><td className="px-3 py-2">{trade.reason}</td></tr>;
          })}</tbody>
        </table>
      </section>
    </div>
  );
}
