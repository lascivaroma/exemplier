"""Add the passages of the Patrologia Latina that the classifiers found and model annotators judged sexual.

python tools/detector.py DETECTOR_REPO PATROLOGIA_REPO      (needs seligator's Lemmatizer on the path)

Writes data/N.xml for each passage, detector/index.json (who found it, what the annotators said), and adds the
edition to editions.json and the author's century to site/centuries.json when the corpus metadata dates them.
"""
import gzip
import json
import re
import sys
from pathlib import Path

from lxml import etree

ROOT = Path(__file__).resolve().parents[1]
INDEX = ROOT / "detector" / "index.json"


def clean(text):
    return " ".join((text or "").split())


def positives(review):
    """(round, file, column, text, model) of every sentence judged sexual, once."""
    rounds = [("blind 1", review / "blind-patrologia"), ("blind 2", review / "blind-patrologia/round2"),
              ("loop 1", review / "loop/round1")]
    seen = set()
    # the two blind rounds did not record the column: take it from the mining of the whole corpus
    wanted = {(item["file"], clean(item["text"])) for _, folder in rounds
              for item in json.loads((folder / "key.json").read_text(encoding="utf-8")).values() if "column" not in item}
    columns = {}
    for shard in sorted((review.parent / "data/mined").glob("shard-*.jsonl.gz")):
        with gzip.open(shard, "rt", encoding="utf-8") as lines:
            for line in lines:
                file, column, text = json.loads(line)[:3]
                if (file, clean(text)) in wanted:
                    columns[file, clean(text)] = column
    for name, folder in rounds:
        key = json.loads((folder / "key.json").read_text(encoding="utf-8"))
        final = json.loads((folder / "verdicts.json").read_text(encoding="utf-8"))["final"]
        for number, item in key.items():
            letters = re.sub(r"[^a-z]", "", item["text"].lower().replace("v", "u").replace("j", "i"))
            if final.get(number) == "y" and letters not in seen:
                seen.add(letters)
                model = item.get("model") or ("LaBERTa" if item.get("laberta") else "LAMB")
                column = item.get("column") or columns.get((item["file"], clean(item["text"])))
                if column is None:
                    print("no column, left out:", item["file"], item["text"][:60], file=sys.stderr)
                    continue
                yield name, item["file"], column, clean(item["text"]), model


def known_authors():
    """French and English names the corpus already uses, by VIAF number."""
    names = {}
    for path in (ROOT / "data").glob("*.xml"):
        author = etree.parse(str(path)).find("bibl[@type='source']/author")
        if author is None:
            continue
        for idno in author.findall("idno[@type='VIAF']"):
            found = re.search(r"viaf/(\d+)", idno.text or "")
            person = {p.get("{http://www.w3.org/XML/1998/namespace}lang"): clean(p.text) for p in author.findall("persName")}
            if found and person.get("fr"):
                names[found[1]] = person
    return names


def author_of(folder, known):
    root = etree.parse(str(folder / "metadata.xml")).getroot()
    elements = list(root.iter(etree.Element))
    identifiers = [clean(e.text) for e in elements if etree.QName(e).localname == "identifier"]
    viaf = next((u for u in identifiers if "viaf.org" in u), "")
    number = viaf.rstrip("/").rsplit("/", 1)[-1]
    title = next(clean(e.text) for e in elements if etree.QName(e).localname == "title")
    dates = {}
    for e in elements:
        if etree.QName(e).localname == "date":
            found = re.match(r"(born|died):\s*(-?\d+)", clean(e.text))
            if found:
                dates.setdefault(found[1], int(found[2]))
    year = dates.get("died", dates.get("born"))
    century = None if not year else (year - 1) // 100 + 1 if year > 0 else -((-year - 1) // 100 + 1)
    person = known.get(number) or {"fr": title, "eng": title}
    return person, viaf, century


def work_of(path):
    tei = "{http://www.tei-c.org/ns/1.0}"
    header = etree.parse(str(path), etree.XMLParser(huge_tree=True)).getroot().find(f"{tei}teiHeader")
    title = clean(header.findtext(f".//{tei}titleStmt/{tei}title"))
    source = header.find(f".//{tei}sourceDesc/{tei}bibl")
    volume = source.findtext(f"{tei}biblScope[@unit='volume']")
    date = source.find(f"{tei}date")
    return title, clean(volume), date.get("when", "") if date is not None else ""


def main(detector, patrologia):
    sys.path.insert(0, str(detector / "src"))
    from seligator.lemmatize import Lemmatizer
    lemmatize = Lemmatizer(device="cpu")
    labels = {}
    for line in (detector / "review/loop/labels.jsonl").read_text(encoding="utf-8").splitlines():
        record = json.loads(line)
        labels[clean(record["text"])] = record
    editions = json.loads((ROOT / "editions.json").read_text(encoding="utf-8"))
    centuries_path = ROOT / "site" / "centuries.json"
    centuries = json.loads(centuries_path.read_text(encoding="utf-8"))
    index = json.loads(INDEX.read_text(encoding="utf-8"))["excerpts"] if INDEX.exists() else {}
    if index:
        raise SystemExit("detector/index.json is not empty: these passages are already added")
    known, works, authors = known_authors(), {}, {}
    number = max(int(p.stem) for p in (ROOT / "data").glob("*.xml"))
    for found, file, column, text, model in positives(detector / "review"):
        path = patrologia / "data" / file
        if file not in works:
            works[file] = work_of(path)
        if path.parent not in authors:
            authors[path.parent] = author_of(path.parent, known)
        title, volume, date = works[file]
        person, viaf, century = authors[path.parent]
        number += 1
        urn = f"urn:cts:patrologia:{path.parent.name}.{path.stem}:{column}"
        ref = f"PL {volume}, {column}"
        div = etree.Element("div", type="fragment", ana="")
        bibl = etree.SubElement(div, "bibl", ref="#detector")
        etree.SubElement(bibl, "title", {"{http://www.w3.org/XML/1998/namespace}lang": "eng"}).text = \
            "Found by a classifier, judged by language models"
        source = etree.SubElement(div, "bibl", type="source")
        node = etree.SubElement(source, "author")
        for lang in ("fr", "eng"):
            etree.SubElement(node, "persName", {"{http://www.w3.org/XML/1998/namespace}lang": lang}).text = \
                person.get(lang) or person["fr"]
        if viaf:
            etree.SubElement(node, "idno", type="VIAF").text = viaf
        etree.SubElement(source, "title", {"{http://www.w3.org/XML/1998/namespace}lang": "lat"}).text = title
        etree.SubElement(source, "biblScope", unit="ref").text = ref
        etree.SubElement(source, "idno", type="CTS_URN").text = urn
        quote = etree.SubElement(div, "quote", {"{http://www.w3.org/XML/1998/namespace}lang": "lat", "source": urn})
        for token in lemmatize(text):
            etree.SubElement(quote, "w", ref=column, lemma=token["lemma"], pos=token["pos"],
                             msd=token["morph"] if token["morph"] not in ("", "_") else "MORPH=empty").text = token["form"]
        etree.indent(div)
        (ROOT / "data" / f"{number}.xml").write_bytes(etree.tostring(div, encoding="utf-8") + b"\n")
        year = f", {date}" if date else ""
        editions[str(number)] = (f"Patrologiae cursus completus. Series Latina, ed. J.-P. Migne, vol. {volume}, Paris"
                                 f"{year}, col. {column} (digital text: Corpus Corporum, University of Zurich)")
        if century is not None:
            centuries.setdefault(person["fr"], century)
        record = labels.get(text, {})
        index[str(number)] = {"round": found, "model": "LAMB" if model.lower() == "lamb" else "LaBERTa",
                              **{k: record[k] for k in ("acts", "figurative", "stance", "tone") if record.get(k)}}
    INDEX.parent.mkdir(exist_ok=True)
    INDEX.write_text(json.dumps({"excerpts": index}, ensure_ascii=False, indent=0) + "\n", encoding="utf-8")
    (ROOT / "editions.json").write_text(json.dumps(editions, ensure_ascii=False, indent=0) + "\n", encoding="utf-8")
    centuries_path.write_text(json.dumps(centuries, ensure_ascii=False, indent=0) + "\n", encoding="utf-8")
    print(len(index), "passages added;", len(authors), "authors;",
          sum(1 for a in authors.values() if a[2] is None), "undated")


if __name__ == "__main__":
    main(Path(sys.argv[1]).expanduser(), Path(sys.argv[2]).expanduser())
