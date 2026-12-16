// Tiny, dependency-free RSS helpers (Google News, Google Trends, direct feeds).

const ENT = {
  "&lt;": "<",
  "&gt;": ">",
  "&quot;": '"',
  "&#39;": "'",
  "&apos;": "'",
  "&nbsp;": " ",
  "&amp;": "&",
};

function codePoint(n) {
  try {
    return String.fromCodePoint(n);
  } catch {
    return "";
  }
}

// Single pass, so "&amp;lt;" correctly becomes "&lt;" and not "<".
export function decodeEntities(s) {
  return s
    .replace(/&(?:lt|gt|quot|#39|apos|nbsp|amp);/g, (m) => ENT[m])
    .replace(/&#(\d+);/g, (_, n) => codePoint(Number(n)))
    .replace(/&#x([0-9a-f]+);/gi, (_, h) => codePoint(parseInt(h, 16)));
}

export function stripHtml(s) {
  return decodeEntities(s.replace(/<[^>]*>/g, " "))
    .replace(/\s+/g, " ")
    .trim();
}

const esc = (s) => s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");

/** Text of the first <tag> in a block. Handles CDATA and entity-escaped text. */
export function tagText(block, tag) {
  const re = new RegExp(`<${esc(tag)}(?:\\s[^>]*)?>([\\s\\S]*?)</${esc(tag)}>`, "i");
  const m = re.exec(block);
  if (!m) return "";
  const inner = m[1].trim();
  const cd = /^<!\[CDATA\[([\s\S]*?)\]\]>$/.exec(inner);
  return cd ? cd[1] : decodeEntities(inner);
}

/** Value of an attribute on the first <tag ...>. */
export function tagAttr(block, tag, attr) {
  const re = new RegExp(`<${esc(tag)}\\s[^>]*?${esc(attr)}="([^"]*)"`, "i");
  const m = re.exec(block);
  return m ? decodeEntities(m[1]) : "";
}

function itemBlocks(xml) {
  return Array.from(xml.matchAll(/<item(?:\s[^>]*)?>([\s\S]*?)<\/item>/gi), (m) => m[1]);
}

/** Parse an RSS 2.0 document into plain item objects. */
export function parseItems(xml) {
  return itemBlocks(xml).map((b) => ({
    title: stripHtml(tagText(b, "title")),
    link: tagText(b, "link").trim(),
    pubDate: tagText(b, "pubDate").trim(),
    source: stripHtml(tagText(b, "source")),
  }));
}

/** Parse the Google Trends "trending now" RSS feed. */
export function parseTrends(xml) {
  return itemBlocks(xml)
    .map((b) => ({
      query: stripHtml(tagText(b, "title")),
      traffic: tagText(b, "ht:approx_traffic").trim(),
      pubDate: tagText(b, "pubDate").trim(),
      newsTitle: stripHtml(tagText(b, "ht:news_item_title")),
      newsUrl: tagText(b, "ht:news_item_url").trim(),
      newsSource: stripHtml(tagText(b, "ht:news_item_source")),
    }))
    .filter((t) => t.query);
}

/** Google News titles end with " - Source Name"; drop that suffix. */
export function cleanTitle(title, source) {
  if (source && title.endsWith(` - ${source}`)) {
    return title.slice(0, -(source.length + 3)).trim();
  }
  return title;
}

const UA = "Mozilla/5.0 (compatible; CityPulse/1.0)";
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
export { sleep };

export async function fetchText(url, { timeoutMs = 20000, retries = 2 } = {}) {
  let last;
  for (let i = 0; i <= retries; i++) {
    const ac = new AbortController();
    const timer = setTimeout(() => ac.abort(), timeoutMs);
    try {
      const res = await fetch(url, {
        signal: ac.signal,
        headers: {
          "user-agent": UA,
          accept: "application/rss+xml, application/xml, text/xml, application/json, */*",
          "accept-language": "en-IN,en;q=0.9",
        },
      });
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      return await res.text();
    } catch (err) {
      last = new Error(err?.name === "AbortError" ? "timeout" : String(err?.message || err));
      if (i < retries) await sleep(800 * (i + 1));
    } finally {
      clearTimeout(timer);
    }
  }
  throw last;
}
