import test from "node:test";
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { parseItems, parseTrends, decodeEntities, cleanTitle } from "../lib/rss.mjs";
import { compileCities, compileSectors, makeMatcher, classifySector, detectCity } from "../lib/classify.mjs";
import { applyArchive, buildDirectQueries, buildQueries, dedupe, makeSignalMatchers, processFeed, itemId } from "../lib/pipeline.mjs";
import { renderHtml, safeJson } from "../lib/render.mjs";

const config = JSON.parse(await readFile(new URL("../config.json", import.meta.url), "utf8"));
const ctx = {
  cities: compileCities(config.cities),
  sectors: compileSectors(config.sectors),
  excludeRe: makeMatcher(config.exclude),
  requireCityInTitle: true,
  signalMatchers: makeSignalMatchers(config.signals),
  requireKeywordInTitle: true,
  eventRe: makeMatcher(config.eventWords),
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

test("stories whose headline names no city are dropped; the headline city wins", () => {
  const q = { cityId: "kanpur", signal: "discoveries", lang: "hi" };
  const xml = `<rss><channel>
<item><title>Annual mela draws huge crowds - Amar Ujala</title><link>https://n/1</link><pubDate>Tue, 15 Dec 2026 06:00:00 GMT</pubDate><source url="u">Amar Ujala</source></item>
<item><title>Gorakhpur mela: wrestlers from Kanpur compete - Dainik Bhaskar</title><link>https://n/2</link><pubDate>Tue, 15 Dec 2026 06:00:00 GMT</pubDate><source url="u">Dainik Bhaskar</source></item>
<item><title>कानपुर में फूड फेस्टिवल शुरू - Amar Ujala</title><link>https://n/3</link><pubDate>Tue, 15 Dec 2026 06:00:00 GMT</pubDate><source url="u">Amar Ujala</source></item>
</channel></rss>`;
  const out = processFeed(parseItems(xml), q, ctx);
  assert.equal(out.length, 2);
  assert.equal(out[0].city, "gorakhpur");
  assert.equal(out[1].city, "kanpur");
});

test("a discovery/event headline is never a lead, whichever search found it", () => {
  const q = { cityId: "agra", signal: "discoveries", lang: "en" };
  const xml = NEWS_XML.replace("Old story about a new store in Agra", "Food festival at new cafe street in Agra").replace("Mon, 01 Jun 2026", "Mon, 14 Dec 2026");
  const out = processFeed(parseItems(xml), q, ctx);
  const festival = out.find((i) => /Food festival/.test(i.title));
  assert.ok(festival);
  assert.equal(festival.signal, "discoveries");
  assert.equal(festival.lead, false);
});

test("sector matching: word boundaries and Hindi", () => {
  const s = compileSectors(config.sectors);
  assert.equal(classifySector("Small business meeting", s), "Other", "'mall' must not match inside 'small'");
  assert.equal(classifySector("The car carries on", s), "Other");
  assert.equal(classifySector("नया होटल खुला", s), "Hospitality");
  assert.equal(classifySector("Royal Enfield dealership opens", s), "Automobile");
});

test("detectCity picks the earliest city", () => {
  const c = compileCities(config.cities);
  assert.equal(detectCity("Varanasi brand opens outlet in Lucknow", c), "banaras");
  assert.equal(detectCity("वाराणसी में नया कैफे", c), "banaras");
  assert.equal(detectCity("Uttar Pradesh gets a new mall", c), null);
  assert.equal(detectCity("गोरखपुर में मेला, कानपुर के पहलवान भी पहुंचे", c), "gorakhpur");
  assert.equal(detectCity("New mall opens in Greater Noida", c), "noida");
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

test("buildQueries: every city x 2 signals x 2 languages, with when: window", () => {
  const qs = buildQueries(config);
  assert.equal(qs.length, config.cities.length * Object.keys(config.signals).length * 2);
  const retail = qs.find((q) => q.label.includes("Store & brand launches"));
  assert.equal(retail.signal, "openings", "the retail batch counts as openings");
  assert.match(decodeURIComponent(retail.url), /"flagship store"/);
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

test("outlet feeds: signal comes from the headline, city feed is trusted for its city", () => {
  const [toiLucknow] = buildDirectQueries(config).filter((f) => f.label === "Times of India Lucknow");
  assert.equal(toiLucknow.local, true);
  assert.equal(toiLucknow.sourceLabel, "Times of India");
  const xml = `<rss><channel>
<item><title>Zudio opens new store at Phoenix Palassio</title><link>https://toi/1</link><pubDate>Tue, 15 Dec 2026 06:00:00 +0530</pubDate></item>
<item><title>Heritage walk to showcase old Lucknow lanes</title><link>https://toi/2</link><pubDate>Tue, 15 Dec 2026 06:00:00 +0530</pubDate></item>
<item><title>Traffic diversion planned for Sunday</title><link>https://toi/3</link><pubDate>Tue, 15 Dec 2026 06:00:00 +0530</pubDate></item>
</channel></rss>`;
  const out = processFeed(parseItems(xml), toiLucknow, ctx);
  assert.equal(out.length, 2, "the traffic story is neither an opening nor a discovery");
  assert.equal(out[0].signal, "openings");
  assert.equal(out[0].city, "lucknow", "no city in the headline, so the feed's city applies");
  assert.equal(out[0].source, "Times of India");
  assert.equal(out[0].sector, "Retail & Fashion");
  assert.equal(out[0].lead, true);
  assert.equal(out[1].signal, "discoveries");
});

test("statewide outlet feed still needs a city in the headline", () => {
  const [ujala] = buildDirectQueries(config).filter((f) => f.label === "Amar Ujala (UP)");
  assert.equal(ujala.local, false);
  const xml = `<rss><channel>
<item><title>नया शोरूम का उद्घाटन हुआ</title><link>https://a/1</link><pubDate>Tue, 15 Dec 2026 06:00:00 +0530</pubDate></item>
<item><title>कानपुर में नया शोरूम का उद्घाटन</title><link>https://a/2</link><pubDate>Tue, 15 Dec 2026 06:00:00 +0530</pubDate></item>
</channel></rss>`;
  const out = processFeed(parseItems(xml), ujala, ctx);
  assert.equal(out.length, 1);
  assert.equal(out[0].city, "kanpur");
});

test("dedupe prefers an outlet's own link over a Google News redirect", () => {
  const base = { title: "Same Story", published: "2026-12-14T00:00:00.000Z", source: "x", signal: "openings" };
  const id = itemId(base.title);
  const out = dedupe([
    { ...base, id, link: "https://news.google.com/rss/articles/X" },
    { ...base, id, link: "https://www.amarujala.com/story" },
  ]);
  assert.equal(out[0].link, "https://www.amarujala.com/story");
});

test("retail sector now catches outlets and franchises", () => {
  const s = compileSectors(config.sectors);
  assert.equal(classifySector("Biba opens franchise outlet", s), "Retail & Fashion");
  assert.equal(classifySector("नई फ्रेंचाइजी का शुभारंभ", s), "Retail & Fashion");
});

test("every city-specific outlet feed points at a known city; Amar Ujala covers all 15", () => {
  const ids = new Set(config.cities.map((c) => c.id));
  for (const f of config.directFeeds) {
    assert.ok(f.url.startsWith("https://"), f.label);
    if (f.city) assert.ok(ids.has(f.city), `${f.label}: unknown city ${f.city}`);
  }
  const au = config.directFeeds.filter((f) => f.source === "Amar Ujala" && f.city);
  assert.equal(new Set(au.map((f) => f.city)).size, config.cities.length);
  assert.equal(buildDirectQueries(config).find((q) => q.label === "Amar Ujala Lucknow").sourceLabel, "Amar Ujala");
});

test("headline must say opening/discovery; crime, accident and politics are dropped (real examples)", () => {
  const q = { cityId: "banaras", signal: "openings", lang: "hi" };
  const t = (title) => `<item><title>${title} - Amar Ujala</title><link>https://a/${encodeURIComponent(title)}</link><pubDate>Tue, 15 Dec 2026 06:00:00 GMT</pubDate><source url="u">Amar Ujala</source></item>`;
  const bad = [
    "सपा का आरोप: वाराणसी में रद्दी में बिक रहे SIR गणना फॉर्म, ‘ईसीआई स्कैम एक्सपोज’ वेबसाइट भी की लॉन्च",
    "वाराणसी: थार ने बाइक को टक्कर मारने के बाद स्कूटी सवार को भी रौंदा, पुलिस ने पीछा कर पकड़ा; तीन की हालत गंभीर",
    "वाराणसी: गंगा घाट की सीढ़ियों के किनारे मिली नवजात की लाश, कुत्तों ने नोचा",
    "वाराणसी में BHU के छात्रों ने थाईलैंड की दिवंगत महारानी सिरिकित को दी भावभीनी श्रद्धांजलि",
    "वाराणसी से मुरादाबाद तक 12 मंडलों में पहुंची तेजस्विनी: 2350 से अधिक महिलाएं सम्मानित",
    "Man shot dead outside new showroom in Varanasi",
    "Varanasi: biker killed in crash near new mall opening",
  ];
  const xml = `<rss><channel>${bad.map(t).join("")}</channel></rss>`;
  assert.deepEqual(processFeed(parseItems(xml), q, ctx).map((i) => i.title), []);
});

test("fairs and exhibitions count as discoveries, and food courts or crash courses are not blocked", () => {
  const q = { cityId: "banaras", signal: "openings", lang: "hi" };
  const xml = `<rss><channel>
<item><title>बनारस ट्रेड फेयर का उद्घाटन हुआ: चौकाघाट में हस्तशिल्प मेला - Dainik Bhaskar</title><link>https://a/1</link><pubDate>Tue, 15 Dec 2026 06:00:00 GMT</pubDate><source url="u">Dainik Bhaskar</source></item>
<item><title>Varanasi: new food court opens at mall - TOI</title><link>https://a/2</link><pubDate>Tue, 15 Dec 2026 06:00:00 GMT</pubDate><source url="u">TOI</source></item>
<item><title>Varanasi institute launches new crash course coaching centre - TOI</title><link>https://a/3</link><pubDate>Tue, 15 Dec 2026 06:00:00 GMT</pubDate><source url="u">TOI</source></item>
<item><title>वाराणसी में प्रदर्शनी का शुभारंभ - Jagran</title><link>https://a/4</link><pubDate>Tue, 15 Dec 2026 06:00:00 GMT</pubDate><source url="u">Jagran</source></item>
</channel></rss>`;
  const out = processFeed(parseItems(xml), q, ctx);
  assert.equal(out.length, 4);
  assert.equal(out[0].signal, "discoveries", "trade fair is an event");
  assert.equal(out[1].signal, "openings");
  assert.equal(out[2].signal, "openings");
  assert.equal(out[3].signal, "discoveries");
});
