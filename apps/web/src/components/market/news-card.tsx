import type { NewsItem } from "@/lib/news";

function timeAgo(iso: string, now: number) {
  const mins = Math.max(0, Math.round((now - Date.parse(iso)) / 60000));
  if (mins < 60) return `${mins}m ago`;
  const hrs = Math.round(mins / 60);
  if (hrs < 24) return `${hrs}h ago`;
  return `${Math.round(hrs / 24)}d ago`;
}

/** Square card; the whole card links to the article in a new tab. */
export function NewsCard({ item, now }: { item: NewsItem; now: number }) {
  return (
    <a
      href={item.url}
      target="_blank"
      rel="noopener noreferrer"
      className="glass group relative block aspect-square overflow-hidden rounded-2xl transition duration-200 hover:-translate-y-0.5 hover:border-white/25"
    >
      {item.image ? (
        // External images from many hosts, so a plain <img> rather than next/image.
        // eslint-disable-next-line @next/next/no-img-element
        <img
          src={item.image}
          alt=""
          loading="lazy"
          referrerPolicy="no-referrer"
          className="absolute inset-0 h-full w-full object-cover opacity-70 transition duration-500 group-hover:scale-105 group-hover:opacity-90"
        />
      ) : (
        <div className="absolute inset-0 bg-[radial-gradient(circle_at_30%_20%,rgb(56_189_248/0.25),transparent_60%),radial-gradient(circle_at_80%_90%,rgb(168_85_247/0.25),transparent_55%)]" />
      )}
      <div className="absolute inset-0 bg-gradient-to-t from-[#05070d] via-[#05070d]/70 to-transparent" />
      <div className="relative flex h-full flex-col justify-between p-4">
        <span className="glass self-start rounded-full px-2.5 py-1 text-[11px] font-medium text-white/85">
          {item.source}
        </span>
        <div>
          <h3 className="line-clamp-4 text-sm font-semibold leading-snug text-white group-hover:text-accent">
            {item.title}
          </h3>
          <div className="mt-2 flex items-center justify-between text-[11px] text-white/50">
            <span>{timeAgo(item.publishedAt, now)}</span>
            <span className="opacity-0 transition group-hover:opacity-100">Read ↗</span>
          </div>
        </div>
      </div>
    </a>
  );
}
