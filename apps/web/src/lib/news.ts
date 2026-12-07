// Recent market news for the home page.
// Alpaca's news API when keys are set, otherwise free public RSS feeds.
export interface NewsItem {
  id: string;
  title: string;
  url: string;
  source: string;
  image: string | null;
  publishedAt: string; // ISO
}

export type NewsSource = "alpaca" | "rss" | "none";

const RSS_FEEDS = [
  { source: "MarketWatch", url: "https://feeds.content.dowjones.io/public/rss/mw_topstories" },
  { source: "CNBC", url: "https://search.cnbc.com/rs/search/combinedcms/view.xml?partnerId=wrss01&id=100003114" },
  { source: "Investing.com", url: "https://www.investing.com/rss/news_25.rss" },
];

const TTL_MS = 10 * 60 * 1000;
let cache: { at: number; value: { source: NewsSource; items: NewsItem[] } } | null = null;
const unavailableImageHosts = new Set(["content-media.investing.com"]);

function usableImage(value: string | null | undefined) {
  if (!value) return null;
  try {
    const url = new URL(value);
    return url.protocol === "https:" && !unavailableImageHosts.has(url.hostname) ? url.toString() : null;
  } catch {
    return null;
  }
}

const decode = (s: string) =>
  s
    .replace(/^<!\[CDATA\[|\]\]>$/g, "")
    .replace(/&amp;/g, "&")
    .replace(/&lt;/g, "<")
    .replace(/&gt;/g, ">")
    .replace(/&quot;/g, '"')
    .replace(/&#39;|&apos;/g, "'")
    .replace(/&#x([0-9a-f]+);/gi, (_, h) => String.fromCodePoint(parseInt(h, 16)))
    .replace(/&#(\d+);/g, (_, n) => String.fromCodePoint(Number(n)))
    .trim();

function tag(xml: string, name: string) {
  const m = xml.match(new RegExp(`<${name}[^>]*>([\\s\\S]*?)</${name}>`));
  return m ? decode(m[1]!) : null;
}

function image(xml: string) {
  const m = xml.match(/<(?:media:content|media:thumbnail|enclosure)[^>]*url="([^"]+)"[^>]*>/);
  return m ? decode(m[1]!) : null;
}

function parseDate(s: string | null) {
  if (!s) return null;
  // Investing.com sends "YYYY-MM-DD HH:mm:ss" without a zone; treat it as UTC.
  const d = new Date(/^\d{4}-\d{2}-\d{2} \d/.test(s) ? s.replace(" ", "T") + "Z" : s);
  return Number.isNaN(d.getTime()) ? null : d.toISOString();
}

async function fetchFeed(feed: (typeof RSS_FEEDS)[number]): Promise<NewsItem[]> {
  const res = await fetch(feed.url, {
    headers: { "User-Agent": "PaperTerminal/0.1 (+news reader)" },
    signal: AbortSignal.timeout(6000),
    cache: "no-store",
  });
  if (!res.ok) throw new Error(`${feed.source} ${res.status}`);
  const xml = await res.text();
  return [...xml.matchAll(/<item>([\s\S]*?)<\/item>/g)].flatMap(([, item]) => {
    const title = tag(item!, "title");
    const url = tag(item!, "link");
    const publishedAt = parseDate(tag(item!, "pubDate"));
    if (!title || !url?.startsWith("https://") || !publishedAt) return [];
    return [{ id: url, title, url, source: feed.source, image: usableImage(image(item!)), publishedAt }];
  });
}

interface AlpacaNews {
  id: number;
  headline: string;
  url: string;
  source: string;
  created_at: string;
  images: { size: string; url: string }[];
}

async function fetchAlpaca(keyId: string, secret: string): Promise<NewsItem[]> {
  const res = await fetch("https://data.alpaca.markets/v1beta1/news?limit=20&sort=desc", {
    headers: { "APCA-API-KEY-ID": keyId, "APCA-API-SECRET-KEY": secret },
    signal: AbortSignal.timeout(6000),
    cache: "no-store",
  });
  if (!res.ok) throw new Error(`Alpaca news ${res.status}`);
  const { news } = (await res.json()) as { news: AlpacaNews[] };
  return news
    .filter((n) => n.url)
    .map((n) => ({
      id: String(n.id),
      title: n.headline,
      url: n.url,
      source: n.source.charAt(0).toUpperCase() + n.source.slice(1),
      image: usableImage((n.images.find((i) => i.size === "large") ?? n.images[0])?.url),
      publishedAt: n.created_at,
    }));
}

/** Up to `limit` recent stories, newest first, cached in memory for 10 minutes. */
export async function getNews(limit = 12): Promise<{ source: NewsSource; items: NewsItem[]; now: number }> {
  const now = Date.now(); // returned so pages can show "5m ago" without reading the clock in render
  if (cache && now - cache.at < TTL_MS) return { ...cache.value, items: cache.value.items.slice(0, limit), now };

  let value: { source: NewsSource; items: NewsItem[] } = { source: "none", items: [] };
  const { ALPACA_API_KEY_ID, ALPACA_API_SECRET_KEY } = process.env;
  if (ALPACA_API_KEY_ID && ALPACA_API_SECRET_KEY) {
    try {
      const items = await fetchAlpaca(ALPACA_API_KEY_ID, ALPACA_API_SECRET_KEY);
      if (items.length) value = { source: "alpaca", items };
    } catch (err) {
      console.warn("[news] Alpaca failed, using RSS:", (err as Error).message);
    }
  }
  if (value.source === "none") {
    const results = await Promise.allSettled(RSS_FEEDS.map(fetchFeed));
    const seen = new Set<string>();
    const items = results
      .flatMap((r) => (r.status === "fulfilled" ? r.value : []))
      .filter((n) => !seen.has(n.title) && seen.add(n.title))
      .sort((a, b) => b.publishedAt.localeCompare(a.publishedAt));
    if (items.length) value = { source: "rss", items };
  }
  const items = [
    ...value.items.filter((item) => item.image),
    ...value.items.filter((item) => !item.image),
  ];
  if (items.length) cache = { at: now, value: { ...value, items } };
  return { ...value, items: items.slice(0, limit), now };
}
