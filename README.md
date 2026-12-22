# City Pulse

A daily page for The Company of Stories that gathers, for Lucknow, Kanpur,
Banaras, Prayagraj and Agra (plus Gorakhpur, Noida, Ghaziabad, Meerut, Bareilly,
Aligarh, Mathura, Ayodhya, Jhansi and Moradabad):

- **New openings** — stores, showrooms, cafes, restaurants, malls (English and Hindi news)
- **Discoveries & events** — festivals, food trails, new parks, exhibitions
- **Client leads** — opening stories tagged by sector (Jewellery, Food & Cafe, Real estate, Automobile, …); download them as a CSV
- **Trending** — Google's trending searches for UP and India, plus the most-viewed recent YouTube videos per city
- **NEW** badges for stories that appeared since yesterday

It is a static page rebuilt every morning at 7:00 IST. No server to look after.

## Set it up (about 10 minutes)

1. Create a new GitHub repository and upload all of these files (keep the folder structure, including `.github/`).
2. In the repo go to **Settings → Pages** and set **Source** to **GitHub Actions**.
3. Go to the **Actions** tab, pick **Daily digest**, and press **Run workflow**. After a minute or two your page address appears under Settings → Pages.
4. It then refreshes itself every day.

**Note:** on GitHub's free plan the page address is public (it is marked `noindex`, so search engines skip it, but anyone with the link can open it). Everything on it comes from public news, but if you would rather keep your lead list private, download `docs/index.html` from the workflow run instead of using Pages, or tell me and I will set up a private host.

### Optional: trending YouTube videos

1. Create a free API key: Google Cloud Console → new project → enable **YouTube Data API v3** → Credentials → Create API key.
2. In your GitHub repo: Settings → Secrets and variables → Actions → **New repository secret**, name `YOUTUBE_API_KEY`, paste the key.

The default settings use about 1,800 of the free 10,000 daily units.

## Changing what it tracks

Everything lives in `config.json`:

- **Add a city or district** — copy a line under `cities` (English and Hindi spellings). Use `"tier": "core"` for your main cities (always shown, YouTube tracked) or `"more"` (shown only when it has stories).
- **City accuracy** — a story is kept only if its headline names a city, and is filed under the first city named. Google matches a city anywhere in an article, so this stops a Gorakhpur story from showing up under Kanpur. Set `requireCityInTitle` to `false` if you would rather see more stories, at the cost of some wrong-city ones.
- **Add an outlet feed** — add a line under `directFeeds` with its feed address. Give it a `"city"` only if the feed is for that one city; otherwise stories need the city in the headline. If an address stops working, the page footer lists it as failed and everything else still runs.
- **Change what counts as an opening or discovery** — edit the keyword lists under `signals`.
- **Change sector tags** — edit `sectors` (first match wins, so put specific ones first).
- **Hide topics** — add words to `exclude` (crime and elections are already hidden).
- **Look further back** — raise `windowDays`.

## Running it on your computer

Needs Node 20 or newer.

```bash
npm test               # checks the logic
node digest.mjs        # builds docs/index.html
```

## Where the news comes from

1. **Google News searches** (English and Hindi) for every city, in three batches: openings, store and brand launches, and discoveries. Google collects from hundreds of outlets, so this is the widest net.
2. **Per-outlet Google News searches** (`outletSearches` in `config.json`) for Dainik Bhaskar, Dainik Jagran, Amar Ujala, Live Hindustan, Navbharat Times, Patrika, Hindustan Times and the Times of India. Each outlet gets its own searches for the five core cities plus one for the other UP cities, so a big outlet is not crowded out by the rest.
3. **Outlets' own feeds** (`directFeeds`): Amar Ujala for each of the 15 cities plus its UP feed, the Times of India city feeds (Lucknow, Kanpur, Prayagraj, Varanasi, Noida), and two small UP sites (Hind Bhaskar, Bharat Mata Times). Bhaskar and Jagran have no UP or city feed address that could be confirmed; add one if you find it.
4. **Section pages** (`sectionPages`, empty until you add some): reads an outlet's own "Uttar Pradesh" or city page. See below.
5. **Google Trends** and, with a key, **YouTube**.

## Fewer wrong tags, fewer duplicate cards, cleaner trends

- **Blocked topics** now also cover incidents and raids (gas leaks, fake-goods factories, "भंडाफोड़", "छापा"), sports (IPL, cricket, captain, match) and political statements ("बयान", "पलटवार"). Local sports tournaments are dropped too. If you want them back as events, remove "cricket", "क्रिकेट" and "मैच" from `exclude`.
- **One card per story, across languages.** Hindi and English headlines are matched on a sound-alike form of each word (सद्गुरु and Sadguru both become "sdgr") plus a small dictionary of common words (नेत्र = eye, अस्पताल = hospital). A big story's own words no longer count as "common": a word used in only one or two cities counts as story-specific, however many outlets used it. On the 22 Dec digest this merged 17 cards about the Varanasi eye hospital into one. Cross-language matching uses a stricter bar (`crossThreshold`, `crossRare` under `cluster`). English headlines that spell Hindi words in Latin letters ("Netra Chikitsalaya") and Hindi synonyms (उद्घाटन, लोकार्पण, शुभारंभ) are matched too. A name that a big story repeats in 3+ headlines from one city (e.g. Sadguru) lets long headlines merge at a lower similarity (`anchorThreshold`, `anchorShared`). This rule is off for India-wide and statewide stories, where every word looks local.
- **Trends** show only searches that name a UP city or place, or whose paired news story does. Other searches trending in Uttar Pradesh sit behind a toggle. India-wide searches with no UP link, searches in other states' scripts, match-ups ("X vs Y") and blocked topics are left out. Extra place words are under `trendsFilter.extraWords`.

## Business tab

Two views:

- **UP Business**: every story from the last 7 days whose headline names UP or one of its cities and is about money: investments and MoUs, plants and expansion, funding and startups, results and IPOs, deals, real estate and infra, or policy. A summary strip at the top adds up the rupee amounts in the headlines (biggest announcements, by city, by category). Investments, plants, funding, deals and real estate stories are tagged as client leads and also show in the Client leads tab.
- **Market Pulse**: national business news from the last 2 days. It keeps the 20 stories carried by the most outlets, so the biggest stories rise to the top. Trading tips ("stocks to buy", targets, F&O) and foreign-market stories are left out.

Sources:
- Google News searches, one per outlet: Business Standard, Mint, Business Today, BusinessLine, Economic Times and Moneycontrol. Plus one English and one Hindi search across all outlets.
- The outlets' own feeds: ET Markets, ET Economy, Business Standard latest, Mint companies and Moneycontrol latest. BusinessLine and Business Today have no confirmed feed, so they come in through Google searches only (`marketSearch` in `config.json`).

Everything is under `business` in `config.json`: outlets, feeds, keywords, categories (checked in order, first match wins), which categories count as leads, extra blocked words, and the Market Pulse window and cap. Set `"enabled": false` to switch off the whole tab, or `marketPulse.enabled` to switch off only Market Pulse.

Limits:
- Amounts come from headlines only. Rupee amounts in crore, lakh crore, lakh and Hindi करोड़/हजार करोड़ are understood. Dollar amounts are not counted.
- Totals can double-count when two differently worded headlines report the same deal.
- Paywalled stories still appear: the page shows only the headline and links to the outlet.
- Company names are not pulled out of headlines yet; read them from the card.

## Keeping the noise out

- **The headline has to say it.** A story is kept only if its headline contains an opening or discovery keyword (from `signals` in `config.json`). Google matches keywords anywhere in an article, so without this, crime and accident stories that merely mention a launch slip through. Set `requireKeywordInTitle` to `false` to loosen it.
- **Crime, accidents and politics are blocked** by the `exclude` list (English and Hindi). Add any word that lets unwanted stories through. Take care with short Hindi words, since Hindi words match inside longer ones (`प्रदर्शन` would also block `प्रदर्शनी`, exhibitions).
- **Fairs and festivals are discoveries,** not openings, even when the headline says "inaugurated". The words that decide this are under `eventWords`.

## One card per story

The same story reported by several outlets is merged into one card. Two stories count as the same when they are in the same city, published within 72 hours of each other, and their headlines share the same rare words (brand names, people, numbers) rather than just the same template. The card keeps the outlet listed first under `cluster.preferredOutlets` and shows "also in …" for the others. Limit: it compares words, so the same story in a Hindi and an English headline is not merged.

## Reading section pages

Add an entry under `sectionPages` for each page you want read:

```json
{ "label": "Dainik Bhaskar UP", "source": "Dainik Bhaskar", "url": "https://…/local/uttar-pradesh/",
  "lang": "hi", "linkPattern": "^/local/uttar-pradesh/.+-\\d+\\.html$" }
```

`linkPattern` is a regular expression that article links on that page match, and menus and ads do not. It has to be worked out from each site's page source. Add `"city": "lucknow"` for a single-city page. It reads one page per section per run, obeys the site's `robots.txt` (a blocked page is skipped and shows as failed in the footer), and keeps only the headline and link. It cannot read pages that load their headlines with JavaScript.

## How it works

For each place it runs Google News searches (English and Hindi) combining the place name with opening/discovery keywords, keeps the last 7 days, removes crime and election noise, merges duplicates, and tags each story with a city and sector. An opening story with a recognisable sector becomes a lead. `data/archive.json` remembers what it has already shown, which is how NEW works.

## Known limits

- Leads are headlines, not company contacts. The brand name has to be read from the headline, and the sector tag is a keyword guess, so skim before pitching.
- Instagram and Reels trends cannot be collected automatically (Instagram blocks it). YouTube and Google Trends are the stand-ins.
- Google Trends' state-level feed (UP) is not an officially documented feed. If it stops responding, the page says so and still shows the national list.
