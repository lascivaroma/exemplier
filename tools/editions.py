"""Write editions.json: the printed edition behind the Latin of each excerpt.

python tools/editions.py voisenet-sources.json CORPUS_DIR...

The edition is read from the sourceDesc of the digital file named by the excerpt's URN. The passages found through
Voisenet have no such URN: voisenet-sources.json gives, for each, the file its text was copied from.
"""
import collections
import json
import os
import re
import sys
from pathlib import Path

from lxml import etree

ROOT = Path(__file__).resolve().parents[1]
WASSERSCHLEBEN = ("F. W. H. Wasserschleben, Die Bussordnungen der abendländischen Kirche, Halle, 1851 "
                  "(read from a scan and corrected by a language model, not proofread)")


def text(element):
    return " ".join("".join(element.itertext()).split()).strip(" .,;:")


def edition(path):
    """One line citing the printed edition named in the file's header, or None."""
    parser = etree.XMLParser(recover=True, resolve_entities=False, no_network=True, huge_tree=True)
    root = etree.parse(str(path), parser).getroot()
    for element in root.iter(etree.Element):
        element.tag = etree.QName(element).localname
    description = root.find(".//sourceDesc")
    if description is None:
        return None
    book = description.find(".//biblStruct")
    if book is None:
        book = description.find(".//bibl")
    if book is None:
        # digilibLT names its edition in a plain paragraph: quote it
        sentence = text(description)
        return sentence if re.search(r"\b1[5-9]\d\d\b|\b20\d\d\b", sentence) else None

    def every(tag, most=3):
        found = [text(e) for e in book.iter(tag)]
        return list(dict.fromkeys(f for f in found if f))[:most]

    whole = text(book)
    years = re.findall(r"\b1[5-9]\d\d\b|\b20\d\d\b", " ".join(every("date") + every("imprint")) or whole)
    if "Migne" in whole:
        volume = [text(s) for s in book.iter("biblScope") if re.fullmatch(r"\d{1,3}", text(s))]
        return ", ".join(["J.-P. Migne, Patrologia Latina" + (f" {volume[0]}" if volume else ""), "Paris"] + years[:1])
    editors, titles = every("editor"), every("title", 1)
    if not editors and not any(e for e in every("publisher")):
        # No structured fields: quote the header's own sentence, if it does name an edition
        named = re.search(r"\b(1[5-9]|20)\d\d\b|edidit|editi|edizione|herausgegeben|recensuit|recognovit|texte établi", whole)
        return (whole if len(whole) <= 300 else whole[:300].rsplit(" ", 1)[0] + " …") if named else None
    place = ": ".join(every("pubPlace", 1) + every("publisher", 1))
    parts = [("ed. " + ", ".join(editors)) if editors else "", titles[0] if titles else "", place, years[0] if years else ""]
    return ", ".join(p for p in parts if p)


def main(voisenet_sources, corpora):
    voisenet = json.loads(Path(voisenet_sources).read_text(encoding="utf-8"))
    files = collections.defaultdict(list)
    for corpus in corpora:
        for directory, _, names in os.walk(corpus):
            for name in names:
                if name.endswith(".xml") and name != "__cts__.xml":
                    files[name[:-4]].append(os.path.join(directory, name))
    found, cache = {}, {}
    for excerpt in sorted((ROOT / "data").glob("*.xml"), key=lambda p: int(p.stem)):
        source = etree.parse(str(excerpt)).getroot().find("bibl[@type='source']")
        urn = (source.findtext("idno") or "").strip()
        if urn.startswith("urn:cts:penitential:") or (excerpt.stem in voisenet and urn.endswith(".obi-lat1")):
            path = voisenet.get(excerpt.stem)
        else:
            stem = urn.split(":")[3] if urn.count(":") >= 3 else ""
            path = min(files.get(stem, []), key=lambda p: ("canonicals" not in p, len(p)), default=None)
        if not path:
            continue
        if path not in cache:
            cache[path] = WASSERSCHLEBEN if path.endswith("wasserschleben.txt") else edition(path)
        if cache[path]:
            found[excerpt.stem] = cache[path]
    return found


if __name__ == "__main__":
    result = main(sys.argv[1], sys.argv[2:])
    (ROOT / "editions.json").write_text(json.dumps(result, ensure_ascii=False, indent=0) + "\n", encoding="utf-8")
    print(len(result), "excerpts with an edition, of", len(list((ROOT / "data").glob("*.xml"))))
