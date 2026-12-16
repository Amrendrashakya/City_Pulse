import test from "node:test";
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { parseItems, parseTrends, decodeEntities, cleanTitle } from "../lib/rss.mjs";
import { compileCities, compileSectors, makeMatcher, classifySector, detectCity } from "../lib/classify.mjs";
import { applyArchive, buildQueries, dedupe, processFeed, itemId } from "../lib/pipeline.mjs";
import { renderHtml, safeJson } from "../lib/render.mjs";

const config = JSON.parse(await readFile(new URL("../config.json", import.meta.url), "utf8"));
const ctx = {
  cities: compileCities(config.cities),
  sectors: compileSectors(config.sectors),
  excludeRe: makeMatcher(config.exclude),
  cutoffMs: Date.parse("2026-12-01T00:00:00Z"),
};

const NEWS_XML = `<?xml version="1.0"?><rss><channel>
<item><title>Biryani chain opens third cafe in Gomti Nagar, Lucknow - Times of India</title>
<link>https://news.google.com/rss/articles/AAA</link><pubDate>Mon, 14 Dec 2026 06:00:00 GMT</pubDate>
<description>&lt;a href="x"&gt;dup&lt;/a&gt;</description><source url="https://timesofindia.com">Times of India</source></item>
<item><title><![CDATA[लखनऊ में नया ज्वेलरी शोरूम का उद्घाटन - दैनिक जागरण]]></title>
<link>https://news.google.com/rss/articles/BBB</link><pubDate>Tue, 15 Dec 2026 06:00:00 GMT</pubDate><source url="https://jagran.com">दैनिक जागरण</source></item>
<item><title>Man arrested after showroom robbery in Kanpur - The Hindu</title>
<link>https://news.google.com/rss/articles/CCC</link><pubDate>Tue, 15 Dec 2026 06:00:00 GMT</pubDate><source url="https://thehindu.com">The Hindu</source></item>
<item><title>Old story about a new store in Agra - Scroll</title>
<link>https://news.google.com/rss/articles/DDD</link><pubDate>Mon, 01 Jun 2026 06:00:00 GMT</pubDate><source url="https://scroll.in">Scroll</source></item>
</channel></rss>`;

test("parseItems reads titles, CDATA, sources and dates", () => {
  const items = parseItems(NEWS_XML);
  assert.equal(items.length, 4);
  assert.equal(items[0].source, "Times of India");
  assert.match(items[1].title, /ज्वेलरी/);
  assert.equal(cleanTitle(items[0].title, items[0].source), "Biryani chain opens third cafe in Gomti Nagar, Lucknow");
});

test("decodeEntities is single-pass", () => {
  assert.equal(decodeEntities("a &amp;lt; b &#39;x&#39;"), "a &lt; b 'x'");
});

test("processFeed tags city, sector and leads; drops noise and old items", () => {
  const q = { cityId: "lucknow", signal: "openings", lang: "en" };
  const out = processFeed(parseItems(NEWS_XML), q, ctx);
  assert.equal(out.length, 2, "robbery story and June story are dropped");
  const [cafe, jewel] = out;
  assert.equal(cafe.city, "lucknow");
  assert.equal(cafe.sector, "Food & Cafe");
  assert.equal(cafe.lead, true);
  assert.equal(jewel.sector, "Jewellery");
  assert.equal(jewel.lead, true);
});

test("discoveries are never leads", () => {
  const q = { cityId: "agra", signal: "discoveries", lang: "en" };
  const xml = NEWS_XML.replace("Old story about a new store in Agra", "Food festival at new cafe street in Agra").replace("Mon, 01 Jun 2026", "Mon, 14 Dec 2026");
  const out = processFeed(parseItems(xml), q, ctx);
  assert.ok(out.length > 0);
  assert.ok(out.every((i) => i.lead === false));
});

test("sector matching: word boundaries and Hindi", () => {
  const s = compileSectors(config.sectors);
  assert.equal(classifySector("Small business meeting", s), "Other", "'mall' must not match inside 'small'");
  assert.equal(classifySector("The car carries on", s), "Other");
  assert.equal(classifySector("नया होटल खुला", s), "Hospitality");
  assert.equal(classifySector("Royal Enfield dealership opens", s), "Automobile");
});

test("detectCity picks the earliest city and ignores the statewide bucket", () => {
  const c = compileCities(config.cities);
  assert.equal(detectCity("Varanasi brand opens outlet in Lucknow", c), "banaras");
  assert.equal(detectCity("वाराणसी में नया कैफे", c), "banaras");
  assert.equal(detectCity("Uttar Pradesh gets a new mall", c), null);
});

test("dedupe collapses the same story and prefers the openings tag", () => {
  const base = { title: "Same Story", link: "l", published: "2026-12-14T00:00:00.000Z", source: "x" };
  const out = dedupe([
    { ...base, id: itemId(base.title), signal: "discoveries" },
    { ...base, id: itemId("same  story!"), signal: "openings" },
  ]);
  assert.equal(out.length, 1);
  assert.equal(out[0].signal, "openings");
});

test("applyArchive: nothing is NEW on the first run, then only unseen items are", () => {
  const items = [{ id: "a" }, { id: "b" }];
  const first = applyArchive(items, { ids: {} }, "2026-12-15");
  assert.equal(first.isFirstRun, true);
  assert.ok(items.every((i) => i.isNew === false));

  const next = [{ id: "a" }, { id: "c" }];
  const second = applyArchive(next, first.archive, "2026-12-16");
  assert.equal(second.isFirstRun, false);
  assert.equal(next[0].isNew, false);
  assert.equal(next[1].isNew, true);
});

test("applyArchive prunes ids older than 30 days", () => {
  const { archive } = applyArchive([], { ids: { old: "2026-10-01", fresh: "2026-12-10" } }, "2026-12-16");
  assert.deepEqual(Object.keys(archive.ids), ["fresh"]);
});

test("buildQueries: 6 places x 2 signals x 2 languages, with when: window", () => {
  const qs = buildQueries(config);
  assert.equal(qs.length, 24);
  const u = decodeURIComponent(qs[0].url);
  assert.match(u, /when:7d/);
  assert.match(u, /Lucknow/);
  assert.ok(qs.some((q) => q.url.includes("ceid=IN:hi")));
});

test("parseTrends reads the ht: fields", () => {
  const xml = `<rss xmlns:ht="x"><channel><item><title>Lucknow Super Giants</title>
<ht:approx_traffic>200+</ht:approx_traffic><pubDate>Tue, 15 Dec 2026 06:00:00 +0000</pubDate>
<ht:news_item><ht:news_item_title>LSG win</ht:news_item_title><ht:news_item_url>https://e.com/a</ht:news_item_url>
<ht:news_item_source>ESPN</ht:news_item_source></ht:news_item></item></channel></rss>`;
  const [t] = parseTrends(xml);
  assert.equal(t.query, "Lucknow Super Giants");
  assert.equal(t.traffic, "200+");
  assert.equal(t.newsSource, "ESPN");
});

test("renderHtml embeds data safely (no script break-out)", async () => {
  assert.ok(!safeJson({ t: "</script><script>alert(1)</script>" }).includes("</script>"));
  const html = await renderHtml({
    generatedLabel: "x", generatedDay: "2026-12-16", windowDays: 7, isFirstRun: true,
    cities: [], sectors: [], items: [{ title: "</script><b>x</b>" }], trends: [], youtube: [],
    status: { feedsOk: 1, feedsTotal: 1, failed: [], youtubeEnabled: false, trendsError: "" },
  });
  assert.equal(html.split("</script>").length - 1, 2, "only the two real script tags close");
  assert.match(html, /noindex/);
});
