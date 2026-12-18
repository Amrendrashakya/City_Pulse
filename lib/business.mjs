// Business lane: UP business stories (investments, plants, funding, results,
// policy, real estate) and a short "Market Pulse" of national business news.
// Pure functions, no network or disk.

import { cleanTitle } from "./rss.mjs";
import { detectCity, isNoise, makeMatcher } from "./classify.mjs";
import { itemId } from "./pipeline.mjs";

const GOOGLE_RSS = "https://news.google.com/rss/search";
const LANG_PARAMS = {
  en: "hl=en-IN&gl=IN&ceid=IN:en",
  hi: "hl=hi&gl=IN&ceid=IN:hi",
};
const quote = (w) => (/\s/.test(w) ? `"${w}"` : w);
const anyOf = (words) => `(${words.map(quote).join(" OR ")})`;

function googleUrl(parts, lang, days) {
  const q = `${parts.filter(Boolean).join(" ")} when:${days}d`;
  return `${GOOGLE_RSS}?q=${encodeURIComponent(q)}&${LANG_PARAMS[lang]}`;
}

/** Google News searches and outlet feeds for the business lane. */
export function buildBusinessQueries(config) {
  const b = config.business;
  if (!b || b.enabled === false) return [];
  const s = b.searches;
  const out = [];
  const upDays = config.windowDays;

  // UP business, one search per business outlet (limited with site:).
  for (const o of b.outlets) {
    out.push({
      kind: "business",
      scope: "up",
      lang: "en",
      label: `${o.name} / UP business`,
      url: googleUrl([anyOf(s.up.en), anyOf(s.keywords.en), `site:${o.site}`], "en", upDays),
    });
  }
  // UP business from any outlet, English and Hindi.
  for (const lang of ["en", "hi"]) {
    if (!s.up[lang]?.length || !s.keywords[lang]?.length) continue;
    out.push({
      kind: "business",
      scope: "up",
      lang,
      label: `All outlets / UP business / ${lang}`,
      url: googleUrl([anyOf(s.up[lang]), anyOf(s.keywords[lang])], lang, upDays),
    });
  }
  // Market Pulse searches for outlets that have no feed we could confirm.
  if (b.marketPulse?.enabled !== false) {
    for (const o of b.outlets.filter((x) => x.marketSearch)) {
      out.push({
        kind: "business",
        scope: "national",
        lang: "en",
        label: `${o.name} / Market Pulse`,
        url: googleUrl([anyOf(s.market.en), `site:${o.site}`], "en", b.marketPulse.windowDays),
      });
    }
  }
  // Outlets' own business feeds. Each story is sorted into UP or national
  // from its headline.
  for (const f of b.feeds || []) {
    out.push({
      kind: "business",
      scope: "any",
      lang: f.lang || "en",
      label: f.label,
      sourceLabel: f.source,
      url: f.url,
    });
  }
  return out;
}

/**
 * Rupee amount named in a headline, in crore. Takes the largest if several.
 * Handles "Rs 2,500 crore", "₹500-cr", "₹1.2 lakh crore", "5 हजार करोड़",
 * "₹50 lakh" (= 0.5 crore). Dollar amounts are ignored.
 */
export function parseAmountCr(title) {
  const t = title.normalize("NFC");
  let best = null;
  const num = (s) => parseFloat(s.replace(/,/g, ""));
  const crore =
    /(?:(?:rs\.?|inr|₹)\s*)?(\d[\d,]*(?:\.\d+)?)\s*-?\s*(thousand|हज\u093C?ार)?\s*-?\s*(lakh|लाख)?\s*-?\s*(crore|cr|करोड)(?![a-z])/giu;
  for (const m of t.matchAll(crore)) {
    let v = num(m[1]);
    if (m[2]) v *= 1000;
    if (m[3]) v *= 100000;
    if (Number.isFinite(v) && (best === null || v > best)) best = v;
  }
  // Lakh on its own only with a rupee sign, so "50 lakh jobs" is not money.
  const lakh = /(?:rs\.?|inr|₹)\s*(\d[\d,]*(?:\.\d+)?)\s*-?\s*(?:lakh|लाख)(?!\s*-?\s*(?:crore|cr|करोड))/giu;
  for (const m of t.matchAll(lakh)) {
    const v = num(m[1]) / 100;
    if (Number.isFinite(v) && (best === null || v > best)) best = v;
  }
  return best;
}

/**
 * Pre-compile everything the business lane needs.
 * "UP" is matched in capitals only ("ramps up" is not Uttar Pradesh), and the
 * Hindi "यूपी" not when it is part of "यूपीआई" (UPI).
 */
export function compileBusiness(config, cities) {
  const b = config.business;
  const words = makeMatcher(b.upWords || []);
  const upRe = {
    test: (t) => words.test(t) || /(?<![A-Za-z])U\.?P\.?(?![A-Za-z])/.test(t) || /यूपी(?!आई)/u.test(t),
  };
  return {
    cities,
    upRe,
    categories: b.categories.map((c) => ({
      name: c.name,
      re: makeMatcher(c.words),
      nationalOnly: Boolean(c.nationalOnly),
    })),
    leadCategories: new Set(b.leadCategories || []),
    // The city-news block list, minus words that are normal in business news
    // ("Sensex rallies"), plus the business lane's own.
    excludeRe: makeMatcher([
      ...(config.exclude || []).filter((w) => !(b.allowFromExclude || []).includes(w)),
      ...(b.exclude || []),
    ]),
    marketExcludeRe: makeMatcher(b.marketPulse?.exclude || []),
  };
}

/**
 * First category (in config order) whose words are in the headline. UP stories
 * skip national-only categories, so "Lucknow markets decked up for Diwali" is
 * not filed as markets news.
 */
export function businessCategory(title, categories, { up = false } = {}) {
  for (const c of categories) {
    if (up && c.nationalOnly) continue;
    if (c.re.test(title)) return c;
  }
  return null;
}

/**
 * Turn one feed's items into business items.
 * bctx: compileBusiness(...) plus upCutoffMs and marketCutoffMs.
 */
export function processBusinessFeed(parsed, query, bctx) {
  const out = [];
  for (const p of parsed) {
    const title = cleanTitle(p.title, p.source);
    if (!title || !p.link) continue;
    const when = Date.parse(p.pubDate);
    if (Number.isNaN(when) || when < Math.min(bctx.upCutoffMs, bctx.marketCutoffMs)) continue;
    const norm = title.normalize("NFC");
    if (isNoise(norm, bctx.excludeRe)) continue;

    const amount = parseAmountCr(norm);
    const city = detectCity(norm, bctx.cities) || (bctx.upRe.test(norm) ? "up" : null);
    const cat = businessCategory(norm, bctx.categories, { up: Boolean(city) });
    if (!cat && amount === null) continue; // not a business headline

    let scope;
    if (city) {
      if (when < bctx.upCutoffMs) continue;
      scope = "up";
    } else {
      // A UP search whose headline never names UP: the UP link is somewhere in
      // the body, and the story is usually national. Leave it out.
      if (query.scope === "up") continue;
      if (when < bctx.marketCutoffMs) continue;
      if (isNoise(norm, bctx.marketExcludeRe)) continue;
      if (!cat) continue; // national stories need a clear category
      scope = "national";
    }
    const category = cat ? cat.name : "Other business";
    out.push({
      id: itemId("biz " + title),
      title,
      link: p.link,
      source: p.source || query.sourceLabel || "",
      published: new Date(when).toISOString(),
      city: city || "india",
      scope,
      signal: "business",
      sector: category,
      category,
      amount,
      lead: scope === "up" && bctx.leadCategories.has(category),
      lang: query.lang,
    });
  }
  return out;
}

/** Re-apply per-story fields after clustering (cluster.mjs resets `lead`). */
export function finishBusinessItems(items, bctx) {
  for (const it of items) {
    it.amount = parseAmountCr(it.title);
    it.lead = it.scope === "up" && bctx.leadCategories.has(it.category);
  }
  return items;
}

/**
 * Market Pulse: the national stories most outlets carried, newest first among
 * equals, capped at `max`.
 */
export function pickMarketPulse(items, max) {
  return items
    .filter((i) => i.scope === "national")
    .sort(
      (a, b) =>
        (b.clusterSize || 1) - (a.clusterSize || 1) ||
        Date.parse(b.published) - Date.parse(a.published),
    )
    .slice(0, max);
}

/** Totals for the UP Business summary strip. Amounts come from headlines only. */
export function buildInsights(items) {
  const up = items.filter((i) => i.scope === "up");
  const withAmount = up.filter((i) => i.amount !== null && i.amount !== undefined);
  const sum = (list) => list.reduce((s, i) => s + i.amount, 0);
  const group = (key) => {
    const m = new Map();
    for (const i of up) {
      const k = i[key];
      const g = m.get(k) || { name: k, stories: 0, amountCr: 0 };
      g.stories++;
      if (i.amount != null) g.amountCr += i.amount;
      m.set(k, g);
    }
    return [...m.values()].sort((a, b) => b.amountCr - a.amountCr || b.stories - a.stories);
  };
  return {
    stories: up.length,
    withAmount: withAmount.length,
    totalCr: Math.round(sum(withAmount) * 100) / 100,
    leads: up.filter((i) => i.lead).length,
    byCity: group("city"),
    byCategory: group("category"),
    top: [...withAmount]
      .sort((a, b) => b.amount - a.amount)
      .slice(0, 5)
      .map((i) => ({ id: i.id, title: i.title, amountCr: i.amount, city: i.city, source: i.source, link: i.link })),
  };
}
