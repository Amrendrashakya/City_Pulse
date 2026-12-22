// Which Google Trends searches matter to a UP city page. Pure functions.

import { detectCity, makeMatcher } from "./classify.mjs";

// Scripts other than Latin and Devanagari (Tamil, Telugu, Kannada, Malayalam,
// Bengali, Gujarati, Gurmukhi, Odia): searches trending in other states.
const OTHER_SCRIPT = /[\u0980-\u0DFF]/u;

/**
 * Tag each trend: relevant (names a UP city or place) or not, and drop the
 * ones not worth showing. Keeps: every relevant trend, plus non-relevant ones
 * from the Uttar Pradesh list (shown separately). Drops: other-script searches,
 * blocked words, and India-wide searches with no UP link.
 * ctx: { cities (compiled), upRe ({test}), excludeRe, extraRe, upGeo }
 */
export function filterTrends(trends, ctx) {
  const out = [];
  for (const t of trends) {
    const text = `${t.query} ${t.newsTitle || ""}`.normalize("NFC");
    if (OTHER_SCRIPT.test(text)) continue;
    if (ctx.excludeRe.test(text)) continue;
    const city = detectCity(text, ctx.cities);
    const relevant = Boolean(city || ctx.upRe.test(text) || ctx.extraRe.test(text));
    if (!relevant && t.geo !== ctx.upGeo) continue;
    out.push({ ...t, relevant, city: city || null });
  }
  // UP-relevant first, then by traffic ("2000+" -> 2000).
  const traffic = (t) => parseInt(String(t.traffic || "0").replace(/\D/g, ""), 10) || 0;
  return out.sort((a, b) => Number(b.relevant) - Number(a.relevant) || traffic(b) - traffic(a));
}

export function compileTrendsFilter(config, cities, upRe) {
  return {
    cities,
    upRe,
    excludeRe: makeMatcher([...(config.exclude || []), ...(config.trendsFilter?.exclude || [])]),
    extraRe: makeMatcher(config.trendsFilter?.extraWords || []),
    upGeo: config.trends?.[0]?.geo || "IN-UP",
  };
}
