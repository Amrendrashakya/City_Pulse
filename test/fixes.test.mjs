import test from "node:test";
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { parseItems } from "../lib/rss.mjs";
import { compileCities, compileSectors, makeMatcher } from "../lib/classify.mjs";
import { makeSignalMatchers, processFeed } from "../lib/pipeline.mjs";
import { compileBusiness, processBusinessFeed } from "../lib/business.mjs";
import { clusterItems, crossTokens, skeleton } from "../lib/cluster.mjs";
import { compileTrendsFilter, filterTrends } from "../lib/trends.mjs";

const config = JSON.parse(await readFile(new URL("../config.json", import.meta.url), "utf8"));
const cities = compileCities(config.cities);
const ctx = {
  cities,
  sectors: compileSectors(config.sectors),
  excludeRe: makeMatcher(config.exclude),
  requireCityInTitle: true,
  signalMatchers: makeSignalMatchers(config.signals),
  requireKeywordInTitle: true,
  eventRe: makeMatcher(config.eventWords),
  cutoffMs: Date.parse("2026-12-01T00:00:00Z"),
};
const bctx = { ...compileBusiness(config, cities), upCutoffMs: Date.parse("2026-12-01"), marketCutoffMs: Date.parse("2026-12-01") };
const feed = (titles) =>
  `<rss><channel>${titles.map((t, i) => `<item><title><![CDATA[${t}]]></title><link>https://e.com/${i}</link><pubDate>Tue, 22 Dec 2026 06:00:00 GMT</pubDate><source url="u">X</source></item>`).join("")}</channel></rss>`;

// Real headlines from the 22 Dec digest that were tagged wrongly.
test("sports, incidents, raids and political statements are dropped (22 Dec examples)", () => {
  const city = processFeed(parseItems(feed([
    "निकोलस पूरन IPL में लखनऊ के कप्तान बने: ऋषभ पंत की जगह लेंगे; मार्श के IPL छोड़ने के बाद फ्रेंचाइजी ने भरोसा",
    "Nicholas Pooran named Lucknow Super Giants captain as franchise looks to go a ‘different way’",
    "'उद्घाटन बहुत, जमीनी हालात जस के तस', पीएम मोदी के वाराणसी दौरे से पहले अजय राय का बयान",
  ])), { cityId: "lucknow", lang: "hi" }, ctx);
  assert.deepEqual(city.map((i) => i.title), []);
  const biz = processBusinessFeed(parseItems(feed([
    "Agra News: बंद पड़े दूध चिलर प्लांट में अमोनिया गैस का रिसाव, मची अफरा-तफरी",
    "आगरा: 3 साल से चल रही थी नकली दवा की फैक्ट्री सील, करोड़ों के इंजेक्शन और सिरप अस्पतालों को सप्लाई",
    "मेरठ में अवैध असलहा फैक्ट्री का भंडाफोड़",
    "लखनऊ में प्लांट लवर्स मिलन समारोह: 60 से अधिक प्लांट लवर्स परिवार के साथ पहुंचे",
  ])), { scope: "any", lang: "hi" }, bctx);
  assert.deepEqual(biz.map((i) => i.title), []);
});

test("real openings still pass the wider block list", () => {
  const out = processFeed(parseItems(feed([
    "PM Modi inaugurates 100-bed specialised eye hospital in Varanasi",
    "India's Shoppers Stop opens fifth store in Noida, takes tally to 120",
  ])), { cityId: "banaras", lang: "en" }, ctx);
  assert.equal(out.length, 2);
});

test("names match across Hindi and English", () => {
  assert.equal(skeleton("सद्गुरु"), skeleton("Sadguru"));
  assert.equal(skeleton("वाराणसी"), skeleton("Varanasi"));
  assert.equal(skeleton("हज़रतगंज"), skeleton("Hazratganj"));
  const a = crossTokens("PM Modi inaugurates eye hospital in Varanasi");
  const b = crossTokens("पीएम मोदी ने वाराणसी में नेत्र अस्पताल का उद्घाटन किया");
  for (const k of ["#eye", "#hospital", "#pm", "md", "vrns"]) {
    assert.ok(a.has(k) && b.has(k), k);
  }
});

const mk = (title, source, city = "banaras", h = 0) => ({
  id: title, title, source, link: "https://e.com/" + encodeURIComponent(title), city, signal: "openings", sector: "Other",
  published: new Date(Date.parse("2026-12-22T06:00:00Z") - h * 3600e3).toISOString(),
});
// Template filler so word rarity behaves as in a real day's digest.
const filler = ["lucknow", "kanpur", "agra", "prayagraj", "noida", "meerut"].flatMap((c, i) => [
  mk(`New cafe opens in ${c} market area ${i}`, "A", c), mk(`${c} में नया शोरूम का उद्घाटन ${i}`, "B", c),
  mk(`New showroom inaugurated in ${c} ${i}`, "C", c), mk(`${c} में मेला शुरू ${i}`, "D", c),
]);

test("a big story's Hindi and English versions become one card", () => {
  const story = [
    mk("PM Modi inaugurates 100-bed specialised eye hospital in Varanasi", "Economic Times"),
    mk("PM inaugurates eye hospital in Varanasi", "ThePrint"),
    mk("पीएम मोदी ने वाराणसी में सद्गुरु नेत्र चिकित्सालय का किया उद्घाटन", "Jagran"),
    mk("प्रधानमंत्री नरेंद्र मोदी ने वाराणसी में सद्गुरु नेत्र चिकित्सालय का उद्घाटन किया", "ThePrint Hindi"),
    mk("पीएम मोदी ने वाराणसी में सद्गुरु नेत्र अस्पताल का किया उद्घाटन", "Chetna Manch"),
    mk("वाराणसी में पीएम मोदी करेंगे सद्गुरु नेत्र चिकित्सालय का उद्घाटन", "Amar Ujala", "banaras", 20),
  ];
  const out = clusterItems([...story, ...filler], config.cluster);
  const merged = out.find((o) => o.clusterSize > 1 && /eye|नेत्र/.test(o.title));
  assert.ok(merged);
  assert.equal(merged.clusterSize, story.length);
});

test("different stories in one city stay apart, in either language", () => {
  const items = [
    mk("PM Modi inaugurates eye hospital in Varanasi", "ET"),
    mk("वाराणसी में मोदी करेंगे सीएम कमल योजना का शुभारंभ", "Amar Ujala"),
    mk("Zudio opens new store in Varanasi", "TOI"),
    mk("वाराणसी में नया ज्वेलरी शोरूम खुला", "Bhaskar"),
    ...filler,
  ];
  const out = clusterItems(items, config.cluster);
  assert.equal(out.length, items.length);
});

test("trends: UP-linked first, other states and noise dropped", () => {
  const tctx = compileTrendsFilter(config, cities, bctx.upRe);
  const out = filterTrends([
    { query: "पिता", geo: "IN-UP", traffic: "2000+", newsTitle: "दिहाड़ी मजदूर पिता का समर्पण: वाराणसी के चोलापुर की कहानी" },
    { query: "lakers vs pacers", geo: "IN-UP", traffic: "100+", newsTitle: "Lakers survive Pacers scare" },
    { query: "ಕನ್ನಡ ಸಿನಿಮಾ", geo: "IN", traffic: "500+" },
    { query: "गोलमाल 5", geo: "IN", traffic: "500+", newsTitle: "अजय देवगन की कॉमेडी" },
    { query: "धुरंधर", geo: "IN-UP", traffic: "100+", newsTitle: "Naseeruddin Shah on Dhurandhar" },
    { query: "kanpur metro", geo: "IN", traffic: "200+" },
  ], tctx);
  assert.deepEqual(out.map((t) => [t.query, t.relevant]), [["पिता", true], ["kanpur metro", true], ["धुरंधर", false]]);
  assert.equal(out[0].city, "banaras");
});

test("English headlines spelling Hindi words (Netra Chikitsalaya) merge with Hindi ones", () => {
  const story = [
    mk("PM Modi Inaugurates Sadguru Netra Chikitsalaya in Varanasi, Highlights UP's Healthcare", "PM India"),
    mk("PM Modi inaugurates Sadguru Netra Chikitsalaya in Varanasi", "DD India"),
    mk("मोदी ने वाराणसी में सद्गुरु नेत्र चिकित्सालय का उद्घाटन किया: कहा- पूर्वांचल के मरीजों को लाभ", "Bhaskar"),
    mk("पीएम मोदी ने वाराणसी में सद्गुरु नेत्र चिकित्सालय का किया लोकार्पण", "Jagran"),
    mk("पीएम मोदी ने वाराणसी में सद्गुरु नेत्र चिकित्सालय का किया शुभारंभ", "Lokmat"),
  ];
  const out = clusterItems([...story, ...filler], config.cluster);
  assert.equal(out.find((o) => o.clusterSize > 1)?.clusterSize, story.length);
});

test("national business stories with similar wording stay apart", () => {
  const b = (t) => ({ ...mk(t, "Mint", "india"), signal: "business" });
  const items = [
    b("Acko files draft papers for ₹1,250 crore IPO, plans fresh share issue"),
    b("Pernod Ricard India confidentially files IPO papers; likely to raise $1 billion"),
    b("Sky Gold to invest up to ₹153 crore in subsidiary Prithvi Gems and Jewellery"),
    b("Groww to invest up to Rs 100 crore in GIFT City subsidiary"),
    b("Akasa Air plans to order more aircraft, IPO by 2030"),
  ];
  assert.equal(clusterItems(items, config.cluster).length, items.length);
});
