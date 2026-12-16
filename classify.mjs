// Keyword matching for sectors, cities and noise. English words match on word
// boundaries; Hindi (Devanagari) words match as substrings, since \b does not
// work for Devanagari.

const esc = (s) => s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
const isAscii = (s) => /^[\x00-\x7f]+$/.test(s);

/**
 * Build one case-insensitive RegExp from a word list.
 * A trailing "*" means "any ending" (murder* -> murder, murdered, murders).
 * Plain English words also match a plural (cafe -> cafes).
 */
export function makeMatcher(words) {
  const en = [];
  const hi = [];
  for (const w of words) {
    const star = w.endsWith("*");
    const base = star ? w.slice(0, -1) : w;
    if (!base) continue;
    if (isAscii(base)) en.push(esc(base) + (star ? "\\w*" : "(?:s|es)?"));
    else hi.push(esc(base));
  }
  const parts = [];
  if (en.length) parts.push(`\\b(?:${en.join("|")})\\b`);
  if (hi.length) parts.push(`(?:${hi.join("|")})`);
  if (!parts.length) return /(?!)/; // matches nothing
  return new RegExp(parts.join("|"), "iu");
}

export function compileSectors(sectors) {
  return sectors.map((s) => ({ name: s.name, re: makeMatcher(s.words) }));
}

/** First sector (in config order) whose words appear in the text. */
export function classifySector(text, compiledSectors) {
  for (const s of compiledSectors) if (s.re.test(text)) return s.name;
  return "Other";
}

export function compileCities(cities) {
  return cities.map((c) => ({
    id: c.id,
    name: c.name,
    re: makeMatcher([...(c.en || []), ...(c.hi || [])]),
  }));
}

/**
 * City named earliest in the text, ignoring the statewide bucket.
 * Returns null when no specific city is mentioned.
 */
export function detectCity(text, compiledCities) {
  let best = null;
  let bestIdx = Infinity;
  for (const c of compiledCities) {
    if (c.id === "up") continue;
    const m = c.re.exec(text);
    if (m && m.index < bestIdx) {
      best = c.id;
      bestIdx = m.index;
    }
  }
  return best;
}

export function isNoise(text, excludeRe) {
  return excludeRe.test(text);
}
