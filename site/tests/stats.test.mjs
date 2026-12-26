import { test } from "node:test";
import assert from "node:assert/strict";
import { createRequire } from "node:module";

const stats = createRequire(import.meta.url)("../static/stats.js");
const doc = (lemmas, century, act) => ({ facets: { lemmas, century: century ? [century] : [], act } });
const selected = [doc(["futuo", "et"], "-1", ["vaginal"]), doc(["futuo", "et"], "1", ["vaginal", "oral"]),
  doc(["futuo", "et"], "1", [])];
const all = selected.concat(Array.from({ length: 7 }, () => doc(["et"], "2", ["oral"])));

test("co-occurring lemmas are those over-represented in the selection", () => {
  assert.deepEqual(stats.cooccurring(selected, all, [], 5).map((r) => r.value), ["futuo"]);
  assert.deepEqual(stats.cooccurring(selected, all, ["futuo"], 5), []);
  assert.deepEqual(stats.cooccurring(all, all, [], 5).map((r) => [r.value, r.count]), [["et", 10], ["futuo", 3]]);
});

test("timeline keeps gaps and skips year zero", () => {
  assert.deepEqual(stats.timeline(selected, all).map((r) => [r.value, r.count, r.of]),
    [["-1", 1, 1], ["1", 2, 2], ["2", 0, 7]]);
});

test("cross-table counts excerpts having both values", () => {
  const table = stats.crosstab(selected, "century", "act", 8);
  assert.deepEqual(table.columns, ["vaginal", "oral"]);
  assert.deepEqual(table.rows.map((r) => [r.value, r.total, r.cells]), [["1", 2, [1, 1]], ["-1", 1, [1, 0]]]);
});
