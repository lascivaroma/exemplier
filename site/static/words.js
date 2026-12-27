/* Lemma and grammar of a word: popover on hover, focus or tap; optional interlinear lemmas. */
(function () {
  "use strict";
  var script = document.currentScript;
  var root = script.dataset.root || "";
  var G = window.GRAMMAR;
  var ORDER = ["Mood", "Tense", "Voice", "Person", "Numb", "Case", "Gend", "Deg"];
  var pop = null, current = null, timer = null, pointer = "mouse";

  function lemmaLabel(lemma) {
    return lemma.replace(/(\D)(\d+)$/, function (_, before, digits) {
      return before + digits.replace(/\d/g, function (d) { return "⁰¹²³⁴⁵⁶⁷⁸⁹"[d]; });
    });
  }

  function grammar(msd) {
    return (msd || "").split("|").filter(Boolean).sort(function (a, b) {
      return ORDER.indexOf(a.split("=")[0]) - ORDER.indexOf(b.split("=")[0]);
    }).map(function (pair) { return G.msd[pair]; }).filter(Boolean).join(", ");
  }

  function node(tag, className, text) {
    var n = document.createElement(tag);
    if (className) n.className = className;
    if (text) n.textContent = text;
    return n;
  }

  function mark(lemma, on) {
    document.querySelectorAll(".w").forEach(function (w) {
      if (w.dataset.l === lemma) w.classList.toggle("same-lemma", on);
    });
  }

  function close() {
    clearTimeout(timer);
    if (!current) return;
    mark(current.dataset.l, false);
    current.removeAttribute("aria-describedby");
    pop.hidden = true;
    current = null;
  }

  function later() {
    clearTimeout(timer);
    timer = setTimeout(close, 250);
  }

  function fill(word) {
    var lemma = word.dataset.l;
    var query = encodeURIComponent(lemma);
    var head = node("div", "word-pop-lemma", lemmaLabel(lemma));
    head.lang = "la";
    var parts = [node("div", "small text-muted", G.ui.lemma_of.replace("{form}", word.textContent)), head];
    var described = [G.pos[word.dataset.p], grammar(word.dataset.m)].filter(Boolean);
    if (described.length) parts.push(node("div", "small", described.join(" · ")));
    else if (!word.dataset.p && window.wordGrammar) {
      var waiting = node("div", "small text-muted");
      waiting.append(node("span", "spinner-border spinner-border-sm me-1"), G.ui.loading);
      parts.push(waiting);
    }
    if (word.classList.contains("analysed")) parts.push(node("div", "badge bg-warning text-dark", G.ui.analysed));
    var links = node("div", "word-pop-links small");
    [[G.ui.search_lemma, "q=lemma:" + query], [G.ui.filter_lemma, "lemmas=" + query]].forEach(function (l) {
      var a = node("a", "", l[0]);
      a.href = root + "search.html?" + l[1];
      links.append(a);
    });
    var more = node("button", "btn btn-sm btn-outline-dark mt-1", G.ui.dictionary);
    more.type = "button";
    more.addEventListener("click", function () { close(); dictionary(lemma, more); });
    links.prepend(more);
    parts.push(links);
    pop.replaceChildren.apply(pop, parts);
  }

  // ---- Lewis and Short, one file per letter, fetched when a word of that letter is first asked for
  var shards = {}, panel = null;

  function fold(lemma) {
    return lemma.toLowerCase().normalize("NFD").replace(/æ/g, "ae").replace(/œ/g, "oe")
      .replace(/v/g, "u").replace(/j/g, "i").replace(/[^a-z]/g, "");
  }

  var DICTIONARIES = { gaffiot: "Gaffiot", ls: "Lewis & Short" };

  function chosen() {
    var saved = localStorage.getItem("dictionary");
    return DICTIONARIES[saved] ? saved : document.documentElement.lang === "fr" ? "gaffiot" : "ls";
  }

  function shard(name) {
    if (!shards[name]) {
      shards[name] = fetch(new URL("../dict/" + name + ".json", script.src)).then(function (response) {
        if (!response.ok) throw new Error(response.status);
        return response.json();
      });
      shards[name].catch(function () { delete shards[name]; });
    }
    return shards[name];
  }

  function closePanel() {
    if (panel) panel.hidden = true;
  }

  function dictionary(lemma) {
    if (!panel) {
      panel = node("aside", "dict-panel");
      panel.id = "dict-panel";
      panel.setAttribute("aria-label", G.ui.dictionary);
      document.body.append(panel);
    }
    var head = node("div", "d-flex justify-content-between align-items-start");
    var title = node("h2", "h4", lemmaLabel(lemma));
    title.lang = "la";
    var shut = node("button", "btn-close");
    shut.type = "button";
    shut.setAttribute("aria-label", G.ui.close);
    shut.addEventListener("click", closePanel);
    head.append(title, shut);
    var which = chosen();
    var choice = node("div", "btn-group btn-group-sm mb-3");
    Object.keys(DICTIONARIES).forEach(function (name) {
      var button = node("button", "btn btn-outline-dark" + (name === which ? " active" : ""), DICTIONARIES[name]);
      button.type = "button";
      button.dataset.dictionary = name;
      button.setAttribute("aria-pressed", name === which);
      button.addEventListener("click", function () {
        localStorage.setItem("dictionary", name);
        dictionary(lemma);
        panel.querySelector('[data-dictionary="' + name + '"]').focus();
      });
      choice.append(button);
    });
    var body = node("div", "dict-body", G.ui.loading);
    var foot = node("p", "small text-muted border-top pt-2 mt-3");
    var licence = node("a", "", G.ui.licence);
    licence.href = root + "about.html#dictionaries";
    var elsewhere = node("a", "", G.ui.elsewhere);
    elsewhere.href = "https://logeion.uchicago.edu/" + encodeURIComponent(lemma.replace(/\d+$/, ""));
    elsewhere.target = "_blank";
    elsewhere.rel = "noopener";
    foot.append(G.ui[which + "_credit"] + " ", licence, " · ", elsewhere);
    panel.replaceChildren(head, choice, body, foot);
    panel.hidden = false;
    panel.dataset.lemma = lemma;
    panel.dataset.dictionary = which;
    shut.focus();

    var key = fold(lemma);
    var stale = function () { return panel.dataset.lemma !== lemma || panel.dataset.dictionary !== which; };
    shard(which + "/" + key.charAt(0)).then(function (data) {
      if (stale()) return;
      var hit = data.lemmas[key];
      if (!hit) { body.textContent = G.ui.no_entry; return; }
      body.textContent = "";
      if (!hit[1]) body.append(node("p", "alert alert-warning small", G.ui.approximate));
      data.entries[hit[0]].forEach(function (entry) {
        var article = node("article", "dict-entry");
        article.lang = which === "gaffiot" ? "fr" : "en";
        article.innerHTML = entry[1];  // built by tools/dictionary.py: text escaped, a few elements only
        body.append(article);
      });
    }, function () {
      if (!stale()) body.textContent = G.ui.no_entry;
    });
  }

  function place(word) {
    var box = word.getBoundingClientRect();
    var left = Math.max(8, Math.min(box.left, document.documentElement.clientWidth - pop.offsetWidth - 8));
    var top = box.bottom + 6;
    if (top + pop.offsetHeight > window.innerHeight) top = box.top - pop.offsetHeight - 6;
    pop.style.left = left + window.scrollX + "px";
    pop.style.top = top + window.scrollY + "px";
  }

  function open(word) {
    clearTimeout(timer);
    if (current === word) return;
    close();
    if (!word.dataset.l) return;
    if (!pop) {
      pop = node("div", "word-pop");
      pop.id = "word-pop";
      pop.setAttribute("role", "tooltip");
      pop.addEventListener("pointerenter", function () { clearTimeout(timer); });
      pop.addEventListener("pointerleave", later);
      document.body.append(pop);
    }
    current = word;
    mark(word.dataset.l, true);
    word.setAttribute("aria-describedby", "word-pop");
    pop.hidden = false;
    fill(word);
    place(word);
    // Result snippets fetch their grammar only when first asked for.
    if (!word.dataset.p && window.wordGrammar) {
      var done = function () {
        if (!word.dataset.p) word.dataset.p = "?";
        if (current === word) { fill(word); place(word); }
      };
      window.wordGrammar(word).then(done, done);
    }
  }

  function wordOf(event) {
    return event.target.closest ? event.target.closest(".w") : null;
  }

  document.addEventListener("pointerdown", function (e) {
    pointer = e.pointerType;
    if (pop && !pop.contains(e.target) && !wordOf(e)) close();
  });
  document.addEventListener("pointerover", function (e) {
    var word = wordOf(e);
    if (!word || e.pointerType !== "mouse") return;
    clearTimeout(timer);
    timer = setTimeout(function () { open(word); }, 120);
  });
  document.addEventListener("pointerout", function (e) {
    if (wordOf(e) && e.pointerType === "mouse") later();
  });
  document.addEventListener("focusin", function (e) {
    var word = wordOf(e);
    if (word) open(word);
  });
  // A first tap shows the lemma instead of following the word's link.
  document.addEventListener("click", function (e) {
    var word = wordOf(e);
    if (!word || (pointer === "mouse" && word.tagName === "A")) return;
    if (pointer !== "mouse" || current !== word) e.preventDefault();
    open(word);
  });
  document.addEventListener("keydown", function (e) { if (e.key === "Escape") { close(); closePanel(); } });

  var toggle = document.getElementById("show-lemmas");
  if (toggle) {
    var show = function () {
      document.body.classList.toggle("show-lemmas", toggle.checked);
      close();
    };
    toggle.checked = localStorage.getItem("show-lemmas") === "1";
    toggle.addEventListener("change", function () {
      localStorage.setItem("show-lemmas", toggle.checked ? "1" : "0");
      show();
    });
    show();
  }
})();
