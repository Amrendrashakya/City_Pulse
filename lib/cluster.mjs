// Cross-outlet de-duplication: the same story reported by several outlets
// collapses to one card. Pure, dependency-free, no network.
//
// How two headlines are judged to be the same story:
//  - same city, published within `windowHours` of each other;
//  - IDF-weighted word overlap (cosine). Words that appear in many headlines
//    ("new", "showroom", the city name) count for little; rare words (brand
//    names, people, numbers) count for a lot;
//  - and at least one rare word in common, so two different "new showroom in
//    Kanpur" stories are not merged just because their templates match.
// Limits: it compares words, not meaning, so a Hindi headline and an English
// headline about the same event are NOT matched.

import { normTitle } from "./pipeline.mjs";

const STOP = new Set(
  (
    "the a an in at of to for on and or by with from is are as it its new " +
    "में के की का को से पर है हैं और ने एक भी यह वह कि था थी थे हो गया गई गए नया नई नए जा रहा रही रहे"
  ).split(" "),
);

export function tokens(title) {
  const out = new Set();
  for (let w of normTitle(title).split(" ")) {
    if (w.length > 1 && /^[a-z]+s$/.test(w) && w.length > 3) w = w.slice(0, -1); // crude plural
    if (w.length > 1 && !STOP.has(w)) out.add(w);
  }
  return out;
}

function buildIdf(tokenSets) {
  const df = new Map();
  for (const set of tokenSets) for (const t of set) df.set(t, (df.get(t) || 0) + 1);
  const n = tokenSets.length;
  const idf = new Map();
  for (const [t, d] of df) idf.set(t, Math.log((n + 1) / (d + 1)) + 1);
  return { df, idf };
}

function norm(set, idf) {
  let s = 0;
  for (const t of set) s += idf.get(t) ** 2;
  return Math.sqrt(s);
}

/** Cosine similarity plus the number of shared rare tokens. */
export function compare(a, b, idf, df, rareDf) {
  let dot = 0;
  let rare = 0;
  const [small, big] = a.set.size <= b.set.size ? [a, b] : [b, a];
  for (const t of small.set) {
    if (!big.set.has(t)) continue;
    dot += idf.get(t) ** 2;
    if (df.get(t) <= rareDf) rare++;
  }
  const denom = a.norm * b.norm;
  return { cos: denom ? dot / denom : 0, rare };
}

function outletRank(source, preferred) {
  const s = (source || "").toLowerCase();
  const i = preferred.findIndex((p) => s.includes(p.toLowerCase()));
  return i === -1 ? preferred.length : i;
}

const isGoogle = (l) => l.includes("news.google.com");

/** Which member of a cluster to keep as the card. */
function pickRepresentative(members, preferred) {
  return [...members].sort(
    (a, b) =>
      outletRank(a.source, preferred) - outletRank(b.source, preferred) ||
      Number(isGoogle(a.link)) - Number(isGoogle(b.link)) ||
      Date.parse(a.published) - Date.parse(b.published),
  )[0];
}

/**
 * Collapse same-story items. Returns new items (newest first); a merged item
 * has `also` (names of the other outlets) and `clusterSize`.
 */
export function clusterItems(items, opts = {}) {
  const threshold = opts.threshold ?? 0.5;
  const strongThreshold = opts.strongThreshold ?? 0.7;
  const windowMs = (opts.windowHours ?? 72) * 3600e3;
  const preferred = opts.preferredOutlets ?? [];

  const rows = items.map((item) => ({ item, set: tokens(item.title) }));
  const { df, idf } = buildIdf(rows.map((r) => r.set));
  const rareDf = Math.max(8, Math.floor(rows.length * 0.01));
  for (const r of rows) {
    r.norm = norm(r.set, idf);
    r.time = Date.parse(r.item.published);
  }

  // Union-find over same-city pairs.
  const parent = rows.map((_, i) => i);
  const find = (i) => (parent[i] === i ? i : (parent[i] = find(parent[i])));
  const byCity = new Map();
  rows.forEach((r, i) => {
    const k = r.item.city;
    if (!byCity.has(k)) byCity.set(k, []);
    byCity.get(k).push(i);
  });
  for (const idxs of byCity.values()) {
    for (let x = 0; x < idxs.length; x++) {
      for (let y = x + 1; y < idxs.length; y++) {
        const a = rows[idxs[x]];
        const b = rows[idxs[y]];
        if (Math.abs(a.time - b.time) > windowMs) continue;
        const { cos, rare } = compare(a, b, idf, df, rareDf);
        if ((cos >= threshold && rare >= 2) || (cos >= strongThreshold && rare >= 1)) {
          parent[find(idxs[x])] = find(idxs[y]);
        }
      }
    }
  }

  const groups = new Map();
  rows.forEach((r, i) => {
    const root = find(i);
    if (!groups.has(root)) groups.set(root, []);
    groups.get(root).push(r.item);
  });

  const out = [];
  for (const members of groups.values()) {
    const rep = pickRepresentative(members, preferred);
    if (members.length === 1) {
      out.push({ ...rep, also: [], clusterSize: 1 });
      continue;
    }
    const openings = members.some((m) => m.signal === "openings");
    const signal = openings ? "openings" : rep.signal;
    const sector =
      rep.sector !== "Other"
        ? rep.sector
        : members.map((m) => m.sector).find((s) => s !== "Other") || "Other";
    const also = [
      ...new Set(
        members
          .filter((m) => m !== rep)
          .map((m) => m.source)
          .filter((s) => s && s !== rep.source),
      ),
    ];
    out.push({
      ...rep,
      signal,
      sector,
      lead: signal === "openings" && sector !== "Other",
      isNew: members.every((m) => m.isNew),
      also,
      clusterSize: members.length,
    });
  }
  return out.sort((a, b) => Date.parse(b.published) - Date.parse(a.published));
}
