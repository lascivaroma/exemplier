import { test } from "node:test";
import assert from "node:assert/strict";
import { createRequire } from "node:module";

const s = createRequire(import.meta.url)("../static/search.js");

const record = (id, extra) => s.prepare(Object.assign({
  id, a: "Ovide", en: "Ovid, 43 B.C.", t: "Amores", r: "1", p: 10, g: ["male"], b: ["adams"],
  w: "Vénus , iam possum .", l: "Venus , iam possum1 .", f: "30010"
}, extra));
const docs = [
  record(1),
  record(2, { a: "Martial", en: "Martial", g: ["male", "acte"], w: "iuvenis amat", l: "iuuenis amo", f: "11" })
];
const ids = (q, filters = []) => s.search(docs, { q, filters }).map((r) => r.doc.id);

test("folding of case, diacritics, u/v and i/j", () => {
  assert.deepEqual(ids("uenus"), [1]);
  assert.deepEqual(ids("IUUENIS"), [2]);
  assert.deepEqual(ids("juvenis"), [2]);
});

test("query syntax", () => {
  assert.deepEqual(ids(""), [1, 2]);
  assert.deepEqual(ids("venus iam"), [1]);
  assert.deepEqual(ids("venus amat"), []);
  assert.deepEqual(ids("venus OR amat"), [1, 2]);
  assert.deepEqual(ids('"venus iam"'), [1]);
  assert.deepEqual(ids('"iam venus"'), []);
  assert.deepEqual(ids("-venus"), [2]);
  assert.deepEqual(ids("poss*"), [1]);
  assert.deepEqual(ids("poss"), []);
  assert.deepEqual(ids("lemma:possum"), [1]);
  assert.deepEqual(ids("lemma:possum1"), [1]);
  assert.deepEqual(ids("lemma:amo"), [2]);
  assert.deepEqual(ids("author:ovid"), [1]);
});

test("hits point at tokens", () => {
  const [result] = s.search(docs, { q: '"venus iam"', filters: [] });
  assert.deepEqual([...result.hits], [0, 2]);
});

test("facets are ANDed and counted", () => {
  assert.deepEqual(ids("", [["tags", "male"], ["tags", "acte"]]), [2]);
  assert.deepEqual(ids("", [["author", "Ovide"]]), [1]);
  assert.deepEqual(ids("", [["anas", "Venus"]]), [1]);
  assert.deepEqual(ids("", [["adamsPage", "10"]]), [1, 2]);
  const all = s.search(docs, { q: "", filters: [] });
  assert.deepEqual(s.facetCounts(all, "tags", 10), [["male", 2], ["acte", 1]]);
});

test("URL state round trip", () => {
  const state = { q: 'lemma:amo "a b"', page: 3, filters: [["tags", "male"], ["tags", "acte"], ["author", "Pline l'Ancien"]] };
  assert.deepEqual(s.decodeState("?" + s.encodeState(state)), state);
  assert.deepEqual(s.decodeState("?page=zero&unknown=1"), { q: "", page: 1, filters: [] });
});

test("automatic annotation facets", () => {
  const annotated = [record(1, { x: { act: ["oral"] } }), record(2)].map((d) => d);
  assert.deepEqual(s.search(annotated, { q: "", filters: [["act", "oral"]] }).map((r) => r.doc.id), [1]);
});

test("several choices: alternatives for single-valued facets, conditions otherwise", () => {
  const authors = [["author", "Ovide"], ["author", "Martial"]];
  assert.deepEqual(ids("", authors), [1, 2]);
  assert.deepEqual(ids("", [...authors, ["tags", "acte"]]), [2]);
  const state = { q: "", filters: [["author", "Ovide"]] };
  const base = s.countingBase(docs, state, "author", s.search(docs, state));
  assert.deepEqual(s.facetCounts(base, "author", 10), [["Martial", 1], ["Ovide", 1]]);
});
