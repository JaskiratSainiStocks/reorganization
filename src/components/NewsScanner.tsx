import { useCallback, useEffect, useMemo, useState } from 'react';
import { ExternalLink, RefreshCw, Search } from 'lucide-react';
import { guardedFetch } from '../lib/fetchGuard';

interface NewsItem {
  id: string;
  title: string;
  summary: string;
  url: string;
  source: string;
  publishedAt: string | null;
}

interface SourceStatus {
  id: string;
  name: string;
  ok: boolean;
  itemCount: number;
  error?: string;
}

const SOURCES = [
  { id: 'cnbc', label: 'CNBC Top News' },
  { id: 'bloomberg', label: 'Bloomberg Markets' },
  { id: 'nasdaq', label: 'Nasdaq Releases' },
  { id: 'sec', label: 'SEC Press Releases' },
  { id: 'google', label: 'Google News' },
];

function defaultNewsQuery(symbol: string): string {
  if (symbol === 'NQ' || symbol === 'NDX') return 'Nasdaq OR futures OR Federal Reserve';
  if (symbol === 'ES') return 'S&P 500 OR futures OR Federal Reserve';
  if (symbol === 'GC') return 'gold OR futures OR Federal Reserve';
  if (symbol === 'BTC') return 'bitcoin OR crypto';
  return symbol;
}

function timeLabel(value: string | null): string {
  if (!value) return 'Time unavailable';
  const date = new Date(value);
  if (!Number.isFinite(date.getTime())) return 'Time unavailable';
  return date.toLocaleString(undefined, { month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit' });
}

export function NewsScanner({ defaultSymbol }: { defaultSymbol: string }) {
  const [query, setQuery] = useState(() => localStorage.getItem('quantlab_news_query_v1') || defaultNewsQuery(defaultSymbol));
  const [enabled, setEnabled] = useState<string[]>(() => {
    try {
      const saved = JSON.parse(localStorage.getItem('quantlab_news_sources_v1') || 'null') as string[] | null;
      return Array.isArray(saved) ? saved.filter((id) => SOURCES.some((source) => source.id === id)) : SOURCES.map((source) => source.id);
    } catch {
      return SOURCES.map((source) => source.id);
    }
  });
  const [items, setItems] = useState<NewsItem[]>([]);
  const [statuses, setStatuses] = useState<SourceStatus[]>([]);
  const [fetchedAt, setFetchedAt] = useState<string | null>(null);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState('');

  useEffect(() => {
    try {
      localStorage.setItem('quantlab_news_query_v1', query);
      localStorage.setItem('quantlab_news_sources_v1', JSON.stringify(enabled));
    } catch {
      // Keep the scanner usable when browser storage is unavailable.
    }
  }, [enabled, query]);

  const load = useCallback(async () => {
    if (!enabled.length) {
      setItems([]);
      setStatuses([]);
      return;
    }
    setLoading(true);
    setError('');
    try {
      const params = new URLSearchParams({ q: query.trim(), sources: enabled.join(',') });
      const response = await guardedFetch(`/api/news?${params.toString()}`);
      if (!response) return;
      if (!response.ok) throw new Error(`News request failed (${response.status})`);
      const data = await response.json() as {
        articles?: NewsItem[];
        sources?: SourceStatus[];
        fetchedAt?: string;
      };
      setItems(Array.isArray(data.articles) ? data.articles : []);
      setStatuses(Array.isArray(data.sources) ? data.sources : []);
      setFetchedAt(data.fetchedAt || new Date().toISOString());
    } catch (err) {
      setError(err instanceof Error ? err.message : 'News feeds are unavailable.');
    } finally {
      setLoading(false);
    }
  }, [enabled, query]);

  useEffect(() => {
    void load();
    const timer = window.setInterval(() => void load(), 30_000);
    return () => window.clearInterval(timer);
  }, [load]);

  const visibleItems = useMemo(() => {
    const terms = query.toLowerCase().split(/[\s,]+/).filter((term) => term.length > 1);
    if (!terms.length) return items;
    return items.filter((item) => {
      const text = `${item.title} ${item.summary}`.toLowerCase();
      return terms.some((term) => text.includes(term));
    });
  }, [items, query]);

  const toggleSource = (id: string) => {
    setEnabled((previous) => previous.includes(id) ? previous.filter((item) => item !== id) : [...previous, id]);
  };

  return (
    <div className="space-y-4">
      <section className="dc-panel p-4 space-y-3">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div>
            <h2 className="text-sm font-semibold text-slate-900 dark:text-slate-100">Market News Scanner</h2>
            <p className="mt-1 text-[11px] text-slate-500 dark:text-slate-400">
              Public RSS headlines, refreshed every 30 seconds while this tab is open. Feed publication and delivery delays vary by source.
            </p>
          </div>
          <button
            type="button"
            onClick={() => void load()}
            disabled={loading}
            className="inline-flex items-center gap-1.5 rounded border border-[var(--dc-border)] dc-subpanel px-2.5 py-1.5 text-xs font-medium text-slate-600 hover:text-sky-400 dark:text-slate-300 disabled:opacity-50"
          >
            <RefreshCw className={`h-3.5 w-3.5 ${loading ? 'animate-spin' : ''}`} /> Refresh
          </button>
        </div>
        <form
          className="flex flex-wrap gap-2"
          onSubmit={(event) => { event.preventDefault(); void load(); }}
        >
          <label className="flex min-w-[220px] flex-1 items-center gap-2 rounded border border-[var(--dc-border)] bg-white px-2.5 dark:bg-surface-1">
            <Search className="h-3.5 w-3.5 text-slate-500" />
            <input
              value={query}
              onChange={(event) => setQuery(event.target.value)}
              placeholder="Symbols or topics, e.g. NQ Fed inflation"
              className="w-full bg-transparent py-2 text-xs text-slate-900 outline-none dark:text-slate-100"
              aria-label="News symbols and topics"
            />
          </label>
          <button type="submit" className="rounded bg-sky-600 px-3 py-2 text-xs font-semibold text-white hover:bg-sky-500">
            Scan
          </button>
        </form>
        <div className="flex flex-wrap gap-1.5">
          {SOURCES.map((source) => (
            <label
              key={source.id}
              className={`inline-flex cursor-pointer items-center gap-1.5 rounded border px-2 py-1 text-[10px] ${
                enabled.includes(source.id)
                  ? 'border-sky-500/40 bg-sky-500/10 text-sky-300'
                  : 'border-[var(--dc-border)] text-slate-500'
              }`}
            >
              <input type="checkbox" checked={enabled.includes(source.id)} onChange={() => toggleSource(source.id)} className="accent-sky-500" />
              {source.label}
            </label>
          ))}
        </div>
        <div className="flex flex-wrap items-center gap-x-3 gap-y-1 text-[10px] text-slate-500">
          <span>{visibleItems.length} headlines</span>
          {fetchedAt && <span>Last scan {timeLabel(fetchedAt)}</span>}
          {statuses.map((status) => (
            <span key={status.id} title={status.error || `${status.itemCount} items`} className={status.ok ? 'text-emerald-500' : 'text-rose-400'}>
              {status.name}: {status.ok ? `${status.itemCount} items` : 'unavailable'}
            </span>
          ))}
        </div>
      </section>

      {error && <div className="rounded border border-rose-500/40 bg-rose-500/10 px-3 py-2 text-xs text-rose-300">{error}</div>}

      <section className="dc-panel divide-y divide-[var(--dc-border)]">
        {visibleItems.length ? visibleItems.map((item) => (
          <article key={item.id} className="p-3.5">
            <div className="mb-1 flex flex-wrap items-center gap-x-2 gap-y-1 text-[10px] text-slate-500">
              <span className="font-semibold text-sky-400">{item.source}</span>
              <span>{timeLabel(item.publishedAt)}</span>
            </div>
            <a href={item.url} target="_blank" rel="noreferrer" className="group inline-flex items-start gap-1.5 text-sm font-medium text-slate-900 hover:text-sky-500 dark:text-slate-100 dark:hover:text-sky-300">
              <span>{item.title}</span><ExternalLink className="mt-0.5 h-3 w-3 shrink-0 opacity-50 group-hover:opacity-100" />
            </a>
            {item.summary && <p className="mt-1.5 text-xs leading-relaxed text-slate-500 dark:text-slate-400">{item.summary}</p>}
          </article>
        )) : (
          <div className="p-8 text-center text-xs text-slate-500">{loading ? 'Loading feeds…' : 'No matching headlines from the selected sources.'}</div>
        )}
      </section>
    </div>
  );
}
