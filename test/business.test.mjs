import test from "node:test";
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { parseItems } from "../lib/rss.mjs";
import { compileCities } from "../lib/classify.mjs";
import {
  buildBusinessQueries,
  buildInsights,
  compileBusiness,
  finishBusinessItems,
  parseAmountCr,
  pickMarketPulse,
  processBusinessFeed,
} from "../lib/business.mjs";
import { clusterItems } from "../lib/cluster.mjs";

const config = JSON.parse(await readFile(new URL("../config.json", import.meta.url), "utf8"));
const NOW = Date.parse("2026-12-18T06:00:00Z");
const bctx = {
  ...compileBusiness(config, compileCities(config.cities)),
  upCutoffMs: NOW - 7 * 86400000,
  marketCutoffMs: NOW - 2 * 86400000,
};

const feed = (rows) =>
  `<rss><channel>${rows
    .map(
      ([title, date = "Thu, 17 Dec 2026 06:00:00 GMT", src = "Economic Times"], i) =>
        `<item><title><![CDATA[${title}]]></title><link>https://example.com/${i}</link><pubDate>${date}</pubDate><source url="u">${src}</source></item>`,
    )
    .join("")}</channel></rss>`;
const run = (rows, scope = "any") =>
  processBusinessFeed(parseItems(feed(rows)), { scope, lang: "en", sourceLabel: "Feed" }, bctx);

test("amounts are read in crore from English and Hindi headlines", () => {
  assert.equal(parseAmountCr("Haldiram to invest Rs 2,500 crore in Kanpur plant"), 2500);
  assert.equal(parseAmountCr("₹500-cr drone hub at IIT Kanpur"), 500);
  assert.equal(parseAmountCr("UP signs MoUs worth ₹1.2 lakh crore"), 120000);
  assert.equal(parseAmountCr("नोएडा में 5 हजार करोड़ का निवेश"), 5000);
  assert.equal(parseAmountCr("नोएडा में 5 हज़ार करोड़ का निवेश"), 5000);
  assert.equal(parseAmountCr("लखनऊ में 300 करोड़ की यूनिट"), 300);
  assert.equal(parseAmountCr("Startup raises ₹50 lakh in seed funding"), 0.5);
  assert.equal(parseAmountCr("Scheme to create 50 lakh jobs"), null, "lakh without a rupee sign is not money");
  assert.equal(parseAmountCr("Rs 200 crore and Rs 1,000 crore projects"), 1000, "largest wins");
  assert.equal(parseAmountCr("Market crash wipes out gains"), null);
});

test("UP stories go to UP Business with the right city and category", () => {
  const out = run([
    ["Haldiram to invest Rs 2,500 crore in new plant in Kanpur"],
    ["UP cabinet approves new semiconductor policy with capital subsidy"],
    ["Uttar Pradesh signs MoUs worth ₹10,000 crore at investor summit"],
    ["Noida startup raises $5 million in Series A funding"],
    ["नोएडा में 5 हजार करोड़ का निवेश, लगेगी नई फैक्ट्री"],
  ]);
  const by = Object.fromEntries(out.map((i) => [i.title.slice(0, 12), i]));
  assert.equal(out.length, 5);
  assert.ok(out.every((i) => i.scope === "up"));
  assert.equal(by["Haldiram to "].city, "kanpur");
  assert.equal(by["Haldiram to "].category, "Investments & MoUs");
  assert.equal(by["Haldiram to "].amount, 2500);
  assert.equal(by["Haldiram to "].lead, true);
  assert.equal(by["UP cabinet a"].city, "up");
  assert.equal(by["UP cabinet a"].category, "Policy & govt");
  assert.equal(by["UP cabinet a"].lead, false, "policy is insight, not a lead");
  assert.equal(by["Uttar Prades"].city, "up");
  assert.equal(by["Noida startu"].category, "Funding & startups");
  assert.equal(by["नोएडा में 5 "].amount, 5000);
});

test("'up' in lower case and UPI are not Uttar Pradesh", () => {
  const out = run([
    ["Tata Motors ramps up EV production at Pune plant"],
    ["UPI transactions hit record in November as economy grows"],
  ]);
  assert.ok(out.every((i) => i.scope === "national"), JSON.stringify(out.map((i) => [i.title, i.scope])));
});

test("national stories go to Market Pulse; trading tips, crime and old stories do not", () => {
  const out = run([
    ["Sensex rallies 600 points as RBI holds repo rate"],
    ["Top 5 stocks to buy this week for 10% returns"],
    ["Nifty prediction: technical levels to watch"],
    ["CEO arrested in Rs 300 crore fraud case"],
    ["India GDP grows 7.1% in Q2", "Mon, 14 Dec 2026 06:00:00 GMT"],
    ["Wall Street ends higher on Fed cut hopes"],
  ]);
  assert.deepEqual(out.map((i) => i.title), ["Sensex rallies 600 points as RBI holds repo rate"]);
  assert.equal(out[0].scope, "national");
  assert.equal(out[0].city, "india");
});

test("a UP search result whose headline never names UP is dropped", () => {
  const out = run([["Reliance Q3 profit rises 12%"]], "up");
  assert.equal(out.length, 0);
});

test("local market stories without money are not business", () => {
  const out = run([["Lucknow markets decked up for Christmas shoppers"]]);
  assert.equal(out.length, 0);
});

test("same deal in three outlets becomes one card; insights add up", () => {
  const items = run([
    ["Haldiram to invest Rs 2,500 crore in Kanpur plant", undefined, "Economic Times"],
    ["Haldiram to invest Rs 2,500 crore in plant in Kanpur", undefined, "Business Standard"],
    ["Haldiram plans Rs 2,500 crore Kanpur plant", undefined, "Mint"],
    ["Adani Defence to set up Rs 1,500 crore unit in Kanpur", undefined, "Mint"],
    ["UP cabinet approves textile policy", undefined, "Mint"],
  ]);
  const merged = finishBusinessItems(
    clusterItems(items, { ...config.cluster, preferredOutlets: config.business.outlets.map((o) => o.name) }),
    bctx,
  );
  assert.equal(merged.length, 3, merged.map((m) => m.title).join(" | "));
  const ins = buildInsights(merged);
  assert.equal(ins.stories, 3);
  assert.equal(ins.totalCr, 4000);
  assert.equal(ins.top[0].amountCr, 2500);
  assert.equal(ins.byCity[0].name, "kanpur");
  assert.equal(ins.leads, 2);
});

test("Market Pulse keeps the most-covered stories first and respects the cap", () => {
  const mk = (t, size, h) => ({ title: t, scope: "national", clusterSize: size, published: new Date(NOW - h * 3600e3).toISOString() });
  const picked = pickMarketPulse([mk("a", 1, 1), mk("b", 4, 10), mk("c", 2, 2), mk("d", 1, 0)], 3);
  assert.deepEqual(picked.map((p) => p.title), ["b", "c", "d"]);
});

test("business queries cover every outlet, both languages and the feeds", () => {
  const q = buildBusinessQueries({ ...config, windowDays: 7 });
  const labels = q.map((x) => x.label);
  for (const o of config.business.outlets) assert.ok(labels.includes(`${o.name} / UP business`));
  assert.ok(q.some((x) => x.lang === "hi"));
  assert.ok(q.some((x) => x.scope === "national" && x.url.includes("site%3Athehindubusinessline.com")));
  assert.equal(q.filter((x) => x.scope === "any").length, config.business.feeds.length);
  assert.ok(q.every((x) => x.kind === "business"));
});

test("economy headlines are economy, not results, even with a quarter in them", () => {
  const out = run([["India GDP grows 7.1% in Q2"], ["Reliance Q3 profit rises 12%"]]);
  assert.equal(out.find((i) => /GDP/.test(i.title)).category, "Markets & economy");
  assert.equal(out.find((i) => /Reliance/.test(i.title)).category, "Results & IPOs");
});

test("a UP company's results are UP Business, not filed as markets", () => {
  const out = run([["Kanpur-based Lohia Corp shares jump after Q3 profit doubles"]]);
  assert.equal(out.length, 1);
  assert.equal(out[0].scope, "up");
  assert.equal(out[0].category, "Results & IPOs");
});
