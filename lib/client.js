(function () {
  var D = JSON.parse(document.getElementById("data").textContent);
  var state = { tab: "all", city: "all", sector: "all", q: "", newOnly: false };
  var cityName = {};
  D.cities.forEach(function (c) { cityName[c.id] = c.name; });

  function $(s) { return document.querySelector(s); }
  function el(tag, cls, text) {
    var e = document.createElement(tag);
    if (cls) e.className = cls;
    if (text != null) e.textContent = text;
    return e;
  }
  function safeUrl(u) { return /^https?:\/\//i.test(u) ? u : "#"; }
  function ago(iso) {
    var mins = Math.max(0, Math.round((Date.now() - Date.parse(iso)) / 60000));
    if (mins < 60) return mins + "m ago";
    var h = Math.round(mins / 60);
    if (h < 48) return h + "h ago";
    return Math.round(h / 24) + "d ago";
  }
  function views(n) {
    return new Intl.NumberFormat("en-IN", { notation: "compact" }).format(n) + " views";
  }

  var TABS = [
    ["all", "Everything"], ["openings", "New openings"], ["discoveries", "Discoveries"],
    ["leads", "Client leads"], ["trending", "Trending"]
  ];

  function tabItems() {
    return D.items.filter(function (it) {
      if (state.tab === "openings") return it.signal === "openings";
      if (state.tab === "discoveries") return it.signal === "discoveries";
      if (state.tab === "leads") return it.lead;
      return true;
    });
  }
  function matches(it, ignoreCity) {
    if (!ignoreCity && state.city !== "all" && it.city !== state.city) return false;
    if (state.sector !== "all" && it.sector !== state.sector) return false;
    if (state.newOnly && !it.isNew) return false;
    if (state.q) {
      var hay = (it.title + " " + it.source).toLowerCase();
      if (hay.indexOf(state.q) === -1) return false;
    }
    return true;
  }

  function chip(label, active, onClick, count) {
    var b = el("button", "chip" + (active ? " on" : ""), label);
    if (count != null) b.appendChild(el("span", "n", String(count)));
    b.type = "button";
    b.addEventListener("click", onClick);
    return b;
  }

  function renderTabs() {
    var box = $("#tabs"); box.textContent = "";
    TABS.forEach(function (t) {
      box.appendChild(chip(t[1], state.tab === t[0], function () { state.tab = t[0]; render(); }));
    });
  }
  function renderFilters() {
    var base = state.tab === "trending" ? [] : tabItems().filter(function (it) { return matches(it, true); });
    var cbox = $("#cities"); cbox.textContent = "";
    cbox.appendChild(chip("All cities", state.city === "all", function () { state.city = "all"; render(); }));
    D.cities.forEach(function (c) {
      var n = base.filter(function (it) { return it.city === c.id; }).length;
      // Core cities always show; other UP cities only when they have stories.
      if (c.tier !== "core" && n === 0 && state.city !== c.id) return;
      if (c.tier !== "core" && state.tab === "trending") return;
      cbox.appendChild(chip(c.name, state.city === c.id, function () {
        state.city = state.city === c.id ? "all" : c.id; render();
      }, state.tab === "trending" ? null : n));
    });
    var sbox = $("#sectors"); sbox.textContent = "";
    sbox.appendChild(chip("All sectors", state.sector === "all", function () { state.sector = "all"; render(); }));
    D.sectors.forEach(function (s) {
      sbox.appendChild(chip(s, state.sector === s, function () {
        state.sector = state.sector === s ? "all" : s; render();
      }));
    });
    $("#newonly").checked = state.newOnly;
    $("#newwrap").style.display = D.isFirstRun || state.tab === "trending" ? "none" : "";
    $("#sectors").style.display = state.tab === "trending" ? "none" : "";
  }

  function itemCard(it) {
    var a = el("a", "card"); a.href = safeUrl(it.link); a.target = "_blank"; a.rel = "noopener noreferrer";
    var badges = el("div", "badges");
    if (it.isNew) badges.appendChild(el("span", "b new", "NEW"));
    if (it.lead) badges.appendChild(el("span", "b lead", "LEAD"));
    badges.appendChild(el("span", "b city", cityName[it.city] || it.city));
    badges.appendChild(el("span", "b", it.signal === "openings" ? "Opening" : "Discovery"));
    if (it.sector !== "Other") badges.appendChild(el("span", "b sector", it.sector));
    a.appendChild(badges);
    a.appendChild(el("h3", null, it.title));
    var also = it.also && it.also.length
      ? " \u00b7 also in " + it.also.slice(0, 4).join(", ") + (it.also.length > 4 ? " +" + (it.also.length - 4) : "")
      : "";
    a.appendChild(el("p", "meta", (it.source || "News") + " \u00b7 " + ago(it.published) + also));
    return a;
  }

  function renderTrending(list) {
    var box = el("div", "trend");
    var s1 = el("section");
    s1.appendChild(el("h2", null, "Trending on Google"));
    if (!D.trends.length) {
      s1.appendChild(el("p", "hint", D.status.trendsError
        ? "Google Trends could not be fetched this run (" + D.status.trendsError + ")."
        : "No trending searches returned."));
    }
    var groups = {};
    D.trends.forEach(function (t) { (groups[t.geoLabel] = groups[t.geoLabel] || []).push(t); });
    Object.keys(groups).forEach(function (g) {
      s1.appendChild(el("h4", null, g));
      var ul = el("ul", "trendlist");
      groups[g].slice(0, 15).forEach(function (t) {
        var li = el("li");
        var q = el("strong", null, t.query);
        li.appendChild(q);
        if (t.traffic) li.appendChild(el("span", "n", t.traffic));
        if (t.newsTitle) {
          var a = el("a", null, t.newsTitle + (t.newsSource ? " — " + t.newsSource : ""));
          a.href = safeUrl(t.newsUrl); a.target = "_blank"; a.rel = "noopener noreferrer";
          li.appendChild(a);
        }
        ul.appendChild(li);
      });
      s1.appendChild(ul);
    });
    box.appendChild(s1);

    var s2 = el("section");
    s2.appendChild(el("h2", null, "Most-viewed city videos (last " + D.windowDays + " days)"));
    var vids = D.youtube.filter(function (v) {
      if (state.city !== "all" && v.city !== state.city) return false;
      return !state.q || (v.title + " " + v.channel).toLowerCase().indexOf(state.q) !== -1;
    });
    if (!D.status.youtubeEnabled) {
      s2.appendChild(el("p", "hint", "YouTube is not connected yet. Add a YOUTUBE_API_KEY (see README) to see what is getting views in each city."));
    } else if (!vids.length) {
      s2.appendChild(el("p", "hint", "No videos found for this filter."));
    }
    var grid = el("div", "vgrid");
    vids.slice(0, 60).forEach(function (v) {
      var a = el("a", "vcard"); a.href = "https://www.youtube.com/watch?v=" + encodeURIComponent(v.id);
      a.target = "_blank"; a.rel = "noopener noreferrer";
      var img = el("img"); img.loading = "lazy"; img.alt = "";
      img.src = "https://i.ytimg.com/vi/" + encodeURIComponent(v.id) + "/mqdefault.jpg";
      a.appendChild(img);
      a.appendChild(el("h3", null, v.title));
      a.appendChild(el("p", "meta", v.channel + " · " + views(v.views) + " · " + (cityName[v.city] || v.city)));
      grid.appendChild(a);
    });
    s2.appendChild(grid);
    box.appendChild(s2);
    list.appendChild(box);
  }

  function csvCell(v) {
    var s = String(v == null ? "" : v);
    if (/^[=+\-@\t\r]/.test(s)) s = "'" + s; // stop spreadsheet formula injection
    return '"' + s.replace(/"/g, '""') + '"';
  }
  function downloadCsv(rows) {
    var head = ["Published", "City", "Sector", "Headline", "Source", "Also reported by", "Link"];
    var lines = [head.map(csvCell).join(",")].concat(rows.map(function (it) {
      return [it.published.slice(0, 10), cityName[it.city] || it.city, it.sector, it.title, it.source, (it.also || []).join("; "), it.link]
        .map(csvCell).join(",");
    }));
    var blob = new Blob(["﻿" + lines.join("\r\n")], { type: "text/csv;charset=utf-8" });
    var a = document.createElement("a");
    a.href = URL.createObjectURL(blob);
    a.download = "city-pulse-leads-" + D.generatedDay + ".csv";
    document.body.appendChild(a); a.click(); a.remove();
  }

  function render() {
    renderTabs(); renderFilters();
    var list = $("#list"); list.textContent = "";
    var count = $("#count"), dl = $("#dl");
    dl.style.display = "none";
    if (state.tab === "trending") {
      count.textContent = "";
      renderTrending(list);
      return;
    }
    var rows = tabItems().filter(function (it) { return matches(it, false); });
    count.textContent = rows.length + (rows.length === 1 ? " story" : " stories");
    if (state.tab === "leads") {
      dl.style.display = rows.length ? "" : "none";
      dl.onclick = function () { downloadCsv(rows); };
    }
    if (!rows.length) { list.appendChild(el("p", "hint", "Nothing matches these filters.")); return; }
    var grid = el("div", "grid");
    rows.forEach(function (it) { grid.appendChild(itemCard(it)); });
    list.appendChild(grid);
  }

  $("#q").addEventListener("input", function (e) { state.q = e.target.value.trim().toLowerCase(); render(); });
  $("#newonly").addEventListener("change", function (e) { state.newOnly = e.target.checked; render(); });

  var st = D.status, notes = [];
  notes.push(st.feedsOk + " of " + st.feedsTotal + " news searches fetched");
  if (st.failed.length) notes.push("failed: " + st.failed.slice(0, 6).join("; ") + (st.failed.length > 6 ? "…" : ""));
  $("#foot").textContent = notes.join(" · ");
  $("#stamp").textContent = "Updated " + D.generatedLabel + " · last " + D.windowDays + " days";
  render();
})();
