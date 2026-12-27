import { useMemo, useState } from 'react';
import { Calculator, Search } from 'lucide-react';
import { computeBsmGreeks } from '../lib/quantMath';
import { average, correlation, linearRegression, quantile, sampleStdDev } from '../lib/quantAnalytics';

type Field = {
  key: string;
  label: string;
  definition: string;
  unit: string;
  value: string;
  kind?: 'number' | 'series' | 'choice';
  choices?: Array<{ value: string; label: string }>;
  step?: string;
};

type EquationResult = { label: string; value: number; unit: string };
type Equation = {
  id: string;
  name: string;
  category: string;
  formula: string;
  description: string;
  fields: Field[];
  calculate: (values: Record<string, string>) => EquationResult[];
};

const field = (key: string, label: string, definition: string, unit: string, value: string, kind: Field['kind'] = 'number', step = 'any'): Field => ({ key, label, definition, unit, value, kind, step });
const n = (values: Record<string, string>, key: string, label: string) => {
  if (!values[key]?.trim()) throw new Error(`${label} needs a value.`);
  const value = Number(values[key]);
  if (!Number.isFinite(value)) throw new Error(`${label} needs a valid number.`);
  return value;
};
const positive = (values: Record<string, string>, key: string, label: string) => {
  const value = n(values, key, label);
  if (value <= 0) throw new Error(`${label} must be greater than zero.`);
  return value;
};
const series = (values: Record<string, string>, key: string, label: string) => {
  const parts = values[key].split(/[\s,;]+/).filter((item) => item.trim());
  if (!parts.length) throw new Error(`${label} needs at least one valid value.`);
  const result = parts.map(Number);
  if (result.some((value) => !Number.isFinite(value))) throw new Error(`${label} contains a value that is not a number.`);
  return result;
};
const result = (label: string, value: number, unit = ''): EquationResult => ({ label, value, unit });
function normalCdf(x: number): number {
  const sign = x < 0 ? -1 : 1;
  const z = Math.abs(x) / Math.SQRT2;
  const t = 1 / (1 + 0.3275911 * z);
  const erf = 1 - (((((1.061405429 * t - 1.453152027) * t) + 1.421413741) * t - 0.284496736) * t + 0.254829592) * t * Math.exp(-z * z);
  return 0.5 * (1 + sign * erf);
}

const EQUATIONS: Equation[] = [
  {
    id: 'bsm-price', name: 'Black–Scholes option price', category: 'Options', formula: 'C = S e⁻qᵀ N(d₁) − K e⁻ʳᵀ N(d₂)  |  P = K e⁻ʳᵀ N(−d₂) − S e⁻qᵀ N(−d₁)',
    description: 'Model value for a European call or put. Rates and volatility are decimals; time is years.',
    fields: [field('side','Contract side','Call or put option.','', 'C','choice'),field('spot','S · Underlying price','Current price of the underlying asset.','price','100'),field('strike','K · Strike price','Option exercise price.','price','100'),field('years','T · Time to expiry','Years remaining until expiry.','years','0.25'),field('rate','r · Risk-free rate','Annualized continuously compounded rate.','decimal','0.04'),field('iv','σ · Implied volatility','Annualized volatility as a decimal (25% = 0.25).','decimal','0.25'),field('dividend','q · Dividend yield','Annualized continuous dividend yield as a decimal.','decimal','0')],
    calculate: (v) => { const S=positive(v,'spot','Underlying price'),K=positive(v,'strike','Strike price'),T=positive(v,'years','Time to expiry'),r=n(v,'rate','Risk-free rate'),sigma=positive(v,'iv','Implied volatility'),q=n(v,'dividend','Dividend yield'),root=Math.sqrt(T),d1=(Math.log(S/K)+(r-q+sigma*sigma/2)*T)/(sigma*root),d2=d1-sigma*root; const call=S*Math.exp(-q*T)*normalCdf(d1)-K*Math.exp(-r*T)*normalCdf(d2); const put=K*Math.exp(-r*T)*normalCdf(-d2)-S*Math.exp(-q*T)*normalCdf(-d1); return [result(v.side==='P'?'Put model price':'Call model price',v.side==='P'?put:call,'per share'),result('d₁',d1),result('d₂',d2)]; },
  },
  {
    id: 'bsm-greeks', name: 'Black–Scholes Greeks', category: 'Options', formula: 'Δ, Γ, Vega, Θ, Vanna and Charm from the Black–Scholes model',
    description: 'Estimate option sensitivities for a European call or put. Vega is per 1 volatility point; theta is per calendar day.',
    fields: [field('side','Contract side','Call or put option.','', 'C','choice'),field('spot','S · Underlying price','Current price of the underlying asset.','price','100'),field('strike','K · Strike price','Option exercise price.','price','100'),field('years','T · Time to expiry','Years remaining until expiry.','years','0.25'),field('rate','r · Risk-free rate','Annualized rate as a decimal.','decimal','0.04'),field('iv','σ · Implied volatility','Annualized volatility as a decimal.','decimal','0.25'),field('dividend','q · Dividend yield','Annualized yield as a decimal.','decimal','0')],
    calculate: (v) => { const g=computeBsmGreeks(positive(v,'spot','Underlying price'),positive(v,'strike','Strike price'),positive(v,'years','Time to expiry'),positive(v,'iv','Implied volatility'),v.side!=='P',n(v,'rate','Risk-free rate'),n(v,'dividend','Dividend yield')); return [result('Delta',g.delta),result('Gamma',g.gamma),result('Vega',g.vega,'per 1 vol pt'),result('Theta',g.theta,'per day'),result('Vanna',g.vanna),result('Charm',g.charm),result('Speed',g.speed)]; },
  },
  {
    id: 'expected-move', name: 'Expected move', category: 'Options & Volatility', formula: 'Move = S × σ × √T', description: 'One standard deviation expected price move from annualized implied volatility.',
    fields: [field('spot','S · Underlying price','Current underlying price.','price','100'),field('iv','σ · Implied volatility','Annualized volatility as a decimal.','decimal','0.25'),field('years','T · Time horizon','Time to expiry or horizon in years.','years','0.25')],
    calculate: (v) => { const move=positive(v,'spot','Underlying price')*positive(v,'iv','Implied volatility')*Math.sqrt(positive(v,'years','Time horizon')); return [result('Expected move (±)',move,'price points'),result('Lower estimate',n(v,'spot','Underlying price')-move,'price'),result('Upper estimate',n(v,'spot','Underlying price')+move,'price')]; },
  },
  {
    id: 'parity', name: 'Put–call parity residual', category: 'Options', formula: 'Residual = C − P − (S e⁻qᵀ − K e⁻ʳᵀ)', description: 'A residual near zero is consistent with European put–call parity, subject to quotes, dividends, rates and carry.',
    fields: [field('call','C · Call price','Call option market price.','price','5'),field('put','P · Put price','Matching put market price.','price','4'),field('spot','S · Underlying price','Underlying price.','price','100'),field('strike','K · Strike price','Shared strike price.','price','100'),field('years','T · Time to expiry','Years remaining.','years','0.25'),field('rate','r · Risk-free rate','Annualized rate as a decimal.','decimal','0.04'),field('dividend','q · Dividend yield','Annualized yield as a decimal.','decimal','0')],
    calculate: (v) => { const T=positive(v,'years','Time to expiry'),S=n(v,'spot','Underlying price'),K=n(v,'strike','Strike price'),r=n(v,'rate','Risk-free rate'),q=n(v,'dividend','Dividend yield'); return [result('Parity residual',n(v,'call','Call price')-n(v,'put','Put price')-(S*Math.exp(-q*T)-K*Math.exp(-r*T)),'price')]; },
  },
  {
    id: 'simple-return', name: 'Simple return', category: 'Returns', formula: 'R = (P₁ / P₀ − 1) × 100%', description: 'Percentage price return between a start and end value.',
    fields: [field('start','P₀ · Starting price','Price at the beginning of the period.','price','100'),field('end','P₁ · Ending price','Price at the end of the period.','price','105')],
    calculate: (v) => [result('Simple return',(n(v,'end','Ending price')/positive(v,'start','Starting price')-1)*100,'%')],
  },
  {
    id: 'log-return', name: 'Log return', category: 'Returns', formula: 'r = ln(P₁ / P₀) × 100%', description: 'Continuously compounded return between two positive prices.',
    fields: [field('start','P₀ · Starting price','Price at the beginning of the period.','price','100'),field('end','P₁ · Ending price','Price at the end of the period.','price','105')],
    calculate: (v) => [result('Log return',Math.log(positive(v,'end','Ending price')/positive(v,'start','Starting price'))*100,'%')],
  },
  {
    id: 'annual-vol', name: 'Annualized volatility', category: 'Risk', formula: 'σannual = stdev(R) × √N', description: 'Annualizes sample standard deviation of periodic decimal returns (for example, 0.01 means 1%).',
    fields: [field('returns','R · Period returns','Comma separated decimal returns.','decimal series','0.01, -0.005, 0.012, -0.004, 0.008','series'),field('periods','N · Periods per year','252 for daily, 52 for weekly, or 12 for monthly data.','periods','252')],
    calculate: (v) => { const r=series(v,'returns','Returns'); if(r.length<2) throw new Error('Volatility needs at least two return observations.'); return [result('Annualized volatility',sampleStdDev(r)*Math.sqrt(positive(v,'periods','Periods per year'))*100,'%')]; },
  },
  {
    id: 'sharpe', name: 'Sharpe ratio', category: 'Risk', formula: 'Sharpe = (mean(R) − Rf / N) / stdev(R) × √N', description: 'Annualized excess return per unit of total return volatility. Returns and rate are decimals.',
    fields: [field('returns','R · Period returns','Comma separated decimal returns.','decimal series','0.01, -0.005, 0.012, -0.004, 0.008','series'),field('riskFree','Rf · Annual risk-free rate','Annual rate as a decimal.','decimal','0.04'),field('periods','N · Periods per year','252 daily, 52 weekly, or 12 monthly periods.','periods','252')],
    calculate: (v) => { const r=series(v,'returns','Returns'),N=positive(v,'periods','Periods per year'),sd=sampleStdDev(r); if(r.length<2||sd===0) throw new Error('Sharpe needs at least two returns with non-zero volatility.'); return [result('Annualized Sharpe',(average(r)-n(v,'riskFree','Risk-free rate')/N)/sd*Math.sqrt(N))]; },
  },
  {
    id: 'sortino', name: 'Sortino ratio', category: 'Risk', formula: 'Sortino = (mean(R) − Rf / N) / downside deviation × √N', description: 'Like Sharpe, but measures downside volatility against the per-period risk-free target.',
    fields: [field('returns','R · Period returns','Comma separated decimal returns.','decimal series','0.01, -0.005, 0.012, -0.004, 0.008','series'),field('riskFree','Rf · Annual risk-free rate','Annual rate as a decimal.','decimal','0.04'),field('periods','N · Periods per year','252 daily, 52 weekly, or 12 monthly periods.','periods','252')],
    calculate: (v) => { const r=series(v,'returns','Returns'),N=positive(v,'periods','Periods per year'),target=n(v,'riskFree','Risk-free rate')/N,down=r.map((x)=>Math.min(0,x-target)),dd=Math.sqrt(down.reduce((s,x)=>s+x*x,0)/r.length); if(r.length<2||dd===0) throw new Error('Sortino needs at least two returns and some downside variation.'); return [result('Annualized Sortino',(average(r)-target)/dd*Math.sqrt(N))]; },
  },
  {
    id: 'zscore', name: 'Z-score', category: 'Statistics', formula: 'z = (x − μ) / σ', description: 'Distance of the latest observation from the mean, measured in sample standard deviations.',
    fields: [field('series','X · Observations','Comma separated numeric observations.','series','98, 100, 101, 103, 105, 104','series'),field('current','x · Current observation','Value to compare with the series.','value','106')],
    calculate: (v) => { const xs=series(v,'series','Observations'),sd=sampleStdDev(xs); if(xs.length<2||sd===0) throw new Error('Z-score needs at least two observations with non-zero variation.'); return [result('Mean',average(xs)),result('Sample standard deviation',sd),result('Z-score',(n(v,'current','Current observation')-average(xs))/sd,'σ')]; },
  },
  {
    id: 'correlation', name: 'Pearson correlation', category: 'Statistics', formula: 'ρₓᵧ = Cov(X,Y) / (σₓ σᵧ)', description: 'Linear association between paired series, from −1 (inverse) to +1 (positive).',
    fields: [field('x','X · First series','Comma separated paired observations.','series','1, 2, 3, 4, 5','series'),field('y','Y · Second series','Comma separated paired observations.','series','2, 1, 4, 3, 6','series')],
    calculate: (v) => { const x=series(v,'x','First series'),y=series(v,'y','Second series'); if(x.length!==y.length||x.length<2) throw new Error('Enter the same number of at least two values in both series.'); return [result('Correlation',correlation(x,y),'−1 to +1')]; },
  },
  {
    id: 'regression', name: 'Linear regression', category: 'Statistics', formula: 'Y = α + βX + ε', description: 'Ordinary least squares fit of Y against X; reports slope, intercept and R².',
    fields: [field('x','X · Independent series','Comma separated paired observations.','series','1, 2, 3, 4, 5','series'),field('y','Y · Dependent series','Comma separated paired observations.','series','2, 3, 4, 4, 6','series')],
    calculate: (v) => { const x=series(v,'x','Independent series'),y=series(v,'y','Dependent series'); if(x.length!==y.length||x.length<2) throw new Error('Enter the same number of at least two values in both series.'); const fit=linearRegression(x,y); return [result('Slope β',fit.slope),result('Intercept α',fit.intercept),result('R²',fit.rSquared)]; },
  },
  {
    id: 'var-es', name: 'Historical VaR and expected shortfall', category: 'Risk', formula: 'VaRα = quantile(losses, α)  |  ESα = mean(losses ≥ VaRα)', description: 'Historical loss threshold and average tail loss from a list of trade P&L values.',
    fields: [field('pnl','Trade P&L','Comma separated dollar P&L values (wins positive, losses negative).','dollars series','120, -80, 45, -150, 65, -40','series'),field('confidence','α · Confidence level','Tail confidence as a decimal, for example 0.95.','decimal','0.95')],
    calculate: (v) => { const pnl=series(v,'pnl','Trade P&L'),alpha=n(v,'confidence','Confidence level'); if(alpha<=0||alpha>=1) throw new Error('Confidence level must be between 0 and 1.'); const losses=pnl.map((p)=>-p),varLoss=Math.max(0,quantile(losses,alpha)),tail=losses.filter((loss)=>loss>=varLoss); return [result(`${(alpha*100).toFixed(1)}% VaR`,varLoss,'dollars'),result('Expected shortfall',Math.max(0,average(tail)),'dollars')]; },
  },
  {
    id: 'profit-factor', name: 'Profit factor', category: 'Strategy', formula: 'PF = gross profits / |gross losses|', description: 'Ratio of total positive trade P&L to absolute total negative trade P&L.',
    fields: [field('pnl','Trade P&L','Comma separated dollar P&L values.','dollars series','120, -80, 45, -150, 65, -40','series')],
    calculate: (v) => { const p=series(v,'pnl','Trade P&L'),wins=p.filter((x)=>x>0).reduce((a,b)=>a+b,0),losses=Math.abs(p.filter((x)=>x<0).reduce((a,b)=>a+b,0)); if(wins===0&&losses===0) throw new Error('Enter at least one winning or losing trade.'); return [result('Gross profit',wins,'dollars'),result('Gross loss',losses,'dollars'),result('Profit factor',losses===0?Number.POSITIVE_INFINITY:wins/losses,'×')]; },
  },
  {
    id: 'expectancy', name: 'Trade expectancy', category: 'Strategy', formula: 'E = p(win) × avg win − p(loss) × avg loss − costs', description: 'Expected net dollar result per trade using win probability, average outcomes and trading costs.',
    fields: [field('winRate','p · Win probability','Win rate as a decimal from 0 to 1.','decimal','0.55'),field('avgWin','W · Average winning trade','Average gross dollars won.','dollars','180'),field('avgLoss','L · Average losing trade','Average absolute dollars lost.','dollars','120'),field('costs','c · Average trade costs','Commissions and other costs per trade.','dollars','4')],
    calculate: (v) => { const p=n(v,'winRate','Win probability'); if(p<0||p>1) throw new Error('Win probability must be between 0 and 1.'); return [result('Net expectancy',(p*n(v,'avgWin','Average win')-(1-p)*Math.abs(n(v,'avgLoss','Average loss')))-n(v,'costs','Trade costs'),'dollars per trade')]; },
  },
  {
    id: 'kelly', name: 'Kelly fraction', category: 'Strategy', formula: 'f* = p − (1 − p) / b', description: 'Theoretical bankroll fraction for repeated bets; estimates can be aggressive and sensitive to inputs.',
    fields: [field('winRate','p · Win probability','Win probability as a decimal from 0 to 1.','decimal','0.55'),field('avgWin','W · Average win','Average winning trade size.','dollars','180'),field('avgLoss','L · Average loss','Absolute average losing trade size.','dollars','120')],
    calculate: (v) => { const p=n(v,'winRate','Win probability'),loss=positive(v,'avgLoss','Average loss'),win=positive(v,'avgWin','Average win'); if(p<0||p>1) throw new Error('Win probability must be between 0 and 1.'); const f=p-(1-p)/(win/loss); return [result('Full Kelly fraction',f*100,'% of bankroll'),result('Half Kelly reference',f*50,'% of bankroll')]; },
  },
  {
    id: 'drawdown', name: 'Maximum drawdown', category: 'Risk', formula: 'MDD = maxₜ ((peakₜ − equityₜ) / peakₜ)', description: 'Largest peak-to-trough percentage decline in an ordered equity curve.',
    fields: [field('equity','E · Equity curve','Comma separated chronological account equity values.','dollars series','10000, 10400, 10200, 10800, 9900, 11200','series')],
    calculate: (v) => { const xs=series(v,'equity','Equity curve'); let peak=Number.NEGATIVE_INFINITY,mdd=0; for(const x of xs){peak=Math.max(peak,x);if(peak>0)mdd=Math.max(mdd,(peak-x)/peak);} return [result('Maximum drawdown',mdd*100,'%'),result('Peak equity',Math.max(...xs),'dollars'),result('Final equity',xs[xs.length-1],'dollars')]; },
  },
  {
    id: 'position-risk', name: 'Position risk to stop', category: 'Risk', formula: 'Risk = |entry − stop| × quantity × point value', description: 'Dollar exposure between entry and stop, before fees and slippage.',
    fields: [field('entry','Entry price','Planned or actual entry price.','price','100'),field('stop','Stop price','Stop-loss price.','price','98'),field('quantity','Quantity','Contracts, shares or units.','units','2'),field('multiplier','Point value','Dollar value of a one-point move per unit.','dollars per point','1')],
    calculate: (v) => [result('Risk to stop',Math.abs(n(v,'entry','Entry price')-n(v,'stop','Stop price'))*positive(v,'quantity','Quantity')*positive(v,'multiplier','Point value'),'dollars')],
  },
];

const STORAGE_KEY = 'quantlab_equation_workbench_v1';
function readSavedState(): { id: string; values: Record<string, string> } {
  try {
    const parsed = JSON.parse(localStorage.getItem(STORAGE_KEY) || '{}');
    return { id: typeof parsed.id === 'string' ? parsed.id : EQUATIONS[0].id, values: parsed.values && typeof parsed.values === 'object' ? parsed.values : {} };
  } catch { return { id: EQUATIONS[0].id, values: {} }; }
}

function formatResult(value: number): string {
  if (value === Number.POSITIVE_INFINITY) return '∞';
  if (value === Number.NEGATIVE_INFINITY) return '−∞';
  if (Number.isNaN(value)) return '—';
  return value.toLocaleString(undefined, { maximumFractionDigits: 6 });
}

export function QuantEquations() {
  const saved = useMemo(readSavedState, []);
  const [search, setSearch] = useState('');
  const [equationId, setEquationId] = useState(saved.id);
  const [values, setValues] = useState<Record<string, string>>(saved.values);
  const [results, setResults] = useState<EquationResult[] | null>(null);
  const [error, setError] = useState('');
  const selected = EQUATIONS.find((item) => item.id === equationId) || EQUATIONS[0];
  const filtered = EQUATIONS.filter((item) => `${item.name} ${item.category} ${item.description} ${item.formula}`.toLowerCase().includes(search.trim().toLowerCase()));
  const selectedValues = Object.fromEntries(selected.fields.map((item) => [item.key, values[`${selected.id}.${item.key}`] ?? item.value]));

  const selectEquation = (id: string) => {
    setEquationId(id);
    setResults(null);
    setError('');
    try { localStorage.setItem(STORAGE_KEY, JSON.stringify({ id, values })); } catch { /* keep calculator usable */ }
  };
  const updateValue = (key: string, value: string) => {
    const next = { ...values, [`${selected.id}.${key}`]: value };
    setValues(next);
    setResults(null);
    setError('');
    try { localStorage.setItem(STORAGE_KEY, JSON.stringify({ id: selected.id, values: next })); } catch { /* keep calculator usable */ }
  };
  const calculate = () => {
    try { setResults(selected.calculate(selectedValues)); setError(''); }
    catch (cause) { setResults(null); setError(cause instanceof Error ? cause.message : 'Check the input values and try again.'); }
  };

  return (
    <section className="dc-panel space-y-3 p-4">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div><h2 className="text-sm font-semibold text-slate-100">Quant Equations</h2><p className="mt-1 text-[11px] text-slate-500">Search a formula, enter its variables and calculate. Your last equation and inputs are saved in this browser.</p></div>
        <div className="flex min-w-[260px] flex-1 flex-wrap gap-2 sm:max-w-xl">
          <label className="flex min-w-[160px] flex-1 items-center gap-2 rounded border border-[var(--dc-border)] bg-[#0d1118] px-2.5"><Search className="h-3.5 w-3.5 text-slate-500" /><input value={search} onChange={(event) => setSearch(event.target.value)} placeholder="Search equations…" aria-label="Search quant equations" className="min-w-0 flex-1 bg-transparent py-2 text-xs text-slate-100 outline-none placeholder:text-slate-600" /></label>
          <select value={filtered.some((item) => item.id === equationId) ? equationId : ''} onChange={(event) => event.target.value && selectEquation(event.target.value)} aria-label="Select a quant equation" className="min-w-[170px] flex-1 rounded border border-[var(--dc-border)] bg-[#0d1118] px-2 py-2 text-xs text-slate-100">
            <option value="" disabled>{filtered.length ? 'Select an equation…' : 'No matching equations'}</option>
            {filtered.map((item) => <option key={item.id} value={item.id}>{item.category} · {item.name}</option>)}
          </select>
        </div>
      </div>

      <div className="rounded border border-[var(--dc-border)] bg-[#0d1118] p-3">
        <div className="flex items-center gap-2"><Calculator className="h-4 w-4 text-violet-300" /><div><h3 className="text-xs font-semibold text-slate-100">{selected.name}</h3><p className="text-[10px] text-slate-500">{selected.category}</p></div></div>
        <div className="mt-2 overflow-x-auto rounded bg-black/20 px-2.5 py-2 font-mono text-[11px] text-violet-200">{selected.formula}</div>
        <p className="mt-2 text-[10px] leading-relaxed text-slate-400">{selected.description}</p>
      </div>

      <div className="grid gap-2 sm:grid-cols-2 xl:grid-cols-3">
        {selected.fields.map((item) => (
          <label key={item.key} className="min-w-0 rounded border border-[var(--dc-border)] bg-[#19191f] p-2.5">
            <span className="block text-[11px] font-medium text-slate-200">{item.label}</span>
            {item.kind === 'choice' ? (
              <select value={selectedValues[item.key]} onChange={(event) => updateValue(item.key,event.target.value)} className="mt-1.5 w-full rounded border border-[var(--dc-border)] bg-[#0d1118] px-2 py-1.5 text-xs text-slate-100">{(item.choices || [{value:'C',label:'Call'},{value:'P',label:'Put'}]).map((choice) => <option key={choice.value} value={choice.value}>{choice.label}</option>)}</select>
            ) : item.kind === 'series' ? (
              <textarea value={selectedValues[item.key]} onChange={(event) => updateValue(item.key,event.target.value)} rows={2} className="mt-1.5 w-full resize-y rounded border border-[var(--dc-border)] bg-[#0d1118] px-2 py-1.5 font-mono text-xs text-slate-100" />
            ) : (
              <input type="number" step={item.step || 'any'} value={selectedValues[item.key]} onChange={(event) => updateValue(item.key,event.target.value)} className="mt-1.5 w-full rounded border border-[var(--dc-border)] bg-[#0d1118] px-2 py-1.5 font-mono text-xs text-slate-100" />
            )}
            <span className="mt-1.5 block text-[9px] leading-relaxed text-slate-500">{item.definition}{item.unit ? ` Unit: ${item.unit}.` : ''}</span>
          </label>
        ))}
      </div>

      <div className="flex flex-wrap items-center gap-3">
        <button type="button" onClick={calculate} className="inline-flex items-center gap-1.5 rounded bg-violet-500/15 px-3 py-1.5 text-xs font-semibold text-violet-200 ring-1 ring-violet-400/30 hover:bg-violet-500/25"><Calculator className="h-3.5 w-3.5" /> Calculate</button>
        {error && <p role="alert" className="text-[11px] text-rose-300">{error}</p>}
      </div>
      {results && <div aria-live="polite" className="grid gap-2 sm:grid-cols-2 lg:grid-cols-4">{results.map((item) => <div key={item.label} className="dc-subpanel min-w-0 rounded p-2.5"><div className="text-[10px] text-slate-500">{item.label}</div><div className="mt-1 truncate font-mono text-sm font-semibold text-slate-100">{formatResult(item.value)} <span className="text-[10px] text-slate-400">{item.unit}</span></div></div>)}</div>}
    </section>
  );
}
