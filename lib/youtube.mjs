// Optional: most-viewed recent YouTube videos per city, via the YouTube Data API
// (free quota: 10,000 units/day; each search costs 100, so ~1,800/day by default).

import { decodeEntities, fetchText } from "./rss.mjs";

const API = "https://www.googleapis.com/youtube/v3";

async function api(path, params, key) {
  const qs = new URLSearchParams({ ...params, key });
  // fetchText's errors only carry the HTTP status, never the URL, so the key
  // cannot leak into logs.
  return JSON.parse(await fetchText(`${API}/${path}?${qs}`, { retries: 1 }));
}

export async function fetchYouTube(config, key, windowDays) {
  const after = new Date(Date.now() - windowDays * 86400000).toISOString();
  const videos = new Map();
  const errors = [];

  // Only the core cities, to stay well inside the free daily quota.
  for (const city of config.cities.filter((c) => c.tier === "core")) {
    const name = city.en[0];
    for (const template of config.youtube.queries) {
      const q = template.replace("{city}", name);
      try {
        const found = await api(
          "search",
          {
            part: "snippet",
            type: "video",
            order: "viewCount",
            regionCode: "IN",
            maxResults: String(config.youtube.maxResultsPerQuery),
            publishedAfter: after,
            q,
          },
          key,
        );
        for (const v of found.items || []) {
          const id = v.id?.videoId;
          if (!id || videos.has(id)) continue;
          videos.set(id, {
            id,
            title: decodeEntities(v.snippet?.title || ""),
            channel: decodeEntities(v.snippet?.channelTitle || ""),
            published: v.snippet?.publishedAt || "",
            city: city.id,
            query: q,
            views: 0,
          });
        }
      } catch (err) {
        errors.push(`${q}: ${err.message}`);
      }
    }
  }

  // View counts need a second (cheap, 1 unit) call, 50 ids at a time.
  const ids = Array.from(videos.keys());
  for (let i = 0; i < ids.length; i += 50) {
    try {
      const stats = await api(
        "videos",
        { part: "statistics", id: ids.slice(i, i + 50).join(",") },
        key,
      );
      for (const v of stats.items || []) {
        const rec = videos.get(v.id);
        if (rec) rec.views = Number(v.statistics?.viewCount || 0);
      }
    } catch (err) {
      errors.push(`stats: ${err.message}`);
    }
  }

  const list = Array.from(videos.values())
    .filter((v) => v.title)
    .sort((a, b) => b.views - a.views);
  return { videos: list, errors };
}
