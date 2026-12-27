/* Correct a passage in the browser. The site is static, so nothing is sent from here: the corrected
   file is handed to GitHub's editor, where "Propose changes" opens the pull request (on a fork for
   those who cannot write to the repository). Only what was changed in the form is changed in the file. */
(function () {
  "use strict";
  var box = document.getElementById("correct");
  if (!box) return;
  var open = document.getElementById("correct-open"), form = box.querySelector("form");
  var rows = box.querySelector("tbody"), model = box.querySelector("template");
  var output = document.getElementById("correct-output"), result = document.getElementById("correct-result");
  var xml, original;
  var FIELDS = ["form", "lemma", "pos", "msd"];

  function text(element) { return element.textContent.trim(); }
  function refElement() { return xml.querySelector('bibl[type="source"] biblScope'); }

  var chips = document.getElementById("correct-chips");
  var PUNCTUATION = /^[.,;:!?()\[\]{}<>«»"“”‘’'…—–-]$/;

  function value(row, name) { return row.querySelector('[name="' + name + '"]').value.trim(); }
  function forms() { return Array.prototype.map.call(rows.children, function (r) { return value(r, "form"); }); }

  // "{…}" holds the second half of an enclitic: part of the file, never shown
  function hidden(form) { return form.charAt(0) === "{"; }

  // As one reads it: no space before closing punctuation
  function sentence() {
    return forms().filter(function (f) { return f && !hidden(f); }).join(" ").replace(/ ([.,;:!?)\]»”…])/g, "$1").replace(/([(\[«“]) /g, "$1");
  }

  // Words and punctuation marks; a chunk that already is a word of the passage is left whole
  function tokenize(string, known) {
    var tokens = [];
    string.split(/\s+/).filter(Boolean).forEach(function (chunk) {
      var after = [];
      while (chunk && !known.has(chunk) && PUNCTUATION.test(chunk[0])) { tokens.push(chunk[0]); chunk = chunk.slice(1); }
      while (chunk && !known.has(chunk) && PUNCTUATION.test(chunk[chunk.length - 1])) {
        after.unshift(chunk[chunk.length - 1]); chunk = chunk.slice(0, -1);
      }
      if (chunk) tokens.push(chunk);
      tokens.push.apply(tokens, after);
    });
    return tokens;
  }

  /* Brings the rows in line with the edited sentence. Unchanged words keep their analysis (longest
     common subsequence); a word typed in place of another keeps the analysis of the one it replaces. */
  function retype(string) {
    var all = Array.prototype.slice.call(rows.children);
    var enclitics = new Map();  // the hidden rows that follow each word go where it goes
    all.forEach(function (row, k) {
      if (k && hidden(value(row, "form"))) enclitics.set(all[k - 1], row);
    });
    var old = all.filter(function (row) { return !hidden(value(row, "form")); });
    var before = old.map(function (row) { return value(row, "form"); });
    var after = tokenize(string, new Set(before));
    var n = before.length, m = after.length, length = [], i, j;
    for (i = n; i >= 0; i--) {
      length[i] = new Array(m + 1).fill(0);
      for (j = m - 1; i < n && j >= 0; j--) {
        length[i][j] = before[i] === after[j] ? length[i + 1][j + 1] + 1 : Math.max(length[i + 1][j], length[i][j + 1]);
      }
    }
    var removed = [], added = [], previous = null;
    function settle() {
      added.forEach(function (form) {
        var row = removed.shift() || addRow(null, enclitics.get(previous) || previous);
        row.querySelector('[name="form"]').value = form;
        previous = row;
      });
      removed.forEach(function (row) {
        if (enclitics.has(row)) enclitics.get(row).remove();
        row.remove();
      });
      removed = []; added = [];
    }
    for (i = 0, j = 0; i < n || j < m;) {
      if (i < n && j < m && before[i] === after[j]) { settle(); previous = old[i]; i++; j++; }
      else if (j >= m || (i < n && length[i + 1][j] >= length[i][j + 1])) removed.push(old[i++]);
      else added.push(after[j++]);
    }
    settle();
  }

  // One button per word, pressed when the word is highlighted
  function draw() {
    chips.textContent = "";
    Array.prototype.forEach.call(rows.children, function (row) {
      var form = value(row, "form"), mark = row.querySelector('[name="analysed"]');
      if (!form || hidden(form) || PUNCTUATION.test(form)) return;
      var chip = document.createElement("button");
      chip.type = "button";
      chip.textContent = form;
      chip.className = "btn btn-sm me-1 mb-1 " + (mark.checked ? "btn-warning" : "btn-outline-secondary");
      chip.setAttribute("aria-pressed", mark.checked);
      chip.addEventListener("click", function () { mark.checked = !mark.checked; draw(); });
      chips.appendChild(chip);
    });
  }

  form.elements.text.addEventListener("input", function () { retype(this.value); draw(); });
  rows.addEventListener("change", function () { form.elements.text.value = sentence(); draw(); });

  // ---- Translation (in the XML, where it overrides the one matched automatically)
  var TRANSLATION = ["translation", "translation_lang", "translation_source"];
  var was = box.dataset.translation ? JSON.parse(box.dataset.translation) : { lang: "en", text: "", source: "" };

  function fillTranslation() {
    form.elements.translation.value = was.text;
    form.elements.translation_lang.value = was.lang;
    form.elements.translation_source.value = was.source;
  }

  function translation() {
    var now = TRANSLATION.map(function (name) { return form.elements[name].value.trim(); });
    return { text: now[0], lang: now[1], source: now[2] };
  }

  function translationChanged() {
    var now = translation();
    if (!now.text) return !!was.text;  // removed
    return now.text !== was.text || now.lang !== was.lang || now.source !== was.source;
  }

  function writeTranslation(copy) {
    var now = translation(), root = copy.documentElement;
    var element = root.querySelector(":scope > translation");
    if (!element) {
      element = copy.createElement("translation");
      var next = root.querySelector(":scope > quote").nextSibling;
      root.insertBefore(copy.createTextNode("\n  "), next);
      root.insertBefore(element, next);
    }
    element.textContent = now.text;  // left empty, it hides a translation that was wrong
    if (now.text) {
      element.setAttributeNS("http://www.w3.org/XML/1998/namespace", "xml:lang", now.lang);
      element.setAttribute("source", now.source);
    }
  }

  // ---- Tags of the excerpt (in the XML)
  var tags = [], tagBox = document.getElementById("correct-tags"), tagInput = document.getElementById("correct-tag");
  var V = window.VOCABULARY;

  function original_tags() { return (xml.documentElement.getAttribute("ana") || "").split(/\s+/).filter(Boolean); }
  function tagName(tag) { return V.tags[tag.slice(1)] || tag.slice(1); }

  function drawTags() {
    tagBox.textContent = "";
    tags.forEach(function (tag) {
      var button = document.createElement("button");
      button.type = "button";
      button.className = "btn btn-sm btn-secondary me-1 mb-1";
      button.textContent = tagName(tag) + " ×";
      button.addEventListener("click", function () { tags.splice(tags.indexOf(tag), 1); drawTags(); });
      tagBox.appendChild(button);
    });
  }

  function listTags() {
    var list = document.getElementById("correct-tag-list");
    list.textContent = "";
    Object.keys(V.tags).sort(function (a, b) { return V.tags[a].localeCompare(V.tags[b]); }).forEach(function (key) {
      list.appendChild(document.createElement("option")).value = V.tags[key] + " (" + key + ")";
    });
  }

  tagInput.addEventListener("change", function () {
    var found = /\(([^()]+)\)$/.exec(this.value), key = found ? found[1] : this.value.trim();
    if (!Object.prototype.hasOwnProperty.call(V.tags, key)) return;
    if (tags.indexOf("#" + key) < 0) { tags.push("#" + key); drawTags(); }
    this.value = "";
  });

  // ---- Automatic annotations (kept outside the XML, corrected in a small file of their own)
  var auto = box.dataset.annotation ? JSON.parse(box.dataset.annotation) : null;
  var people = document.getElementById("correct-people"), acts = document.getElementById("correct-acts");
  var PERSON = ["kind", "sex", "age", "role", "status"];

  function select(element, field, current) {
    element.textContent = "";
    Object.keys(V[field]).forEach(function (value) {
      element.appendChild(new Option(V[field][value], value, false, value === current));
    });
    return element;
  }

  function addPerson(person) {
    var row = document.createElement("div");
    row.className = "d-flex flex-wrap gap-1 mb-1 person";
    PERSON.forEach(function (field) {
      var element = select(document.createElement("select"), field, person ? person[field] : "unknown");
      element.className = "form-select form-select-sm w-auto";
      element.name = field;
      var label = document.createElement("label");
      label.className = "small text-muted";
      label.textContent = box.dataset["field" + field[0].toUpperCase() + field.slice(1)];
      label.appendChild(element);
      row.appendChild(label);
    });
    var remove = document.createElement("button");
    remove.type = "button";
    remove.className = "btn btn-sm btn-link text-danger";
    remove.textContent = "×";
    remove.addEventListener("click", function () { row.remove(); });
    row.appendChild(remove);
    people.appendChild(row);
  }

  function fillAnnotation() {
    if (!auto) return;
    people.textContent = acts.textContent = "";
    auto.participants.forEach(addPerson);
    Object.keys(V.act).forEach(function (act) {
      var label = document.createElement("label"), input = document.createElement("input");
      label.className = "form-check form-check-inline small";
      input.type = "checkbox";
      input.className = "form-check-input";
      input.value = act;
      input.checked = auto.acts.indexOf(act) >= 0;
      // "no act" stands alone
      input.addEventListener("change", function () {
        if (input.checked) acts.querySelectorAll("input").forEach(function (other) {
          if (other !== input && (act === "no_act" || other.value === "no_act")) other.checked = false;
        });
      });
      label.appendChild(input);
      label.appendChild(document.createTextNode(" " + V.act[act]));
      acts.appendChild(label);
    });
    box.querySelectorAll("[data-field]").forEach(function (element) {
      select(element, element.dataset.field, auto[element.dataset.field]);
    });
  }

  if (auto) document.getElementById("correct-add-person").addEventListener("click", function () { addPerson(); });

  function editedAnnotation() {
    var now = {
      participants: Array.prototype.map.call(people.children, function (row) {
        var person = {};
        PERSON.forEach(function (field) { person[field] = row.querySelector('[name="' + field + '"]').value; });
        return person;
      }),
      acts: Array.prototype.map.call(acts.querySelectorAll("input:checked"), function (input) { return input.value; })
    };
    box.querySelectorAll("[data-field]").forEach(function (element) { now[element.dataset.field] = element.value; });
    var same = function (field, a, b) {
      if (field === "acts") return a.slice().sort().join() === b.slice().sort().join();
      if (field !== "participants") return a === b;
      return a.length === b.length && a.every(function (p, i) { return PERSON.every(function (k) { return p[k] === b[i][k]; }); });
    };
    var changed = {};
    Object.keys(now).forEach(function (field) { if (!same(field, now[field], auto[field])) changed[field] = now[field]; });
    return changed;
  }

  function proposeAnnotation() {
    var panel = document.getElementById("correct-annotation");
    var changed = auto ? editedAnnotation() : {}, fields = Object.keys(changed);
    var empty = "acts" in changed && !changed.acts.length;
    panel.hidden = !fields.length || empty;
    if (panel.hidden) return false;
    var list = document.getElementById("correct-auto-summary");
    var name = function (field, value) { return V[field][value] || value; };
    list.textContent = "";
    fields.forEach(function (field) {
      var shown = field === "participants" ? changed[field].map(function (p) {
          return PERSON.map(function (k) { return name(k, p[k]); }).join(", ");
        }).join(" / ") || "–" :
        field === "acts" ? changed[field].map(function (a) { return name("act", a); }).join(", ") : name(field, changed[field]);
      list.appendChild(document.createElement("li")).textContent =
        box.dataset["label" + field[0].toUpperCase() + field.slice(1)] + ": " + shown;
    });
    // Earlier corrections of this excerpt are already part of what the form started from
    var record = Object.assign({ id: Number(box.dataset.id) }, box.hasAttribute("data-corrected") ? auto : {}, changed);
    var file = JSON.stringify(record, null, 1) + "\n";
    var path = "annotations/corrections/" + box.dataset.id + ".json";
    var send = document.getElementById("correct-send"), json = document.getElementById("correct-json");
    send.hidden = box.hasAttribute("data-corrected");
    send.href = "https://github.com/lascivaroma/exemplier/new/main?filename=" + encodeURIComponent(path) +
      "&value=" + encodeURIComponent(file);
    if (json) json.value = file;
    return true;
  }

  // ---- Grammar by name. The hidden "msd" field stays the value; menus change one feature of it at a time.
  var G = window.GRAMMAR;
  var FEATURES = ["Mood", "Tense", "Voice", "Person", "Numb", "Case", "Gend", "Deg"];
  var NOMINAL = ["Numb", "Case", "Gend"];

  // Only verbal nouns and adjectives (participle, gerund, gerundive, supine) decline
  function relevant(pos, mood) {
    if (pos === "VER") {
      if (/^(Par|Ger|Adj|SupU)/.test(mood || "")) return ["Mood", "Tense", "Voice", "Numb", "Case", "Gend"];
      return mood === "Inf" ? ["Mood", "Tense", "Voice"] : ["Mood", "Tense", "Voice", "Person", "Numb"];
    }
    if (pos === "ADJqua") return NOMINAL.concat("Deg");
    if (/^(NOM|PRO|ADJ(car|ord|mul|dis))/.test(pos)) return NOMINAL;
    return /^ADV/.test(pos) ? ["Deg"] : [];
  }

  function features(msd) {
    var out = {};
    msd.split("|").forEach(function (pair) {
      var at = pair.indexOf("=");
      if (at > 0) out[pair.slice(0, at)] = pair.slice(at + 1);
    });
    return out;
  }

  function fillPos(element, current) {
    element.appendChild(new Option("–", "", false, !current));
    var names = Object.assign({ PUNC: G.punctuation, UNK: "?" }, G.pos);
    if (current && !names[current]) names[current] = current;
    Object.keys(names).forEach(function (code) { element.appendChild(new Option(names[code], code, false, code === current)); });
  }

  function drawFeatures(row) {
    var holder = row.querySelector(".features"), msd = row.querySelector('[name="msd"]');
    var now = features(msd.value);
    var wanted = relevant(row.querySelector('[name="pos"]').value, now.Mood);
    holder.textContent = "";
    FEATURES.forEach(function (feature) {
      if (wanted.indexOf(feature) < 0 && !now[feature]) return;
      var element = document.createElement("select");
      element.className = "form-select form-select-sm w-auto";
      element.dataset.feature = feature;
      element.setAttribute("aria-label", G.features[feature]);
      element.appendChild(new Option(G.features[feature] + " ?", "", false, !now[feature]));
      var seen = {};
      Object.keys(G.msd).forEach(function (pair) {
        var parts = pair.split("="), name = G.msd[pair];
        if (parts[0] !== feature || (seen[name] && parts[1] !== now[feature])) return;  // two codes, one name
        seen[name] = true;
        element.appendChild(new Option(name, parts[1], false, parts[1] === now[feature]));
      });
      if (now[feature] && !G.msd[feature + "=" + now[feature]]) element.appendChild(new Option(now[feature], now[feature], true, true));
      element.addEventListener("change", function () {
        var pairs = msd.value.split("|").filter(function (p) { return p && p.indexOf("MORPH=") !== 0; });
        var at = pairs.findIndex(function (p) { return p.indexOf(feature + "=") === 0; });
        if (!element.value) pairs.splice(at, at < 0 ? 0 : 1);
        else if (at < 0) pairs.push(feature + "=" + element.value);
        else pairs[at] = feature + "=" + element.value;
        msd.value = pairs.join("|") || "MORPH=empty";
        if (feature === "Mood") drawFeatures(row);
      });
      holder.appendChild(element);
    });
  }

  function addRow(word, after) {
    var row = model.content.firstElementChild.cloneNode(true);
    row.word = word;
    fillPos(row.querySelector('[name="pos"]'), word ? word.getAttribute("pos") || "" : "");
    FIELDS.forEach(function (field) {
      if (field === "pos") return;
      row.querySelector('[name="' + field + '"]').value = !word ? "" :
        field === "form" ? text(word) : word.getAttribute(field) || "";
    });
    drawFeatures(row);
    // The hidden half of an enclitic is not a word to retype: it stays in the file as it is
    if (word && hidden(text(word))) {
      var input = row.querySelector('[name="form"]');
      input.type = "hidden";
      input.insertAdjacentText("afterend", "-" + (word.getAttribute("lemma") || ""));
    }
    row.querySelector('[name="pos"]').addEventListener("change", function () { drawFeatures(row); });
    row.querySelector('[name="analysed"]').checked = !!(word && word.getAttribute("ana"));
    row.querySelector(".remove").addEventListener("click", function () {
      row.remove(); form.elements.text.value = sentence(); draw();
    });
    row.querySelector(".insert").addEventListener("click", function () { addRow(null, row); });
    rows.insertBefore(row, after === null ? rows.firstChild : after ? after.nextSibling : null);
    return row;
  }

  open.addEventListener("click", function () {
    fetch(box.dataset.source).then(function (response) {
      if (!response.ok) throw new Error(response.status);
      return response.text();
    }).then(function (source) {
      original = source;
      xml = new DOMParser().parseFromString(source, "application/xml");
      rows.textContent = "";
      Array.prototype.forEach.call(xml.querySelectorAll("quote w"), function (word) { addRow(word); });
      form.elements.ref.value = refElement() ? text(refElement()) : "";
      form.elements.text.value = sentence();
      draw();
      tags = original_tags();
      drawTags();
      listTags();
      fillAnnotation();
      fillTranslation();
      box.hidden = false;
      open.hidden = true;
    }).catch(function () { document.getElementById("correct-error").hidden = false; });
  });

  function corrected() {
    var copy = new DOMParser().parseFromString(original, "application/xml");
    var quote = copy.querySelector("quote"), words = quote.querySelectorAll("w");
    var index = new Map();
    Array.prototype.forEach.call(xml.querySelectorAll("quote w"), function (word, i) { index.set(word, words[i]); });
    var source = quote.closest("div");
    var book = Array.prototype.find.call(source.querySelectorAll(":scope > bibl[ref]"), Boolean);
    var kept = new Set(), previous = null, changes = 0;
    Array.prototype.forEach.call(rows.children, function (row) {
      var value = function (name) { return row.querySelector('[name="' + name + '"]').value.trim(); };
      var word = row.word && index.get(row.word);
      if (!value("form")) return;  // an emptied word is a removed one
      if (!word) {
        word = copy.createElement("w");
        var model = words[0];
        if (model && model.getAttribute("ref")) word.setAttribute("ref", model.getAttribute("ref"));
        // a word always carries its analysis, even when it is left to be filled in
        word.setAttribute("lemma", ""); word.setAttribute("pos", ""); word.setAttribute("msd", "MORPH=empty");
        var next = previous ? previous.nextSibling : quote.firstChild;
        quote.insertBefore(copy.createTextNode("\n    "), next);
        quote.insertBefore(word, next);
        changes++;
      }
      if (text(word) !== value("form")) { word.textContent = value("form"); changes++; }
      ["lemma", "pos", "msd"].forEach(function (name) {
        if ((word.getAttribute(name) || "") !== value(name) && !(name === "msd" && !row.word && !value(name))) { word.setAttribute(name, value(name)); changes++; }
      });
      var marked = row.querySelector('[name="analysed"]').checked;
      if (marked !== !!word.getAttribute("ana")) {
        if (marked) word.setAttribute("ana", book ? book.getAttribute("ref") : "#correction");
        else word.removeAttribute("ana");
        changes++;
      }
      kept.add(word);
      previous = word;
    });
    Array.prototype.forEach.call(words, function (word) {
      if (kept.has(word)) return;
      if (word.previousSibling && word.previousSibling.nodeType === 3) word.previousSibling.remove();
      word.remove();
      changes++;
    });
    if (tags.join(" ") !== original_tags().join(" ")) { copy.documentElement.setAttribute("ana", tags.join(" ")); changes++; }
    var scope = copy.querySelector('bibl[type="source"] biblScope'), ref = form.elements.ref.value.trim();
    if (scope && text(scope) !== ref) { scope.textContent = ref; changes++; }
    if (translationChanged()) { writeTranslation(copy); changes++; }
    return changes ? new XMLSerializer().serializeToString(copy).replace(/\n?$/, "\n") : "";
  }

  form.addEventListener("submit", function (event) {
    event.preventDefault();
    // a translation is only published with its source
    var missing = translationChanged() && translation().text && !translation().source;
    document.getElementById("correct-need-source").hidden = !missing;
    if (missing) { result.hidden = true; form.elements.translation_source.focus(); return; }
    var file = corrected();
    result.hidden = false;
    var proposed = proposeAnnotation();
    document.getElementById("correct-nothing").hidden = !!file || proposed;
    document.getElementById("correct-ready").hidden = !file;
    output.value = file;
    summarise();
  });

  // What changed, in words, to check before sending
  function summarise() {
    var list = document.getElementById("correct-summary");
    var line = function (s) { list.appendChild(document.createElement("li")).textContent = s; };
    var original = Array.prototype.slice.call(xml.querySelectorAll("quote w"));
    var kept = new Set();
    list.textContent = "";
    Array.prototype.forEach.call(rows.children, function (row) {
      var now = value(row, "form"), was = row.word ? text(row.word) : "";
      if (row.word && now) kept.add(row.word);
      if (now && was && now !== was) line(was + " → " + now);
      else if (now && !was) line("+ " + now);
      if (now && row.querySelector('[name="analysed"]').checked !== !!(row.word && row.word.getAttribute("ana"))) {
        line((row.querySelector('[name="analysed"]').checked ? "★ " : "☆ ") + now);
      }
    });
    original.forEach(function (word) { if (!kept.has(word)) line("− " + text(word)); });
    var had = original_tags();
    tags.forEach(function (tag) { if (had.indexOf(tag) < 0) line("+ # " + tagName(tag)); });
    had.forEach(function (tag) { if (tags.indexOf(tag) < 0) line("− # " + tagName(tag)); });
    var ref = form.elements.ref.value.trim(), old = refElement() ? text(refElement()) : "";
    if (ref !== old) line(old + " → " + ref);
    if (translationChanged()) line(box.dataset.labelTranslation + ": " + (translation().text || "−") + (translation().text ? " (" + translation().source + ")" : ""));
  }

  document.getElementById("correct-copy").addEventListener("click", function () {
    var done = function () { document.getElementById("correct-copied").hidden = false; };
    if (navigator.clipboard) return navigator.clipboard.writeText(output.value).then(done);
    output.closest("details").open = true;
    output.select();  // pages served over plain HTTP have no clipboard object
    if (document.execCommand("copy")) done();
  });
})();
