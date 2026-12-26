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
    parts.push(links);
    pop.replaceChildren.apply(pop, parts);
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
  document.addEventListener("keydown", function (e) { if (e.key === "Escape") close(); });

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
