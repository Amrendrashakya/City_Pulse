// Renders the digest as one self-contained HTML file (data embedded as JSON).

import { readFile } from "node:fs/promises";

const here = (f) => new URL(f, import.meta.url);

// Make JSON safe inside <script type="application/json">.
export function safeJson(data) {
  return JSON.stringify(data)
    .replace(/</g, "\\u003c")
    .replaceAll(String.fromCharCode(0x2028), "\\u2028")
    .replaceAll(String.fromCharCode(0x2029), "\\u2029");
}

export async function renderHtml(data) {
  const [css, js] = await Promise.all([
    readFile(here("./style.css"), "utf8"),
    readFile(here("./client.js"), "utf8"),
  ]);
  return `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<meta name="robots" content="noindex, nofollow">
<title>City Pulse — The Company of Stories</title>
<style>${css}</style>
</head>
<body>
<header>
  <div class="wrap">
    <div class="top">
      <h1>City Pulse</h1>
      <span class="sub" id="stamp"></span>
    </div>
    <div class="row" id="tabs"></div>
    <div class="row" id="cities"></div>
    <div class="row" id="sectors"></div>
    <div class="tools">
      <input type="search" id="q" placeholder="Search headlines…" aria-label="Search headlines">
      <label id="newwrap"><input type="checkbox" id="newonly"> New today only</label>
      <span id="count"></span>
      <button id="dl" type="button">Download leads (CSV)</button>
    </div>
  </div>
</header>
<main class="wrap"><div id="list"></div></main>
<footer class="wrap" id="foot"></footer>
<script type="application/json" id="data">${safeJson(data)}</script>
<script>${js}</script>
</body>
</html>
`;
}
