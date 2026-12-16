// Reads an outlet's own section page (e.g. a "Uttar Pradesh" page) for stories
// its RSS feed leaves out. Works only for pages whose headlines are in the HTML
// the server sends; pages that fill themselves in with JavaScript give nothing.
// It reads one page per section per run, honours robots.txt, and keeps only
// headline + link (the story text is never copied).

import { decodeEntities, fetchText, sleep, stripHtml } from "./rss.mjs";

/** Minimal robots.txt check for "*" and our own name. Longest matching rule wins. */
export function robotsAllows(robotsTxt, path, agent = "citypulse") {
  const groups = [];
  let cur = null;
  for (const raw of robotsTxt.split(/\r?\n/)) {
    const line = raw.replace(/#.*/, "").trim();
    const m = /^([a-z-]+)\s*:\s*(.*)$/i.exec(line);
    if (!m) continue;
    const key = m[1].toLowerCase();
    const val = m[2].trim();
    if (key === "user-agent") {
      if (!cur || cur.rules.length) groups.push((cur = { agents: [], rules: [] }));
      cur.agents.push(val.toLowerCase());
    } else if (cur && (key === "allow" || key === "disallow")) {
      cur.rules.push({ allow: key === "allow", path: val });
    }
  }
  const mine = groups.filter((g) => g.agents.some((a) => a !== "*" && agent.includes(a)));
  const chosen = mine.length ? mine : groups.filter((g) => g.agents.includes("*"));
  let best = null;
  for (const g of chosen) {
    for (const r of g.rules) {
      if (!r.path) continue; // empty Disallow allows everything
      const re = new RegExp(
        "^" + r.path.replace(/[.+^${}()|[\]\\]/g, "\\$&").replace(/\*/g, ".*").replace(/\\\$$/, "$"),
      );
      if (re.test(path) && (!best || r.path.length >= best.path.length)) best = r;
    }
  }
  return best ? best.allow : true;
}

/**
 * Pull article links out of listing-page HTML.
 * `pattern` is a regular expression (string) the link's path must match, e.g.
 * "/local/uttar-pradesh/.+-\\d+\\.html" — this is what tells articles apart
 * from menus, tags and ads.
 */
export function extractLinks(html, baseUrl, pattern, { minTitleLength = 20 } = {}) {
  const re = new RegExp(pattern);
  const seen = new Set();
  const out = [];
  for (const m of html.matchAll(/<a\b([^>]*)>([\s\S]*?)<\/a>/gi)) {
    const href = /\bhref\s*=\s*["']([^"']+)["']/i.exec(m[1]);
    if (!href) continue;
    let url;
    try {
      url = new URL(decodeEntities(href[1]), baseUrl);
    } catch {
      continue;
    }
    if (!/^https?:$/.test(url.protocol)) continue;
    url.hash = "";
    if (!re.test(url.pathname)) continue;
    const label = /\b(?:title|aria-label)\s*=\s*["']([^"']+)["']/i.exec(m[1]);
    // Use the visible text, or the title/aria-label attribute when that is longer
    // (image links and icon buttons often carry the real headline there).
    const text = stripHtml(m[2]);
    const attr = label ? decodeEntities(label[1]).trim() : "";
    const title = attr.length > text.length ? attr : text;
    if (title.length < minTitleLength || seen.has(url.href)) continue;
    seen.add(url.href);
    out.push({ title, link: url.href });
  }
  return out;
}

/** Publish time from an article page's meta tags / JSON-LD / <time>; null if absent. */
export function extractPublished(html) {
  const pats = [
    /<meta[^>]+(?:property|name)=["'](?:article:published_time|og:published_time|pubdate|publish-date|datePublished)["'][^>]*content=["']([^"']+)["']/i,
    /<meta[^>]+content=["']([^"']+)["'][^>]*(?:property|name)=["'](?:article:published_time|og:published_time|pubdate|publish-date|datePublished)["']/i,
    /"datePublished"\s*:\s*"([^"]+)"/i,
    /<time[^>]+datetime=["']([^"']+)["']/i,
  ];
  for (const p of pats) {
    const m = p.exec(html);
    if (m && !Number.isNaN(Date.parse(m[1]))) return m[1];
  }
  return null;
}

const robotsCache = new Map();
async function allowedByRobots(url, fetcher) {
  const u = new URL(url);
  if (!robotsCache.has(u.origin)) {
    robotsCache.set(
      u.origin,
      fetcher(`${u.origin}/robots.txt`, { retries: 0, timeoutMs: 8000 }).catch(() => ""),
    );
  }
  return robotsAllows(await robotsCache.get(u.origin), u.pathname + u.search);
}

/**
 * Fetch one section page and return RSS-like items ({title, link, pubDate}).
 * `keep(title)` is the caller's cheap filter (keywords/city) so that only
 * promising stories cost an extra request for their publish time.
 */
export async function fetchSection(section, { keep, maxArticleFetches = 40, fetcher = fetchText } = {}) {
  if (!(await allowedByRobots(section.url, fetcher))) {
    throw new Error("blocked by the site's robots.txt");
  }
  const html = await fetcher(section.url);
  const links = extractLinks(html, section.url, section.linkPattern, {
    minTitleLength: section.minTitleLength ?? 20,
  }).filter((l) => !keep || keep(l.title));

  const items = [];
  let fetched = 0;
  for (const l of links) {
    let pubDate = null;
    if (fetched < maxArticleFetches && (await allowedByRobots(l.link, fetcher))) {
      fetched++;
      try {
        pubDate = extractPublished(await fetcher(l.link, { retries: 0, timeoutMs: 10000 }));
      } catch {
        /* fall through to "now" */
      }
      await sleep(300);
    }
    // A story still listed on today's section page is recent even when its
    // own page gives no date, so fall back to now.
    items.push({ title: l.title, link: l.link, pubDate: pubDate || new Date().toUTCString(), source: "" });
  }
  return items;
}
