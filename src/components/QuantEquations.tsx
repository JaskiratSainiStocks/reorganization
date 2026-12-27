import { useMemo, useState } from 'react';
import { Calculator, LibraryBig, Save, Search, Trash2 } from 'lucide-react';
import { computeBsmGreeks, solveBsmIv } from '../lib/quantMath';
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
  purpose?: string;
  source?: { label: string; url: string };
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
const paired = (values: Record<string, string>, xKey: string, yKey: string, xLabel: string, yLabel: string) => {
  const x = series(values, xKey, xLabel), y = series(values, yKey, yLabel);
  if (x.length !== y.length || x.length < 2) throw new Error(`Enter the same number of at least two observations for ${xLabel} and ${yLabel}.`);
  return { x, y };
};
const sum = (values: number[]) => values.reduce((total, value) => total + value, 0);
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
    description: 'Model value for a European call or put. Rates and volatility are decimals; time is years.', purpose: 'Estimate an option premium from spot, strike, time, volatility, interest rate and dividend yield.', source: { label: 'Options Industry Council · Black–Scholes', url: 'https://www.optionseducation.org/advancedconcepts/black-scholes-formula' },
    fields: [field('side','Contract side','Call or put option.','', 'C','choice'),field('spot','S · Underlying price','Current price of the underlying asset.','price','100'),field('strike','K · Strike price','Option exercise price.','price','100'),field('years','T · Time to expiry','Years remaining until expiry.','years','0.25'),field('rate','r · Risk-free rate','Annualized continuously compounded rate.','decimal','0.04'),field('iv','σ · Implied volatility','Annualized volatility as a decimal (25% = 0.25).','decimal','0.25'),field('dividend','q · Dividend yield','Annualized continuous dividend yield as a decimal.','decimal','0')],
    calculate: (v) => { const S=positive(v,'spot','Underlying price'),K=positive(v,'strike','Strike price'),T=positive(v,'years','Time to expiry'),r=n(v,'rate','Risk-free rate'),sigma=positive(v,'iv','Implied volatility'),q=n(v,'dividend','Dividend yield'),root=Math.sqrt(T),d1=(Math.log(S/K)+(r-q+sigma*sigma/2)*T)/(sigma*root),d2=d1-sigma*root; const call=S*Math.exp(-q*T)*normalCdf(d1)-K*Math.exp(-r*T)*normalCdf(d2); const put=K*Math.exp(-r*T)*normalCdf(-d2)-S*Math.exp(-q*T)*normalCdf(-d1); return [result(v.side==='P'?'Put model price':'Call model price',v.side==='P'?put:call,'per share'),result('d₁',d1),result('d₂',d2)]; },
  },
  {
    id: 'bsm-greeks', name: 'Black–Scholes Greeks', category: 'Options', formula: 'Δ, Γ, Vega, Θ, Vanna and Charm from the Black–Scholes model',
    description: 'Estimate option sensitivities for a European call or put. Vega is per 1 volatility point; theta is per calendar day.', purpose: 'Measure an option position’s sensitivity to price, volatility and time changes.', source: { label: 'Options Industry Council · Greeks', url: 'https://www.optionseducation.org/advancedconcepts/understanding-options-greeks' },
    fields: [field('side','Contract side','Call or put option.','', 'C','choice'),field('spot','S · Underlying price','Current price of the underlying asset.','price','100'),field('strike','K · Strike price','Option exercise price.','price','100'),field('years','T · Time to expiry','Years remaining until expiry.','years','0.25'),field('rate','r · Risk-free rate','Annualized rate as a decimal.','decimal','0.04'),field('iv','σ · Implied volatility','Annualized volatility as a decimal.','decimal','0.25'),field('dividend','q · Dividend yield','Annualized yield as a decimal.','decimal','0')],
    calculate: (v) => { const g=computeBsmGreeks(positive(v,'spot','Underlying price'),positive(v,'strike','Strike price'),positive(v,'years','Time to expiry'),positive(v,'iv','Implied volatility'),v.side!=='P',n(v,'rate','Risk-free rate'),n(v,'dividend','Dividend yield')); return [result('Delta',g.delta),result('Gamma',g.gamma),result('Vega',g.vega,'per 1 vol pt'),result('Theta',g.theta,'per day'),result('Vanna',g.vanna),result('Charm',g.charm),result('Speed',g.speed)]; },
  },
  {
    id: 'expected-move', name: 'Expected move', category: 'Options & Volatility', formula: 'Move = S × σ × √T', description: 'One standard deviation expected price move from annualized implied volatility.',
    fields: [field('spot','S · Underlying price','Current underlying price.','price','100'),field('iv','σ · Implied volatility','Annualized volatility as a decimal.','decimal','0.25'),field('years','T · Time horizon','Time to expiry or horizon in years.','years','0.25')],
    calculate: (v) => { const move=positive(v,'spot','Underlying price')*positive(v,'iv','Implied volatility')*Math.sqrt(positive(v,'years','Time horizon')); return [result('Expected move (±)',move,'price points'),result('Lower estimate',n(v,'spot','Underlying price')-move,'price'),result('Upper estimate',n(v,'spot','Underlying price')+move,'price')]; },
  },
  {
    id: 'parity', name: 'Put–call parity residual', category: 'Options', formula: 'Residual = C − P − (S e⁻qᵀ − K e⁻ʳᵀ)', description: 'A residual near zero is consistent with European put–call parity, subject to quotes, dividends, rates and carry.', purpose: 'Check whether matching calls, puts and the underlying are consistent with parity.', source: { label: 'Options Industry Council · Put–call parity', url: 'https://www.optionseducation.org/advancedconcepts/put-call-parity' },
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
    id: 'sharpe', name: 'Sharpe ratio', category: 'Risk', formula: 'Sharpe = (mean(R) − Rf / N) / stdev(R) × √N', description: 'Annualized excess return per unit of total return volatility. Returns and rate are decimals.', purpose: 'Compare risk-adjusted performance after subtracting a risk-free return.', source: { label: 'CFA Institute · Sharpe ratio', url: 'https://www.cfainstitute.org/sites/default/files/-/media/documents/book/rf-publication/2018/rf-v2018-n1-1.pdf' },
    fields: [field('returns','R · Period returns','Comma separated decimal returns.','decimal series','0.01, -0.005, 0.012, -0.004, 0.008','series'),field('riskFree','Rf · Annual risk-free rate','Annual rate as a decimal.','decimal','0.04'),field('periods','N · Periods per year','252 daily, 52 weekly, or 12 monthly periods.','periods','252')],
    calculate: (v) => { const r=series(v,'returns','Returns'),N=positive(v,'periods','Periods per year'),sd=sampleStdDev(r); if(r.length<2||sd===0) throw new Error('Sharpe needs at least two returns with non-zero volatility.'); return [result('Annualized Sharpe',(average(r)-n(v,'riskFree','Risk-free rate')/N)/sd*Math.sqrt(N))]; },
  },
  {
    id: 'sortino', name: 'Sortino ratio', category: 'Risk', formula: 'Sortino = (mean(R) − Rf / N) / downside deviation × √N', description: 'Like Sharpe, but measures downside volatility against the per-period risk-free target.', purpose: 'Compare returns while penalizing downside variation rather than all volatility.', source: { label: 'CFA Institute · Sortino ratio', url: 'https://rpc.cfainstitute.org/-/media/documents/code/gips/the-sortino-ratio.pdf' },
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
    id: 'regression', name: 'Linear regression', category: 'Statistics', formula: 'Y = α + βX + ε', description: 'Ordinary least squares fit of Y against X; reports slope, intercept and R².', purpose: 'Estimate a linear relationship, sensitivity and goodness of fit between two series.', source: { label: 'OpenStax · Regression equation', url: 'https://openstax.org/books/introductory-business-statistics/pages/13-4-the-regression-equation' },
    fields: [field('x','X · Independent series','Comma separated paired observations.','series','1, 2, 3, 4, 5','series'),field('y','Y · Dependent series','Comma separated paired observations.','series','2, 3, 4, 4, 6','series')],
    calculate: (v) => { const x=series(v,'x','Independent series'),y=series(v,'y','Dependent series'); if(x.length!==y.length||x.length<2) throw new Error('Enter the same number of at least two values in both series.'); const fit=linearRegression(x,y); return [result('Slope β',fit.slope),result('Intercept α',fit.intercept),result('R²',fit.rSquared)]; },
  },
  {
    id: 'var-es', name: 'Historical VaR and expected shortfall', category: 'Risk', formula: 'VaRα = quantile(losses, α)  |  ESα = mean(losses ≥ VaRα)', description: 'Historical loss threshold and average tail loss from a list of trade P&L values.', purpose: 'Estimate a historical loss quantile and average losses in the tail.', source: { label: 'CFA Institute · Return and risk measurement', url: 'https://www.cfainstitute.org/sites/default/files/-/media/documents/book/rf-publication/2018/rf-v2018-n1-1.pdf' },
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
  {
    id:'mean',name:'Arithmetic mean return',category:'Statistics',formula:'x̄ = (Σxᵢ) / n',description:'Average of the entered observations.',purpose:'Summarize average returns, prices, P&L or another numeric sample.',fields:[field('x','xᵢ · Observations','Comma separated values.','series','0.01, -0.005, 0.012, -0.004, 0.008','series')],calculate:v=>[result('Mean',average(series(v,'x','Observations')))]
  },
  {
    id:'median',name:'Median',category:'Statistics',formula:'Median(x) = middle ordered observation',description:'Middle value after sorting; for an even sample, the mean of the two middle values.',purpose:'Find a robust center for skewed prices, returns or trade outcomes.',fields:[field('x','xᵢ · Observations','Comma separated values.','series','-4, 2, 3, 8, 20','series')],calculate:v=>{const a=series(v,'x','Observations').sort((x,y)=>x-y),m=Math.floor(a.length/2);return[result('Median',a.length%2?a[m]:(a[m-1]+a[m])/2)];}
  },
  {
    id:'geometric-mean',name:'Geometric mean return',category:'Returns',formula:'R̄g = [Π(1 + rᵢ)]^(1/n) − 1',description:'Compounded average periodic return. Enter decimal returns.',purpose:'Estimate the typical compounded per-period growth rate.',fields:[field('returns','rᵢ · Period returns','Comma separated decimal returns; each must be above −100%.','decimal series','0.02, -0.01, 0.03, 0.015','series')],calculate:v=>{const a=series(v,'returns','Returns');if(a.some(x=>x<=-1))throw new Error('Each return must be greater than −100%.');const g=a.reduce((p,x)=>p*(1+x),1)**(1/a.length)-1;return[result('Geometric mean return',g*100,'% per period')];}
  },
  {
    id:'cagr',name:'Compound annual growth rate',category:'Returns',formula:'CAGR = (V₁ / V₀)^(1/t) − 1',description:'Annualized compound growth between two positive account values.',purpose:'Compare investment growth across different holding periods.',fields:[field('start','V₀ · Starting value','Initial portfolio or investment value.','dollars','10000'),field('end','V₁ · Ending value','Ending portfolio or investment value.','dollars','14500'),field('years','t · Elapsed years','Elapsed time in years.','years','3')],calculate:v=>[result('CAGR',(positive(v,'end','Ending value')/positive(v,'start','Starting value'))**(1/positive(v,'years','Elapsed years'))*100-100,'%')]
  },
  {
    id:'compound-value',name:'Compound investment value',category:'Returns',formula:'Vₙ = V₀(1 + r)ⁿ',description:'Future value under a constant periodic return with returns reinvested.',purpose:'Project a balance after repeated compounding.',fields:[field('initial','V₀ · Initial value','Starting account value.','dollars','10000'),field('return','r · Return per period','Periodic return as a decimal.','decimal','0.08'),field('periods','n · Number of periods','Count of compounding periods.','periods','5')],calculate:v=>[result('Future value',positive(v,'initial','Initial value')*(1+n(v,'return','Return per period'))**positive(v,'periods','Number of periods'),'dollars')]
  },
  {
    id:'sample-variance',name:'Sample variance',category:'Statistics',formula:'s² = Σ(xᵢ − x̄)² / (n − 1)',description:'Unbiased sample variance; expressed in squared input units.',purpose:'Measure dispersion of a sample around its mean.',fields:[field('x','xᵢ · Observations','Comma separated values.','series','1, 2, 4, 4, 7','series')],calculate:v=>{const x=series(v,'x','Observations');if(x.length<2)throw new Error('Sample variance needs at least two observations.');const m=average(x);return[result('Sample variance',x.reduce((s,y)=>s+(y-m)**2,0)/(x.length-1),'squared input units')];}
  },
  {
    id:'sample-std',name:'Sample standard deviation',category:'Statistics',formula:'s = √[Σ(xᵢ − x̄)² / (n − 1)]',description:'Sample dispersion in the same units as the observations.',purpose:'Measure variation in returns, prices or trade results.',fields:[field('x','xᵢ · Observations','Comma separated values.','series','0.01, -0.005, 0.012, -0.004, 0.008','series')],calculate:v=>{const x=series(v,'x','Observations');if(x.length<2)throw new Error('Sample standard deviation needs at least two observations.');return[result('Sample standard deviation',sampleStdDev(x))];}
  },
  {
    id:'covariance',name:'Sample covariance',category:'Statistics',formula:'sₓᵧ = Σ(xᵢ − x̄)(yᵢ − ȳ) / (n − 1)',description:'Joint variation of paired observations; its units are the product of both input units.',purpose:'Estimate how two assets or signals vary together.',fields:[field('x','X · First series','Comma separated paired values.','series','0.01, -0.005, 0.012, 0.004','series'),field('y','Y · Second series','Same number of paired values as X.','series','0.008, -0.002, 0.01, 0.006','series')],calculate:v=>{const {x,y}=paired(v,'x','y','X','Y'),mx=average(x),my=average(y);return[result('Sample covariance',x.reduce((s,a,i)=>s+(a-mx)*(y[i]-my),0)/(x.length-1))];}
  },
  {
    id:'beta',name:'Asset beta',category:'Portfolio & Risk',formula:'β = Cov(Rᵢ, Rₘ) / Var(Rₘ)',description:'OLS sensitivity of an asset or strategy’s returns to benchmark returns.',purpose:'Estimate market or benchmark exposure from paired return histories.',fields:[field('asset','Rᵢ · Asset returns','Comma separated decimal returns.','series','0.01, -0.02, 0.015, 0.005, -0.01','series'),field('market','Rₘ · Benchmark returns','Matching benchmark return observations.','series','0.008, -0.012, 0.01, 0.003, -0.006','series')],calculate:v=>{const {x,y}=paired(v,'asset','market','Asset returns','Benchmark returns'),m=average(y),variance=y.reduce((s,a)=>s+(a-m)**2,0)/(y.length-1);if(variance===0)throw new Error('Benchmark returns need non-zero variance.');const mx=average(x),cov=x.reduce((s,a,i)=>s+(a-mx)*(y[i]-m),0)/(x.length-1);return[result('Beta',cov/variance)];}
  },
  {
    id:'annualized-return',name:'Annualized compounded return',category:'Returns',formula:'Rannual = [Π(1 + rᵢ)]^(N/n) − 1',description:'Annualized growth from a sequence of decimal periodic returns.',purpose:'Annualize a realized return series using its compounding path.',fields:[field('returns','rᵢ · Period returns','Comma separated decimal returns, each above −100%.','decimal series','0.01, -0.005, 0.012, -0.004, 0.008','series'),field('periods','N · Periods per year','Periods represented by one year.','periods','252')],calculate:v=>{const a=series(v,'returns','Returns'),N=positive(v,'periods','Periods per year');if(a.some(x=>x<=-1))throw new Error('Each return must be greater than −100%.');return[result('Annualized return',(a.reduce((p,x)=>p*(1+x),1)**(N/a.length)-1)*100,'%')];}
  },
  {
    id:'rolling-volatility',name:'Rolling annualized volatility',category:'Risk',formula:'σrolling = stdev(last w returns) × √N',description:'Annualized sample volatility over the selected trailing number of return observations.',purpose:'Measure recent realized volatility over a rolling window.',fields:[field('returns','rᵢ · Period returns','Comma separated decimal returns, oldest to newest.','decimal series','0.01, -0.005, 0.012, -0.004, 0.008, 0.006','series'),field('window','w · Window length','Number of latest observations to include.','observations','5'),field('periods','N · Periods per year','Periods represented by one year.','periods','252')],calculate:v=>{const a=series(v,'returns','Returns'),w=Math.floor(positive(v,'window','Window length')),N=positive(v,'periods','Periods per year'),tail=a.slice(-w);if(tail.length<2)throw new Error('Rolling volatility needs at least two values in the selected window.');return[result('Rolling annualized volatility',sampleStdDev(tail)*Math.sqrt(N)*100,'%'),result('Observations used',tail.length,'periods')];}
  },
  {
    id:'tracking-error',name:'Tracking error',category:'Portfolio & Risk',formula:'TEannual = stdev(Rₚ − Rᵦ) × √N',description:'Annualized volatility of portfolio returns relative to benchmark returns.',purpose:'Measure active risk versus a benchmark.',fields:[field('portfolio','Rₚ · Portfolio returns','Comma separated decimal returns.','series','0.01, -0.005, 0.012, -0.004, 0.008','series'),field('benchmark','Rᵦ · Benchmark returns','Paired benchmark returns.','series','0.008, -0.003, 0.01, -0.006, 0.004','series'),field('periods','N · Periods per year','Periods represented by one year.','periods','252')],calculate:v=>{const {x,y}=paired(v,'portfolio','benchmark','Portfolio returns','Benchmark returns');return[result('Annualized tracking error',sampleStdDev(x.map((a,i)=>a-y[i]))*Math.sqrt(positive(v,'periods','Periods per year'))*100,'%')];}
  },
  {
    id:'information-ratio',name:'Information ratio',category:'Portfolio & Risk',formula:'IR = mean(Rₚ − Rᵦ) / stdev(Rₚ − Rᵦ) × √N',description:'Annualized average active return divided by annualized tracking error.',purpose:'Measure benchmark-relative return per unit of active risk.',source:{label:'CFA Institute · Information ratio',url:'https://rpc.cfainstitute.org/-/media/documents/code/gips/sharpe-ratio-and-the-information-ratio.pdf'},fields:[field('portfolio','Rₚ · Portfolio returns','Comma separated decimal returns.','series','0.01, -0.005, 0.012, -0.004, 0.008','series'),field('benchmark','Rᵦ · Benchmark returns','Paired benchmark returns.','series','0.008, -0.003, 0.01, -0.006, 0.004','series'),field('periods','N · Periods per year','Periods represented by one year.','periods','252')],calculate:v=>{const {x,y}=paired(v,'portfolio','benchmark','Portfolio returns','Benchmark returns'),active=x.map((a,i)=>a-y[i]),sd=sampleStdDev(active);if(sd===0)throw new Error('Active returns need non-zero variation.');return[result('Information ratio',average(active)/sd*Math.sqrt(positive(v,'periods','Periods per year')),'annualized')];}
  },
  {
    id:'treynor',name:'Treynor ratio',category:'Portfolio & Risk',formula:'T = (Rₚ − Rf) / βₚ',description:'Excess return per unit of systematic market risk, using annualized inputs.',purpose:'Compare return per unit of market beta.',fields:[field('return','Rₚ · Annualized portfolio return','Annual return as a decimal.','decimal','0.12'),field('riskFree','Rf · Annual risk-free rate','Annual risk-free rate as a decimal.','decimal','0.04'),field('beta','βₚ · Portfolio beta','Portfolio sensitivity to the benchmark.','ratio','1.1')],calculate:v=>{const b=n(v,'beta','Portfolio beta');if(b===0)throw new Error('Portfolio beta cannot be zero.');return[result('Treynor ratio',(n(v,'return','Portfolio return')-n(v,'riskFree','Risk-free rate'))/b)];}
  },
  {
    id:'calmar',name:'Calmar ratio',category:'Portfolio & Risk',formula:'Calmar = CAGR / |maximum drawdown|',description:'Annualized compound return divided by maximum drawdown over the same evaluation period.',purpose:'Compare growth with the largest historical peak-to-trough loss.',fields:[field('cagr','CAGR · Annualized return','Annualized return as a percent.','percent','12'),field('drawdown','MDD · Maximum drawdown','Maximum drawdown as a positive percent.','percent','20')],calculate:v=>{const dd=positive(v,'drawdown','Maximum drawdown');return[result('Calmar ratio',n(v,'cagr','CAGR')/dd)];}
  },
  {
    id:'omega',name:'Omega ratio',category:'Strategy',formula:'Ω(τ) = Σ max(rᵢ − τ, 0) / Σ max(τ − rᵢ, 0)',description:'Ratio of gains above a minimum acceptable return threshold to shortfalls below it.',purpose:'Compare complete return distributions against a target return.',fields:[field('returns','rᵢ · Period returns','Comma separated decimal returns.','decimal series','0.02, -0.01, 0.03, -0.005, 0.01','series'),field('threshold','τ · Return threshold','Minimum acceptable return per observation, decimal.','decimal','0')],calculate:v=>{const a=series(v,'returns','Returns'),t=n(v,'threshold','Return threshold'),g=sum(a.map(x=>Math.max(x-t,0))),l=sum(a.map(x=>Math.max(t-x,0)));if(l===0&&g===0)throw new Error('Returns equal the threshold; Omega is undefined.');return[result('Omega ratio',l===0?Number.POSITIVE_INFINITY:g/l)];}
  },
  {
    id:'win-rate',name:'Win rate',category:'Strategy',formula:'Win rate = winning trades / total trades',description:'Share of trades with positive P&L; zero-P&L trades are not counted as wins.',purpose:'Measure the fraction of trades that finished profitable.',fields:[field('pnl','P&Lᵢ · Trade outcomes','Comma separated dollar P&L values.','dollars series','100, -50, 25, 0, -20, 80','series')],calculate:v=>{const a=series(v,'pnl','Trade outcomes');return[result('Winning trades',a.filter(x=>x>0).length,'trades'),result('Total trades',a.length,'trades'),result('Win rate',a.filter(x=>x>0).length/a.length*100,'%')];}
  },
  {
    id:'payoff-ratio',name:'Average win / average loss',category:'Strategy',formula:'Payoff ratio = mean(winning P&L) / |mean(losing P&L)|',description:'Average positive trade result divided by average absolute negative trade result.',purpose:'Compare the typical win size with the typical loss size.',fields:[field('pnl','P&Lᵢ · Trade outcomes','Comma separated dollar P&L values.','dollars series','100, -50, 25, -20, 80','series')],calculate:v=>{const a=series(v,'pnl','Trade outcomes'),w=a.filter(x=>x>0),l=a.filter(x=>x<0);if(!w.length||!l.length)throw new Error('Payoff ratio needs at least one winning and one losing trade.');return[result('Average win',average(w),'dollars'),result('Average loss',Math.abs(average(l)),'dollars'),result('Payoff ratio',average(w)/Math.abs(average(l)),'×')];}
  },
  {
    id:'breakeven-winrate',name:'Break-even win rate',category:'Strategy',formula:'pBE = average loss / (average win + average loss)',description:'Win probability required for zero expectancy before costs, assuming fixed average win and loss sizes.',purpose:'Find the minimum hit rate needed for a given win/loss payoff.',fields:[field('win','W · Average win','Average positive P&L per winning trade.','dollars','150'),field('loss','L · Average loss','Absolute average negative P&L per losing trade.','dollars','100')],calculate:v=>{const w=positive(v,'win','Average win'),l=positive(v,'loss','Average loss');return[result('Break-even win rate',l/(w+l)*100,'%')];}
  },
  {
    id:'recovery-factor',name:'Recovery factor',category:'Strategy',formula:'Recovery factor = net profit / maximum drawdown',description:'Net profit divided by the largest dollar peak-to-trough equity decline.',purpose:'Assess how much net profit was earned relative to the worst drawdown.',fields:[field('pnl','P&Lᵢ · Trade outcomes','Ordered trade P&L values, dollars.','dollars series','100, -60, 80, -120, 180','series'),field('initial','E₀ · Initial equity','Starting account equity.','dollars','10000')],calculate:v=>{const a=series(v,'pnl','Trade outcomes'),initial=positive(v,'initial','Initial equity');let equity=initial,peak=initial,dd=0;for(const p of a){equity+=p;peak=Math.max(peak,equity);dd=Math.max(dd,peak-equity);}if(dd===0)throw new Error('Recovery factor is undefined without a drawdown.');return[result('Net profit',sum(a),'dollars'),result('Maximum drawdown',dd,'dollars'),result('Recovery factor',sum(a)/dd,'×')];}
  },
  {
    id:'position-size-budget',name:'Position size from risk budget',category:'Portfolio & Risk',formula:'Q = floor(risk budget / (|entry − stop| × point value + costs))',description:'Maximum whole-unit quantity for a dollar risk budget, with per-unit round-trip costs.',purpose:'Convert a fixed account risk budget into contracts, shares or units.',fields:[field('budget','B · Risk budget','Maximum dollars to risk.','dollars','500'),field('entry','Pₑ · Entry price','Planned entry price.','price','100'),field('stop','Pₛ · Stop price','Stop price.','price','98'),field('multiplier','M · Point value','Dollars per one-point move per unit.','dollars per point','1'),field('costs','c · Costs per unit','Estimated round-trip costs per unit.','dollars','1')],calculate:v=>{const risk=positive(v,'budget','Risk budget'),unitRisk=Math.abs(n(v,'entry','Entry price')-n(v,'stop','Stop price'))*positive(v,'multiplier','Point value')+Math.max(0,n(v,'costs','Costs per unit'));if(unitRisk===0)throw new Error('Per-unit risk must be greater than zero.');return[result('Whole-unit position size',Math.floor(risk/unitRisk),'units'),result('Risk used',Math.floor(risk/unitRisk)*unitRisk,'dollars')];}
  },
  {
    id:'weighted-portfolio-return',name:'Two-asset portfolio return',category:'Portfolio & Risk',formula:'Rₚ = w₁R₁ + w₂R₂',description:'Weighted portfolio return for two assets, with weights entered as decimals.',purpose:'Combine two asset returns using portfolio weights.',fields:[field('w1','w₁ · Asset 1 weight','Portfolio weight as a decimal.','decimal','0.6'),field('r1','R₁ · Asset 1 return','Return as a decimal.','decimal','0.02'),field('w2','w₂ · Asset 2 weight','Portfolio weight as a decimal.','decimal','0.4'),field('r2','R₂ · Asset 2 return','Return as a decimal.','decimal','-0.01')],calculate:v=>{const w1=n(v,'w1','Asset 1 weight'),w2=n(v,'w2','Asset 2 weight');return[result('Portfolio return',(w1*n(v,'r1','Asset 1 return')+w2*n(v,'r2','Asset 2 return'))*100,'%'),result('Weight sum',w1+w2,'×')];}
  },
  {
    id:'portfolio-vol-2',name:'Two-asset portfolio volatility',category:'Portfolio & Risk',formula:'σₚ = √(w₁²σ₁² + w₂²σ₂² + 2w₁w₂ρ₁₂σ₁σ₂)',description:'Portfolio standard deviation from two weights, volatilities and their correlation.',purpose:'Estimate diversification impact on two-asset portfolio volatility.',fields:[field('w1','w₁ · Asset 1 weight','Portfolio weight as a decimal.','decimal','0.6'),field('vol1','σ₁ · Asset 1 volatility','Volatility as a decimal for the same period.','decimal','0.2'),field('w2','w₂ · Asset 2 weight','Portfolio weight as a decimal.','decimal','0.4'),field('vol2','σ₂ · Asset 2 volatility','Volatility as a decimal for the same period.','decimal','0.15'),field('corr','ρ₁₂ · Correlation','Correlation between assets, from −1 to +1.','ratio','0.25')],calculate:v=>{const w1=n(v,'w1','Asset 1 weight'),w2=n(v,'w2','Asset 2 weight'),s1=positive(v,'vol1','Asset 1 volatility'),s2=positive(v,'vol2','Asset 2 volatility'),rho=n(v,'corr','Correlation');if(rho < -1||rho>1)throw new Error('Correlation must be between −1 and +1.');const variance=w1*w1*s1*s1+w2*w2*s2*s2+2*w1*w2*rho*s1*s2;return[result('Portfolio volatility',Math.sqrt(Math.max(0,variance))*100,'%')];}
  },
  {
    id:'forward-price',name:'Forward fair price',category:'Options & Volatility',formula:'F₀ = S₀ e^((r − q)T)',description:'Continuous-carry fair forward price for an underlying with continuous dividend yield.',purpose:'Estimate a theoretical forward from spot, financing rate, dividend yield and time.',fields:[field('spot','S₀ · Spot price','Current underlying price.','price','100'),field('rate','r · Financing rate','Annualized continuously compounded rate, decimal.','decimal','0.04'),field('dividend','q · Dividend yield','Annualized continuous yield, decimal.','decimal','0.01'),field('years','T · Time to forward','Years until forward maturity.','years','0.5')],calculate:v=>{const S=positive(v,'spot','Spot price'),r=n(v,'rate','Financing rate'),q=n(v,'dividend','Dividend yield'),T=positive(v,'years','Time to forward');return[result('Forward fair price',S*Math.exp((r-q)*T),'price')];}
  },
  {
    id:'option-intrinsic',name:'Option intrinsic and extrinsic value',category:'Options',formula:'Call intrinsic = max(S − K, 0)  |  Put intrinsic = max(K − S, 0)  |  Extrinsic = premium − intrinsic',description:'Splits an option premium into intrinsic value and time/volatility value.',purpose:'Check moneyness and how much of an option premium is extrinsic.',fields:[field('side','Contract side','Call or put option.','', 'C','choice'),field('spot','S · Underlying price','Current underlying price.','price','102'),field('strike','K · Strike price','Option strike.','price','100'),field('premium','V · Option premium','Current option premium per share or unit.','price','4')],calculate:v=>{const S=n(v,'spot','Underlying price'),K=n(v,'strike','Strike price'),V=n(v,'premium','Option premium'),intrinsic=v.side==='P'?Math.max(K-S,0):Math.max(S-K,0);return[result('Intrinsic value',intrinsic,'per share'),result('Extrinsic value',V-intrinsic,'per share')];}
  },
  {
    id:'option-breakeven',name:'Long option break-even price',category:'Options',formula:'Call break-even = K + premium  |  Put break-even = K − premium',description:'Underlying expiration price where a long single-leg option reaches zero P&L before costs.',purpose:'Find expiration break-even for a purchased call or put.',fields:[field('side','Contract side','Call or put option.','', 'C','choice'),field('strike','K · Strike price','Option strike.','price','100'),field('premium','V · Premium paid','Premium per share or unit.','price','4')],calculate:v=>{const K=positive(v,'strike','Strike price'),V=n(v,'premium','Premium paid');return[result('Long option break-even',K+(v.side==='P'?-V:V),'underlying price')];}
  },
  {
    id:'option-payoff',name:'Long option expiration payoff',category:'Options',formula:'Call P&L = [max(Sₜ − K, 0) − premium] × Q × M  |  Put P&L = [max(K − Sₜ, 0) − premium] × Q × M',description:'Expiration profit or loss for a long single-leg option, before fees.',purpose:'Compare a long option’s expiration P&L across a chosen final underlying price.',fields:[field('side','Contract side','Call or put option.','', 'C','choice'),field('spot','Sₜ · Underlying at expiry','Scenario price at expiration.','price','105'),field('strike','K · Strike price','Option strike.','price','100'),field('premium','V · Premium paid','Premium per share or unit.','price','4'),field('quantity','Q · Contracts','Number of option contracts.','contracts','1'),field('multiplier','M · Contract multiplier','Usually 100 for US equity options.','shares per contract','100')],calculate:v=>{const S=n(v,'spot','Expiration underlying price'),K=positive(v,'strike','Strike price'),V=n(v,'premium','Premium paid'),Q=positive(v,'quantity','Contracts'),M=positive(v,'multiplier','Contract multiplier'),intrinsic=v.side==='P'?Math.max(K-S,0):Math.max(S-K,0);return[result('Expiration P&L',(intrinsic-V)*Q*M,'dollars'),result('Intrinsic value',intrinsic,'per share')];}
  },
  {
    id:'delta-exposure',name:'Option delta share exposure',category:'Options & Volatility',formula:'Δshares = Δ × contracts × contract multiplier',description:'Share-equivalent directional exposure for an option position.',purpose:'Translate option delta into an approximate underlying share position.',fields:[field('delta','Δ · Option delta','Option delta; usually between −1 and +1.','shares per share','0.55'),field('contracts','Q · Contracts','Number of contracts.','contracts','3'),field('multiplier','M · Contract multiplier','Usually 100 for US equity options.','shares per contract','100')],calculate:v=>[result('Delta-equivalent shares',n(v,'delta','Option delta')*n(v,'contracts','Contracts')*positive(v,'multiplier','Contract multiplier'),'shares')]
  },
  {
    id:'delta-pnl',name:'Delta P&L estimate',category:'Options & Volatility',formula:'ΔP ≈ Δ × ΔS × Q × M',description:'First-order option P&L estimate for a specified underlying move.',purpose:'Estimate directional option P&L for a price shock.',fields:[field('delta','Δ · Option delta','Option delta.','ratio','0.55'),field('move','ΔS · Underlying move','Price change in underlying units.','price points','2'),field('quantity','Q · Contracts','Number of contracts.','contracts','1'),field('multiplier','M · Contract multiplier','Usually 100 for US equity options.','units per contract','100')],calculate:v=>[result('Delta P&L estimate',n(v,'delta','Option delta')*n(v,'move','Underlying move')*n(v,'quantity','Contracts')*positive(v,'multiplier','Contract multiplier'),'dollars')]
  },
  {
    id:'gamma-pnl',name:'Gamma P&L estimate',category:'Options & Volatility',formula:'ΓP&L ≈ ½ Γ (ΔS)² Q M',description:'Second-order convexity P&L approximation, ignoring changes in volatility, time and higher-order Greeks.',purpose:'Estimate the curvature contribution for an underlying price shock.',fields:[field('gamma','Γ · Option gamma','Change in delta for a one-point underlying move.','per price point²','0.025'),field('move','ΔS · Underlying move','Underlying price change.','price points','2'),field('quantity','Q · Contracts','Number of contracts.','contracts','1'),field('multiplier','M · Contract multiplier','Usually 100 for US equity options.','units per contract','100')],calculate:v=>[result('Gamma P&L estimate',0.5*n(v,'gamma','Option gamma')*n(v,'move','Underlying move')**2*n(v,'quantity','Contracts')*positive(v,'multiplier','Contract multiplier'),'dollars')]
  },
  {
    id:'vega-pnl',name:'Vega P&L estimate',category:'Options & Volatility',formula:'Vega P&L ≈ Vega₁pt × ΔIVpoints × Q × M',description:'Approximate premium change using vega per one implied-volatility point.',purpose:'Estimate option P&L from an implied-volatility change.',fields:[field('vega','Vega₁pt · Vega per vol point','Premium change for a one-point IV change.','premium per IV pt','0.12'),field('ivMove','ΔIVpoints · IV change','Change in volatility points; +1 means IV rises from 25% to 26%.','vol points','2'),field('quantity','Q · Contracts','Number of contracts.','contracts','1'),field('multiplier','M · Contract multiplier','Usually 100 for US equity options.','units per contract','100')],calculate:v=>[result('Vega P&L estimate',n(v,'vega','Vega')*n(v,'ivMove','IV change')*n(v,'quantity','Contracts')*positive(v,'multiplier','Contract multiplier'),'dollars')]
  },
  {
    id:'theta-pnl',name:'Theta decay estimate',category:'Options & Volatility',formula:'Theta P&L ≈ Θday × days × Q × M',description:'Linear estimate of time-decay P&L, holding other inputs constant.',purpose:'Estimate the effect of elapsed calendar days on option value.',fields:[field('theta','Θday · Theta per day','Option value change per calendar day.','premium per day','-0.04'),field('days','t · Calendar days elapsed','Elapsed calendar days.','days','1'),field('quantity','Q · Contracts','Number of contracts.','contracts','1'),field('multiplier','M · Contract multiplier','Usually 100 for US equity options.','units per contract','100')],calculate:v=>[result('Theta P&L estimate',n(v,'theta','Theta')*n(v,'days','Days elapsed')*n(v,'quantity','Contracts')*positive(v,'multiplier','Contract multiplier'),'dollars')]
  },
  {
    id:'implied-volatility',name:'Implied volatility from option price',category:'Options & Volatility',formula:'Solve BS(option price; S, K, T, r, q, σ) = market premium for σ',description:'Numerically solves Black–Scholes implied volatility for a European option price.',purpose:'Back out the volatility implied by an option premium.',fields:[field('side','Contract side','Call or put option.','', 'C','choice'),field('premium','V · Market premium','Option market premium per share or unit.','price','5'),field('spot','S · Underlying price','Current underlying price.','price','100'),field('strike','K · Strike price','Option strike.','price','100'),field('years','T · Time to expiry','Years remaining.','years','0.25'),field('rate','r · Risk-free rate','Annualized rate as a decimal.','decimal','0.04'),field('dividend','q · Dividend yield','Annualized yield as a decimal.','decimal','0')],calculate:v=>{const iv=solveBsmIv(n(v,'premium','Market premium'),positive(v,'spot','Underlying price'),positive(v,'strike','Strike price'),positive(v,'years','Time to expiry'),v.side!=='P',n(v,'rate','Risk-free rate'),n(v,'dividend','Dividend yield'));if(!Number.isFinite(iv)||iv<=0)throw new Error('No valid implied volatility solution for these inputs. Check the quote and contract assumptions.');return[result('Implied volatility',iv*100,'%')];}
  },
  {
    id:'rho',name:'Option rho',category:'Options & Volatility',formula:'Call ρ = K T e⁻ʳᵀ N(d₂) / 100  |  Put ρ = −K T e⁻ʳᵀ N(−d₂) / 100',description:'Black–Scholes rate sensitivity for a one percentage-point rate change.',purpose:'Estimate how option value responds to a 1-point risk-free-rate change.',fields:[field('side','Contract side','Call or put option.','', 'C','choice'),field('spot','S · Underlying price','Current underlying price.','price','100'),field('strike','K · Strike price','Option strike.','price','100'),field('years','T · Time to expiry','Years remaining.','years','0.25'),field('rate','r · Risk-free rate','Annualized rate as a decimal.','decimal','0.04'),field('iv','σ · Implied volatility','Annualized volatility as a decimal.','decimal','0.25'),field('dividend','q · Dividend yield','Annualized yield as a decimal.','decimal','0')],calculate:v=>{const S=positive(v,'spot','Underlying price'),K=positive(v,'strike','Strike price'),T=positive(v,'years','Time to expiry'),r=n(v,'rate','Risk-free rate'),q=n(v,'dividend','Dividend yield'),s=positive(v,'iv','Implied volatility'),d1=(Math.log(S/K)+(r-q+s*s/2)*T)/(s*Math.sqrt(T)),d2=d1-s*Math.sqrt(T),rho=(v.side==='P'?-K*T*Math.exp(-r*T)*normalCdf(-d2):K*T*Math.exp(-r*T)*normalCdf(d2))/100;return[result('Rho',rho,'per 1 rate pt')];}
  },
  {
    id:'risk-neutral-probability',name:'Risk-neutral probability ITM',category:'Options & Volatility',formula:'Call: N(d₂)  |  Put: N(−d₂)',description:'Black–Scholes risk-neutral probability of finishing in the money; not a real-world forecast.',purpose:'Estimate model-implied expiration ITM probability under Black–Scholes assumptions.',fields:[field('side','Contract side','Call or put option.','', 'C','choice'),field('spot','S · Underlying price','Current underlying price.','price','100'),field('strike','K · Strike price','Option strike.','price','100'),field('years','T · Time to expiry','Years remaining.','years','0.25'),field('rate','r · Risk-free rate','Annualized rate as a decimal.','decimal','0.04'),field('iv','σ · Implied volatility','Annualized volatility as a decimal.','decimal','0.25'),field('dividend','q · Dividend yield','Annualized yield as a decimal.','decimal','0')],calculate:v=>{const S=positive(v,'spot','Underlying price'),K=positive(v,'strike','Strike price'),T=positive(v,'years','Time to expiry'),r=n(v,'rate','Risk-free rate'),q=n(v,'dividend','Dividend yield'),s=positive(v,'iv','Implied volatility'),d1=(Math.log(S/K)+(r-q+s*s/2)*T)/(s*Math.sqrt(T)),d2=d1-s*Math.sqrt(T);return[result('Risk-neutral ITM probability',(v.side==='P'?normalCdf(-d2):normalCdf(d2))*100,'%')];}
  },
  {
    id:'bid-ask-spread',name:'Bid–ask spread percentage',category:'Execution & Costs',formula:'Spread% = (ask − bid) / midpoint × 100',description:'Quoted bid/ask width relative to quote midpoint.',purpose:'Compare liquidity costs across securities or options.',fields:[field('bid','Bid · Best bid','Current best bid price.','price','4.8'),field('ask','Ask · Best ask','Current best ask price.','price','5.2')],calculate:v=>{const b=n(v,'bid','Bid'),a=n(v,'ask','Ask'),m=(a+b)/2;if(b<0||a<b||m<=0)throw new Error('Enter a non-negative bid and an ask above the bid.');return[result('Quoted spread',a-b,'price'),result('Midpoint',m,'price'),result('Spread / midpoint',(a-b)/m*100,'%')];}
  },
  {
    id:'npv',name:'Net present value',category:'Portfolio & Risk',formula:'NPV = Σ CFₜ / (1 + r)ᵗ',description:'Present value of ordered cash flows discounted at a per-period rate. First input is period 0.',purpose:'Discount future strategy or investment cash flows into present dollars.',fields:[field('cashflows','CFₜ · Cash flows','Comma separated cash flows beginning with time 0.','dollars series','-1000, 300, 350, 400'),field('rate','r · Discount rate','Discount rate per period as a decimal.','decimal','0.08')],calculate:v=>{const cf=series(v,'cashflows','Cash flows'),r=n(v,'rate','Discount rate');if(r<=-1)throw new Error('Discount rate must be greater than −100%.');return[result('Net present value',cf.reduce((s,x,t)=>s+x/(1+r)**t,0),'dollars')];}
  },
  {
    id:'iv-skew',name:'Put–call implied volatility skew',category:'Options & Volatility',formula:'Skew = IVput − IVcall',description:'Difference between put and call implied volatility at a matched strike and expiry.',purpose:'Measure downside-versus-upside option demand at a matched strike and expiry.',fields:[field('putIv','IVput · Put implied volatility','Put IV as a percentage (for example, 30).','volatility points','32'),field('callIv','IVcall · Call implied volatility','Call IV as a percentage (for example, 25).','volatility points','25')],calculate:v=>[result('Put–call skew',n(v,'putIv','Put implied volatility')-n(v,'callIv','Call implied volatility'),'volatility points')]
  },
  {
    id:'win-rate',name:'Win rate',category:'Strategy',formula:'Win rate = winning trades / total trades × 100%',description:'Share of trades with positive P&L; zero-P&L trades remain in the denominator.',purpose:'Summarize the frequency of profitable trades.',fields:[field('pnl','Trade P&L','Comma separated trade profit and loss values.','dollars series','120, -80, 45, -150, 65, -40','series')],calculate:v=>{const p=series(v,'pnl','Trade P&L');return[result('Win rate',p.filter(x=>x>0).length/p.length*100,'%'),result('Winning trades',p.filter(x=>x>0).length,'trades'),result('Total trades',p.length,'trades')];}
  },
  {
    id:'payoff-ratio',name:'Average win-to-loss ratio',category:'Strategy',formula:'Payoff ratio = average winning trade / |average losing trade|',description:'Average winning trade size divided by average losing trade size.',purpose:'Compare typical win size with typical loss size.',fields:[field('pnl','Trade P&L','Comma separated trade profit and loss values.','dollars series','120, -80, 45, -150, 65, -40','series')],calculate:v=>{const p=series(v,'pnl','Trade P&L'),w=p.filter(x=>x>0),l=p.filter(x=>x<0);if(!w.length||!l.length)throw new Error('Enter at least one winning and one losing trade.');return[result('Average win',average(w),'dollars'),result('Average loss',Math.abs(average(l)),'dollars'),result('Payoff ratio',average(w)/Math.abs(average(l)),'×')];}
  },
  {
    id:'breakeven-win-rate',name:'Break-even win rate',category:'Strategy',formula:'pBE = average loss / (average win + average loss)',description:'Win probability required for zero expected gross P&L, before costs.',purpose:'Find the win rate needed to break even given average wins and losses.',fields:[field('avgWin','W · Average win','Average positive trade P&L.','dollars','180'),field('avgLoss','L · Average loss','Absolute average negative trade P&L.','dollars','120'),field('costs','c · Cost per trade','Average all-in costs per trade.','dollars','4')],calculate:v=>{const w=positive(v,'avgWin','Average win'),l=positive(v,'avgLoss','Average loss'),c=n(v,'costs','Costs');const p=(l+c)/(w+l);return[result('Break-even win rate',p*100,'%')];}
  },
  {
    id:'position-notional',name:'Position notional value',category:'Portfolio & Risk',formula:'Notional = price × quantity × multiplier',description:'Gross market value represented by a position.',purpose:'Estimate position size in dollars or contract units.',fields:[field('price','P · Unit price','Current price per share or unit.','price','100'),field('quantity','Q · Quantity','Shares or contracts held.','units','10'),field('multiplier','M · Contract multiplier','Use 1 for shares or the contract multiplier for derivatives.','units per contract','100')],calculate:v=>[result('Position notional',n(v,'price','Unit price')*n(v,'quantity','Quantity')*positive(v,'multiplier','Multiplier'),'dollars')]
  },
  {
    id:'transaction-costs',name:'Trade transaction costs',category:'Execution & Costs',formula:'Cost = commission + |quantity| × (fees per unit + slippage per unit)',description:'Simple estimate of explicit fees and per-unit slippage for a trade.',purpose:'Estimate the cost drag from fees and execution slippage.',fields:[field('commission','C · Fixed commission','Fixed commission for the trade.','dollars','1'),field('quantity','Q · Quantity','Shares or contracts traded.','units','10'),field('fees','f · Fees per unit','Exchange and regulatory fees per unit.','dollars per unit','0.02'),field('slippage','s · Slippage per unit','Estimated adverse execution cost per unit.','dollars per unit','0.03')],calculate:v=>[result('Estimated transaction cost',n(v,'commission','Commission')+Math.abs(n(v,'quantity','Quantity'))*(n(v,'fees','Fees per unit')+n(v,'slippage','Slippage per unit')),'dollars')]
  },
  {
    id:'portfolio-net-delta',name:'Portfolio net delta exposure',category:'Portfolio & Risk',formula:'Net delta shares = Σ (Δᵢ × Qᵢ × Mᵢ)',description:'Aggregate share-equivalent delta exposure across positions.',purpose:'Combine option positions into a single directional exposure estimate.',fields:[field('deltas','Δᵢ · Position deltas','Comma separated signed deltas.','ratio series','0.55, -0.30, 0.20','series'),field('quantities','Qᵢ · Position quantities','Comma separated signed quantities matching the delta list.','units series','3, 2, -1','series'),field('multipliers','Mᵢ · Contract multipliers','Comma separated multipliers matching the delta list.','units series','100, 100, 100','series')],calculate:v=>{const {x:d,y:q}=paired(v,'deltas','quantities','Deltas','Quantities'),m=series(v,'multipliers','Multipliers');if(m.length!==d.length)throw new Error('Enter one multiplier for each position.');return[result('Net delta-equivalent shares',d.reduce((s,x,i)=>s+x*q[i]*m[i],0),'shares')];}
  },
];

const STORAGE_KEY = 'quantlab_equation_workbench_v1';
const VAULT_KEY = 'quantlab_equation_results_vault_v1';
type VaultEntry = { id: string; equationId: string; name: string; category: string; formula: string; createdAt: string; inputs: Array<{ label: string; value: string; unit: string }>; results: EquationResult[] };
function readVault(): VaultEntry[] { try { const value = JSON.parse(localStorage.getItem(VAULT_KEY) || '[]'); return Array.isArray(value) ? value.filter((item) => item && typeof item.id === 'string' && Array.isArray(item.results)) : []; } catch { return []; } }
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
  const [view, setView] = useState<'calculator' | 'vault'>('calculator');
  const [vault, setVault] = useState<VaultEntry[]>(() => readVault());
  const selected = EQUATIONS.find((item) => item.id === equationId) || EQUATIONS[0];
  const filtered = EQUATIONS.filter((item) => `${item.name} ${item.category} ${item.description} ${item.purpose || ''} ${item.formula} ${item.fields.map((input) => `${input.label} ${input.definition}`).join(' ')}`.toLowerCase().includes(search.trim().toLowerCase()));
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
  const saveResult = () => {
    if (!results) return;
    const entry: VaultEntry = { id: crypto.randomUUID(), equationId: selected.id, name: selected.name, category: selected.category, formula: selected.formula, createdAt: new Date().toISOString(), inputs: selected.fields.map((item) => ({ label: item.label, value: selectedValues[item.key] ?? '', unit: item.unit })), results };
    const next = [entry, ...vault];
    setVault(next);
    try { localStorage.setItem(VAULT_KEY, JSON.stringify(next)); } catch { setError('Saved in this session, but browser storage is unavailable.'); }
    setView('vault');
  };
  const deleteResult = (id: string) => {
    const next = vault.filter((entry) => entry.id !== id);
    setVault(next);
    try { localStorage.setItem(VAULT_KEY, JSON.stringify(next)); } catch { setError('Could not update browser storage.'); }
  };

  return (
    <section className="dc-panel space-y-3 p-4">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div><h2 className="text-sm font-semibold text-slate-100">Quant Equations</h2><p className="mt-1 text-[11px] text-slate-500">Browse {EQUATIONS.length} established finance and quant formulas by name or use, enter the symbols and save results to your browser vault.</p></div>
        <div className="flex gap-1 rounded border border-[var(--dc-border)] bg-[#0d1118] p-1">
          <button type="button" onClick={() => setView('calculator')} className={`rounded px-2.5 py-1.5 text-[10px] ${view === 'calculator' ? 'bg-violet-500/20 text-violet-200' : 'text-slate-400 hover:text-slate-200'}`}><Calculator className="mr-1 inline h-3 w-3" />Equation Calculator</button>
          <button type="button" onClick={() => setView('vault')} className={`rounded px-2.5 py-1.5 text-[10px] ${view === 'vault' ? 'bg-violet-500/20 text-violet-200' : 'text-slate-400 hover:text-slate-200'}`}><LibraryBig className="mr-1 inline h-3 w-3" />Results Vault ({vault.length})</button>
        </div>
      </div>
      {view === 'vault' ? <div className="space-y-2">
        {!vault.length && <div className="rounded border border-dashed border-[var(--dc-border)] p-6 text-center text-xs text-slate-500">No saved results yet. Calculate an equation, then choose Save result.</div>}
        {vault.map((entry) => <article key={entry.id} className="rounded border border-[var(--dc-border)] bg-[#0d1118] p-3">
          <div className="flex flex-wrap items-start justify-between gap-2"><div><h3 className="text-xs font-semibold text-slate-100">{entry.name}</h3><p className="text-[10px] text-slate-500">{entry.category} · {new Date(entry.createdAt).toLocaleString()}</p></div><button type="button" onClick={() => deleteResult(entry.id)} aria-label={`Delete saved ${entry.name} result`} className="inline-flex items-center gap-1 rounded px-2 py-1 text-[10px] text-rose-300 hover:bg-rose-500/10"><Trash2 className="h-3 w-3" />Delete</button></div>
          <div className="mt-2 overflow-x-auto rounded bg-black/20 px-2 py-1.5 font-mono text-[10px] text-violet-200">{entry.formula}</div>
          <div className="mt-2 grid gap-1 sm:grid-cols-2 lg:grid-cols-3">{entry.inputs.map((input) => <div key={input.label} className="text-[10px] text-slate-400">{input.label}: <span className="font-mono text-slate-200">{input.value}{input.unit ? ` ${input.unit}` : ''}</span></div>)}</div>
          <div className="mt-2 grid gap-2 sm:grid-cols-2 lg:grid-cols-4">{entry.results.map((item) => <div key={item.label} className="dc-subpanel rounded p-2"><div className="text-[10px] text-slate-500">{item.label}</div><div className="font-mono text-xs text-slate-100">{formatResult(item.value)} <span className="text-[9px] text-slate-400">{item.unit}</span></div></div>)}</div>
        </article>)}
      </div> : <>
        <div className="flex min-w-[260px] flex-1 flex-wrap gap-2 sm:max-w-xl">
          <label className="flex min-w-[160px] flex-1 items-center gap-2 rounded border border-[var(--dc-border)] bg-[#0d1118] px-2.5"><Search className="h-3.5 w-3.5 text-slate-500" /><input value={search} onChange={(event) => setSearch(event.target.value)} placeholder="Search by name or use…" aria-label="Search quant equations by name or purpose" className="min-w-0 flex-1 bg-transparent py-2 text-xs text-slate-100 outline-none placeholder:text-slate-600" /></label>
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
        {selected.purpose && <p className="mt-1 text-[10px] leading-relaxed text-slate-400"><span className="text-slate-300">Used for:</span> {selected.purpose}</p>}
        {selected.source && <a href={selected.source.url} target="_blank" rel="noreferrer" className="mt-1 inline-block text-[10px] text-violet-300 underline decoration-violet-300/40 underline-offset-2">Reference: {selected.source.label}</a>}
      </div>

      <details className="rounded border border-[var(--dc-border)] bg-[#0d1118] px-3 py-2"><summary className="cursor-pointer text-[11px] font-medium text-slate-200">Symbols and variables ({selected.fields.length})</summary><div className="mt-2 grid gap-1 sm:grid-cols-2">{selected.fields.map((item) => <p key={item.key} className="text-[10px] leading-relaxed text-slate-400"><span className="font-medium text-violet-200">{item.label}</span> — {item.definition}{item.unit ? ` Unit: ${item.unit}.` : ''}</p>)}</div></details>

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
        {results && <button type="button" onClick={saveResult} className="inline-flex items-center gap-1.5 rounded border border-violet-400/30 px-3 py-1.5 text-xs font-semibold text-violet-200 hover:bg-violet-500/10"><Save className="h-3.5 w-3.5" /> Save result</button>}
        {error && <p role="alert" className="text-[11px] text-rose-300">{error}</p>}
      </div>
      {results && <div aria-live="polite" className="grid gap-2 sm:grid-cols-2 lg:grid-cols-4">{results.map((item) => <div key={item.label} className="dc-subpanel min-w-0 rounded p-2.5"><div className="text-[10px] text-slate-500">{item.label}</div><div className="mt-1 truncate font-mono text-sm font-semibold text-slate-100">{formatResult(item.value)} <span className="text-[10px] text-slate-400">{item.unit}</span></div></div>)}</div>}
      </>}
    </section>
  );
}

