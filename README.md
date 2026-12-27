# Database of Latin Sexual Discourses

The Database of Latin Sexual Discourses contains over 5000 excerpts of Latin Literature where sexual content is discussed (e.g. reproduction, medical approach) or used (e.g. aggressive use of sexuality). The excerpts from the thesis were annotated manually (see below for source) and contain a single analysis of a specific sense of a word or group of words. Each excerpt is identified through the original CTS URN of the excerpt as well as the version and source of the text. All excerpt are automatically annotated regarding linguistic features (lemma, POS, morphology).

It is originally based on the work of James Noel Adams, The Latin Sexual Vocabulary (it can actually be used as a companion app when reading the latest).

It was developed and used in the context of my PhD, "Détection d'isotopies par apprentissage profond : l'exemple de la sexualité en latin classique et tardif", Thibault Clerice [[Link](https://www.theses.fr/2022LYSE3007)]. Description of the corpus is provided in chapter 1 (end of chapter 1).

## Website

A static website to browse and search the excerpts is generated from `data/` by `site/build.py`
and published on GitHub Pages by `.github/workflows/pages.yml`: <https://lascivaroma.github.io/exemplier/>.

```sh
pip install -r site/requirements.txt
python site/build.py --out _site
python -m http.server -d _site   # http://localhost:8000
```

The site is built in English (at the root) and French (under `fr/`). Translated strings and the
readable names of tags and other values are in `site/i18n/`; to add a language, add a file there
and an entry to `LANGUAGES` in `site/build.py` (and titles to `site/adams.json` and `site/montero.json`).

## Montero Cartelle

Excerpts 2517 and above are not part of the thesis: they are passages quoted or cited by
E. Montero Cartelle, *El latín erótico*, found in their source texts by URN and lemmatised with
Pie-Extended (`lasla`). Excerpts of either origin that the book cites carry a
`<bibl ref="#montero">` with the page. `montero/index.json` records under which heading and for
which word; `montero/unresolved.csv` lists the citations that could not be verified and were left
out. The extraction was made by a language model and has not been proofread by a person.

`site/centuries.json` gives the century of each author, used for the statistics.

Tests: `python -m pytest site/tests` (build and data) and `node --test site/tests/*.test.mjs`
(scripts, and the built site in headless Chrome or Chromium, skipped if neither is installed).

Excerpt pages are named after their XML file (`data/12.xml` is `excerpts/12.html`):
do not renumber the files, or shared links will break.

## Voisenet

Excerpts from 3283 on come from the passages cited in J. Voisenet, *Les délits sexuels et leur répression dans les
pénitentiels du Haut Moyen-Age* (mémoire de maîtrise, Toulouse, 1978), and carry `<bibl ref="#voisenet">`. The
marked words (`ana="#voisenet"`) word the sexual act. Texts were corrected from digitised editions and identified
automatically. The `urn:cts:penitential:…` URNs are local identifiers, not registered CTS URNs.

## Richlin and Adams 1983

Excerpts 3753 and above were added for passages quoted or cited by A. Richlin, *The Garden of Priapus*
(rev. ed., 1992), and J. N. Adams, “Words for ‘prostitute’ in Latin” (1983). `richlin/index.json` and
`adams1983/index.json` record the page and the words; each `unresolved.csv` lists the citations that
were not used. The extraction was made by a language model and has not been proofread by a person.

## Passages found by a classifier

Excerpts 4409 and above are sentences of the Patrologia Latina that classifiers trained on this corpus picked out and
language models judged sexual; no person has checked them. `detector/index.json` records the round, the classifier and,
where two annotators agreed, the acts, tone, stance and figurative use. `tools/detector.py` wrote them. Their URNs
(`urn:cts:patrologia:…`) are local identifiers. **Do not use these excerpts as test data for the classifiers.**

## Translations

`translations.json` holds translations matched automatically (Perseus Digital Library, CC BY-SA 4.0; Smithers and
Burton for the Priapea; McNeill and Gamer 1938 for penitential canons). **They are not under the licence of the data.**
A `<translation xml:lang source>` element in an excerpt's own file replaces the automatic one; left empty, it removes it.

## Dictionaries

`dictionary/` holds the entries of Lewis and Short and of Gaffiot for the lemmas of the corpus, written by
`tools/dictionary.py` from [PerseusDL/lexica](https://github.com/PerseusDL/lexica) (`lat.ls.perseus-eng2.xml`, CC BY-SA 4.0)
and [Gaffiot/digital-gaffiot-json](https://github.com/Gaffiot/digital-gaffiot-json) (`gaffiot.json`). **These files are not
under the licence of the data.** Gaffiot is CC BY-NC-ND 4.0: the site must stay non-commercial and the text of the entries
must not be edited. Run the script again when excerpts bring new lemmas.
