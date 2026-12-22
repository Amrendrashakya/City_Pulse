// Daily digest: fetch city news, trends and (optionally) YouTube, tag it, and
// write docs/index.html. Run: node digest.mjs
// Optional env: YOUTUBE_API_KEY

import { readFile, writeFile, mkdir } from "node:fs/promises";
import { fileURLToPath } from "node:url";
import path from "node:path";
import { fetchText, parseItems, parseTrends, sleep } from "./lib/rss.mjs";
import { compileCities, compileSectors, makeMatcher } from "./lib/classify.mjs";
import {
  applyArchive,
  buildDirectQueries,
  buildOutletQueries,
  buildQueries,
  buildSectionQueries,
  dedupe,
  makeSignalMatchers,
  processFeed,
} from "./lib/pipeline.mjs";
import { fetchYouTube } from "./lib/youtube.mjs";
import { clusterItems } from "./lib/cluster.mjs";
import { fetchSection } from "./lib/sections.mjs";
import { detectSignal } from "./lib/pipeline.mjs";
import { renderHtml } from "./lib/render.mjs";
import { compileTrendsFilter, filterTrends } from "./lib/trends.mjs";
import {
  buildBusinessQueries,
  buildInsights,
  compileBusiness,
  finishBusinessItems,
  pickMarketPulse,
  processBusinessFeed,
} from "./lib/business.mjs";

const root = path.dirname(fileURLToPath(import.meta.url));
const config = JSON.parse(await readFile(path.join(root, "config.json"), "utf8"));
const archivePath = path.join(root, "data", "archive.json");
const outDir = path.join(root, "docs");

async function pool(list, size, fn) {
  const out = new Array(list.length);
  let next = 0;
  await Promise.all(
    Array.from({ length: size }, async () => {
      while (next < list.length) {
        const i = next++;
        out[i] = await fn(list[i]);
        await sleep(250); // be gentle with Google
      }
    }),
  );
  return out;
}

const now = new Date();
const today = new Intl.DateTimeFormat("en-CA", { timeZone: "Asia/Kolkata" }).format(now);
const generatedLabel = new Intl.DateTimeFormat("en-IN", {
  timeZone: "Asia/Kolkata",
  dateStyle: "medium",
  timeStyle: "short",
}).format(now);

// --- 1. News searches --------------------------------------------------------
const ctx = {
  cities: compileCities(config.cities),
  sectors: compileSectors(config.sectors),
  excludeRe: makeMatcher(config.exclude),
  requireCityInTitle: config.requireCityInTitle !== false,
  signalMatchers: makeSignalMatchers(config.signals),
  requireKeywordInTitle: config.requireKeywordInTitle !== false,
  eventRe: config.eventWords?.length ? makeMatcher(config.eventWords) : null,
  cutoffMs: now.getTime() - config.windowDays * 86400000,
};
const bctx = config.business?.enabled === false ? null : {
  ...compileBusiness(config, ctx.cities),
  upCutoffMs: ctx.cutoffMs,
  marketCutoffMs: now.getTime() - (config.business?.marketPulse?.windowDays ?? 2) * 86400000,
};
// Google News searches, plus the outlets' own feeds where they publish one.
const queries = [
  ...buildQueries(config),
  ...buildOutletQueries(config),
  ...buildDirectQueries(config),
  ...buildSectionQueries(config),
  ...(bctx ? buildBusinessQueries(config) : []),
];
const failed = [];

const results = await pool(queries, 4, async (q) => {
  try {
    if (q.kind === "business") {
      return processBusinessFeed(parseItems(await fetchText(q.url)), q, bctx);
    }
    if (q.kind === "section") {
      // Pre-filter on the headline so only promising stories cost an extra request.
      const keep = (title) => Boolean(detectSignal(title, ctx.signalMatchers));
      return processFeed(await fetchSection(q.section, { keep }), q, ctx);
    }
    return processFeed(parseItems(await fetchText(q.url)), q, ctx);
  } catch (err) {
    failed.push(`${q.label} (${err.message})`);
    return [];
  }
});

const feedsOk = queries.length - failed.length;
if (feedsOk === 0) {
  console.error("Every news search failed; not overwriting the existing page.");
  console.error(failed.slice(0, 3).join("\n"));
  process.exit(1);
}
const all = dedupe(results.flat());
const exact = all.filter((i) => i.signal !== "business");
const bizExact = all.filter((i) => i.signal === "business");

// --- 2. Google Trends (best effort) ------------------------------------------
const trends = [];
const trendErrors = [];
const seenTrend = new Set();
for (const t of config.trends) {
  try {
    const xml = await fetchText(`https://trends.google.com/trending/rss?geo=${encodeURIComponent(t.geo)}`, { retries: 1 });
    for (const row of parseTrends(xml)) {
      const key = row.query.toLowerCase();
      if (seenTrend.has(key)) continue; // statewide terms win over national ones
      seenTrend.add(key);
      trends.push({ ...row, geo: t.geo, geoLabel: t.label });
    }
  } catch (err) {
    trendErrors.push(`${t.label}: ${err.message}`);
  }
}

// Keep searches tied to UP; drop other states' and blocked topics.
const rawTrendCount = trends.length;
{
  const tctx = compileTrendsFilter(config, ctx.cities, compileBusiness(config, ctx.cities).upRe);
  const kept = filterTrends(trends, tctx);
  trends.length = 0;
  trends.push(...kept);
}

// --- 3. YouTube (only if a key is set) ---------------------------------------
const ytKey = process.env.YOUTUBE_API_KEY?.trim();
let youtube = [];
if (ytKey) {
  const yt = await fetchYouTube(config, ytKey, config.windowDays);
  youtube = yt.videos;
  for (const e of yt.errors.slice(0, 3)) console.warn("YouTube:", e);
}

// --- 4. New-since-yesterday flags --------------------------------------------
let archive = { ids: {} };
try {
  archive = JSON.parse(await readFile(archivePath, "utf8"));
} catch {
  /* first run */
}
const { archive: nextArchive, isFirstRun } = applyArchive([...exact, ...bizExact], archive, today);

// --- 4b. One card per story: merge the same story reported by several outlets.
const items = clusterItems(exact, config.cluster);
const mergedAway = exact.length - items.length;

// --- 4c. Business: same one-card-per-story merge, then UP Business keeps every
// story and Market Pulse keeps the most-covered national ones.
let business = [];
let businessInsights = null;
let bizMerged = 0;
if (bctx) {
  const merged = finishBusinessItems(
    clusterItems(bizExact, { ...config.cluster, preferredOutlets: config.business.outlets.map((o) => o.name) }),
    bctx,
  );
  const upBiz = merged.filter((i) => i.scope === "up");
  const pulse = config.business.marketPulse?.enabled === false ? [] : pickMarketPulse(merged, config.business.marketPulse.max ?? 20);
  business = [...upBiz, ...pulse];
  bizMerged = bizExact.length - merged.length;
  businessInsights = buildInsights(upBiz);
}

// --- 5. Write output ---------------------------------------------------------
const data = {
  generatedAt: now.toISOString(),
  generatedLabel,
  generatedDay: today,
  windowDays: config.windowDays,
  isFirstRun,
  cities: config.cities.map((c) => ({ id: c.id, name: c.name, tier: c.tier || "core" })),
  sectors: config.sectors.map((s) => s.name),
  items,
  business,
  businessInsights,
  businessCategories: config.business?.categories?.map((c) => c.name).concat("Other business") || [],
  marketPulseDays: config.business?.marketPulse?.windowDays ?? 2,
  trends,
  youtube,
  status: {
    feedsOk,
    feedsTotal: queries.length,
    failed,
    youtubeEnabled: Boolean(ytKey),
    trendsError: trendErrors.join("; "),
    trendsDropped: rawTrendCount - trends.length,
  },
};

await mkdir(outDir, { recursive: true });
await mkdir(path.dirname(archivePath), { recursive: true });
await writeFile(path.join(outDir, "index.html"), await renderHtml(data));
await writeFile(path.join(outDir, "data.json"), JSON.stringify(data, null, 1));
await writeFile(archivePath, JSON.stringify(nextArchive));

const leads = items.filter((i) => i.lead).length + business.filter((i) => i.lead).length;
console.log(
  `${items.length} stories, ${business.length} business (${leads} leads; ${mergedAway + bizMerged} duplicates merged), ${trends.length} trending searches, ` +
    `${youtube.length} videos. ${feedsOk}/${queries.length} searches ok. -> docs/index.html`,
);
