#!/usr/bin/env python3
"""Build the static site of the Database of Latin Sexual Discourses.

    python site/build.py --out _site
"""
import argparse
import hashlib
import json
import re
import shutil
import unicodedata
from collections import Counter
from pathlib import Path
from urllib.parse import urlencode

from jinja2 import Environment, FileSystemLoader, StrictUndefined
from lxml import etree as ET
from markupsafe import Markup, escape

SITE_DIR = Path(__file__).resolve().parent
ROOT_DIR = SITE_DIR.parent
# "NOM" and "" are data glitches that the former app indexed too.
LEMMA_POS = {"NOMcom", "NOMpro", "ADJqua", "VER", "ADV", "NOM", ""}
ANONYMOUS = "Anonyme"
XML_LANG = "{http://www.w3.org/XML/1998/namespace}lang"

# Token flags, shared with static/search.js
LEMMA = 1
ANALYSED = 2

FACET_INDEXES = {
    "author": "Author",
    "century": "Century",
    "title": "Work",
    "lemmas": "Lemma",
    "anas": "Analyzed lemma",
    "tags": "Tags",
    "adamsPage": "Adams' page",
    "section": "Montero Cartelle's section",
    "term": "Montero Cartelle's term",
}
# Facets derived from annotations/machine.jsonl
AUTO_FACETS = {
    "participant": "Participant",
    "age": "Age",
    "act": "Act",
    "role": "Role",
    "pairing": "Pairing",
    "status": "Status",
    "setting": "Setting",
    "tone": "Tone",
    "consent": "Consent",
}
WORDS = {"sex_worker": "sex worker", "excitement": "excitement only", "no_act": "no act",
         "unspecified": "unspecified intercourse",
         "medical": "medical or technical", "cross_dressing": "cross-dressing", "both": "mutual or self"}
MONTERO = ROOT_DIR / "montero" / "index.json"
ANNOTATIONS = ROOT_DIR / "annotations" / "machine.jsonl"


def clean(text):
    """Collapse whitespace; the dataset writes missing values as "nan"."""
    text = " ".join((text or "").split())
    return "" if text == "nan" else text


def scope_of(bibl):
    node = bibl.find("biblScope")
    if node is None:
        node = bibl.find("biblscope")
    return clean(node.text) if node is not None else ""


def parse_tokens(quote):
    tokens = []
    for w in quote.iter("w"):
        form = clean(w.text)
        lemma = w.get("lemma", "")
        pos = w.get("pos", "")
        analysed = w.get("ana") is not None
        # "{conditusque}" repeats the previous word to carry the lemma of its
        # enclitic: keep the lemma, hide the repeated form.
        if tokens and form.startswith("{") and form.endswith("}") \
                and form[1:-1] == tokens[-1]["form"]:
            form = ""
        tokens.append({
            "form": form,
            "lemma": lemma,
            "pos": pos,
            "msd": "" if w.get("msd") == "MORPH=empty" else w.get("msd", ""),
            "analysed": analysed,
            "flags": (LEMMA if pos in LEMMA_POS else 0) | (ANALYSED if analysed else 0),
        })
    return tokens


def rich_text(node):
    """The text of a commentary paragraph as HTML, keeping only italics and small capitals."""
    out = [str(escape(node.text or ""))]
    for child in node:
        inner = rich_text(child)
        if child.tag == "i":
            inner = f"<i>{inner}</i>"
        elif child.tag == "hi":
            inner = f'<span class="small-caps">{inner}</span>'
        out.append(str(inner) + str(escape(child.tail or "")))
    return Markup("".join(out))


def parse_commentary(node):
    """A scholar's own words on the passage: <commentary ref lang> with a translation and paragraphs."""
    translation = node.find("translation")
    return {"ref": node.get("ref", "").lstrip("#"), "lang": node.get(XML_LANG),
            "translation": None if translation is None else rich_text(translation),
            "paragraphs": [rich_text(p) for p in node.findall("p")]}


def parse_translation(node):
    """A translation written into the excerpt's own file: <translation xml:lang source>. None if there is none."""
    if node is None:
        return None
    return {"lang": node.get(XML_LANG) or "en", "text": clean("".join(node.itertext())),
            "source": node.get("source", ""), "scope": "", "via": "", "licence": ""}


def parse_excerpt(path):
    root = ET.parse(str(path)).getroot()
    source = root.find("bibl[@type='source']")

    names = {}
    for name in source.iter("persName"):
        names[name.get(XML_LANG)] = clean(name.text)

    others = []
    for bibl in root.findall("bibl"):
        if bibl.get("type") == "source":
            continue
        others.append({
            "ref": bibl.get("ref", "").lstrip("#"),
            "author": clean(bibl.findtext("author")),
            "title": clean(bibl.findtext("title")),
            "scope": scope_of(bibl),
        })

    adams = [b["scope"] for b in others if b["ref"] == "adams"]

    return {
        "id": int(path.stem),
        "author_fr": names.get("fr", ""),
        "author_en": names.get("eng", ""),
        "authority": [
            (idno.get("type"), clean(idno.text))
            for idno in source.findall("author/idno")
            if clean(idno.text).startswith("http")
        ],
        "title": clean(source.findtext("title")) or "Untitled",
        "ref": scope_of(source),
        "urn": clean(source.findtext("idno[@type='CTS_URN']")),
        "adamsPage": int(adams[0]) if adams else None,
        "voisenetPages": [int(n) for b in others if b["ref"] == "voisenet" for n in b["scope"].split(", ") if n.isdigit()],
        "tags": root.get("ana", "").replace("#", "").split(),
        "bibls": others,
        "bibliography": [b["ref"] for b in others],
        "tokens": parse_tokens(root.find("quote")),
        "commentaries": [parse_commentary(c) for c in root.findall("commentary")],
        "notes": [n for n in (clean("".join(x.itertext())) for x in root.iter("note")) if n],
        "own_translation": parse_translation(root.find("translation")),
    }


def set_authors(excerpts):
    """French name, as in the former web app. Records that only have the English
    name are attached to the French one used elsewhere for that same name."""
    french = {e["author_en"]: e["author_fr"] for e in excerpts if e["author_en"] and e["author_fr"]}
    for e in excerpts:
        e["author"] = e["author_fr"] or french.get(e["author_en"]) or e["author_en"] or ANONYMOUS


def load_annotations(path):
    """Automatic annotations by excerpt id; none if the file does not exist."""
    path = Path(path)
    if not path.exists():
        return {}
    records = (json.loads(line) for line in path.read_text(encoding="utf-8").splitlines() if line)
    return {r["id"]: r for r in records}


# The values a reader can choose when correcting an annotation (the same as annotations/tools.py)
CHOICES = {
    "kind": ["person", "animal", "deity", "unknown"],
    "sex": ["male", "female", "unknown"],
    "age": ["puer", "iuvenis", "adultus", "senex", "unknown"],
    "role": ["agent", "recipient", "both", "unclear", "none"],
    "status": ["free", "slave", "sex_worker", "spouse", "unknown"],
    "act": ["oral", "vaginal", "anal", "manual", "excitement", "unspecified", "other", "no_act", "castration",
            "cross_dressing"],
    "setting": ["marriage", "adultery", "prostitution", "medicine", "religion", "other", "unknown"],
    "tone": ["invective", "humour", "erotic", "medical", "technical", "moralising", "narrative"],
    "consent": ["mutual", "coerced", "violent", "undeterminable", "not_applicable"],
}
EDITABLE = ("participants", "acts", "setting", "tone", "consent")


def apply_corrections(annotations, directory):
    """Fields corrected by readers, one file per excerpt, laid over the automatic annotations."""
    corrected = set()
    for path in sorted(Path(directory).glob("*.json")):
        record = json.loads(path.read_text(encoding="utf-8"))
        number = int(path.stem)
        if number in annotations:
            annotations[number] = {**annotations[number], **{k: record[k] for k in EDITABLE if k in record},
                                   "review": "human"}
        corrected.add(number)
    return corrected


def vocabulary(translations, excerpts):
    """Tags and annotation values with their names, for the correction form."""
    def name(facet, value):
        shown = WORDS.get(value, value)
        return translations["values"].get(facet, {}).get(shown) or translations["choices"].get(value) or shown.replace("_", " ")

    tags = sorted({t for e in excerpts for t in e["tags"]})
    out = {"tags": {t: label(translations, "tags", t) for t in tags}}
    for field, values in CHOICES.items():
        out[field] = {v: translations["choices"].get(v) if v in ("unknown", "other") or field in ("kind", "sex", "role")
                      else name(field, v) for v in values}
    return out


def participant_label(participant):
    kind, sex = participant["kind"], participant["sex"]
    if kind == "unknown":
        return "" if sex == "unknown" else sex
    return f"{kind}, sex unknown" if sex == "unknown" else f"{sex} {kind}"


def pairing(annotation):
    """Who is involved with whom, or "" when the annotation does not settle it."""
    if annotation["acts"] == ["no_act"]:
        return ""
    involved = [p for p in annotation["participants"] if p["role"] != "none"]
    kinds = {p["kind"] for p in involved}
    if "animal" in kinds:
        if kinds & {"person", "deity"}:
            return "human–animal"
        return "animal–animal" if len(involved) > 1 else ""
    if len(involved) == 1:
        return "solitary" if involved[0]["role"] == "both" else ""
    pairs = {
        tuple(sorted((a["sex"], b["sex"]), reverse=True))
        for i, a in enumerate(involved) for j, b in enumerate(involved)
        if i != j and a["role"] in ("agent", "both") and b["role"] in ("recipient", "both")
    }
    if len(pairs) != 1:
        return ""
    pair = pairs.pop()
    return "" if "unknown" in pair else "–".join(pair)


def auto_facets(annotation):
    """Facet values of one annotation; "unknown" is never a value."""
    def values(items):
        return sorted({WORDS.get(v, v) for v in items if v and v not in ("unknown", "unclear", "none", "not_applicable")})

    participants = annotation["participants"]
    facets = {
        "participant": values(participant_label(p) for p in participants),
        "age": values(p["age"] for p in participants),
        "act": values(annotation["acts"]),
        "role": values(
            f"{p['sex']} {WORDS.get(p['role'], p['role'])}" for p in participants
            if p["sex"] != "unknown" and p["role"] in ("agent", "recipient", "both")),
        "pairing": values([pairing(annotation)]),
        "status": values(p["status"] for p in participants),
        "setting": values([annotation["setting"]]),
        "tone": values([annotation["tone"]]),
        "consent": values([annotation["consent"]]),
    }
    return {k: v for k, v in facets.items() if v}


ROMAN = {"I": 1, "II": 2, "III": 3, "IV": 4, "V": 5, "VI": 6, "VII": 7, "VIII": 8, "IX": 9, "X": 10}


def parse_tll(scope):
    """"TLL VII2.1333.67ff." -> volume VII.2, column 1333, line 67; None if unreadable.
    The data mixes spellings, including a letter l typed for 1 or I."""
    text = re.sub(r"^TLL|\s|f+\.?$", "", scope)
    text = re.sub(r"(?<=V)l(?=\.)", "I", text)
    text = re.sub(r"(?<=\.)l(?=\d)", "1", text)
    text = re.sub(r"^([IVX]+)(?=\d)", r"\1.", text)
    match = re.fullmatch(r"([IVX]+)\.(?:(\d)\.)?(\d+)\.(\d+)\.?", text)
    if not match or match.group(1) not in ROMAN:
        return None
    volume, part, column, line = match.groups()
    name = f"{volume}.{part}" if part else volume
    return {
        "volume": name, "column": int(column), "line": int(line),
        "slug": f"{name.replace('.', '-')}-{column}-{line}",
        "order": (ROMAN[volume], int(part or 0), int(column), int(line)),
    }


def tll_references(excerpts):
    """Every TLL reference cited, in the order of the dictionary, with its excerpts."""
    found = {}
    for e in excerpts:
        for bibl in e["bibls"]:
            reference = parse_tll(bibl["scope"]) if bibl["ref"] == "TLL" else None
            if reference:
                entry = found.setdefault(reference["slug"], dict(reference, excerpts=[]))
                if e not in entry["excerpts"]:
                    entry["excerpts"].append(e)
    for entry in found.values():
        lemmas = Counter(
            re.sub(r"\d+$", "", t["lemma"])
            for e in entry["excerpts"] for t in e["tokens"] if t["analysed"] and t["lemma"])
        # The words most often analysed under this reference stand for its headword.
        common = lemmas.most_common()
        entry["headwords"] = [w for w, n in common if n * 4 >= common[0][1]]
    return sorted(found.values(), key=lambda entry: entry["order"])


def adams_outline(excerpts, lang="en"):
    """Chapters and sections of adams.json, each with the pages that have excerpts."""
    outline = json.loads((SITE_DIR / "adams.json").read_text(encoding="utf-8"))
    if lang != "en":
        outline["note"] = outline[f"note_{lang}"]
        for chapter in outline["chapters"]:
            for part in [chapter, *chapter["sections"]]:
                part["title"] = part[f"title_{lang}"]
    pages = {}
    for e in excerpts:
        if e["adamsPage"] is not None:
            pages.setdefault(e["adamsPage"], []).append(e)
    summaries = {
        number: {"number": number, "count": len(items),
                 "tags": [t for t, _ in Counter(t for e in items for t in e["tags"]).most_common(3)]}
        for number, items in sorted(pages.items())
    }
    left = dict(summaries)

    def take(part):
        return [left.pop(n) for n in list(left) if part["from"] <= n <= part["to"]]

    chapters = []
    for chapter in outline["chapters"]:
        sections = [dict(s, pages=take(s)) for s in chapter["sections"]]
        rest = take(chapter)
        if rest:
            sections.append({"title": "", "pages": rest})
        sections = [s for s in sections if s["pages"]]
        if sections:
            chapters.append(dict(chapter, sections=sections))
    if left:
        chapters.append({"title": {"en": "Other pages", "fr": "Autres pages"}[lang], "sections": [{"title": "", "pages": list(left.values())}]})
    return outline["note"], chapters, pages


def voisenet_outline(excerpts):
    """The plan of voisenet.json, each section with the typed pages that have excerpts.
    An excerpt cited on several pages is listed on each of them."""
    outline = json.loads((SITE_DIR / "voisenet.json").read_text(encoding="utf-8"))
    pages = {}
    for e in excerpts:
        for number in e["voisenetPages"]:
            pages.setdefault(number, []).append(e)
    left = {
        number: {"number": number, "count": len(items),
                 "acts": [a for a, _ in Counter(a for e in items for a in e["auto"].get("act", [])).most_common(3)]}
        for number, items in sorted(pages.items())
    }
    chapters = []
    for chapter in outline["chapters"]:
        sections = [dict(s, pages=[left.pop(n) for n in list(left) if s["from"] <= n <= s["to"]])
                    for s in chapter["sections"]]
        rest = [left.pop(n) for n in list(left) if chapter["from"] <= n <= chapter["to"]]
        if rest:
            sections.insert(0, {"title": "", "pages": rest})
        sections = [s for s in sections if s["pages"]]
        if sections:
            chapters.append(dict(chapter, sections=sections))
    if left:
        chapters.append({"title": "…", "sections": [{"title": "", "pages": list(left.values())}]})
    return chapters, pages


def set_centuries(excerpts):
    """Century of each author (negative: BC), from centuries.json; None if unknown."""
    centuries = json.loads((SITE_DIR / "centuries.json").read_text(encoding="utf-8"))
    for e in excerpts:
        e["century"] = centuries.get(e["author"])


CHUNK = 400  # excerpts per file of the search index


def write_search_index(out, records, chunk=CHUNK):
    """search-index.json lists the files that hold the records, in order, so the
    page can show results before all of them have arrived. Returns the total size."""
    names, size = [], 0
    version = hashlib.sha256()  # changes with the data: browsers keep a copy until it does
    for start in range(0, len(records), chunk):
        names.append(f"search-index-{len(names) + 1}.json")
        path = out / names[-1]
        content = json.dumps(records[start:start + chunk], ensure_ascii=False, separators=(",", ":"))
        version.update(content.encode("utf-8"))
        path.write_text(content, encoding="utf-8")
        size += path.stat().st_size
    (out / "search-index.json").write_text(json.dumps({"total": len(records), "chunks": names, "version": version.hexdigest()[:16]}), encoding="utf-8")
    return size


def morphology(excerpts):
    """Part of speech and grammar of every token, for words in search results."""
    tags, words = {}, {}
    for e in excerpts:
        words[e["id"]] = [tags.setdefault(f"{t['pos']} {t['msd']}", len(tags)) for t in e["tokens"]]
    return {"tags": list(tags), "words": words}


def slugify(text):
    ascii_text = unicodedata.normalize("NFD", text).encode("ascii", "ignore").decode().lower()
    return re.sub(r"[^a-z0-9]+", "-", ascii_text).strip("-")


def montero_taxonomy():
    """Montero Cartelle's headings, each with the slugs of the headings above it."""
    taxonomy = json.loads((SITE_DIR / "montero.json").read_text(encoding="utf-8"))
    sections = [taxonomy["chapter_one"], *taxonomy["sections"]]
    path = []
    for section in sections:
        while path and path[-1]["level"] >= section["level"]:
            path.pop()
        section["parents"] = [s["slug"] for s in path]
        path.append(section)
    return sections


def set_montero(excerpts):
    """Where Montero Cartelle cites each excerpt, from montero/index.json."""
    index = json.loads(MONTERO.read_text(encoding="utf-8")) if MONTERO.exists() else {"excerpts": {}}
    sections = montero_taxonomy()[1:]  # the index counts from the second heading
    for e in excerpts:
        e["montero"] = []
        for entry in index["excerpts"].get(str(e["id"]), []):
            section = sections[entry["section"] or 0]
            e["montero"].append({"page": entry["page"], "section": section["slug"],
                                 "lineage": [*section["parents"], section["slug"]], "words": entry["words"]})
        e["source"] = [name for name, cited in
                       (("adams", e["adamsPage"] is not None), ("montero", bool(e["montero"])),
                        ("voisenet", "voisenet" in e["bibliography"]),
                        ("adams1983", "adams1983" in e["bibliography"]), ("richlin", "richlin" in e["bibliography"]),
                        ("ernout", "ErnoutVenus" in e["bibliography"]),
                        ("levinrichardson", "levinrichardson" in e["bibliography"]),
                        ("clerice", "clerice" in e["bibliography"]),
                        ("detector", "detector" in e["bibliography"])) if cited]
        e["section"] = list(dict.fromkeys(s for m in e["montero"] for s in m["lineage"]))
        e["term"] = sorted({w for m in e["montero"] for w in m["words"]})
        e["monteroPages"] = sorted({m["page"] for m in e["montero"]})


def montero_pages(excerpts, lang):
    """The taxonomy with its excerpts and words, and the words with their excerpts."""
    sections = montero_taxonomy()
    for section in sections:
        section["title"] = section[lang]
        direct = [e for e in excerpts if any(m["section"] == section["slug"] for m in e["montero"])]
        section["direct"] = sorted(direct, key=lambda e: (min(
            m["page"] for m in e["montero"] if m["section"] == section["slug"]), e["id"]))
        section["count"] = sum(section["slug"] in e["section"] for e in excerpts)
        section["words"] = sorted({w for e in direct for m in e["montero"]
                                   if m["section"] == section["slug"] for w in m["words"]}, key=fold)
    words = {}
    for e in excerpts:
        for word in e["term"]:
            words.setdefault(word, []).append(e)
    return sections, {w: words[w] for w in sorted(words, key=fold)}


# The studies, by date of publication: reference, year, and the page that follows the book's own order, if any
WORKS = [("ErnoutVenus", 1956, None), ("voisenet", 1978, "voisenet/index.html"), ("adams", 1982, "adams/index.html"), ("adams1983", 1983, None),
         ("montero", 1991, "montero/index.html"), ("richlin", 1992, None),
         ("levinrichardson", 2011, None), ("clerice", 2022, None)]
SHORT_NAMES = {"voisenet": "Voisenet", "adams": "Adams 1982", "adams1983": "Adams 1983", "montero": "Montero Cartelle",
               "richlin": "Richlin", "ErnoutVenus": "Ernout", "levinrichardson": "Levin-Richardson", "clerice": "Clérice"}
# Where each study can be found online, when it can
LINKS = {
    "adams": "https://www.press.jhu.edu/books/title/2690/latin-sexual-vocabulary",
    "adams1983": "https://journals.ub.uni-koeln.de/index.php/rhm/article/view/10296",
    "montero": "https://zenon.dainst.org/Record/000160684",
    "richlin": "https://doi.org/10.1093/oso/9780195068733.001.0001",
    "clerice": "https://www.theses.fr/2022LYSE3007",
    "levinrichardson": "https://classics.washington.edu/research/publications/facilis-hic-futuitgraffiti-and-masculinity-pompeiis-purpose-built-brothel",
}


def scholarship(excerpts):
    """Each study with the number of passages it cites, and the passages any two have in common."""
    cited = {ref: {e["id"] for e in excerpts if ref in e["bibliography"]} for ref, _, _ in WORKS}
    works = [{"ref": ref, "year": year, "view": view, "url": LINKS.get(ref), "count": len(cited[ref]),
              "only": len(cited[ref] - set().union(*(cited[o] for o, _, _ in WORKS if o != ref)))}
             for ref, year, view in WORKS if cited[ref]]
    return works, {a: {b: len(cited[a] & cited[b]) for b in cited} for a in cited}


def set_editions(excerpts):
    """The printed edition of each excerpt's text, from editions.json (written by tools/editions.py)."""
    path = ROOT_DIR / "editions.json"
    editions = json.loads(path.read_text(encoding="utf-8")) if path.exists() else {}
    for e in excerpts:
        e["edition"] = editions.get(str(e["id"]))


def set_translations(excerpts):
    """The translation of each excerpt that has one: the one in its own file, else the one matched automatically
    in translations.json. An empty <translation/> in the file says that the automatic one was wrong."""
    path = ROOT_DIR / "translations.json"
    translations = json.loads(path.read_text(encoding="utf-8")) if path.exists() else {}
    for e in excerpts:
        own = e["own_translation"]
        found = translations.get(str(e["id"])) if own is None else own
        e["translation"] = found if found and found["text"] else None


def set_detector(excerpts):
    """What the model annotators said of the passages found by the classifiers, from detector/index.json."""
    path = ROOT_DIR / "detector" / "index.json"
    index = json.loads(path.read_text(encoding="utf-8"))["excerpts"] if path.exists() else {}
    for e in excerpts:
        e["detector"] = index.get(str(e["id"]))


def load_corpus(data_dir):
    excerpts = [parse_excerpt(p) for p in Path(data_dir).glob("*.xml")]
    set_authors(excerpts)
    set_centuries(excerpts)
    set_montero(excerpts)
    set_editions(excerpts)
    set_translations(excerpts)
    set_detector(excerpts)
    # Adams' order first, then what only Montero Cartelle cites, by author.
    excerpts.sort(key=lambda e: (e["adamsPage"] is None, e["adamsPage"] or 0,
                                 fold(e["author"]) if e["adamsPage"] is None else "", e["id"]))
    return excerpts


def facet_values(excerpt, facet):
    if facet in AUTO_FACETS:
        return set(excerpt["auto"].get(facet, []))
    if facet in ("author", "title"):
        return {excerpt[facet]}
    if facet == "adamsPage":
        return {excerpt["adamsPage"]} - {None}
    if facet in ("section", "term", "source"):
        return set(excerpt[facet])
    if facet == "century":
        return {excerpt["century"]} - {None}
    if facet == "tags":
        return set(excerpt["tags"])
    flag = ANALYSED if facet == "anas" else LEMMA
    return {t["lemma"] for t in excerpt["tokens"]
            if t["lemma"] and t["flags"] & flag and t["pos"] != "PUNC"}


def display_tokens(tokens):
    """Tokens to print, each with the space that precedes it."""
    shown = [t for t in tokens if t["form"]]
    out = []
    skip = False
    for i, token in enumerate(shown):
        if skip:
            skip = False
            continue
        if token["form"] == "[" and i + 1 < len(shown) and shown[i + 1]["form"] == "]":
            skip = True
            continue
        glued = not out or out[-1]["form"] in ("(", "[") \
            or re.fullmatch(r"[.,;:?!)\]]+", token["form"])
        out.append(dict(token, space="" if glued else " "))
    return out


def search_record(e):
    return {
        "id": e["id"],
        "a": e["author"],
        "en": e["author_en"],
        "t": e["title"],
        "r": e["ref"],
        "p": e["adamsPage"],
        "c": e["century"],
        "src": e["source"],
        "s": e["section"],
        "tm": e["term"],
        "mp": e["monteroPages"],
        "g": e["tags"],
        "b": e["bibliography"],
        "x": e["auto"],
        # Parallel lists; a hidden form is an empty string between two spaces.
        "w": " ".join(t["form"] for t in e["tokens"]),
        "l": " ".join(t["lemma"] for t in e["tokens"]),
        "f": "".join(str(t["flags"]) for t in e["tokens"]),
    }


LANGUAGES = {"en": "", "fr": "fr/"}  # language -> folder; English is at the root
# Sidebar and index order. Within an "any" facet several choices are alternatives
# (an excerpt has one author); within the others they must all apply.
FACET_GROUPS = {
    "thesis": ["tags", "anas"],
    "adams": ["adamsPage"],
    "montero": ["section", "term"],
    "books": ["source", "bibliography"],
    "auto": list(AUTO_FACETS),
    "text": ["author", "century", "title", "lemmas"],
}
ANY_FACETS = ["source", "section", "author", "century", "title", "adamsPage", "pairing", "setting", "tone", "consent"]
CROSSABLE = [*AUTO_FACETS, "tags", "section", "source", "century", "author"]
SUPERSCRIPT = str.maketrans("0123456789", "⁰¹²³⁴⁵⁶⁷⁸⁹")


def fold(text):
    """Sort key ignoring case and accents."""
    return "".join(c for c in unicodedata.normalize("NFD", text) if not unicodedata.combining(c)).casefold()


def load_translations(lang):
    return json.loads((SITE_DIR / "i18n" / f"{lang}.json").read_text(encoding="utf-8"))


def label(translations, facet, value):
    """What a reader sees for a facet value; the value itself stays in URLs."""
    text = str(value)
    known = translations["values"].get(facet, {}).get(text)
    if known:
        return known
    if facet == "adamsPage":
        return f"p. {text}"
    if facet == "century":
        number = int(text)
        return translations["century"]["bc" if number < 0 else "ad"].format(
            n=abs(number), ordinal=translations["century"]["ordinals"].get(str(abs(number)), translations["century"]["ordinal"]))
    if facet in ("lemmas", "anas"):  # homograph numbers: possum1 -> possum¹
        return re.sub(r"(?<=\D)\d+$", lambda m: m.group().translate(SUPERSCRIPT), text)
    return text


def search_url(**params):
    return "search.html?" + urlencode(params)


def render_language(env, out, lang, excerpts):
    """All the pages in one language."""
    translations = load_translations(lang)
    sections, words = montero_pages(excerpts, lang)
    translations["values"] = dict(
        translations["values"], section={s["slug"]: s[lang] for s in sections})
    section_of = {s["slug"]: s for s in sections}
    prefix = LANGUAGES[lang]
    base = out / prefix
    for folder in ("excerpts", "indexes", "adams", "tll", "montero", "voisenet"):
        (base / folder).mkdir(parents=True, exist_ok=True)

    def t(key):
        return translations["ui"][key]

    env.globals.update(
        lang=lang, t=t,
        label=lambda facet, value: label(translations, facet, value),
        facet_label=lambda facet: translations["facets"][facet]["label"],
    )

    def render(template, target, **context):
        root = "../" * target.count("/")            # to the language's home
        assets = root + "../" * prefix.count("/")   # to the site's root
        others = [
            (other, load_translations(other)["ui"]["language_name"], assets + folder + target)
            for other, folder in LANGUAGES.items() if other != lang
        ]
        (base / target).write_text(
            env.get_template(template).render(root=root, assets=assets, others=others, **context),
            encoding="utf-8")

    (base / "grammar.js").write_text(
        "window.GRAMMAR = " + json.dumps(translations["grammar"], ensure_ascii=False) + ";\n", encoding="utf-8")

    (base / "vocabulary.js").write_text(
        "window.VOCABULARY = " + json.dumps(vocabulary(translations, excerpts), ensure_ascii=False) + ";\n", encoding="utf-8")

    render("index.html", "index.html", total=len(excerpts))
    works, shared = scholarship(excerpts)
    render("scholarship.html", "scholarship.html", works=works, shared=shared,
           dated=[w for w in works if w["year"]], short=SHORT_NAMES)
    # Excerpts not taken from Montero Cartelle's quotations are those of the thesis.
    # Each excerpt is counted once, with the first of these that brought it in: thesis, Montero Cartelle,
    # Voisenet, then the later books.
    books = {"detector", "montero", "voisenet", "adams1983", "richlin", "ErnoutVenus", "levinrichardson", "clerice"}
    later = [e for e in excerpts if "adams" not in e["bibliography"] and books & set(e["bibliography"])]
    montero = sum(1 for e in later if "montero" in e["bibliography"])
    voisenet = sum(1 for e in later if "montero" not in e["bibliography"] and "voisenet" in e["bibliography"])
    detected = sum(1 for e in later if "detector" in e["bibliography"])
    render(f"about_{lang}.html", "about.html", total=len(excerpts), thesis=len(excerpts) - len(later),
           montero=montero, voisenet=voisenet, detected=detected, recent=len(later) - montero - voisenet - detected)
    render("search.html", "search.html", config={
        "lang": lang,
        "assets": "../" * prefix.count("/"),
        "ui": translations["ui"],
        "facets": translations["facets"],
        "values": dict(translations["values"], century={
            str(e["century"]): label(translations, "century", e["century"]) for e in excerpts if e["century"]}),
        "groups": list(FACET_GROUPS.items()),  # a list: order matters
        "any": ANY_FACETS,
        "crossable": CROSSABLE,
    })

    render("montero_index.html", "montero/index.html", sections=sections,
           words=[(w, slugify(w), len(items)) for w, items in words.items()])
    for section in sections:
        render(
            "montero_section.html", f"montero/{section['slug']}.html", section=section,
            parents=[section_of[s] for s in section["parents"]],
            children=[s for s in sections if s["parents"][-1:] == [section["slug"]]],
            word_slugs=[(w, slugify(w)) for w in section["words"]],
            excerpts=[(e, display_tokens(e["tokens"])) for e in section["direct"]],
        )
    for word, items in words.items():
        render("montero_word.html", f"montero/word-{slugify(word)}.html", word=word,
               sections=[section_of[s] for s in dict.fromkeys(
                   m["section"] for e in items for m in e["montero"] if word in m["words"])],
               excerpts=[(e, display_tokens(e["tokens"])) for e in items])

    references = tll_references(excerpts)
    render("tll_index.html", "tll/index.html", references=references)
    for i, reference in enumerate(references):
        render(
            "tll_page.html", f"tll/{reference['slug']}.html", reference=reference,
            previous=references[i - 1] if i else None,
            following=references[i + 1] if i + 1 < len(references) else None,
            excerpts=[(e, display_tokens(e["tokens"])) for e in reference["excerpts"]],
        )

    for i, excerpt in enumerate(excerpts):
        render(
            "excerpt.html", f"excerpts/{excerpt['id']}.html",
            e=excerpt, words=display_tokens(excerpt["tokens"]), auto_facets=list(AUTO_FACETS),
            previous=excerpts[i - 1] if i else None,
            following=excerpts[i + 1] if i + 1 < len(excerpts) else None,
        )

    chapters, by_page = voisenet_outline(excerpts)
    render("voisenet_index.html", "voisenet/index.html", chapters=chapters)
    numbers = sorted(by_page)
    for i, number in enumerate(numbers):
        chapter, section = next(
            (c, s) for c in chapters for s in c["sections"]
            if any(p["number"] == number for p in s["pages"]))
        render(
            "voisenet_page.html", f"voisenet/{number}.html",
            number=number, chapter=chapter["title"], section=section["title"],
            previous=numbers[i - 1] if i else None,
            following=numbers[i + 1] if i + 1 < len(numbers) else None,
            excerpts=[(e, display_tokens(e["tokens"])) for e in by_page[number]],
        )

    note, chapters, by_page = adams_outline(excerpts, lang)
    render("adams_index.html", "adams/index.html", note=note, chapters=chapters)
    numbers = sorted(by_page)
    for i, number in enumerate(numbers):
        chapter, section = next(
            (c, s) for c in chapters for s in c["sections"]
            if any(p["number"] == number for p in s["pages"]))
        render(
            "adams_page.html", f"adams/{number}.html",
            number=number, chapter=chapter["title"], section=section["title"],
            previous=numbers[i - 1] if i else None,
            following=numbers[i + 1] if i + 1 < len(numbers) else None,
            excerpts=[(e, display_tokens(e["tokens"])) for e in by_page[number]],
        )

    indexed = [f for f in FACET_INDEXES] + [f for f in AUTO_FACETS if any(f in e["auto"] for e in excerpts)]
    render("indexes_list.html", "indexes/index.html",
           categories=[f for f in indexed if f not in AUTO_FACETS],
           automatic=[f for f in indexed if f in AUTO_FACETS])
    for facet in indexed:
        counts = Counter(v for e in excerpts for v in facet_values(e, facet))

        def order(value):
            return value if facet in ("adamsPage", "century") else fold(label(translations, facet, value))

        render(
            "facet_index.html", f"indexes/{facet}.html",
            facet=facet, values=[(v, label(translations, facet, v), counts[v]) for v in sorted(counts, key=order)],
        )


def build(data_dir, out_dir, annotations_file=ANNOTATIONS):
    out = Path(out_dir)
    excerpts = load_corpus(data_dir)
    annotations = load_annotations(annotations_file)
    corrected = apply_corrections(annotations, ROOT_DIR / "annotations" / "corrections")
    for e in excerpts:
        e["annotation"] = annotations.get(e["id"])
        e["corrected"] = e["id"] in corrected
        e["auto"] = auto_facets(e["annotation"]) if e["annotation"] else {}
        if e["detector"]:  # acts and tone, only where two annotators agreed
            found = e["detector"]
            values = {"act": sorted({WORDS.get(a, a) for a in found.get("acts", [])}), "tone": [WORDS.get(found["tone"], found["tone"])] if found.get("tone") else []}
            e["auto"] = {k: v for k, v in values.items() if v}

    env = Environment(
        loader=FileSystemLoader(SITE_DIR / "templates"),
        autoescape=True, undefined=StrictUndefined,
        trim_blocks=True, lstrip_blocks=True,
    )
    env.globals["search_url"] = search_url
    env.globals["parse_tll"] = parse_tll
    env.filters["slugify"] = slugify

    if out.exists():
        shutil.rmtree(out)
    shutil.copytree(SITE_DIR / "static", out / "static")
    shutil.copytree(data_dir, out / "xml", ignore=shutil.ignore_patterns(".*"))  # the sources, for corrections
    if (ROOT_DIR / "dictionary").is_dir():  # written by tools/dictionary.py
        shutil.copytree(ROOT_DIR / "dictionary", out / "dict")
    for lang in LANGUAGES:
        render_language(env, out, lang, excerpts)

    size = write_search_index(out, [search_record(e) for e in excerpts])
    (out / "morph.json").write_text(json.dumps(morphology(excerpts), separators=(",", ":")), encoding="utf-8")

    print(f"{len(excerpts)} excerpts, "
          f"search index {size / 1024:.0f} KiB -> {out}")
    return excerpts


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__.splitlines()[0])
    parser.add_argument("--data", default=ROOT_DIR / "data", help="directory of excerpt XML files")
    parser.add_argument("--out", default=ROOT_DIR / "_site", help="output directory (deleted first)")
    args = parser.parse_args()
    build(args.data, args.out)
