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

## How it works

For each place it runs Google News searches (English and Hindi) combining the place name with opening/discovery keywords, keeps the last 7 days, removes crime and election noise, merges duplicates, and tags each story with a city and sector. An opening story with a recognisable sector becomes a lead. `data/archive.json` remembers what it has already shown, which is how NEW works.

## Known limits

- Leads are headlines, not company contacts. The brand name has to be read from the headline, and the sector tag is a keyword guess, so skim before pitching.
- Instagram and Reels trends cannot be collected automatically (Instagram blocks it). YouTube and Google Trends are the stand-ins.
- Google Trends' state-level feed (UP) is not an officially documented feed. If it stops responding, the page says so and still shows the national list.
