/* Client-side search. The URL query string holds the whole search state. */
(function () {
  "use strict";

  var PER_PAGE = 20;
  // Which classification a facet belongs to, for its colour.
  var ORIGIN = { tags: "thesis", anas: "thesis", adamsPage: "adams", section: "montero", term: "montero" };
  var SHOWN = 8; // values per facet before "show all"
  var LEMMA = 1, ANALYSED = 2; // token flags, as in build.py
  var AUTO = ["participant", "age", "act", "role", "pairing", "status", "setting", "tone", "consent"];
  var FILTERS = ["tags", "anas", "adamsPage", "bibliography", "source", "section", "term", "author", "century", "title", "lemmas"].concat(AUTO);
  // Several choices in one of these facets are alternatives, not conditions to combine.
  var ANY = ["source", "section", "author", "century", "title", "adamsPage", "pairing", "setting", "tone", "consent"];

  /* Case, diacritics, u/v and i/j are ignored. */
  function fold(text) {
    return String(text).normalize("NFD").replace(/[\u0300-\u036f]/g, "")
      .toLowerCase().replace(/v/g, "u").replace(/j/g, "i");
  }

  /* For labels in the reader's language: no Latin u/v folding. */
  function plain(text) {
    return String(text).normalize("NFD").replace(/[\u0300-\u036f]/g, "").toLowerCase();
  }

  function words(text) {
    return fold(text).match(/[\p{L}\p{N}]+/gu) || [];
  }

  /* -> list of groups, all of which must match; a group is a list of
     alternatives (joined by OR). */
  function parseQuery(query) {
    var pattern = /(-?)(?:(lemma|author):)?(?:"([^"]*)"?|([^\s"]+))/gi;
    var groups = [], join = false, match;
    while ((match = pattern.exec(query || ""))) {
      var negated = match[1] === "-", field = (match[2] || "form").toLowerCase();
      var raw = match[3] !== undefined ? match[3] : match[4];
      if (match[3] === undefined && !negated && !match[2] && raw === "OR") {
        join = groups.length > 0;
        continue;
      }
      var prefix = /\*$/.test(raw);
      var parts = words(raw);
      if (!parts.length) continue;
      var term = { field: field, parts: parts, prefix: prefix, negated: negated };
      if (join) groups[groups.length - 1].push(term);
      else groups.push([term]);
      join = false;
    }
    return groups;
  }

  function prepare(record) {
    var forms = record.w.split(" "), lemmas = record.l.split(" ");
    var doc = {
      id: record.id, author: record.a, authorEn: record.en, title: record.t,
      ref: record.r, adamsPage: record.p, monteroPages: record.mp || [], forms: forms, lemmas: lemmas,
      facets: {
        tags: unique(record.g), author: [record.a], title: [record.t],
        adamsPage: record.p ? [String(record.p)] : [], bibliography: unique(record.b),
        source: record.src || [], section: record.s || [], term: record.tm || [],
        century: record.c ? [String(record.c)] : []
      }
    };
    AUTO.forEach(function (key) { doc.facets[key] = (record.x || {})[key] || []; });
    var lemmaSet = [], anaSet = [], formStream = [], lemmaStream = [];
    lemmas.forEach(function (lemma, i) {
      var flags = Number(record.f[i]);
      if (flags & LEMMA && lemma) lemmaSet.push(lemma);
      if (flags & ANALYSED && words(lemma).length) anaSet.push(lemma);
      // Punctuation and hidden forms are dropped so that phrases run across them.
      words(forms[i]).forEach(function (w) { formStream.push([w, i]); });
      // Homograph numbers: "possum1" is searched as "possum".
      words(lemma.replace(/\d+$/, "")).forEach(function (w) { lemmaStream.push([w, i]); });
    });
    doc.facets.lemmas = unique(lemmaSet);
    doc.facets.anas = unique(anaSet);
    doc.streams = { form: formStream, lemma: lemmaStream };
    doc.authorSearch = fold(record.a + " " + record.en);
    return doc;
  }

  function unique(values) {
    return Array.from(new Set(values));
  }

  /* Token positions matched by a term, or null when it does not match. */
  function matchTerm(doc, term) {
    if (term.field === "author") {
      return term.parts.every(function (p) { return doc.authorSearch.indexOf(p) > -1; }) ? [] : null;
    }
    var stream = doc.streams[term.field], parts = term.parts, hits = [], found = false;
    if (term.field === "lemma") parts = parts.map(function (p) { return p.replace(/\d+$/, ""); });
    for (var start = 0; start + parts.length <= stream.length; start++) {
      var ok = parts.every(function (part, k) {
        var word = stream[start + k][0];
        return term.prefix && k === parts.length - 1 ? word.indexOf(part) === 0 : word === part;
      });
      if (ok) {
        found = true;
        for (var k = 0; k < parts.length; k++) hits.push(stream[start + k][1]);
      }
    }
    return found ? hits : null;
  }

  function matchQuery(doc, groups) {
    var hits = new Set();
    var ok = groups.every(function (group) {
      var any = false;
      group.forEach(function (term) {
        var found = matchTerm(doc, term);
        if (term.negated) {
          if (found === null) any = true;
        } else if (found !== null) {
          any = true;
          found.forEach(function (i) { hits.add(i); });
        }
      });
      return any;
    });
    return ok ? hits : null;
  }

  function passes(doc, filters) {
    var any = {};
    var all = filters.every(function (f) {
      var has = doc.facets[f[0]].indexOf(f[1]) > -1;
      if (ANY.indexOf(f[0]) < 0) return has;
      any[f[0]] = any[f[0]] || has;
      return true;
    });
    return all && Object.keys(any).every(function (key) { return any[key]; });
  }

  function search(docs, state) {
    var groups = parseQuery(state.q);
    var results = [];
    docs.forEach(function (doc) {
      if (!passes(doc, state.filters)) return;
      var hits = matchQuery(doc, groups);
      if (hits) results.push({ doc: doc, hits: hits });
    });
    return results;
  }

  /* The results to count a facet's values in. For an "any" facet its own choices
     are left out, so that the other values can still be added. */
  function countingBase(docs, state, facet, results) {
    if (ANY.indexOf(facet) < 0 || !state.filters.some(function (f) { return f[0] === facet; })) return results;
    return search(docs, {
      q: state.q,
      filters: state.filters.filter(function (f) { return f[0] !== facet; })
    });
  }

  function facetCounts(results, facet, limit) {
    var counts = new Map();
    results.forEach(function (r) {
      r.doc.facets[facet].forEach(function (v) { counts.set(v, (counts.get(v) || 0) + 1); });
    });
    return Array.from(counts).sort(function (a, b) {
      return b[1] - a[1] || a[0].localeCompare(b[0], "fr", { numeric: true });
    }).slice(0, limit);
  }

  function decodeState(queryString) {
    var state = { q: "", page: 1, filters: [] };
    new URLSearchParams(queryString).forEach(function (value, key) {
      if (key === "q") state.q = value;
      else if (key === "page") state.page = Math.max(1, parseInt(value, 10) || 1);
      else if (key === "stats" || ((key === "x" || key === "y") && FILTERS.indexOf(value) > -1)) state[key] = value;
      else if (FILTERS.indexOf(key) > -1 && value) state.filters.push([key, value]);
    });
    return state;
  }

  function encodeState(state) {
    var params = new URLSearchParams();
    if (state.q) params.append("q", state.q);
    state.filters.forEach(function (f) { params.append(f[0], f[1]); });
    ["stats", "x", "y"].forEach(function (key) { if (state[key]) params.append(key, state[key]); });
    if (state.page > 1) params.append("page", state.page);
    return params.toString();
  }

  var api = {
    fold: fold, parseQuery: parseQuery, prepare: prepare, search: search, countingBase: countingBase,
    facetCounts: facetCounts, decodeState: decodeState, encodeState: encodeState
  };
  if (typeof module !== "undefined") module.exports = api;
  if (typeof document === "undefined") return;

  /* ---------- Page ---------- */

  var config = JSON.parse(document.getElementById("config").textContent);

  function t(key) {
    return config.ui[key];
  }

  var SUPERSCRIPT = "⁰¹²³⁴⁵⁶⁷⁸⁹";

  /* What a reader sees; the value itself stays in the URL. Mirrors build.label. */
  function label(facet, value) {
    var known = (config.values[facet] || {})[value];
    if (known) return known;
    if (facet === "adamsPage") return "p. " + value;
    if (facet === "lemmas" || facet === "anas") {
      return value.replace(/(\D)(\d+)$/, function (_, before, digits) {
        return before + digits.replace(/\d/g, function (d) { return SUPERSCRIPT[d]; });
      });
    }
    return value;
  }

  function origin(facet) {
    return "src-" + (ORIGIN[facet] || (AUTO.indexOf(facet) > -1 ? "auto" : "other"));
  }

  function el(tag, attributes) {
    var node = document.createElement(tag);
    Object.keys(attributes || {}).forEach(function (key) { node.setAttribute(key, attributes[key]); });
    Array.prototype.slice.call(arguments, 2).forEach(function (child) {
      if (child !== null) node.append(child);
    });
    return node;
  }

  function url(state) {
    var query = encodeState(state);
    return "search.html" + (query ? "?" + query : "");
  }

  function withState(state, changes) {
    return Object.assign({}, state, { page: 1 }, changes);
  }

  function link(state, attributes) {
    var node = el("a", Object.assign({ href: url(state) }, attributes));
    node.append.apply(node, Array.prototype.slice.call(arguments, 2));
    node.addEventListener("click", function (event) {
      if (event.button || event.ctrlKey || event.metaKey || event.shiftKey) return;
      event.preventDefault();
      go(state);
    });
    return node;
  }

  var docs = null;
  var panels = null;
  var form = document.getElementById("search-form");

  function go(state, stay) {
    history.pushState(null, "", url(state));
    show();
    if (!stay) window.scrollTo(0, 0);
  }

  function current() {
    return decodeState(location.search);
  }

  function isActive(state, facet, value) {
    return state.filters.some(function (f) { return f[0] === facet && f[1] === value; });
  }

  function toggle(facet, value) {
    var state = current();
    var filters = isActive(state, facet, value)
      ? state.filters.filter(function (f) { return !(f[0] === facet && f[1] === value); })
      : state.filters.concat([[facet, value]]);
    go(withState(state, { filters: filters }), true);
  }

  /* One collapsible facet. Its search box and list persist between searches,
     so typing and focus are not lost. */
  function buildPanel(facet, open) {
    var badge = el("span", { "class": "badge bg-primary ms-2" });
    var list = el("ul", { "class": "list-unstyled facet-values" });
    var find = el("input", { type: "search", "class": "form-control form-control-sm mb-2",
      placeholder: t("find_value"), "aria-label": t("find_value") + " " + config.facets[facet].label });
    var sort = el("button", { type: "button", "class": "btn btn-link btn-sm p-0" });
    var more = el("button", { type: "button", "class": "btn btn-link btn-sm p-0 ms-auto" });
    var tools = el("div", { "class": "d-flex" }, sort, more);
    var any = config.any.indexOf(facet) > -1;
    var panel = {
      facet: facet, badge: badge, list: list, find: find, sort: sort, more: more,
      alphabetical: facet === "adamsPage" || facet === "century", all: false, entries: [], selected: []
    };
    panel.node = el("details", { "class": "facet " + origin(facet) },
      el("summary", {}, config.facets[facet].label, badge),
      el("p", { "class": "small text-muted mb-2" }, config.facets[facet].help + ". " + t(any ? "logic_or" : "logic_and") + "."),
      find, list, tools);
    panel.node.open = open;
    find.addEventListener("input", function () { fill(panel); });
    sort.addEventListener("click", function () { panel.alphabetical = !panel.alphabetical; fill(panel); });
    more.addEventListener("click", function () { panel.all = !panel.all; fill(panel); });
    return panel;
  }

  function fill(panel) {
    var facet = panel.facet;
    var wanted = plain(panel.find.value.trim());
    var latin = facet === "lemmas" || facet === "anas";
    var entries = panel.entries.map(function (e) {
      return { value: e[0], count: e[1], label: label(facet, e[0]) };
    });
    var total = entries.length;
    if (wanted) {
      entries = entries.filter(function (e) {
        if (latin) return fold(e.value).indexOf(fold(wanted)) > -1;
        return plain(e.label).indexOf(wanted) > -1 || plain(e.value).indexOf(wanted) > -1;
      });
    }
    if (panel.alphabetical) {
      entries.sort(function (a, b) {
        if (facet === "century") return Number(a.value) - Number(b.value);
        return a.label.localeCompare(b.label, config.lang, { numeric: true });
      });
    }
    // Chosen values stay on top, whatever the sort.
    entries.sort(function (a, b) {
      return (panel.selected.indexOf(b.value) > -1) - (panel.selected.indexOf(a.value) > -1);
    });
    var limit = wanted ? 100 : panel.all ? entries.length : Math.max(SHOWN, panel.selected.length);

    panel.list.classList.toggle("scroll", panel.all || Boolean(wanted));
    panel.list.replaceChildren.apply(panel.list, entries.slice(0, limit).map(function (entry) {
      var box = el("input", { type: "checkbox", "class": "form-check-input me-2" });
      box.checked = panel.selected.indexOf(entry.value) > -1;
      box.dataset.value = entry.value;
      box.addEventListener("change", function () { toggle(facet, entry.value); });
      return el("li", {}, el("label", { "class": "facet-value" }, box,
        el("span", { "class": "flex-grow-1" }, entry.label),
        el("span", { "class": "text-muted small ms-2" }, String(entry.count))));
    }));
    if (!entries.length) panel.list.append(el("li", { "class": "small text-muted" }, t("no_value")));

    panel.find.hidden = total <= SHOWN;
    panel.sort.textContent = t(panel.alphabetical ? "sort_count" : "sort_alpha");
    panel.sort.hidden = total < 2;
    panel.more.textContent = panel.all ? t("show_less") : t("show_all") + " (" + total + ")";
    panel.more.hidden = Boolean(wanted) || total <= SHOWN;
  }

  /* The filter groups. Run again when a chunk brings the first value of a facet;
     existing panels are kept as the reader left them. */
  function buildPanels() {
    var container = document.getElementById("facets");
    container.replaceChildren(); // the loading placeholders
    var state = current();
    var built = [];
    config.groups.forEach(function (entry) {
      var group = entry[0];
      var facets = entry[1].filter(function (facet) {
        return docs.some(function (doc) { return doc.facets[facet].length; });
      });
      if (!facets.length) return;
      container.append(el("h2", { "class": "h6 text-uppercase facet-group mt-3 " + origin(facets[0]) }, t("group_" + group)));
      if (group === "auto") container.append(el("p", { "class": "small text-muted" }, t("auto_warning")));
      facets.forEach(function (facet) {
        var open = facet === "tags" || facet === "participant" || facet === "act" ||
          state.filters.some(function (f) { return f[0] === facet; });
        var panel = (panels || []).find(function (p) { return p.facet === facet; }) || buildPanel(facet, open);
        built.push(panel);
        container.append(panel.node);
      });
    });
    return built;
  }

  function updatePanels(state, results) {
    var focused = document.activeElement;
    var refocus = focused && focused.type === "checkbox" && focused.closest(".facet");
    var value = refocus ? focused.dataset.value : null;
    panels.forEach(function (panel) {
      var facet = panel.facet;
      panel.selected = state.filters.filter(function (f) { return f[0] === facet; })
        .map(function (f) { return f[1]; });
      panel.entries = facetCounts(countingBase(docs, state, facet, results), facet, Infinity);
      // A chosen value stays listed, so it can be unchecked, even with no result.
      panel.selected.forEach(function (chosen) {
        if (!panel.entries.some(function (e) { return e[0] === chosen; })) panel.entries.push([chosen, 0]);
      });
      panel.badge.textContent = panel.selected.length ? String(panel.selected.length) : "";
      fill(panel);
      if (refocus && panel.node === refocus) {
        var box = Array.prototype.find.call(panel.list.querySelectorAll("input"),
          function (input) { return input.dataset.value === value; });
        if (box) box.focus({ preventScroll: true });
      }
    });
  }

  function chips(state) {
    var container = document.getElementById("chips");
    container.replaceChildren();
    state.filters.forEach(function (filter, i) {
      var others = state.filters.filter(function (_, j) { return j !== i; });
      var name = config.facets[filter[0]].label;
      container.append(link(withState(state, { filters: others }),
        { "class": "tag tag-remove " + origin(filter[0]), title: t("remove_filter") },
        name + ": " + label(filter[0], filter[1])), " ");
    });
    if (state.filters.length > 1) {
      container.append(link(withState(state, { filters: [] }), { "class": "btn btn-link btn-sm mb-2" }, t("clear_filters")));
    }
    document.getElementById("toggle-filters").textContent =
      t("filters") + (state.filters.length ? " (" + state.filters.length + " " + t("selected") + ")" : "");
  }

  /* The excerpt's text around the first hit, hits highlighted. */
  function snippet(result) {
    var forms = result.doc.forms;
    var first = result.hits.size ? Math.min.apply(null, Array.from(result.hits)) : 0;
    var start = Math.max(0, Math.min(first - 25, forms.length - 60));
    var end = Math.min(forms.length, start + 60);
    var p = el("p", { lang: "la" }, start > 0 ? "… " : "");
    var glued = true;
    for (var i = start; i < end; i++) {
      var word = forms[i];
      if (!word) continue;
      if (!glued && !/^[.,;:?!)\]]+$/.test(word)) p.append(" ");
      var lemma = result.doc.lemmas[i];
      var shown = lemma && !/^[.,;:?!()\[\]]+$/.test(word)
        ? el("span", { "class": "w", "data-l": lemma, "data-id": result.doc.id, "data-i": i }, word) : word;
      p.append(result.hits.has(i) ? el("mark", {}, shown) : shown);
      glued = word === "(" || word === "[";
    }
    if (end < forms.length) p.append(" …");
    return p;
  }

  function card(result) {
    var doc = result.doc;
    var tags = el("div");
    doc.facets.tags.forEach(function (tag) {
      tags.append(link({ q: "", page: 1, filters: [["tags", tag]] }, { "class": "tag src-thesis" }, label("tags", tag)), " ");
    });
    var cited = el("span", {});
    if (doc.adamsPage) {
      cited.append(el("a", { href: "adams/" + doc.adamsPage + ".html", "class": "tag src-adams" }, "Adams, p. " + doc.adamsPage), " ");
    }
    if (doc.monteroPages.length) {
      cited.append(el("a", { href: "montero/" + doc.facets.section[doc.facets.section.length - 1] + ".html",
        "class": "tag src-montero" }, "Montero Cartelle, p. " + doc.monteroPages.join(", ")));
    }
    return el("div", { "class": "card" },
      el("div", { "class": "card-header card-head" },
        el("span", {}, label("author", doc.author) + ", ", el("i", {}, doc.title), ", " + doc.ref), cited),
      el("div", { "class": "card-body" }, snippet(result),
        el("p", {}, el("a", { href: "excerpts/" + doc.id + ".html", "class": "btn btn-outline-dark btn-sm rounded-pill px-3" }, t("more"))),
        tags));
  }

  var total = 0, failed = "", drawn = "";
  var grammar = null;

  /* Part of speech and morphology of snippet words, fetched on first use. */
  window.wordGrammar = function (word) {
    grammar = grammar || fetch(config.assets + "morph.json").then(function (r) { return r.json(); });
    return grammar.then(function (data) {
      var tag = data.tags[(data.words[word.dataset.id] || [])[word.dataset.i]];
      if (!tag) return;
      var cut = tag.indexOf(" ");
      word.dataset.p = tag.slice(0, cut);
      word.dataset.m = tag.slice(cut + 1);
    });
  };

  /* Lemmas of the words that were searched for: they co-occur trivially. */
  function searchedLemmas(state, results) {
    if (!parseQuery(state.q).length) return [];
    var found = new Set();
    results.forEach(function (r) {
      r.hits.forEach(function (i) { found.add(r.doc.lemmas[i]); });
    });
    return Array.from(found);
  }

  function updateStats(state, results, complete) {
    var panel = document.getElementById("stats");
    panel.open = Boolean(state.stats);
    if (!state.stats) return;
    // Comparisons with the whole database are only true once all of it is here.
    if (!complete) {
      document.getElementById("stats-body").textContent = t("loading");
      return;
    }
    var facets = config.crossable.filter(function (f) {
      return docs.some(function (doc) { return doc.facets[f].length; });
    });
    window.Stats.render(document.getElementById("stats-body"), {
      all: docs, selected: results.map(function (r) { return r.doc; }), filters: state.filters,
      searched: searchedLemmas(state, results),
      facets: facets, y: state.y || "act", x: state.x || "pairing",
      t: t, label: label, facetLabel: function (f) { return config.facets[f].label; },
      set: function (name, value) {
        var change = {};
        change[name] = value;
        go(withState(current(), change), true);
      },
      link: function (facet, value, attributes) {
        var filters = isActive(state, facet, value) ? state.filters : state.filters.concat([[facet, value]]);
        return link.apply(null, [withState(state, { filters: filters }), attributes].concat(Array.prototype.slice.call(arguments, 3)));
      },
      both: function (pairs, attributes, text) {
        var filters = state.filters.concat(pairs.filter(function (p) { return !isActive(state, p[0], p[1]); }));
        return link(withState(state, { filters: filters }), attributes, text);
      }
    });
  }

  function pagination(state, pages) {
    var list = document.getElementById("pagination");
    list.replaceChildren();
    if (pages < 2) return;
    function item(page, text, active) {
      list.append(el("li", { "class": "page-item" + (active ? " active" : "") },
        link(withState(state, { page: page }), { "class": "page-link" }, text)));
    }
    if (state.page > 1) item(state.page - 1, t("previous"));
    for (var n = 1; n <= pages; n++) {
      if (n === 1 || n === pages || Math.abs(n - state.page) <= 4) item(n, String(n), n === state.page);
    }
    if (state.page < pages) item(state.page + 1, t("next"));
  }

  function show() {
    var state = current();
    form.elements.q.value = state.q;
    if (!docs) return;
    var complete = docs.length >= total;
    var results = search(docs, state);
    var pages = Math.max(1, Math.ceil(results.length / PER_PAGE));
    state.page = Math.min(state.page, pages);

    var wanted = current().page;
    chips(state);
    progress(results.length, complete);
    updatePanels(state, results);
    // Until the page asked for is full, keep the placeholders rather than claim there is nothing.
    if (!complete && results.length <= (wanted - 1) * PER_PAGE) return;
    var container = document.getElementById("results");
    var shown = results.slice((state.page - 1) * PER_PAGE, state.page * PER_PAGE);
    // A later chunk usually leaves the page as it is: do not redraw it under the reader's pointer.
    var key = location.search + " " + shown.map(function (r) { return r.doc.id; }).join(",");
    if (key !== drawn) {
      container.replaceChildren.apply(container, shown.map(card));
      drawn = key;
    }
    container.removeAttribute("aria-busy");
    pagination(state, pages);
    updateStats(state, results, complete);
  }

  function progress(found, complete) {
    var status = document.getElementById("status");
    var count = found + " " + t(found === 1 ? "result_one" : "result_many");
    document.getElementById("progress").hidden = complete || Boolean(failed);
    if (complete) status.textContent = count;
    else if (failed) status.textContent = t("load_partial") + " " + docs.length + " / " + total + " (" + failed + "). " + count;
    else {
      status.textContent = count + " · " + t("loading") + " " + docs.length + " / " + total;
      document.getElementById("progress").value = docs.length / total;
    }
  }

  form.addEventListener("submit", function (event) {
    event.preventDefault();
    go(withState(current(), { q: form.elements.q.value.trim() }));
  });
  document.getElementById("toggle-filters").addEventListener("click", function () {
    var hidden = document.getElementById("facets").classList.toggle("d-none");
    this.setAttribute("aria-expanded", String(!hidden));
  });
  window.addEventListener("popstate", show);
  document.getElementById("stats").addEventListener("toggle", function () {
    var state = current();
    if (this.open === Boolean(state.stats)) return;
    state.stats = this.open ? "1" : "";
    history.replaceState(null, "", url(state));
    show();
  });
  show();

  function getJSON(name, options) {
    return fetch(config.assets + name, options).then(function (response) {
      if (!response.ok) throw new Error(response.status);
      return response.json();
    });
  }

  function fail(error) {
    failed = error.message;
    if (docs) { show(); return; } // keep what has arrived
    document.getElementById("progress").hidden = true;
    document.getElementById("results").replaceChildren();
    document.getElementById("results").removeAttribute("aria-busy");
    document.getElementById("facets").replaceChildren();
    document.getElementById("status").textContent = t("load_error") + " (" + failed + ").";
  }

  /* The index is kept in the browser (IndexedDB) until its version changes. Without
     storage (private browsing, quota) everything still works, from the network. */
  function stored(mode, action) {
    return new Promise(function (resolve) {
      var open = indexedDB.open("lascivaroma", 1);
      open.onupgradeneeded = function () { open.result.createObjectStore("data"); };
      open.onerror = function () { resolve(); };
      open.onsuccess = function () {
        var transaction = open.result.transaction("data", mode);
        var request = action(transaction.objectStore("data"));
        transaction.oncomplete = function () { open.result.close(); resolve(request.result); };
        transaction.onabort = transaction.onerror = function () { open.result.close(); resolve(); };
      };
    }).catch(function () {});
  }

  // The same for every language: they share one copy of the data.
  var copyKey = new URL(config.assets || "./", location.href).href;

  function add(records) {
    docs = (docs || []).concat(records.map(prepare));
    panels = buildPanels();
    show();
  }

  /* The index comes in chunks, one after the other: results appear with the first. */
  function download(manifest) {
    var all = [];
    return manifest.chunks.reduce(function (chain, name) {
      return chain.then(function () { return getJSON(name + "?v=" + manifest.version); }).then(function (records) {
        all = all.concat(records);
        add(records);
      });
    }, Promise.resolve()).then(function () {
      return stored("readwrite", function (store) {
        return store.put({ version: manifest.version, records: all }, copyKey);
      });
    });
  }

  // The list of chunks is small and always asked of the server, to notice new data.
  getJSON("search-index.json", { cache: "no-cache" }).then(function (manifest) {
    total = manifest.total;
    return stored("readonly", function (store) { return store.get(copyKey); }).then(function (copy) {
      if (copy && copy.version === manifest.version) return add(copy.records);
      return download(manifest);
    });
  }).catch(fail);
})();
