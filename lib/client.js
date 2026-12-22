(function () {
  var D = JSON.parse(document.getElementById("data").textContent);
  var state = { tab: "all", city: "all", sector: "all", q: "", newOnly: false, biz: "up" };
  var BIZ = D.business || [];
  var INS = D.businessInsights;
  var cityName = { up: "Uttar Pradesh", india: "India" };
  D.cities.forEach(function (c) { cityName[c.id] = c.name; });
  function fmtCr(v) {
    if (v == null) return "";
    if (v >= 100000) return "\u20b9" + (v / 100000).toLocaleString("en-IN", { maximumFractionDigits: 1 }) + " lakh Cr";
    return "\u20b9" + v.toLocaleString("en-IN", { maximumFractionDigits: v < 10 ? 2 : 0 }) + " Cr";
  }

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
    ["business", "Business"], ["leads", "Client leads"], ["trending", "Trending"]
  ];

  function tabItems() {
    if (state.tab === "business") return BIZ.filter(function (it) { return it.scope === (state.biz === "up" ? "up" : "national"); });
    if (state.tab === "leads") return D.items.concat(BIZ).filter(function (it) { return it.lead; })
      .sort(function (a, b) { return Date.parse(b.published) - Date.parse(a.published); });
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
      var n = t[0] === "business" ? BIZ.length : null;
      box.appendChild(chip(t[1], state.tab === t[0], function () {
        if (state.tab !== t[0]) { state.sector = "all"; state.city = "all"; }
        state.tab = t[0]; render();
      }, n));
    });
  }
  function renderFilters() {
    var base = state.tab === "trending" ? [] : tabItems().filter(function (it) { return matches(it, true); });
    var cbox = $("#cities"); cbox.textContent = "";
    var sbox = $("#sectors"); sbox.textContent = "";
    if (state.tab === "business") { renderBizFilters(cbox, sbox, base); return; }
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

  function renderBizFilters(cbox, sbox, base) {
    var upN = BIZ.filter(function (i) { return i.scope === "up"; }).length;
    cbox.appendChild(chip("UP Business", state.biz === "up", function () { state.biz = "up"; state.city = "all"; state.sector = "all"; render(); }, upN));
    cbox.appendChild(chip("Market Pulse", state.biz === "national", function () { state.biz = "national"; state.city = "all"; state.sector = "all"; render(); }, BIZ.length - upN));
    if (state.biz === "up") {
      cbox.appendChild(el("span", "sep", "|"));
      [{ id: "up", name: "UP-wide" }].concat(D.cities).forEach(function (c) {
        var n = base.filter(function (it) { return it.city === c.id; }).length;
        if (!n && state.city !== c.id) return;
        cbox.appendChild(chip(c.name, state.city === c.id, function () {
          state.city = state.city === c.id ? "all" : c.id; render();
        }, n));
      });
    }
    sbox.appendChild(chip("All categories", state.sector === "all", function () { state.sector = "all"; render(); }));
    (D.businessCategories || []).forEach(function (s) {
      var n = base.filter(function (it) { return it.category === s; }).length;
      if (!n && state.sector !== s) return;
      sbox.appendChild(chip(s, state.sector === s, function () {
        state.sector = state.sector === s ? "all" : s; render();
      }, n));
    });
    $("#newonly").checked = state.newOnly;
    $("#newwrap").style.display = D.isFirstRun ? "none" : "";
    sbox.style.display = "";
  }

  function insightStrip() {
    var box = el("section", "ins");
    if (!INS || !INS.stories) return null;
    var stats = el("div", "stats");
    function stat(v, l) { var d = el("div", "stat"); d.appendChild(el("strong", null, v)); d.appendChild(el("span", null, l)); stats.appendChild(d); }
    stat(String(INS.stories), "UP business stories, last " + D.windowDays + " days");
    stat(INS.totalCr ? fmtCr(INS.totalCr) : "\u2014", "announced in " + INS.withAmount + " headlines");
    stat(String(INS.leads), "client leads");
    box.appendChild(stats);
    var cols = el("div", "inscols");
    function list(title, rows, fn) {
      var c = el("div"); c.appendChild(el("h4", null, title));
      var ol = el("ol"); rows.forEach(function (r) { ol.appendChild(fn(r)); }); c.appendChild(ol); cols.appendChild(c);
    }
    list("Biggest announcements", INS.top, function (r) {
      var li = el("li"); var a = el("a", null, r.title); a.href = safeUrl(r.link); a.target = "_blank"; a.rel = "noopener noreferrer";
      li.appendChild(el("strong", null, fmtCr(r.amountCr) + " ")); li.appendChild(a); return li;
    });
    list("By city", INS.byCity.slice(0, 6), function (r) {
      return el("li", null, (cityName[r.name] || r.name) + ": " + r.stories + (r.stories === 1 ? " story" : " stories") + (r.amountCr ? ", " + fmtCr(r.amountCr) : ""));
    });
    list("By category", INS.byCategory.slice(0, 6), function (r) {
      return el("li", null, r.name + ": " + r.stories + (r.amountCr ? ", " + fmtCr(r.amountCr) : ""));
    });
    box.appendChild(cols);
    box.appendChild(el("p", "fine", "Amounts are read from headlines and summed as reported. The same investment can appear in two differently worded headlines, so treat totals as rough."));
    return box;
  }

  function itemCard(it) {
    var a = el("a", "card"); a.href = safeUrl(it.link); a.target = "_blank"; a.rel = "noopener noreferrer";
    var badges = el("div", "badges");
    if (it.isNew) badges.appendChild(el("span", "b new", "NEW"));
    if (it.lead) badges.appendChild(el("span", "b lead", "LEAD"));
    badges.appendChild(el("span", "b city", cityName[it.city] || it.city));
    if (it.signal === "business") {
      badges.appendChild(el("span", "b", it.scope === "up" ? "Business" : "Market Pulse"));
      badges.appendChild(el("span", "b sector", it.category));
      if (it.amount != null) badges.appendChild(el("span", "b amt", fmtCr(it.amount)));
    } else {
      badges.appendChild(el("span", "b", it.signal === "openings" ? "Opening" : "Discovery"));
      if (it.sector !== "Other") badges.appendChild(el("span", "b sector", it.sector));
    }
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
    function trendList(rows) {
      var ul = el("ul", "trendlist");
      rows.forEach(function (t) {
        var li = el("li");
        li.appendChild(el("strong", null, t.query));
        var meta = [t.traffic, t.city ? (cityName[t.city] || t.city) : ""].filter(Boolean).join(" \u00b7 ");
        if (meta) li.appendChild(el("span", "n", meta));
        if (t.newsTitle) {
          var a = el("a", null, t.newsTitle + (t.newsSource ? " \u2014 " + t.newsSource : ""));
          a.href = safeUrl(t.newsUrl); a.target = "_blank"; a.rel = "noopener noreferrer";
          li.appendChild(a);
        }
        ul.appendChild(li);
      });
      return ul;
    }
    var rel = D.trends.filter(function (t) { return t.relevant !== false; });
    var other = D.trends.filter(function (t) { return t.relevant === false; });
    s1.appendChild(el("h4", null, "Linked to UP cities"));
    if (rel.length) s1.appendChild(trendList(rel));
    else if (D.trends.length || !D.status.trendsError) s1.appendChild(el("p", "fine", "None of today's trending searches name a UP city or place."));
    if (other.length) {
      var det = el("details");
      det.appendChild(el("summary", null, "Other searches trending in UP (" + other.length + ")"));
      det.appendChild(trendList(other));
      s1.appendChild(det);
    }
    if (D.status.trendsDropped) s1.appendChild(el("p", "fine", D.status.trendsDropped + " searches from other states or on blocked topics (crime, politics, sports) were left out."));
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
    var head = ["Published", "City", "Sector / category", "Headline", "Amount (Rs crore)", "Source", "Also reported by", "Link"];
    var lines = [head.map(csvCell).join(",")].concat(rows.map(function (it) {
      return [it.published.slice(0, 10), cityName[it.city] || it.city, it.sector, it.title, it.amount == null ? "" : it.amount, it.source, (it.also || []).join("; "), it.link]
        .map(csvCell).join(",");
    }));
    var blob = new Blob(["﻿" + lines.join("\r\n")], { type: "text/csv;charset=utf-8" });
    var a = document.createElement("a");
    a.href = URL.createObjectURL(blob);
    a.download = "city-pulse-" + (state.tab === "business" ? "business-" + state.biz : "leads") + "-" + D.generatedDay + ".csv";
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
    if (state.tab === "leads" || state.tab === "business") {
      dl.textContent = state.tab === "leads" ? "Download leads (CSV)" : "Download these (CSV)";
      dl.style.display = rows.length ? "" : "none";
      dl.onclick = function () { downloadCsv(rows); };
    }
    if (state.tab === "business" && state.biz === "up" && state.city === "all" && state.sector === "all" && !state.q) {
      var ins = insightStrip(); if (ins) list.appendChild(ins);
    }
    if (state.tab === "business" && state.biz === "national") {
      list.appendChild(el("p", "fine", "The " + rows.length + " national business stories most outlets carried in the last " + (D.marketPulseDays || 2) + " days."));
    }
    if (!rows.length) { list.appendChild(el("p", "hint", state.tab === "business" ? "No business stories for this filter." : "Nothing matches these filters.")); return; }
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
