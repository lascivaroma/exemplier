/* Statistics on the current selection: co-occurring lemmas, change over time, cross-table. */
(function () {
  "use strict";

  /* Log-likelihood (G²) of a 2x2 table: how surprising a count is. */
  function likelihood(a, n, total, all) {
    var cells = [[a, n * total / all], [n - a, n * (all - total) / all],
      [total - a, (all - n) * total / all], [all - n - total + a, (all - n) * (all - total) / all]];
    return 2 * cells.reduce(function (sum, c) { return c[0] ? sum + c[0] * Math.log(c[0] / c[1]) : sum; }, 0);
  }

  function count(docs, facet) {
    var counts = new Map();
    docs.forEach(function (doc) {
      doc.facets[facet].forEach(function (v) { counts.set(v, (counts.get(v) || 0) + 1); });
    });
    return counts;
  }

  /* Lemmas found in the selection more often than in the whole database;
     for the whole database itself, simply the commonest. */
  function cooccurring(selected, all, excluded, limit) {
    var whole = selected.length === all.length;
    var mine = count(selected, "lemmas"), total = count(all, "lemmas");
    var rows = [];
    mine.forEach(function (a, lemma) {
      var expected = selected.length * total.get(lemma) / all.length;
      if (excluded.indexOf(lemma) > -1 || a < (whole ? 1 : 3) || (!whole && a <= expected)) return;
      rows.push({
        value: lemma, count: a, share: a / selected.length, base: total.get(lemma) / all.length,
        score: whole ? a : likelihood(a, selected.length, total.get(lemma), all.length)
      });
    });
    return rows.sort(function (x, y) { return y.score - x.score || x.value.localeCompare(y.value); }).slice(0, limit);
  }

  /* One row per century present in the database, gaps included. */
  function timeline(selected, all) {
    var mine = count(selected, "century"), total = count(all, "century");
    var centuries = Array.from(total.keys()).map(Number);
    if (!centuries.length) return [];
    var rows = [];
    for (var c = Math.min.apply(null, centuries); c <= Math.max.apply(null, centuries); c++) {
      if (!c) continue;
      var n = mine.get(String(c)) || 0, of = total.get(String(c)) || 0;
      rows.push({ value: String(c), count: n, of: of, share: of ? n / of : 0 });
    }
    return rows;
  }

  function top(docs, facet, limit) {
    return Array.from(count(docs, facet)).sort(function (a, b) {
      return b[1] - a[1] || a[0].localeCompare(b[0]);
    }).slice(0, limit).map(function (e) { return e[0]; });
  }

  /* Excerpts having both values, for the commonest values of two facets. */
  function crosstab(docs, rowFacet, columnFacet, limit) {
    var rows = top(docs, rowFacet, limit), columns = top(docs, columnFacet, limit);
    var cells = rows.map(function (r) {
      var having = docs.filter(function (d) { return d.facets[rowFacet].indexOf(r) > -1; });
      return {
        value: r, total: having.length,
        cells: columns.map(function (c) {
          return having.filter(function (d) { return d.facets[columnFacet].indexOf(c) > -1; }).length;
        })
      };
    });
    return { columns: columns, rows: cells };
  }

  var api = { likelihood: likelihood, cooccurring: cooccurring, timeline: timeline, crosstab: crosstab };
  if (typeof module !== "undefined") module.exports = api;
  if (typeof document === "undefined") return;

  /* ---------- Drawing ---------- */

  var LIMIT = 15, CELLS = 8;

  function el(tag, attributes) {
    var node = document.createElement(tag);
    Object.keys(attributes || {}).forEach(function (key) { node.setAttribute(key, attributes[key]); });
    Array.prototype.slice.call(arguments, 2).forEach(function (child) {
      if (child !== null) node.append(child);
    });
    return node;
  }

  function percent(share) {
    var v = share * 100;
    return (v && v < 1 ? v.toFixed(1) : Math.round(v)) + " %";
  }

  function table(caption, head, body) {
    return el("details", { "class": "stat-table small" }, el("summary", {}, caption),
      el("table", { "class": "table table-sm" },
        el("thead", {}, el.apply(null, ["tr", {}].concat(head.map(function (h) { return el("th", {}, h); })))),
        el.apply(null, ["tbody", {}].concat(body.map(function (row) {
          return el.apply(null, ["tr", {}].concat(row.map(function (v) { return el("td", {}, String(v)); })));
        })))));
  }

  function section(title, help) {
    return el("section", { "class": "stat" }, el("h3", { "class": "h6" }, title),
      el("p", { "class": "small text-muted" }, help));
  }

  function drawCooccurring(ctx) {
    var t = ctx.t, whole = ctx.selected.length === ctx.all.length;
    var excluded = ctx.filters.filter(function (f) { return f[0] === "lemmas"; }).map(function (f) { return f[1]; }).concat(ctx.searched);
    var rows = cooccurring(ctx.selected, ctx.all, excluded, LIMIT);
    var node = section(t(whole ? "stat_frequent" : "stat_cooc"), t(whole ? "stat_frequent_help" : "stat_cooc_help"));
    if (!rows.length) { node.append(el("p", { "class": "small" }, t("stat_none"))); return node; }
    var max = Math.max.apply(null, rows.map(function (r) { return Math.max(r.share, whole ? 0 : r.base); }));
    if (!whole) {
      node.append(el("p", { "class": "stat-legend small" },
        el("span", { "class": "key-bar" }), t("stat_selection"), el("span", { "class": "key-tick" }), t("stat_database")));
    }
    rows.forEach(function (r) {
      var tip = ctx.label("lemmas", r.value) + ": " + r.count + " · " + percent(r.share) +
        (whole ? "" : " (" + t("stat_database") + " " + percent(r.base) + ")");
      var track = el("span", { "class": "bar-track" },
        el("span", { "class": "bar", style: "width:" + (r.share / max * 100) + "%" }),
        whole ? null : el("span", { "class": "bar-tick", style: "left:" + (r.base / max * 100) + "%" }));
      node.append(ctx.link("lemmas", r.value, { "class": "bar-row", title: tip },
        el("span", { "class": "bar-label", lang: "la" }, ctx.label("lemmas", r.value)), track,
        el("span", { "class": "bar-value" }, String(r.count))));
    });
    node.append(table(t("stat_table"), [t("stat_word"), t("stat_count"), t("stat_selection"), t("stat_database")],
      rows.map(function (r) { return [ctx.label("lemmas", r.value), r.count, percent(r.share), percent(r.base)]; })));
    return node;
  }

  function columns(ctx, rows, key, format) {
    var max = Math.max.apply(null, rows.map(function (r) { return r[key]; })) || 1;
    var chart = el("div", { "class": "columns" });
    rows.forEach(function (r) {
      var short = ctx.label("century", r.value);
      var tip = short + ": " + r.count + " / " + r.of + " (" + percent(r.share) + ")";
      var parts = [
        el("span", { "class": "column-value" }, r[key] ? format(r[key]) : ""),
        el("span", { "class": "column-area" },
          el("span", { "class": "column" + (r.of < 20 ? " thin-data" : ""), style: "height:" + (r[key] / max * 100) + "%" })),
        el("span", { "class": "column-label" }, (Number(r.value) < 0 ? "−" : "") + Math.abs(Number(r.value)))
      ];
      chart.append(r.count
        ? ctx.link.apply(null, ["century", r.value, { "class": "column-slot", title: tip }].concat(parts))
        : el.apply(null, ["span", { "class": "column-slot", title: tip }].concat(parts)));
    });
    return chart;
  }

  function drawTimeline(ctx) {
    var t = ctx.t, rows = timeline(ctx.selected, ctx.all);
    var node = section(t("stat_time"), t("stat_time_help"));
    if (!rows.length) return node;
    var whole = ctx.selected.length === ctx.all.length;
    node.append(el("h4", { "class": "small fw-bold" }, t("stat_time_count")), columns(ctx, rows, "count", String));
    if (!whole) {
      node.append(el("h4", { "class": "small fw-bold mt-3" }, t("stat_time_share")),
        columns(ctx, rows, "share", function (v) { return String(Math.round(v * 100)); }));
    }
    node.append(table(t("stat_table"), [t("stat_century"), t("stat_count"), t("stat_database"), t("stat_share")],
      rows.map(function (r) { return [ctx.label("century", r.value), r.count, r.of, percent(r.share)]; })));
    return node;
  }

  function chooser(ctx, label, name, chosen) {
    var select = el("select", { "class": "form-select form-select-sm w-auto" });
    ctx.facets.forEach(function (facet) {
      var option = el("option", { value: facet }, ctx.facetLabel(facet));
      option.selected = facet === chosen;
      select.append(option);
    });
    select.addEventListener("change", function () { ctx.set(name, select.value); });
    return el("label", { "class": "small d-flex align-items-center gap-1" }, label, select);
  }

  function drawCrosstab(ctx) {
    var t = ctx.t;
    var node = section(t("stat_cross"), t("stat_cross_help"));
    node.append(el("div", { "class": "d-flex flex-wrap gap-3 mb-2" },
      chooser(ctx, t("stat_rows"), "y", ctx.y), chooser(ctx, t("stat_columns"), "x", ctx.x)));
    var data = crosstab(ctx.selected, ctx.y, ctx.x, CELLS);
    if (!data.rows.length || !data.columns.length) {
      node.append(el("p", { "class": "small" }, t("stat_none")));
      return node;
    }
    var head = el("tr", {}, el("td"));
    data.columns.forEach(function (c) { head.append(el("th", { scope: "col" }, ctx.label(ctx.x, c))); });
    var body = el("tbody");
    data.rows.forEach(function (row) {
      var line = el("tr", {}, el("th", { scope: "row" }, ctx.label(ctx.y, row.value) + " (" + row.total + ")"));
      row.cells.forEach(function (n, i) {
        var share = row.total ? n / row.total : 0;
        var tip = ctx.label(ctx.y, row.value) + " + " + ctx.label(ctx.x, data.columns[i]) + ": " + n + " (" + percent(share) + ")";
        // One hue, light to dark: share of the row.
        var style = n ? "background:rgba(14,61,126," + (0.08 + share * 0.92).toFixed(3) + ")" : "";
        var content = n ? ctx.both([[ctx.y, row.value], [ctx.x, data.columns[i]]],
          { "class": share > 0.45 ? "dark" : "", title: tip }, String(n)) : "·";
        line.append(el("td", { style: style }, content));
      });
      body.append(line);
    });
    node.append(el("div", { "class": "table-responsive" }, el("table", { "class": "heatmap small" }, el("thead", {}, head), body)));
    return node;
  }

  api.render = function (container, ctx) {
    container.replaceChildren(drawCooccurring(ctx), drawTimeline(ctx), drawCrosstab(ctx));
  };
  window.Stats = api;
})();
