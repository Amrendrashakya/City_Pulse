import test from "node:test";
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { clusterItems } from "../lib/cluster.mjs";
import { buildOutletQueries, buildSectionQueries } from "../lib/pipeline.mjs";
import { extractLinks, extractPublished, robotsAllows, fetchSection } from "../lib/sections.mjs";

const config = JSON.parse(await readFile(new URL("../config.json", import.meta.url), "utf8"));
const opts = config.cluster;

let n = 0;
const mk = (title, source, o = {}) => ({
  id: "i" + n++, title, source, link: `https://example.com/${n}`,
  published: "2026-12-15T06:00:00.000Z", city: "kanpur", signal: "openings",
  sector: "Retail & Fashion", lead: true, isNew: false, lang: "hi", ...o,
});

// Filler so IDF has something realistic to work with.
const filler = Array.from({ length: 60 }, (_, i) =>
  mk(`Kanpur new showroom opened by dealer number ${i} grand event`, "Filler", { published: `2026-12-1${i % 5}T06:00:00.000Z` }));

test("same story from three outlets becomes one card that names the others", () => {
  const items = [
    mk("Zudio opens new store at Z Square Mall in Kanpur", "Times of India", { lang: "en" }),
    mk("Kanpur: Zudio store opened at Z Square Mall", "Hindustan Times", { lang: "en" }),
    mk("Z Square Mall Kanpur gets Zudio store", "Dainik Bhaskar", { lang: "en" }),
    ...filler,
  ];
  const out = clusterItems(items, opts);
  const zudio = out.filter((i) => /zudio/i.test(i.title));
  assert.equal(zudio.length, 1);
  assert.equal(zudio[0].clusterSize, 3);
  assert.equal(zudio[0].source, "Dainik Bhaskar", "preferred outlet is kept");
  assert.deepEqual(zudio[0].also.sort(), ["Hindustan Times", "Times of India"]);
});

test("Hindi duplicates merge too", () => {
  const items = [
    mk("कानपुर में बिग बाजार का नया स्टोर खुला, मेयर ने किया उद्घाटन", "Amar Ujala"),
    mk("बिग बाजार का नया स्टोर कानपुर में खुला, मेयर ने किया उद्घाटन", "Jagran"),
    ...filler,
  ];
  const out = clusterItems(items, opts).filter((i) => i.title.includes("बिग बाजार"));
  assert.equal(out.length, 1);
  assert.equal(out[0].clusterSize, 2);
});

test("different stories with the same template are NOT merged", () => {
  const items = [
    mk("Kanpur: new showroom of Tanishq opens in Civil Lines", "Times of India", { lang: "en" }),
    mk("Kanpur: new showroom of Raymond opens in Swaroop Nagar", "Hindustan Times", { lang: "en" }),
    ...filler,
  ];
  const out = clusterItems(items, opts).filter((i) => /Tanishq|Raymond/.test(i.title));
  assert.equal(out.length, 2);
});

test("same story in different cities, or days apart, is not merged", () => {
  const a = mk("Zudio opens new store at mall", "Times of India", { lang: "en" });
  const b = mk("Zudio opens new store at mall", "Hindustan Times", { lang: "en", city: "lucknow" });
  const c = mk("Zudio opens new store at mall", "Patrika", { lang: "en", published: "2026-12-05T06:00:00.000Z" });
  assert.equal(clusterItems([a, b, c, ...filler], opts).filter((i) => /Zudio/.test(i.title)).length, 3);
});

test("merged card keeps the best tags: openings, sector, and NEW only if all members are new", () => {
  const a = mk("Rolex boutique opens in Kanpur", "Times of India", { signal: "discoveries", sector: "Other", lead: false, isNew: true, lang: "en" });
  const b = mk("Rolex boutique opens in Kanpur mall", "Hindustan Times", { signal: "openings", sector: "Jewellery", lead: true, isNew: false, lang: "en" });
  const out = clusterItems([a, b, ...filler], opts).filter((i) => /Rolex/.test(i.title));
  assert.equal(out.length, 1);
  assert.equal(out[0].signal, "openings");
  assert.equal(out[0].sector, "Jewellery");
  assert.equal(out[0].lead, true);
  assert.equal(out[0].isNew, false);
});

test("outlet searches: per outlet x (5 core cities + 1 grouped) x signals, with site:", () => {
  const qs = buildOutletQueries(config);
  const signals = Object.keys(config.signals).length;
  assert.equal(qs.length, config.outletSearches.outlets.length * 6 * signals);
  const bhaskar = qs.find((q) => q.label.startsWith("Dainik Bhaskar / Kanpur"));
  assert.match(decodeURIComponent(bhaskar.url), /site:bhaskar\.com/);
  const grouped = qs.find((q) => q.cityId === null);
  assert.match(decodeURIComponent(grouped.url), /Gorakhpur|गोरखपुर/);
  assert.ok(qs.every((q) => q.url.length < 4000), "URLs stay a sane length");
});

const HTML = `<html><body>
<nav><a href="/local/uttar-pradesh/">Uttar Pradesh</a><a href="/about.html">About us and our team members here</a></nav>
<a href="/local/uttar-pradesh/lucknow/news/new-store-opens-in-lucknow-12345.html"><h3>लखनऊ में नया शोरूम का उद्घाटन हुआ आज</h3></a>
<a href="https://site.test/local/uttar-pradesh/kanpur/news/mela-begins-in-kanpur-777.html" title="Kanpur food festival begins at Parade ground">x</a>
<a href="/local/uttar-pradesh/lucknow/news/new-store-opens-in-lucknow-12345.html">लखनऊ में नया शोरूम का उद्घाटन हुआ आज</a>
<a href="/local/uttar-pradesh/agra/news/short-1.html">Short</a>
<a href="javascript:void(0)">Some long javascript link text here to ignore</a>
</body></html>`;

test("extractLinks keeps article links only, resolves URLs, de-duplicates, reads title attributes", () => {
  const links = extractLinks(HTML, "https://site.test/local/uttar-pradesh/", "^/local/uttar-pradesh/.+-\\d+\\.html$");
  assert.equal(links.length, 2);
  assert.equal(links[0].link, "https://site.test/local/uttar-pradesh/lucknow/news/new-store-opens-in-lucknow-12345.html");
  assert.match(links[1].title, /Kanpur food festival/);
});

test("extractPublished reads meta, JSON-LD and <time>; null when absent", () => {
  assert.equal(extractPublished('<meta property="article:published_time" content="2026-12-15T08:00:00+05:30">'), "2026-12-15T08:00:00+05:30");
  assert.equal(extractPublished('<script type="application/ld+json">{"datePublished":"2026-12-14T01:00:00Z"}</script>'), "2026-12-14T01:00:00Z");
  assert.equal(extractPublished('<time datetime="2026-12-13T10:00:00Z">x</time>'), "2026-12-13T10:00:00Z");
  assert.equal(extractPublished("<html></html>"), null);
});

test("robotsAllows: longest rule wins, empty Disallow allows, wildcard and $ work", () => {
  const robots = "User-agent: *\nDisallow: /private/\nAllow: /private/open/\nDisallow: /*.pdf$\n";
  assert.equal(robotsAllows(robots, "/local/x.html"), true);
  assert.equal(robotsAllows(robots, "/private/a"), false);
  assert.equal(robotsAllows(robots, "/private/open/a"), true);
  assert.equal(robotsAllows(robots, "/a/b.pdf"), false);
  assert.equal(robotsAllows("User-agent: *\nDisallow:\n", "/anything"), true);
  assert.equal(robotsAllows("User-agent: citypulse\nDisallow: /\n\nUser-agent: *\nAllow: /\n", "/x"), false);
});

test("fetchSection: honours robots.txt, reads dates for matching headlines only", async () => {
  const calls = [];
  const fetcher = async (url) => {
    calls.push(url);
    if (url.endsWith("/robots.txt")) return "User-agent: *\nDisallow: /blocked/\n";
    if (url.includes("new-store-opens")) return '<meta property="article:published_time" content="2026-12-15T08:00:00+05:30">';
    return "<html></html>";
  };
  const section = { url: "https://site.test/local/uttar-pradesh/", linkPattern: "^/local/uttar-pradesh/.+-\\d+\\.html$" };
  const keepOnlyHindi = (t) => /शोरूम/.test(t);
  const realFetch = fetcher;
  const items = await fetchSection(section, { keep: keepOnlyHindi, fetcher: (u, o) => (u === section.url ? Promise.resolve(HTML) : realFetch(u, o)) });
  assert.equal(items.length, 1);
  assert.equal(items[0].pubDate, "2026-12-15T08:00:00+05:30");
  assert.ok(!calls.some((c) => c.includes("kanpur")), "non-matching headline costs no request");

  const blocked = { url: "https://site.test/blocked/page", linkPattern: "x" };
  await assert.rejects(() => fetchSection(blocked, { fetcher }), /robots/);
});

test("sectionPages is off until configured", () => {
  assert.deepEqual(buildSectionQueries(config), []);
});
