// Pure data pipeline: build queries, turn parsed feed items into tagged items,
// de-duplicate, and flag what is new since the last run. No network or disk.

import { createHash } from "node:crypto";
import { cleanTitle } from "./rss.mjs";
import { classifySector, detectCity, isNoise, makeMatcher } from "./classify.mjs";

const GOOGLE_RSS = "https://news.google.com/rss/search";
const LANG_PARAMS = {
  en: "hl=en-IN&gl=IN&ceid=IN:en",
  hi: "hl=hi&gl=IN&ceid=IN:hi",
};

const quote = (w) => (/\s/.test(w) ? `"${w}"` : w);

export function googleNewsUrl(cityTerms, keywords, lang, days, site) {
  const q = `(${cityTerms.map(quote).join(" OR ")}) (${keywords
    .map(quote)
    .join(" OR ")})${site ? ` site:${site}` : ""} when:${days}d`;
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
          // A signal can set "kind" to count as another signal (e.g. a separate
          // "retail" keyword batch whose stories are tagged as openings).
          signal: def.kind || signal,
          lang,
          label: `${city.name} / ${def.label} / ${lang}`,
          url: googleNewsUrl(terms, keywords, lang, config.windowDays),
        });
      }
    }
  }
  return out;
}

/**
 * One Google News search per outlet x city group x signal, limited to that
 * outlet with site:. Without these, a big outlet competes with ~190 others for
 * each search's ~100 results. Core cities get their own search; the other UP
 * cities share one (the city is then read from each headline).
 */
export function buildOutletQueries(config) {
  const cfg = config.outletSearches;
  if (!cfg?.outlets?.length) return [];
  const core = config.cities.filter((c) => c.tier === "core");
  const more = config.cities.filter((c) => c.tier !== "core");
  const groups = core.map((c) => ({ cityId: c.id, name: c.name, en: c.en, hi: c.hi }));
  if (more.length) {
    groups.push({
      cityId: null,
      name: "other UP cities",
      en: more.flatMap((c) => c.en),
      hi: more.flatMap((c) => c.hi),
    });
  }
  const out = [];
  for (const outlet of cfg.outlets) {
    for (const g of groups) {
      for (const [key, def] of Object.entries(config.signals)) {
        const terms = g[outlet.lang];
        const keywords = def[outlet.lang];
        if (!terms?.length || !keywords?.length) continue;
        out.push({
          cityId: g.cityId,
          signal: def.kind || key,
          lang: outlet.lang,
          local: false,
          label: `${outlet.name} / ${g.name} / ${def.label}`,
          url: googleNewsUrl(terms, keywords, outlet.lang, config.windowDays, outlet.site),
        });
      }
    }
  }
  return out;
}

/** Outlets' own section pages (see sections.mjs). */
export function buildSectionQueries(config) {
  return (config.sectionPages || [])
    .filter((s) => s.enabled !== false)
    .map((s) => ({
      kind: "section",
      section: s,
      cityId: s.city || null,
      signal: null,
      local: Boolean(s.city),
      lang: s.lang || "hi",
      label: `${s.label} (section page)`,
      sourceLabel: s.source || s.label,
      url: s.url,
    }));
}

/** Outlets' own RSS feeds. The signal is worked out from each headline. */
export function buildDirectQueries(config) {
  return (config.directFeeds || []).map((f) => ({
    cityId: f.city || null,
    signal: null,
    local: Boolean(f.city), // a city feed: trust the feed for the city
    lang: f.lang || "en",
    label: f.label,
    sourceLabel: f.source || f.label,
    url: f.url,
  }));
}

/** Matchers that decide a direct-feed headline's signal. Openings win ties. */
export function makeSignalMatchers(signals) {
  const byKind = new Map();
  for (const [key, def] of Object.entries(signals)) {
    const kind = def.kind || key;
    const words = [...(byKind.get(kind) || []), ...(def.en || []), ...(def.hi || [])];
    byKind.set(kind, words);
  }
  return Array.from(byKind, ([signal, words]) => ({ signal, re: makeMatcher(words) })).sort(
    (a, b) => (b.signal === "openings") - (a.signal === "openings"),
  );
}

export function detectSignal(title, matchers) {
  for (const m of matchers) if (m.re.test(title)) return m.signal;
  return null;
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

    // The headline itself must say "opening" or "discovery". Google matches the
    // search keywords anywhere in an article, so without this a crime or accident
    // story that merely mentions a launch would come back tagged as an opening.
    // Outlet feeds carry everything an outlet publishes, so they rely on this too.
    let signal = detectSignal(title, ctx.signalMatchers || []);
    if (!signal && ctx.requireKeywordInTitle === false) signal = query.signal;
    if (!signal) continue;
    // Fairs, festivals and exhibitions are events to cover, not business openings,
    // even though their headlines often say "inaugurated".
    if (ctx.eventRe && ctx.eventRe.test(title)) signal = "discoveries";

    // Google matches a city anywhere in the article body, so a story about
    // Gorakhpur can come back for a "Kanpur" search. Trust the headline: file the
    // story under the city it names, and drop it if it names none. A city-specific
    // outlet feed (e.g. Times of India Lucknow) is trusted for its own city.
    const detected = detectCity(title, ctx.cities);
    const city =
      detected ||
      (query.local || ctx.requireCityInTitle === false ? query.cityId : null);
    if (!city) continue;

    const sector = classifySector(title, ctx.sectors);
    items.push({
      id: itemId(title),
      title,
      link: p.link,
      source: p.source || query.sourceLabel || "",
      published: new Date(when).toISOString(),
      city,
      signal,
      sector,
      // A "lead" is an opening story that names a recognisable business sector.
      lead: signal === "openings" && sector !== "Other",
      lang: query.lang,
    });
  }
  return items;
}

const isGoogleLink = (l) => l.includes("news.google.com");

/** Same story from several queries/outlets collapses to one item. */
export function dedupe(items) {
  const byId = new Map();
  for (const it of items) {
    const prev = byId.get(it.id);
    if (!prev) {
      byId.set(it.id, it);
      continue;
    }
    // Prefer the openings version (the more actionable tag), and a direct
    // link to the outlet over a Google News redirect.
    const better =
      (prev.signal !== "openings" && it.signal === "openings") ||
      (prev.signal === it.signal && isGoogleLink(prev.link) && !isGoogleLink(it.link));
    if (better) {
      // Keep the better tag but do not lose a direct link we already have.
      if (it.signal === "openings" && !isGoogleLink(prev.link) && isGoogleLink(it.link)) {
        it.link = prev.link;
      }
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
