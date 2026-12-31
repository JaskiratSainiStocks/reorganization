export interface MarketNewsItem {
  id: string;
  title: string;
  summary: string;
  url: string;
  source: string;
  publishedAt: string | null;
}

export interface MarketNewsSourceStatus {
  id: string;
  name: string;
  ok: boolean;
  itemCount: number;
  error?: string;
}

const SOURCES = [
  { id: 'cnbc', name: 'CNBC Top News', url: 'https://www.cnbc.com/id/100003114/device/rss/rss.html' },
  { id: 'bloomberg', name: 'Bloomberg Markets', url: 'https://feeds.bloomberg.com/markets/news.rss' },
  { id: 'nasdaq', name: 'Nasdaq Releases', url: 'https://ir.nasdaq.com/rss/news-releases.xml?items=15' },
  { id: 'sec', name: 'SEC Press Releases', url: 'https://www.sec.gov/rss/news/press.xml' },
] as const;

const FEED_CACHE = new Map<string, { expiresAt: number; items: MarketNewsItem[]; status: MarketNewsSourceStatus }>();

function decodeXml(value: string): string {
  return value
    .replace(/^<!\[CDATA\[([\s\S]*?)\]\]>$/i, '$1')
    .replace(/<[^>]+>/g, ' ')
    .replace(/&nbsp;|&#160;/gi, ' ')
    .replace(/&amp;/gi, '&')
    .replace(/&quot;/gi, '"')
    .replace(/&apos;|&#39;/gi, "'")
    .replace(/&lt;/gi, '<')
    .replace(/&gt;/gi, '>')
    .replace(/&#(\d+);/g, (_match, code: string) => String.fromCodePoint(Number(code)))
    .replace(/&#x([\da-f]+);/gi, (_match, code: string) => String.fromCodePoint(Number.parseInt(code, 16)))
    .replace(/\s+/g, ' ')
    .trim();
}

function readTag(block: string, tagName: string): string {
  const escaped = tagName.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  const match = block.match(new RegExp(`<${escaped}(?:\\s[^>]*)?>([\\s\\S]*?)<\\/${escaped}\\s*>`, 'i'));
  return match?.[1] ? decodeXml(match[1]) : '';
}

function readLink(block: string): string {
  const atom = block.match(/<link\b[^>]*\bhref=["']([^"']+)["'][^>]*\/?\s*>/i)?.[1];
  return decodeXml(atom || readTag(block, 'link') || readTag(block, 'guid'));
}

function parseFeed(xml: string, source: string): MarketNewsItem[] {
  const items: MarketNewsItem[] = [];
  const matcher = /<(item|entry)\b[^>]*>([\s\S]*?)<\/\1\s*>/gi;
  let match: RegExpExecArray | null;
  while ((match = matcher.exec(xml)) && items.length < 100) {
    const block = match[2];
    const title = readTag(block, 'title');
    const url = readLink(block);
    if (!title || !/^https?:\/\//i.test(url)) continue;
    const dateText = readTag(block, 'pubDate') || readTag(block, 'published') || readTag(block, 'updated') || readTag(block, 'dc:date');
    const parsedDate = dateText ? Date.parse(dateText) : Number.NaN;
    // Some feeds escape HTML inside the summary, so decode once more to strip those tags too.
    const summary = decodeXml(readTag(block, 'description') || readTag(block, 'summary') || readTag(block, 'content'));
    items.push({
      id: `${source}:${url}`,
      title,
      summary: summary.slice(0, 500),
      url,
      source,
      publishedAt: Number.isFinite(parsedDate) ? new Date(parsedDate).toISOString() : null,
    });
  }
  return items;
}

function makeGoogleNewsUrl(query: string): string {
  const q = query.trim() || 'financial markets OR stocks OR futures';
  return `https://news.google.com/rss/search?q=${encodeURIComponent(q)}&hl=en-US&gl=US&ceid=US:en`;
}

export async function getMarketNews(query: string, enabledSources: string[]) {
  const selected = new Set(enabledSources);
  const feedList: Array<{ id: string; name: string; url: string }> = SOURCES
    .filter((source) => selected.has(source.id))
    .map((source) => ({ ...source }));
  if (selected.has('google')) {
    feedList.push({ id: 'google', name: 'Google News', url: makeGoogleNewsUrl(query) });
  }

  const results = await Promise.all(feedList.map(async (source) => {
    const cacheKey = `${source.id}:${source.url}`;
    const cached = FEED_CACHE.get(cacheKey);
    if (cached && cached.expiresAt > Date.now()) return { items: cached.items, status: cached.status };
    try {
      const response = await fetch(source.url, {
        headers: {
          Accept: 'application/rss+xml, application/atom+xml, application/xml, text/xml;q=0.9, */*;q=0.8',
          'User-Agent': 'QuantLab/1.0 market-news-reader',
        },
        signal: AbortSignal.timeout(6500),
      });
      if (!response.ok) throw new Error(`Feed returned HTTP ${response.status}`);
      const xml = await response.text();
      const items = parseFeed(xml, source.name);
      const status = { id: source.id, name: source.name, ok: true, itemCount: items.length } satisfies MarketNewsSourceStatus;
      FEED_CACHE.set(cacheKey, { expiresAt: Date.now() + 20_000, items, status });
      return {
        items,
        status,
      };
    } catch (error) {
      const message = error instanceof Error ? error.message : 'Feed unavailable';
      const status = { id: source.id, name: source.name, ok: false, itemCount: 0, error: message } satisfies MarketNewsSourceStatus;
      FEED_CACHE.set(cacheKey, { expiresAt: Date.now() + 8_000, items: [], status });
      return {
        items: [],
        status,
      };
    }
  }));

  const seen = new Set<string>();
  const articles = results
    .flatMap((result) => result.items)
    .filter((item) => {
      const normalized = item.title.toLocaleLowerCase().replace(/[^a-z0-9]+/g, ' ').trim();
      if (seen.has(normalized)) return false;
      seen.add(normalized);
      return true;
    })
    .sort((a, b) => (Date.parse(b.publishedAt || '') || 0) - (Date.parse(a.publishedAt || '') || 0))
    .slice(0, 120);

  return {
    fetchedAt: new Date().toISOString(),
    articles,
    sources: results.map((result) => result.status),
  };
}
