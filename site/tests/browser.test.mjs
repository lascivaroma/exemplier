// The built site in a real browser (Chrome or Chromium, over its debugging protocol; no packages).
// Skipped where there is no browser, except in CI.
import { test, before, after } from "node:test";
import assert from "node:assert/strict";
import { spawn, spawnSync } from "node:child_process";
import { existsSync, mkdtempSync, readdirSync, readFileSync, rmSync } from "node:fs";
import { createServer } from "node:http";
import { tmpdir } from "node:os";
import { dirname, extname, join, normalize } from "node:path";
import { fileURLToPath } from "node:url";

const ROOT = join(dirname(fileURLToPath(import.meta.url)), "..", "..");
const BROWSER = [process.env.CHROME, "google-chrome", "chromium", "chromium-browser"]
  .find((name) => name && spawnSync(name, ["--version"]).status === 0);
const skip = !BROWSER && !process.env.CI && "no Chrome or Chromium";
const TYPES = { ".html": "text/html; charset=utf-8", ".js": "text/javascript", ".json": "application/json", ".css": "text/css" };
const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

let folder, server, chrome, socket, base, total;
const errors = [], requested = [];
const pending = new Map();
let lastId = 0;

const send = (method, params = {}) => new Promise((resolve) => {
  pending.set(++lastId, resolve);
  socket.send(JSON.stringify({ id: lastId, method, params }));
});

async function evaluate(expression) {
  const answer = await send("Runtime.evaluate", { expression, returnByValue: true });
  return answer.result.value;
}

async function until(expression, what) {
  for (let i = 0; i < 200; i++) {
    const value = await evaluate(expression);
    if (value) return value;
    await sleep(100);
  }
  assert.fail(`timed out: ${what}; page says ${await evaluate("document.querySelector('#status')?.textContent")}`);
}

/* Navigates and waits for the new page, scripts included: the old one stays in place for a
   moment, and checks made on it would pass or fail by chance. */
async function open(path) {
  await evaluate("window.stale = true");
  await send("Page.navigate", { url: base + path });
  await until("!window.stale && document.readyState === 'complete'", path);
}
const loaded = () => until(
  "document.querySelector('#progress')?.hidden && !document.querySelector('#results[aria-busy]') && document.querySelector('#results .card') !== null",
  "results");
const count = () => evaluate("parseInt(document.querySelector('#status').textContent, 10)");

before(async () => {
  if (skip) return;
  folder = mkdtempSync(join(tmpdir(), "exemplier-"));
  const out = join(folder, "site");
  const built = spawnSync("python3", ["site/build.py", "--out", out], { cwd: ROOT, encoding: "utf-8" });
  assert.equal(built.status, 0, built.stderr);
  total = JSON.parse(readFileSync(join(out, "search-index.json"), "utf-8")).total;

  server = createServer((request, response) => {
    const path = normalize(decodeURIComponent(request.url.split("?")[0]));
    requested.push(path);
    try {
      const content = readFileSync(join(out, path));
      response.writeHead(200, { "Content-Type": TYPES[extname(path)] || "application/octet-stream" });
      response.end(content);
    } catch {
      response.writeHead(404);
      response.end();
    }
  });
  await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
  base = `http://127.0.0.1:${server.address().port}/`;

  const profile = join(folder, "profile");
  chrome = spawn(BROWSER, ["--headless", "--no-sandbox", "--remote-debugging-port=0", `--user-data-dir=${profile}`, "about:blank"],
    { stdio: ["ignore", "ignore", "pipe"], detached: true });  // its own process group, stopped as a whole
  const port = await new Promise((resolve, reject) => {
    let said = "";
    chrome.stderr.on("data", (chunk) => {
      said += chunk;
      const found = said.match(/DevTools listening on ws:\/\/[^:]+:(\d+)/);
      if (found) resolve(found[1]);
    });
    chrome.on("exit", () => reject(new Error(said)));
  });
  let page;
  for (let i = 0; i < 100 && !page; i++) {
    page = (await (await fetch(`http://127.0.0.1:${port}/json/list`)).json()).find((t) => t.type === "page");
    if (!page) await sleep(100);
  }
  socket = new WebSocket(page.webSocketDebuggerUrl);
  await new Promise((resolve) => { socket.onopen = resolve; });
  socket.onmessage = (message) => {
    const data = JSON.parse(message.data);
    if (data.id) pending.get(data.id)(data.result);
    else if (data.method === "Runtime.exceptionThrown") errors.push(data.params.exceptionDetails.exception?.description);
  };
  await send("Runtime.enable");
  await send("Page.enable");
}, { timeout: 120000 });

after(async () => {
  socket?.close();
  if (chrome && chrome.exitCode === null) {
    const gone = new Promise((resolve) => chrome.once("exit", resolve));
    // Renderers and helpers write to the profile too: stop the whole group, not the main process only.
    process.kill(-chrome.pid, "SIGKILL");
    await gone;
  }
  server?.close();
  server?.closeAllConnections();
  // A helper can still be dying: retry, and never fail the tests over a temporary folder.
  for (let attempt = 0; folder && attempt < 20; attempt++) {
    try {
      rmSync(folder, { recursive: true, force: true });
      break;
    } catch {
      await sleep(250);
    }
  }
});

test("all the chunks are loaded and listed", { skip }, async () => {
  await open("search.html");
  await loaded();
  assert.equal(await count(), total);
  assert.ok(await evaluate("document.querySelectorAll('.facet').length") > 10);
});

test("a second visit, in French too, reads the data from the browser", { skip }, async () => {
  requested.length = 0;
  await open("fr/search.html?q=lemma:futuo");
  await loaded();
  assert.ok(requested.includes("/search-index.json"));
  assert.deepEqual(requested.filter((p) => /search-index-\d/.test(p)), []);
});

test("ticking a filter narrows the results and is kept in the address", { skip }, async () => {
  await open("search.html");
  await loaded();
  await evaluate("document.querySelector('.facet input[type=checkbox]').click()");
  await until(`parseInt(document.querySelector('#status').textContent, 10) < ${total}`, "fewer results");
  assert.match(await evaluate("location.search"), /tags=/);
});

test("statistics are drawn", { skip }, async () => {
  await open("search.html?q=lemma:futuo&stats=1");
  await loaded();
  await until("document.querySelector('#stats-body svg, #stats-body table') !== null", "statistics");
});

test("hovering a word gives its lemma", { skip }, async () => {
  await open("excerpts/1.html");
  await until("document.querySelector('.w[data-l=mentula]') !== null", "words");
  // Once only: the popover opens after a short delay, which each new event restarts.
  await evaluate("document.querySelector('.w[data-l=mentula]').dispatchEvent(new PointerEvent('pointerover', { bubbles: true, pointerType: 'mouse' }))");
  await until("document.querySelector('#word-pop')?.textContent.includes('mentula')", "popover");
});

const text = (selector) => evaluate(`document.querySelector('${selector}')?.textContent.replace(/\\s+/g, ' ').trim()`);
const onPage = (path) => until(`location.pathname === '/${path}' && document.readyState === 'complete'`, path);

test("a search typed in the home page leads to results", { skip }, async () => {
  await open("index.html");
  await onPage("index.html");
  await evaluate("document.querySelector('input[name=q]').value = 'lemma:futuo'; document.querySelector('form').requestSubmit()");
  await onPage("search.html");
  await loaded();
  assert.ok(await count() > 0 && await count() < total);
  assert.ok(await evaluate("document.querySelector('#results mark') !== null"), "the hit is highlighted");
});

test("results are paged, and a link to a later page opens it", { skip }, async () => {
  await open("search.html");
  await loaded();
  const first = await text("#results .card");
  await open("search.html?page=3");
  await loaded();
  assert.equal(await text("#pagination .active"), "3");
  assert.notEqual(await text("#results .card"), first);
});

test("every entry of the menu leads to a page with a title", { skip }, async () => {
  for (const language of ["", "fr/"]) {
    await open(`${language}index.html`);
    await onPage(`${language}index.html`);
    const links = await evaluate("[...document.querySelectorAll('.navbar .nav-link:not(.language)')].map((a) => a.pathname.slice(1))");
    assert.equal(links.length, 4);
    await open(`${language}scholarship.html`);
    await onPage(`${language}scholarship.html`);
    const works = await evaluate("[...document.querySelectorAll('.work-links .btn-outline-dark, main > p a')].map((a) => a.pathname.slice(1))");
    assert.equal(works.length, 4);  // three books with their own order, and the TLL
    for (const path of [...links, ...works]) {
      await open(path);
      await onPage(path);
      assert.ok(await text("main h2, #status"), path);
    }
  }
});

test("Adams and Voisenet pages and a Montero heading list their excerpts", { skip }, async () => {
  for (const section of ["adams", "montero", "voisenet"]) {
    await open(`${section}/index.html`);
    await onPage(`${section}/index.html`);
    const path = await evaluate(`[...document.querySelectorAll('main a')].map((a) => a.pathname.slice(1))
      .find((p) => p.startsWith('${section}/') && !p.endsWith('index.html'))`);
    await open(path);
    await onPage(path);
    // A top heading of Montero's lists its subheadings: go down to one that has excerpts.
    for (let depth = 0; depth < 4 && !await evaluate("document.querySelector('main .card') !== null"); depth++) {
      const child = await evaluate("document.querySelector('main ul a')?.pathname.slice(1)");
      assert.ok(child, `${path} has neither excerpts nor subheadings`);
      await open(child);
      await onPage(child);
    }
    assert.ok(await evaluate("document.querySelector('main .card') !== null"), path);
  }
});

test("on a phone the filters fold away and nothing overflows", { skip }, async () => {
  await send("Emulation.setDeviceMetricsOverride", { width: 375, height: 800, deviceScaleFactor: 1, mobile: true });
  for (const path of ["search.html", "excerpts/1.html", "about.html"]) {
    await open(path);
    await onPage(path);
    if (path === "search.html") {
      await loaded();
      assert.equal(await evaluate("document.querySelector('.facet').offsetParent"), null);
      await evaluate("document.querySelector('#toggle-filters').click()");
      assert.ok(await evaluate("document.querySelector('.facet').offsetParent !== null"));
    }
    assert.ok(await evaluate("document.documentElement.scrollWidth <= 376"), `${path} overflows`);
  }
  await send("Emulation.clearDeviceMetricsOverride");
});

test("a correction changes only what was edited", { skip }, async () => {
  await open("excerpts/100.html");
  await onPage("excerpts/100.html");
  await evaluate("document.querySelector('#correct-open').click()");
  await until("!document.querySelector('#correct').hidden", "the form");
  const submit = "document.querySelector('#correct form').requestSubmit()";
  await evaluate(submit);
  assert.equal(await evaluate("document.querySelector('#correct-nothing').hidden"), false);
  const words = await evaluate("document.querySelectorAll('#correct tbody tr').length");
  await evaluate("document.querySelector('#correct tbody input[name=form]').value = 'Correctum'");
  await evaluate(submit);
  const before = readFileSync(join(ROOT, "data", "100.xml"), "utf-8").trimEnd().split("\n");
  const after = (await evaluate("document.querySelector('#correct-output').value")).trimEnd().split("\n");
  assert.equal(after.length, before.length);
  assert.equal(after.filter((line, i) => line !== before[i]).length, 1);
  assert.ok(after.some((line) => line.includes(">Correctum</w>")));
  // one word added, one removed
  await evaluate("document.querySelector('#correct tbody tr .insert').click()");
  await evaluate("document.querySelectorAll('#correct tbody tr')[1].querySelector('input[name=form]').value = 'nouum'");
  await evaluate("document.querySelector('#correct tbody tr:last-child .remove').click()");
  await evaluate(submit);
  const file = await evaluate("document.querySelector('#correct-output').value");
  assert.equal(file.match(/<w /g).length, words);
  assert.match(file, />Correctum<\/w>\s*<w [^>]*>nouum<\/w>/);
});

test("correcting the sentence as plain text keeps the other words as they were", { skip }, async () => {
  await open("excerpts/100.html");
  await onPage("excerpts/100.html");
  await evaluate("document.querySelector('#correct-open').click()");
  await until("!document.querySelector('#correct').hidden", "the form");
  const type = (change) => evaluate(`(() => { const t = document.querySelector('#correct textarea[name=text]');
    t.value = ${change}; t.dispatchEvent(new Event('input')); document.querySelector('#correct form').requestSubmit(); })()`);
  const sentence = await evaluate("document.querySelector('#correct textarea[name=text]').value");
  await type(JSON.stringify(sentence));
  assert.equal(await evaluate("document.querySelector('#correct-nothing').hidden"), false);
  await type(JSON.stringify(sentence + " nouum uerbum"));
  const added = await evaluate("[...document.querySelectorAll('#correct-summary li')].map((li) => li.textContent)");
  assert.deepEqual(added, ["+ nouum", "+ uerbum"]);
  await type(JSON.stringify(sentence.replace(/^\S+/, "Aliud")));
  assert.equal(await evaluate("document.querySelectorAll('#correct-summary li').length"), 1);
  await evaluate("document.querySelector('#correct-chips button').click()");
  await evaluate("document.querySelector('#correct form').requestSubmit()");
  assert.equal(await evaluate("document.querySelectorAll('#correct-summary li').length"), 2);
});

test("tags are edited by name, and annotation changes need no copying", { skip }, async () => {
  await open("excerpts/100.html");
  await onPage("excerpts/100.html");
  await evaluate("document.querySelector('#correct-open').click()");
  await until("!document.querySelector('#correct').hidden", "the form");
  await evaluate(`(() => { const i = document.querySelector('#correct-tag'); i.value = 'metaphore'; i.dispatchEvent(new Event('change'));
    const s = document.querySelector('#correct [data-field=tone]'); s.value = s.value === 'humour' ? 'erotic' : 'humour';
    document.querySelector('#correct form').requestSubmit(); })()`);
  assert.match(await evaluate("document.querySelector('#correct-output').value"), /<div [^>]*ana="[^"]*#metaphore/);
  const url = new URL(await evaluate("document.querySelector('#correct-send').href"));
  assert.equal(url.pathname, "/lascivaroma/exemplier/new/main");
  assert.equal(url.searchParams.get("filename"), "annotations/corrections/100.json");
  assert.deepEqual(Object.keys(JSON.parse(url.searchParams.get("value"))), ["id", "tone"]);
});

test("hidden enclitic halves stay out of the text box and in the file", { skip }, async () => {
  const id = readdirSync(join(ROOT, "data")).find((n) => /<w [^>]*>\{/.test(readFileSync(join(ROOT, "data", n), "utf-8"))).slice(0, -4);
  await open(`excerpts/${id}.html`);
  await onPage(`excerpts/${id}.html`);
  await evaluate("document.querySelector('#correct-open').click()");
  await until("!document.querySelector('#correct').hidden", "the form");
  const sentence = await evaluate("document.querySelector('#correct textarea[name=text]').value");
  assert.ok(!sentence.includes("{"));
  await evaluate(`(() => { const t = document.querySelector('#correct textarea[name=text]');
    t.value += ' nouum'; t.dispatchEvent(new Event('input')); document.querySelector('#correct form').requestSubmit(); })()`);
  assert.deepEqual(await evaluate("[...document.querySelectorAll('#correct-summary li')].map((li) => li.textContent)"), ["+ nouum"]);
  assert.match(await evaluate("document.querySelector('#correct-output').value"), />\{/);
});

test("grammar is chosen by name and only the chosen feature changes", { skip }, async () => {
  await open("excerpts/100.html");
  await onPage("excerpts/100.html");
  await evaluate("document.querySelector('#correct-open').click()");
  await until("!document.querySelector('#correct').hidden", "the form");
  const before = await evaluate(`(() => { const row = [...document.querySelectorAll('#correct tbody tr')]
      .find((r) => r.querySelector('[data-feature=Numb]')?.value === 'Sing');
    const old = row.querySelector('[name=msd]').value, menu = row.querySelector('[data-feature=Numb]');
    menu.value = 'Plur'; menu.dispatchEvent(new Event('change', { bubbles: true }));
    document.querySelector('#correct form').requestSubmit();
    return [old, row.querySelector('[name=msd]').value, menu.selectedOptions[0].text,
            row.querySelector('[name=pos]').selectedOptions[0].text]; })()`);
  assert.equal(before[1], before[0].replace("Numb=Sing", "Numb=Plur"));
  assert.equal(before[2], "plural");
  assert.doesNotMatch(before[3], /^[A-Z]{3}/);
});

test("a word opens its dictionary entry", { skip }, async () => {
  await open("excerpts/100.html");
  await onPage("excerpts/100.html");
  await evaluate("document.querySelector('.w[data-l=mentula]').dispatchEvent(new PointerEvent('pointerover', { bubbles: true, pointerType: 'mouse' }))");
  await until("document.querySelector('#word-pop button')", "the popover");
  await evaluate("document.querySelector('#word-pop button').click()");
  await until("document.querySelector('#dict-panel .dict-entry')", "the entry");
  assert.match(await evaluate("document.querySelector('#dict-panel .dict-entry').textContent"), /membrum virile/);
  assert.match(await evaluate("document.querySelector('#dict-panel').textContent"), /CC BY-SA/);
  await evaluate("document.querySelector('#dict-panel [data-dictionary=gaffiot]').click()");
  await until("document.querySelector('#dict-panel article[lang=fr]')", "the Gaffiot entry");
  assert.match(await evaluate("document.querySelector('#dict-panel').textContent"), /mentŭla.*CC BY-NC-ND/s);
  await evaluate("localStorage.removeItem('dictionary')");
  await evaluate("document.querySelector('#dict-panel .btn-close').click()");
  assert.ok(await evaluate("document.querySelector('#dict-panel').hidden"));
});

test("the header leads to the studies, and each study to its passages", { skip }, async () => {
  await open("scholarship.html");
  await onPage("scholarship.html");
  assert.equal(await evaluate("document.querySelector('.navbar .nav-link.active').getAttribute('href')"), "scholarship.html");
  const works = await evaluate("[...document.querySelectorAll('.work-list > li')].map((li) => li.id)");
  assert.deepEqual(works.slice(0, 3), ["work-ErnoutVenus", "work-voisenet", "work-adams"]);
  assert.match(await evaluate("document.querySelector('#work-richlin .work-links a').href"), /search\.html\?bibliography=richlin/);
});

test("if the data cannot be fetched, the page says so", { skip }, async () => {
  await send("Network.enable");
  await send("Network.setBlockedURLs", { urls: ["*search-index.json*"] });
  await open("search.html");
  await until("document.querySelector('#status')?.textContent.includes('could not be loaded')", "error message");
  assert.equal(await evaluate("document.querySelectorAll('.skeleton').length"), 0);
  await send("Network.setBlockedURLs", { urls: [] });
});

test("no script error on the way", { skip }, () => {
  assert.deepEqual(errors, []);
});

test("a translation can be added, only with its source", { skip }, async () => {
  await open("excerpts/0.html");
  await onPage("excerpts/0.html");
  await evaluate("document.querySelector('#correct-open').click()");
  await until("!document.querySelector('#correct').hidden", "the form");
  const submit = "document.querySelector('#correct form').requestSubmit()";
  await evaluate("document.querySelector('#correct [name=translation]').value = 'A new translation'");
  await evaluate(submit);
  assert.equal(await evaluate("document.querySelector('#correct-need-source').hidden"), false);
  await evaluate("document.querySelector('#correct [name=translation_source]').value = 'mine'");
  await evaluate(submit);
  assert.match(await evaluate("document.querySelector('#correct-output').value"),
    /<translation [^>]*source="mine"[^>]*>A new translation<\/translation>/);
});
