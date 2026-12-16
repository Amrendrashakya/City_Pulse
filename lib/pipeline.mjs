// Pure data pipeline: build queries, turn parsed feed items into tagged items,
// de-duplicate, and flag what is new since the last run. No network or disk.

import { createHash } from "node:crypto";
import { cleanTitle } from "./rss.mjs";
import { classifySector, detectCity, isNoise } from "./classify.mjs";

const GOOGLE_RSS = "https://news.google.com/rss/search";
const LANG_PARAMS = {
  en: "hl=en-IN&gl=IN&ceid=IN:en",
  hi: "hl=hi&gl=IN&ceid=IN:hi",
};

const quote = (w) => (/\s/.test(w) ? `"${w}"` : w);

export function googleNewsUrl(cityTerms, keywords, lang, days) {
  const q = `(${cityTerms.map(quote).join(" OR ")}) (${keywords
    .map(quote)
    .join(" OR ")}) when:${days}d`;
  return `${GOOGLE_RSS}?q=${encodeURIComponent(q)}&${LANG_PARAMS[lang]}`;
}

/** One Google News query per city x signal x language. */
export function buildQueries(config) {
  const out = [];
  for (const city of config.cities) {
    for (const [signal, def] of Object.entries(config.signals)) {
      for (const lang of config.languages) {
        const terms = city[lang];
        const keywords = def[lang];
        if (!terms?.length || !keywords?.length) continue;
        out.push({
          cityId: city.id,
          signal,
          lang,
          label: `${city.name} / ${def.label} / ${lang}`,
          url: googleNewsUrl(terms, keywords, lang, config.windowDays),
        });
      }
    }
  }
  return out;
}

export function normTitle(t) {
  return t
    .toLowerCase()
    .replace(/[^\p{L}\p{N}\p{M}\s]/gu, " ")
    .replace(/\s+/g, " ")
    .trim();
}

export function itemId(title) {
  return createHash("sha1").update(normTitle(title)).digest("hex").slice(0, 12);
}

/**
 * Turn the parsed items of one feed into tagged items.
 * ctx: { cities, sectors, excludeRe, cutoffMs }  (all pre-compiled)
 */
export function processFeed(parsed, query, ctx) {
  const items = [];
  for (const p of parsed) {
    const title = cleanTitle(p.title, p.source);
    if (!title || !p.link) continue;

    const when = Date.parse(p.pubDate);
    if (Number.isNaN(when) || when < ctx.cutoffMs) continue;
    if (isNoise(title, ctx.excludeRe)) continue;

    // Google matches a city anywhere in the article body, so a story about
    // Gorakhpur can come back for a "Kanpur" search. Trust the headline: file the
    // story under the city it names, and drop it if it names none.
    const detected = detectCity(title, ctx.cities);
    if (!detected && ctx.requireCityInTitle !== false) continue;

    const sector = classifySector(title, ctx.sectors);
    items.push({
      id: itemId(title),
      title,
      link: p.link,
      source: p.source || "",
      published: new Date(when).toISOString(),
      city: detected || query.cityId,
      signal: query.signal,
      sector,
      // A "lead" is an opening story that names a recognisable business sector.
      lead: query.signal === "openings" && sector !== "Other",
      lang: query.lang,
    });
  }
  return items;
}

/** Same story from several queries/outlets collapses to one item. */
export function dedupe(items) {
  const byId = new Map();
  for (const it of items) {
    const prev = byId.get(it.id);
    // Prefer the openings version: it is the more actionable tag.
    if (!prev || (prev.signal !== "openings" && it.signal === "openings")) {
      byId.set(it.id, it);
    }
  }
  return Array.from(byId.values()).sort(
    (a, b) => Date.parse(b.published) - Date.parse(a.published),
  );
}

const ARCHIVE_DAYS = 30;

/**
 * Mark items first seen today as new, and remember every id's first-seen date.
 * archive: { ids: { [id]: "YYYY-MM-DD" } }. On the very first run nothing is
 * flagged new (everything would be, which says nothing).
 */
export function applyArchive(items, archive, today) {
  const ids = { ...(archive?.ids || {}) };
  const isFirstRun = Object.keys(ids).length === 0;

  for (const it of items) {
    if (!ids[it.id]) ids[it.id] = today;
    it.firstSeen = ids[it.id];
    it.isNew = !isFirstRun && it.firstSeen === today;
  }

  const keepAfter = Date.parse(today) - ARCHIVE_DAYS * 86400000;
  for (const [id, day] of Object.entries(ids)) {
    if (Date.parse(day) < keepAfter) delete ids[id];
  }
  return { archive: { ids }, isFirstRun };
}
