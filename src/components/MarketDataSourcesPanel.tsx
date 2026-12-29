import React, { useCallback, useEffect, useState } from 'react';
import { Activity, Download, FileUp, RefreshCw, Search } from 'lucide-react';

interface SourceRow {
  id: string;
  name: string;
  datasets: string[];
  symbols: string[];
  coverage: { from: string; to: string | null };
  license: string;
  delayedMinutes: number;
  availability: string;
  note: string;
  url?: string;
}
interface QueryResult { rows: Array<Record<string, unknown>>; sourceId: string; coverage: { from: string; to: string }; nextCursor?: string; }

const defaultFrom = '2025-01-01';
const defaultTo = '2025-12-31';

export const MarketDataSourcesPanel: React.FC = () => {
  const [sources, setSources] = useState<SourceRow[]>([]);
  const [health, setHealth] = useState<Record<string, { ok: boolean; message?: string }> | null>(null);
  const [checking, setChecking] = useState(false);
  const [symbol, setSymbol] = useState('QQQ');
  const [from, setFrom] = useState(defaultFrom);
  const [to, setTo] = useState(defaultTo);
  const [result, setResult] = useState<QueryResult | null>(null);
  const [cursor, setCursor] = useState<string | undefined>();
  const [querying, setQuerying] = useState(false);
  const [message, setMessage] = useState('');
  const [importing, setImporting] = useState(false);

  useEffect(() => {
    void fetch('/api/market-data/sources').then((response) => response.json()).then((payload) => setSources(payload.sources || [])).catch(() => setSources([]));
  }, []);

  const checkHealth = useCallback(async () => {
    setChecking(true);
    try {
      const response = await fetch('/api/market-data/health');
      const payload = await response.json();
      setHealth(Object.fromEntries((payload.sources || []).map((item: { id: string; ok: boolean; message?: string }) => [item.id, item])));
    } catch {
      setHealth({ 'dubach-options': { ok: false, message: 'Health check failed' } });
    } finally { setChecking(false); }
  }, []);

  const runQuery = useCallback(async (nextCursor?: string) => {
    setQuerying(true);
    setMessage('');
    const params = new URLSearchParams({ symbol, from, to, limit: '500' });
    if (nextCursor) params.set('cursor', nextCursor);
    try {
      const response = await fetch(`/api/market-data/options-history?${params}`);
      const payload = await response.json();
      if (!response.ok) throw new Error(payload.error || 'Query failed');
      setResult((previous) => nextCursor && previous ? { ...payload, rows: [...previous.rows, ...payload.rows] } : payload);
      setCursor(payload.nextCursor);
    } catch (error) {
      setMessage(error instanceof Error ? error.message : 'Remote query failed');
    } finally { setQuerying(false); }
  }, [symbol, from, to]);

  const importCsv = useCallback(async (file?: File) => {
    if (!file) return;
    setImporting(true);
    setMessage('');
    try {
      const csv = await file.text();
      const response = await fetch('/api/market-data/import-options-csv', {
        method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ csv }),
      });
      const payload = await response.json();
      if (!response.ok) throw new Error(payload.error || 'Import failed');
      setMessage(`Imported ${payload.added.toLocaleString()} new option rows. ${payload.total.toLocaleString()} rows are in the local archive.`);
    } catch (error) {
      setMessage(error instanceof Error ? error.message : 'CSV import failed');
    } finally { setImporting(false); }
  }, []);

  const downloadPage = () => {
    if (!result) return;
    const blob = new Blob([JSON.stringify(result.rows, null, 2)], { type: 'application/json' });
    const link = document.createElement('a');
    link.href = URL.createObjectURL(blob);
    link.download = `${symbol}_options_${result.coverage.from}_${result.coverage.to}.json`;
    link.click();
    URL.revokeObjectURL(link.href);
  };

  return (
    <section className="dc-panel p-4 space-y-4">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div>
          <h3 className="text-sm font-semibold text-slate-100">Market data sources</h3>
          <p className="mt-1 text-xs text-slate-400">Clear source coverage, access limits, and delay labels. No paid keys or hosted collector are used.</p>
        </div>
        <button type="button" onClick={() => void checkHealth()} disabled={checking} className="inline-flex items-center gap-1.5 rounded border border-[var(--dc-border)] dc-subpanel px-2.5 py-1.5 text-xs text-slate-200 disabled:opacity-50">
          <Activity className={`h-3.5 w-3.5 ${checking ? 'animate-pulse' : ''}`} /> {checking ? 'Checking…' : 'Check live sources'}
        </button>
      </div>

      <div className="grid gap-2 md:grid-cols-2 xl:grid-cols-3">
        {sources.map((source) => {
          const probe = health?.[source.id];
          const statusText = probe ? (probe.ok ? 'Reachable' : 'Unavailable') : source.availability.replace('_', ' ');
          const statusClass = probe ? (probe.ok ? 'text-emerald-300' : 'text-rose-300') : source.availability === 'ready' ? 'text-sky-300' : source.availability === 'manual_import' ? 'text-amber-300' : 'text-slate-400';
          return (
            <article key={source.id} className="rounded border border-[var(--dc-border)] bg-[#0d1118] p-3">
              <div className="flex items-start justify-between gap-2">
                <div className="text-xs font-semibold text-slate-100">{source.name}</div>
                <span className={`shrink-0 text-[10px] uppercase ${statusClass}`}>{statusText}</span>
              </div>
              <div className="mt-1 text-[10px] text-slate-400">
                {source.datasets.length ? source.datasets.join(', ') : 'Health checks'} · {source.symbols.length ? source.symbols.join(', ') : '—'} · {source.license}
                {source.delayedMinutes > 0 && <span className="ml-1 rounded bg-amber-400/10 px-1.5 py-0.5 text-amber-300">Delayed {source.delayedMinutes}m</span>}
              </div>
              <p className="mt-2 text-[11px] leading-relaxed text-slate-400">{source.note}</p>
              {source.url && <a className="mt-2 inline-block text-[10px] text-violet-300 hover:text-violet-200" href={source.url} target="_blank" rel="noreferrer">Source details ↗</a>}
              {probe?.message && <div className="mt-1 text-[10px] text-slate-500">{probe.message}</div>}
            </article>
          );
        })}
      </div>

      <div className="grid gap-3 xl:grid-cols-[1fr_1fr]">
        <div className="rounded border border-[var(--dc-border)] bg-[#0d1118] p-3 space-y-2">
          <div className="text-xs font-semibold text-slate-200">Remote daily options history · SPY / QQQ / IWM</div>
          <div className="text-[10px] text-slate-500">MIT-licensed Parquet is queried with DuckDB HTTP range reads. Coverage ends 2025-12-31.</div>
          <div className="flex flex-wrap items-end gap-2">
            <label className="text-[10px] text-slate-400">Ticker<select value={symbol} onChange={(event) => setSymbol(event.target.value)} className="mt-1 block rounded border border-[var(--dc-border)] bg-[#111722] px-2 py-1.5 text-xs text-slate-100"><option>QQQ</option><option>SPY</option><option>IWM</option></select></label>
            <label className="text-[10px] text-slate-400">From<input type="date" value={from} min={symbol === 'QQQ' ? '2011-01-01' : '2008-01-01'} max="2025-12-31" onChange={(event) => setFrom(event.target.value)} className="mt-1 block rounded border border-[var(--dc-border)] bg-[#111722] px-2 py-1.5 text-xs text-slate-100" /></label>
            <label className="text-[10px] text-slate-400">To<input type="date" value={to} min={symbol === 'QQQ' ? '2011-01-01' : '2008-01-01'} max="2025-12-31" onChange={(event) => setTo(event.target.value)} className="mt-1 block rounded border border-[var(--dc-border)] bg-[#111722] px-2 py-1.5 text-xs text-slate-100" /></label>
            <button type="button" onClick={() => { setResult(null); setCursor(undefined); void runQuery(); }} disabled={querying} className="inline-flex items-center gap-1.5 rounded bg-violet-600 px-3 py-2 text-xs font-semibold text-white disabled:opacity-50"><Search className="h-3.5 w-3.5" />{querying ? 'Querying…' : 'Query'}</button>
          </div>
          {result && <div className="flex flex-wrap items-center gap-2 text-[10px] text-slate-400"><span>{result.rows.length.toLocaleString()} rows · {result.coverage.from} to {result.coverage.to}</span><button type="button" onClick={downloadPage} className="inline-flex items-center gap-1 rounded border border-[var(--dc-border)] px-2 py-1 text-slate-200"><Download className="h-3 w-3" />Download page</button>{cursor && <button type="button" onClick={() => void runQuery(cursor)} disabled={querying} className="inline-flex items-center gap-1 rounded border border-[var(--dc-border)] px-2 py-1 text-slate-200"><RefreshCw className="h-3 w-3" />Load next page</button>}</div>}
          {result && <div className="max-h-36 overflow-auto rounded border border-[var(--dc-border)]"><table className="w-full text-left text-[10px]"><thead className="sticky top-0 bg-[#111722] text-slate-400"><tr>{['Date', 'Expiry', 'Type', 'Strike', 'OI', 'IV'].map((heading) => <th key={heading} className="px-2 py-1.5">{heading}</th>)}</tr></thead><tbody>{result.rows.slice(-12).map((row, index) => <tr key={`${row.ts}-${row.expiry}-${row.right}-${row.strike}-${index}`} className="border-t border-[var(--dc-border)] text-slate-300"><td className="px-2 py-1">{String(row.ts).slice(0, 10)}</td><td className="px-2 py-1">{String(row.expiry)}</td><td className="px-2 py-1">{String(row.right)}</td><td className="px-2 py-1">{String(row.strike)}</td><td className="px-2 py-1">{String(row.openInterest ?? '—')}</td><td className="px-2 py-1">{String(row.iv ?? '—')}</td></tr>)}</tbody></table></div>}
        </div>
        <div className="rounded border border-[var(--dc-border)] bg-[#0d1118] p-3 space-y-2">
          <div className="text-xs font-semibold text-slate-200">Offline options CSV import</div>
          <p className="text-[10px] leading-relaxed text-slate-500">Import a file you are allowed to use. Rows are normalized to UTC, deduplicated, and saved as a compact local archive. Source licensing remains your responsibility.</p>
          <label className="inline-flex cursor-pointer items-center gap-1.5 rounded border border-[var(--dc-border)] px-3 py-2 text-xs text-slate-200 hover:border-violet-400/50">
            <FileUp className={`h-3.5 w-3.5 ${importing ? 'animate-pulse' : ''}`} />{importing ? 'Importing…' : 'Choose options CSV'}
            <input type="file" accept=".csv,text/csv" className="hidden" disabled={importing} onChange={(event) => { void importCsv(event.target.files?.[0]); event.target.value = ''; }} />
          </label>
          {message && <div className="text-[11px] text-slate-300">{message}</div>}
        </div>
      </div>
    </section>
  );
};

