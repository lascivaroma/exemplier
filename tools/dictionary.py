"""Extract from two Latin dictionaries the entries for the lemmas of the corpus, for the website.

python tools/dictionary.py lat.ls.perseus-eng2.xml gaffiot.json    # writes dictionary/{ls,gaffiot}/{letter}.json

- Lewis and Short: PerseusDL/lexica (CC BY-SA 4.0).
- Gaffiot: Gaffiot/digital-gaffiot-json, converted from Gerard Greco's edition (CC BY-NC-ND 4.0: non-commercial,
  and the text must not be changed; only the typesetting commands are turned into HTML here).

Lemmas and headwords are matched after folding spelling (u/v, i/j, quantities, homograph numbers); failing
that through common variants, and last of all by the nearest headword, which the site labels as approximate.
"""
import collections
import difflib
import html
import json
import re
import sys
import unicodedata
from pathlib import Path

from lxml import etree

ROOT = Path(__file__).resolve().parents[1]
OUT = ROOT / "dictionary"
PREFIXES = [("adl", "all"), ("adp", "app"), ("adg", "agg"), ("adf", "aff"), ("ads", "ass"), ("adt", "att"),
            ("adr", "arr"), ("adc", "acc"), ("adn", "ann"), ("conl", "coll"), ("conp", "comp"), ("conm", "comm"),
            ("conr", "corr"), ("inl", "ill"), ("inp", "imp"), ("inm", "imm"), ("inr", "irr"), ("subp", "supp"),
            ("subm", "summ"), ("obp", "opp"), ("obc", "occ"), ("exs", "ex"), ("dis", "dif")]
ENDINGS = [("or", "o"), ("o", "or"), ("us", "um"), ("um", "us"), ("es", "is"), ("is", "e"), ("ae", "a"), ("i", "us")]


def fold(word):
    """One spelling for a lemma of the corpus and a headword of the dictionary."""
    word = "".join(c for c in unicodedata.normalize("NFD", word.lower()) if not unicodedata.combining(c))
    return re.sub(r"[^a-z]", "", word.replace("v", "u").replace("j", "i").replace("æ", "ae").replace("œ", "oe"))


def variants(key):
    # one consonant or two: mutto / muto, pedissequa / pedisequa
    for i, letter in enumerate(key):
        if letter in "bcdfglmnprst":
            if key[i + 1:i + 2] == letter:
                yield key[:i] + key[i + 1:]
            elif key[i - 1:i] != letter:
                yield key[:i] + letter + key[i:]
    for a, b in PREFIXES:
        for x, y in ((a, b), (b, a)):
            if key.startswith(x):
                yield y + key[len(x):]
    for a, b in ENDINGS:
        if key.endswith(a):
            yield key[:-len(a)] + b


def render(element):
    """A TEI entry as simple HTML. Text is escaped; only these few elements are produced."""
    tags = {"hi": "i", "orth": "b", "quote": "q", "author": "span", "foreign": "span"}

    def inner(node):
        out = html.escape(node.text or "", quote=False)
        for child in node:
            if isinstance(child.tag, str):
                if child.tag == "sense":
                    level = min(int(child.get("level") or 1), 5)
                    number = html.escape(child.get("n") or "")
                    out += f'<span class="sense level-{level}"><span class="sense-n">{number}</span> {inner(child)}</span>'
                elif child.tag in tags:
                    attributes = ' lang="la"' if child.tag in ("orth", "quote") else ""
                    out += f"<{tags[child.tag]}{attributes}>{inner(child)}</{tags[child.tag]}>"
                else:
                    out += inner(child)
            out += html.escape(child.tail or "", quote=False)
        return out

    return " ".join(inner(element).split())


# TeX command -> (element, class). Commands not listed keep their argument as plain text.
TEX = {"aut": ("span", "aut"), "autz": ("span", "aut"), "autp": ("span", "aut"), "pc": ("span", "aut"),
       "dixpc": ("span", "aut"), "oeuv": ("i", ""), "ital": ("i", ""), "italp": ("i", ""), "gen": ("i", ""),
       "etyml": ("span", "etym"), "etymgr": ("span", "etym"), "comm": ("span", "etym"), "cl": ("q", ""),
       "lat": ("q", ""), "es": ("b", ""), "el": ("b", ""), "gras": ("b", ""), "up": ("sup", ""),
       "overline": ("span", "overline")}
SYMBOLS = {"S": "§", "F": "➳", "oe": "œ", "times": "×"}
BLOCKS = {"rub": "rub", "pp": "pp", "qq": "qq", "qqng": "qq"}
TOKEN = re.compile(r"\\(?:kern|hskip|raise)-?[\d.]+(?:em|ex|pt)|\\penalty\d+|\\kkz\{\w*\}|\\[A-Za-z]+|\\.|[{}$~]|[^\\{}$~%]+|%", re.S)


def tex_to_html(source):
    """Gaffiot's TeX as simple HTML. Text is escaped; only the elements above are produced."""
    source = re.sub(r"(?m)(?<![\\\d])%.*$", "", source)  # TeX comments
    tokens = TOKEN.findall(source)
    position = 0

    def group():
        nonlocal position
        out = ""
        while position < len(tokens):
            token = tokens[position]
            position += 1
            if token == "}":
                break
            if token == "{":
                out += group()
            elif token == "~":
                out += "\u00a0"
            elif token == "$":
                continue
            elif token.startswith("\\"):
                name = token[1:]
                if name == "par":
                    out += "<br>"
                elif name in SYMBOLS:
                    out += SYMBOLS[name]
                elif len(name) == 1 and not name.isalpha():
                    out += " " if name == " " else "\u202f" if name == "," else html.escape(name, quote=False)
                elif (name in TEX or name in BLOCKS or name.startswith(("lat", "des", "ref")) or name in
                      ("grec", "romain", "arabe", "hbox", "smash")) and tokens[position:position + 1] == ["{"]:
                    position += 1
                    inner = group()
                    if name in BLOCKS:
                        out += f'<br><span class="{BLOCKS[name]}">{inner}</span> '
                    elif name in TEX or name.startswith("lat"):
                        element, kind = TEX.get(name, ("q", ""))
                        out += f'<{element}{f' class="{kind}"' if kind else ""}>{inner}</{element}>'
                    else:
                        out += inner
            else:
                out += html.escape(token, quote=False)
        return out

    return " ".join(group().split())


def read_gaffiot(path):
    entries = collections.defaultdict(list)
    for entry in json.loads(Path(path).read_text(encoding="utf-8")):
        head = re.sub(r"^\d+\s+", "", entry["latin_raw"])
        entries[fold(head)].append((entry["latin"], f'<b lang="la">{html.escape(entry["latin"])}</b> '
                                                    + tex_to_html(entry["french"])))
    return entries


def read_dictionary(path):
    parser = etree.XMLParser(recover=True, resolve_entities=False, huge_tree=True, load_dtd=False, no_network=True)
    entries = collections.defaultdict(list)
    for entry in etree.parse(str(path), parser).getroot().iter("entryFree"):
        key = entry.get("key") or ""
        entries[fold(key)].append((key, render(entry)))
    return entries


def match(lemma, entries, keys):
    """(folded headword, exact) or None."""
    key = fold(lemma)
    if key in entries:
        return key, True
    for variant in variants(key):
        if variant in entries:
            return variant, True
    if len(key) >= 5:  # short words are too easily mistaken for one another
        near = difflib.get_close_matches(key, [k for k in keys.get(key[:3], []) if abs(len(k) - len(key)) <= 2], 1, 0.86)
        if near:
            return near[0], False
    return None


def corpus_lemmas(data):
    """Lemmas of the corpus, as written in the excerpts, with the number of their words."""
    lemmas = collections.Counter()
    for path in data.glob("*.xml"):
        for word in etree.parse(str(path)).getroot().iter("w"):
            if word.get("pos") != "PUNC" and fold(word.get("lemma") or ""):
                lemmas[word.get("lemma")] += 1
    return lemmas


def extract(entries, lemmas, out):
    """One file per first letter, with the entries the lemmas of that letter lead to."""
    keys = collections.defaultdict(list)
    for key in entries:
        keys[key[:3]].append(key)
    shards, found = collections.defaultdict(lambda: {"lemmas": {}, "entries": {}}), collections.Counter()
    for lemma, count in sorted(lemmas.items()):
        hit = match(lemma, entries, keys)
        found["missing" if not hit else "exact" if hit[1] else "approximate"] += count
        if not hit:
            continue
        shard = shards[fold(lemma)[0]]
        shard["lemmas"][fold(lemma)] = [hit[0], int(hit[1])]
        shard["entries"][hit[0]] = [list(entry) for entry in entries[hit[0]]]
    out.mkdir(parents=True, exist_ok=True)
    for letter, shard in shards.items():
        (out / f"{letter}.json").write_text(json.dumps(shard, ensure_ascii=False, separators=(",", ":")), encoding="utf-8")
    return found


if __name__ == "__main__":
    lemmas = corpus_lemmas(ROOT / "data")
    for name, entries in (("ls", read_dictionary(sys.argv[1])), ("gaffiot", read_gaffiot(sys.argv[2]))):
        counts = extract(entries, lemmas, OUT / name)
        total = sum(counts.values())
        print(name, {k: f"{v} words ({100 * v / total:.1f}%)" for k, v in counts.items()})
