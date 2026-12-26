import json
import re
import sys
from pathlib import Path
from urllib.parse import parse_qs, urlsplit

import pytest

sys.path.insert(0, str(Path(__file__).resolve().parents[1]))
import build  # noqa: E402

FIXTURE = """<div type="fragment" ana="#male #acte">
  <bibl ref="#adams"><author>J. N. Adams</author>, <title>LSV</title>, <biblScope unit="page">{page}</biblScope></bibl>
  <bibl type="source">
    <author>{author}<idno type="VIAF">https://viaf.org/viaf/1/</idno><idno type="LC">nan</idno></author>
    <title>nan</title><biblScope unit="ref">1.2</biblScope><idno type="CTS_URN">urn:x</idno>
  </bibl>
  <bibl ref="#TLL"><title>TLL</title>, <biblscope>VII.1</biblscope></bibl>
  <quote>
    <w lemma="condo" pos="VER" msd="Mood=Par" ana="#male">conditusque</w>
    <w lemma="que" pos="CON" msd="MORPH=empty">{{conditusque}}</w>
    <w lemma="[" pos="PUNC">[</w><w lemma="]" pos="PUNC">]</w>
    <w lemma="&lt;b&gt;" pos="NOMcom">&lt;script&gt;</w>
    <w lemma="." pos="PUNC">.</w>
  </quote>
  <note><quote>nested note</quote></note>
</div>"""


def author(fr=None, en=None):
    return "".join(f'<persName xml:lang="{lang}">{name}</persName>'
                   for lang, name in (("fr", fr), ("eng", en)) if name)


@pytest.fixture(scope="module")
def site(tmp_path_factory):
    data = tmp_path_factory.mktemp("data")
    for i, names in enumerate([author("Sénèque", "Seneca"), author(en="Seneca"), author()]):
        (data / f"{i}.xml").write_text(FIXTURE.format(author=names, page=30 - i), encoding="utf-8")
    out = tmp_path_factory.mktemp("out") / "site"
    excerpts = build.build(data, out, data / "none.jsonl")
    return out, {e["id"]: e for e in excerpts}


def test_extraction(site):
    e = site[1][0]
    assert e["title"] == "Untitled"
    assert e["authority"] == [("VIAF", "https://viaf.org/viaf/1/")]
    assert e["adamsPage"] == 30
    assert e["tags"] == ["male", "acte"]
    assert e["bibliography"] == ["adams", "TLL"]
    assert e["bibls"][1]["scope"] == "VII.1"
    assert e["notes"] == ["nested note"]
    assert build.facet_values(e, "lemmas") == {"condo", "<b>"}
    assert build.facet_values(e, "anas") == {"condo"}


def test_authors(site):
    assert [site[1][i]["author"] for i in range(3)] == ["Sénèque", "Sénèque", "Anonyme"]


def test_hidden_enclitic_and_empty_brackets(site):
    words = build.display_tokens(site[1][0]["tokens"])
    assert "".join(w["space"] + w["form"] for w in words) == "conditusque <script>."
    record = json.loads((site[0] / "search-index-1.json").read_text())[0]
    assert len(record["w"].split(" ")) == len(record["l"].split(" ")) == len(record["f"])


def test_search_index_chunks(tmp_path):
    build.write_search_index(tmp_path, list(range(5)), chunk=2)
    manifest = json.loads((tmp_path / "search-index.json").read_text())
    assert manifest["total"] == 5
    build.write_search_index(tmp_path, list(range(5)), chunk=2)
    assert json.loads((tmp_path / "search-index.json").read_text())["version"] == manifest["version"]
    build.write_search_index(tmp_path, [9, 1, 2, 3, 4], chunk=2)
    assert json.loads((tmp_path / "search-index.json").read_text())["version"] != manifest["version"]
    build.write_search_index(tmp_path, list(range(5)), chunk=2)
    assert [n for name in manifest["chunks"] for n in json.loads((tmp_path / name).read_text())] == list(range(5))


def test_xml_text_is_escaped(site):
    page = (site[0] / "excerpts" / "0.html").read_text()
    assert "&lt;script&gt;" in page and "<script>" not in page


def broken_links(out):
    broken = []
    for page in out.rglob("*.html"):
        for link in re.findall(r'(?:href|src|action)="([^"]*)"', page.read_text()):
            url = urlsplit(link.replace("&amp;", "&"))
            if url.scheme or not url.path:
                continue
            if not (page.parent / url.path).is_file():
                broken.append((page.name, link))
            elif url.path.endswith("search.html") and url.query:
                assert parse_qs(url.query), link
    return broken


def test_no_broken_links(site):
    assert broken_links(site[0]) == []


def annotation(acts=("vaginal",), participants=(), **other):
    keys = ("kind", "sex", "age", "role", "status")
    return {"id": 0, "participants": [dict(zip(keys, p)) for p in participants], "acts": list(acts),
            "setting": "unknown", "tone": "invective", "consent": "not_applicable",
            "confidence": "low", "evidence": "conditusque", "model": "m", "date": "d", **other}


MAN = ("person", "male", "unknown", "agent", "unknown")
WOMAN = ("person", "female", "adultus", "recipient", "sex_worker")


def test_pairing():
    pair = lambda *p, **k: build.pairing(annotation(participants=p, **k))
    assert pair(MAN, WOMAN) == "male–female"
    assert pair(("person", "male", "unknown", "both", "unknown")) == "solitary"
    assert pair(MAN) == ""
    assert pair(MAN, ("animal", "female", "unknown", "recipient", "unknown")) == "human–animal"
    assert pair(MAN, ("person", "unknown", "unknown", "recipient", "unknown")) == ""
    assert pair(MAN, WOMAN, acts=["no_act"]) == ""


def test_auto_facets():
    facets = build.auto_facets(annotation(participants=[MAN, WOMAN]))
    assert facets["participant"] == ["female person", "male person"]
    assert facets["role"] == ["female recipient", "male agent"]
    assert facets["status"] == ["sex worker"]
    assert facets["age"] == ["adultus"]
    assert "setting" not in facets and "consent" not in facets


def test_adams_and_annotations_in_site(site, tmp_path):
    data = tmp_path / "data"
    data.mkdir()
    for i, page in enumerate((9, 9, 500)):
        (data / f"{i}.xml").write_text(FIXTURE.format(author=author("Ovide"), page=page), encoding="utf-8")
    notes = tmp_path / "machine.jsonl"
    notes.write_text(json.dumps(annotation(participants=[MAN, WOMAN])) + "\n", encoding="utf-8")
    out = tmp_path / "site"
    build.build(data, out, notes)
    index = (out / "adams" / "index.html").read_text()
    assert "p. 9</a>" in index and "Other pages" in index
    assert (out / "adams" / "9.html").read_text().count('class="card"') == 2
    assert "Automatic annotations" in (out / "excerpts" / "0.html").read_text()
    assert "Automatic annotations" not in (out / "excerpts" / "1.html").read_text()
    assert (out / "indexes" / "pairing.html").is_file()
    assert broken_links(out) == []


def test_merge_validation():
    sys.path.insert(0, str(Path(__file__).resolve().parents[2] / "annotations"))
    import tools
    excerpt = {"tokens": [{"form": "Mentula"}, {"form": "moechatur"}]}
    good = {k: v for k, v in annotation(participants=[MAN], evidence="mentula").items() if k not in ("model", "date")}
    assert tools.problems(good, excerpt) == []
    assert tools.problems(dict(good, evidence="cunnus"), excerpt)
    assert tools.problems(dict(good, acts=["no_act", "oral"]), excerpt)
    assert tools.problems(dict(good, tone="angry"), excerpt)


@pytest.mark.parametrize("other", ["fr"])
def test_translations_are_complete(other):
    en, translated = build.load_translations("en"), build.load_translations(other)
    for section in ("ui", "facets"):
        assert set(en[section]) == set(translated[section])
    corpus = build.load_corpus(build.ROOT_DIR / "data")
    annotations = build.load_annotations(build.ANNOTATIONS)
    used = {"tags": {t for e in corpus for t in e["tags"]},
            "bibliography": {b for e in corpus for b in e["bibliography"]}}
    for annotation in annotations.values():
        for facet, values in build.auto_facets(annotation).items():
            used.setdefault(facet, set()).update(values)
    for language in (en, translated):
        missing = {f: sorted(v - set(language["values"].get(f, {}))) for f, v in used.items()}
        assert {f: v for f, v in missing.items() if v} == {}


def test_french_pages(site):
    out = site[0]
    page = (out / "fr" / "excerpts" / "0.html").read_text()
    assert 'lang="fr"' in page and "Étiquettes" in page and "Masculin" in page
    assert 'href="../../excerpts/0.html"' in page
    assert 'href="../fr/excerpts/0.html"' in (out / "excerpts" / "0.html").read_text()


@pytest.mark.parametrize("written, slug", [
    ("TLL VII.1.1670.67ff.", "VII-1-1670-67"), ("VII2.1333.67ff.", "VII-2-1333-67"),
    ("III.l444.43ff", "III-1444-43"), ("Vl.121.40ff.", "VI-121-40"),
    ("TLL IX.2.159. 70ff.", "IX-2-159-70"), ("VIII.283.11ff", "VIII-283-11"),
])
def test_tll_reference_spellings(written, slug):
    assert build.parse_tll(written)["slug"] == slug


def test_every_tll_citation_is_listed():
    corpus = build.load_corpus(build.ROOT_DIR / "data")
    cited = {e["id"] for e in corpus if "TLL" in e["bibliography"]}
    references = build.tll_references(corpus)
    assert {e["id"] for r in references for e in r["excerpts"]} == cited
