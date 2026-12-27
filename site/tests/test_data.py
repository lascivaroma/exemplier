"""Checks on the data of the repository itself, not on fixtures."""
import json
import re
import sys
from pathlib import Path

import pytest

ROOT = Path(__file__).resolve().parents[2]
sys.path.insert(0, str(ROOT / "site"))
sys.path.insert(0, str(ROOT / "annotations"))
import build  # noqa: E402
import tools  # noqa: E402

FIRST_MONTERO_ONLY = 2517  # excerpts from here on are not part of the thesis


@pytest.fixture(scope="module")
def excerpts():
    return {e["id"]: e for e in build.load_corpus(ROOT / "data")}


@pytest.fixture(scope="module")
def montero():
    return json.loads((ROOT / "montero" / "index.json").read_text(encoding="utf-8"))


def test_every_excerpt_has_a_passage_and_a_source(excerpts):
    assert len(excerpts) == len(list((ROOT / "data").glob("*.xml")))
    assert not [i for i, e in excerpts.items() if not e["tokens"] or not e["urn"].startswith("urn:cts:")]


def test_every_author_has_a_century(excerpts):
    # the corpus behind the classifiers' finds does not date every author
    assert {e["author"] for e in excerpts.values() if e["century"] is None and not e["detector"]} <= {"Anonyme"}


def test_annotations_are_complete_and_valid(excerpts):
    lines = (ROOT / "annotations" / "machine.jsonl").read_text(encoding="utf-8").splitlines()
    records = [json.loads(line) for line in lines]
    # what the classifiers found has its own index instead: see below
    assert sorted(r["id"] for r in records) == sorted(i for i, e in excerpts.items() if not e["detector"])
    bad = {}
    for record in records:
        found = tools.problems({k: v for k, v in record.items() if k not in ("model", "date", "review")},
                               excerpts[record["id"]])
        if found:
            bad[record["id"]] = found
    assert not bad


def test_corrections_are_valid(excerpts):
    assert {k: set(v) for k, v in build.CHOICES.items() if k != "act"} == {**tools.PARTICIPANT, **{k: v for k, v in tools.SINGLE.items() if k != "confidence"}}
    assert set(build.CHOICES["act"]) == tools.ACTS
    annotations = build.load_annotations(ROOT / "annotations" / "machine.jsonl")
    corrected = build.apply_corrections(annotations, ROOT / "annotations" / "corrections")
    for number in corrected:
        record = {k: v for k, v in annotations[number].items() if k not in ("model", "date", "review")}
        assert not tools.problems(record, excerpts[number]), number


def test_montero_index_matches_the_bibliographies(excerpts, montero):
    indexed = {int(i) for i in montero["excerpts"]}
    cited = {i for i, e in excerpts.items() if "montero" in e["bibliography"]}
    assert indexed == cited
    assert not [i for i, e in excerpts.items()
                if i >= FIRST_MONTERO_ONLY and not {"montero", "voisenet", "adams1983", "richlin", "ErnoutVenus", "levinrichardson", "clerice", "detector"} & set(e["bibliography"])]
    for entries in montero["excerpts"].values():
        for entry in entries:
            assert isinstance(entry["words"], list) and 0 <= entry["section"] < len(montero["headings"])


@pytest.mark.parametrize("book", ["richlin", "adams1983"])
def test_later_book_indexes_match_the_bibliographies(excerpts, book):
    index = json.loads((ROOT / book / "index.json").read_text(encoding="utf-8"))
    assert {int(i) for i in index["excerpts"]} == {i for i, e in excerpts.items() if book in e["bibliography"]}


def test_detector_index_matches_the_bibliographies(excerpts):
    index = json.loads((ROOT / "detector" / "index.json").read_text(encoding="utf-8"))["excerpts"]
    assert {int(i) for i in index} == {i for i, e in excerpts.items() if "detector" in e["bibliography"]}
    assert all(set(found.get("acts", [])) <= tools.ACTS for found in index.values())


def test_translations_have_a_text_and_a_source(excerpts):
    matched = json.loads((ROOT / "translations.json").read_text(encoding="utf-8"))
    assert {int(i) for i in matched} <= set(excerpts)
    assert not [i for i, e in excerpts.items() if e["translation"] and not (e["translation"]["text"] and e["translation"]["source"])]


def test_adams_pages_belong_to_the_thesis(excerpts):
    assert not [i for i, e in excerpts.items() if i >= FIRST_MONTERO_ONLY and "adams" in e["bibliography"]]


def test_inscriptions_give_one_reading_per_letter(excerpts):
    """A capital inside a word meant that the reading on the stone and its correction had both been kept."""
    mixed = [(i, t["form"]) for i, e in excerpts.items() if ":pompei:" in e["urn"]
             for t in e["tokens"] if re.search(r"[a-z][A-Z]", t["form"])]
    assert not mixed
