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
//  - a word counts as "rare" (story-specific) if few headlines use it OR it
//    shows up in only one or two cities. The second rule matters for big
//    stories: when 25 outlets cover one Varanasi hospital, its name is in 25
//    headlines, but only in Varanasi, unlike template words such as "opens".
//  - Hindi and English headlines are compared on a rough sound-alike form of
//    each word (सद्गुरु and Sadguru both become "sdgr") plus a small
//    dictionary of common words (नेत्र = eye, अस्पताल = hospital), with a
//    stricter bar, since sound-alike matching is looser.

import { normTitle } from "./pipeline.mjs";

const STOP = new Set(
  (
    "the a an in at of to for on and or by with from is are as it its new " +
    "में के की का को से पर है हैं और ने एक भी यह वह कि था थी थे हो गया गई गए नया नई नए जा रहा रही रहे"
  ).split(" "),
);

// --- Cross-script keys -------------------------------------------------------
const DEV = {
  "क": "k", "ख": "k", "ग": "g", "घ": "g", "ङ": "n", "च": "c", "छ": "c", "ज": "j", "झ": "j", "ञ": "n",
  "ट": "t", "ठ": "t", "ड": "d", "ढ": "d", "ण": "n", "त": "t", "थ": "t", "द": "d", "ध": "d", "न": "n",
  "प": "p", "फ": "f", "ब": "b", "भ": "b", "म": "m", "य": "", "र": "r", "ल": "l", "व": "v",
  "श": "s", "ष": "s", "स": "s", "ह": "", "ळ": "l", "ऱ": "r", "ं": "n",
};
const NUKTA = "\u093C";
const NUKTA_MAP = { "ड": "r", "ढ": "r", "फ": "f", "ज": "j", "क": "k", "ख": "k", "ग": "g" };

/** Consonant skeleton of a word, so a name spelt in Hindi and English matches. */
export function skeleton(word) {
  const w = word.normalize("NFC");
  if (/[\u0900-\u097F]/.test(w)) {
    let out = "";
    const chars = [...w];
    for (let i = 0; i < chars.length; i++) {
      const c = chars[i];
      if (chars[i + 1] === NUKTA && NUKTA_MAP[c]) { out += NUKTA_MAP[c]; i++; continue; }
      if (c in DEV) out += DEV[c];
      else if (/[0-9०-९]/.test(c)) out += String("०१२३४५६७८९".indexOf(c) >= 0 ? "०१२३४५६७८९".indexOf(c) : c);
    }
    return out;
  }
  let s = w.toLowerCase();
  if (/^\d+$/.test(s)) return s;
  s = s.replace(/ch/g, "C").replace(/sh/g, "s").replace(/ph/g, "f").replace(/([kgtdbj])h/g, "$1")
    .replace(/w/g, "v").replace(/z/g, "j").replace(/q/g, "k").replace(/x/g, "ks").replace(/c/g, "k").replace(/C/g, "c")
    .replace(/[aeiouyh]/g, "");
  return s.replace(/(.)\1+/g, "$1");
}

// Common words that differ between the two languages. Each maps to one key.
const CONCEPTS = [
  ["eye", "eyes", "netra", "नेत्र", "आंख", "आंखों", "आँख"],
  ["hospital", "hospitals", "chikitsalaya", "aspatal", "अस्पताल", "चिकित्सालय", "हॉस्पिटल", "हास्पिटल"],
  ["inaugurate", "inaugurates", "inaugurated", "inauguration", "उद्घाटन", "लोकार्पण", "शुभारंभ", "लोकार्पित"],
  ["school", "स्कूल", "विद्यालय"], ["university", "विश्वविद्यालय", "यूनिवर्सिटी"],
  ["airport", "एयरपोर्ट", "हवाई"], ["metro", "मेट्रो"], ["mall", "मॉल"], ["bridge", "पुल", "ब्रिज"],
  ["factory", "फैक्ट्री", "कारखाना"], ["plant", "प्लांट"], ["investment", "निवेश"], ["crore", "करोड़", "करोड"],
  ["fair", "मेला", "मेले"], ["festival", "महोत्सव", "फेस्टिवल"], ["women", "महिला", "महिलाओं"],
  ["farmers", "किसान", "किसानों"], ["temple", "मंदिर"], ["road", "सड़क", "रोड"], ["store", "स्टोर"],
  ["showroom", "शोरूम"], ["pm", "प्रधानमंत्री", "पीएम"], ["cm", "मुख्यमंत्री", "सीएम"], ["beds", "bed", "बेड", "बिस्तर", "बिस्तरों"],
];
const CONCEPT_OF = new Map();
for (const group of CONCEPTS) for (const w of group) CONCEPT_OF.set(w.normalize("NFC"), "#" + group[0]);

export const isHindi = (t) => /[\u0900-\u097F]/.test(t);

/** Language-neutral keys for comparing a Hindi headline with an English one. */
export function crossTokens(title) {
  const out = new Set();
  for (let w of normTitle(title).split(" ")) {
    w = w.normalize("NFC");
    if (!w || STOP.has(w)) continue;
    const concept = CONCEPT_OF.get(w) || CONCEPT_OF.get(w.replace(/s$/, ""));
    if (concept) { out.add(concept); continue; }
    const sk = skeleton(w);
    if (sk.length >= 2) out.add(sk);
  }
  return out;
}

export function tokens(title) {
  const out = new Set();
  for (let w of normTitle(title).split(" ")) {
    const concept = CONCEPT_OF.get(w.normalize("NFC"));
    if (concept) { out.add(concept); continue; }
    if (w.length > 1 && /^[a-z]+s$/.test(w) && w.length > 3) w = w.slice(0, -1); // crude plural
    if (w.length > 1 && !STOP.has(w)) out.add(w);
  }
  return out;
}

function buildIdf(tokenSets, cities) {
  const df = new Map();
  const spread = new Map(); // token -> set of cities it appears in
  tokenSets.forEach((set, i) => {
    for (const t of set) {
      df.set(t, (df.get(t) || 0) + 1);
      if (cities) {
        if (!spread.has(t)) spread.set(t, new Set());
        spread.get(t).add(cities[i]);
      }
    }
  });
  const n = tokenSets.length;
  const idf = new Map();
  for (const [t, d] of df) idf.set(t, Math.log((n + 1) / (d + 1)) + 1);
  return { df, idf, spread };
}

function norm(set, idf) {
  let s = 0;
  for (const t of set) s += idf.get(t) ** 2;
  return Math.sqrt(s);
}

/** Cosine similarity plus the number of shared rare tokens. */
const NO_SPREAD = new Set(["india", "up"]);

/**
 * Cosine similarity, shared rare tokens, shared tokens, and "anchors": shared
 * story-specific names. An anchor is used in one or two cities only, by fewer
 * than 60% of that city's headlines (so not the city's own name), and is not a
 * dictionary word or a short sound-alike key.
 */
export function compare(a, b, idf, df, rareDf, spread, key = "set", normKey = "norm", cityDf, cityCount) {
  let dot = 0;
  let rare = 0;
  let shared = 0;
  let anchors = 0;
  const A = a[key], B = b[key];
  const [small, big] = A.size <= B.size ? [A, B] : [B, A];
  for (const t of small) {
    if (!big.has(t)) continue;
    shared++;
    dot += idf.get(t) ** 2;
    // "India" and statewide items are one big group, where every word is "local".
    const cityScoped = !NO_SPREAD.has(a.item.city);
    const local = cityScoped && spread && spread.get(t)?.size <= 2 && !t.startsWith("#");
    const notCityName = cityDf && cityCount ? (cityDf.get(t) || 0) < 0.6 * (cityCount.get(a.item.city) || 1) : true;
    if (df.get(t) <= rareDf || (local && notCityName)) rare++;
    // An anchor is a name a big story repeats: in 3+ headlines, one city only.
    if (local && notCityName && spread.get(t).size === 1 && df.get(t) >= 3 && t.length >= 3 && !/^\d+$/.test(t)) anchors++;
  }
  const denom = a[normKey] * b[normKey];
  return { cos: denom ? dot / denom : 0, rare, shared, anchors };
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

  const crossThreshold = opts.crossThreshold ?? 0.45;
  const crossRare = opts.crossRare ?? 3;
  // A shared story-specific name (e.g. "Sadguru") plus several shared words.
  const anchorThreshold = opts.anchorThreshold ?? 0.42;
  const anchorShared = opts.anchorShared ?? 4;
  const rows = items.map((item) => ({
    item,
    set: tokens(item.title),
    cross: crossTokens(item.title),
    hi: isHindi(item.title),
  }));
  const cities = rows.map((r) => r.item.city);
  const { df, idf, spread } = buildIdf(rows.map((r) => r.set), cities);
  const X = buildIdf(rows.map((r) => r.cross), cities);
  const rareDf = Math.max(8, Math.floor(rows.length * 0.01));
  // Per-city counts, so a city's own name is never a story-specific anchor.
  const cityCount = new Map();
  const cityDf = new Map(), xCityDf = new Map();
  for (const r of rows) {
    const c = r.item.city;
    cityCount.set(c, (cityCount.get(c) || 0) + 1);
    for (const t of r.set) { const k = c + "\u0000" + t; cityDf.set(k, (cityDf.get(k) || 0) + 1); }
    for (const t of r.cross) { const k = c + "\u0000" + t; xCityDf.set(k, (xCityDf.get(k) || 0) + 1); }
  }
  const scoped = (m, city) => ({ get: (t) => m.get(city + "\u0000" + t) });
  for (const r of rows) {
    r.norm = norm(r.set, idf);
    r.xnorm = norm(r.cross, X.idf);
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
        let same;
        const city = a.item.city;
        if (a.hi === b.hi) {
          const r = compare(a, b, idf, df, rareDf, spread, "set", "norm", scoped(cityDf, city), cityCount);
          same =
            (r.cos >= threshold && r.rare >= 2) ||
            (r.cos >= strongThreshold && r.rare >= 1) ||
            (r.anchors >= 1 && r.shared >= anchorShared && r.cos >= anchorThreshold);
        } else {
          const r = compare(a, b, X.idf, X.df, rareDf, X.spread, "cross", "xnorm", scoped(xCityDf, city), cityCount);
          same =
            (r.cos >= crossThreshold && r.rare >= crossRare) ||
            (r.anchors >= 1 && r.shared >= anchorShared + 1 && r.cos >= anchorThreshold);
        }
        if (same) parent[find(idxs[x])] = find(idxs[y]);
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
