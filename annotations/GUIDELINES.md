# Annotation guidelines for the automatic annotations

The excerpts are quotations from classical and late-antique Latin literature, gathered for a
scholarly study of Latin sexual vocabulary (after J. N. Adams). The task is classification
only: do not translate, paraphrase or expand the passages.

Annotate each excerpt **in relation to its analysed word(s)**, marked `*like this*`. The same
passage can appear several times with a different analysed word. The tags are the manual
analysis of those words and may be in French.

## Rules

- `unknown` is the default. Use only the excerpt, its citation and its tags. Do not fill in from
  what you remember about the work or its characters, except to identify the sex of a person
  explicitly named in the excerpt.
- **Age** needs explicit evidence in the excerpt. `puer` and `puella` alone are not enough: they
  can denote a slave or a beloved of any age. `vir`, `mulier`, `uxor`, `maritus`, `matrona`
  indicate `adultus`; `senex`, `anus` (old woman) indicate `senex`.
- **Status** also needs evidence (`ancilla`, `servus` → slave; `meretrix`, `scortum` → sex_worker;
  `uxor`, `maritus` → spouse; `matrona`, `ingenuus` → free).
- Participants are those concerned by the sense of the analysed words. For an anatomical
  mention, the participant is the person or animal whose body it is. Zero participants is valid.
  A personified body part counts as the person it belongs to.
- **Role**: in penetrative acts, including oral ones, `agent` is the insertive partner and
  `recipient` the receptive one (an irrumator is agent, a fellator recipient). In other acts the
  agent is the one who acts. Mutual: `both`. Solitary act: the single participant is `both`.
  No act: `none`.
- **Acts** are those referred to by the analysed words, figuratively or literally. When the
  analysed word is a body part named in the course of an act the excerpt describes, record that
  act and its participants. `excitement` means arousal or desire without a described physical
  act. `unspecified` is intercourse whose type the excerpt does not state: do not assume
  `vaginal` because a woman is present. `other` is a sexual act outside these types. `no_act` is
  for anatomy or description, and stands alone.
- `castration` (including self-mutilation) and `cross_dressing` are not sexual acts; they are kept
  as neighbouring questions of the vocabulary.
- **Negated, refused, wished or hypothetical acts** are still recorded, so that they can be
  found. Their consent is `not_applicable`.
- **Implied partners**: when the analysed word implies a partner (a verb of intercourse, for
  instance), list that partner, with `unknown` for whatever the excerpt does not state.
- **Tags and Latin**: if the manual tags and the Latin disagree on a participant's sex, follow
  the Latin. If the Latin is silent, you may use the tag, with `low` confidence.
- **Consent** is `not_applicable` when there is no interaction between participants.

## Output

One JSON object per line, one line per excerpt, in the order given. No other text.

```json
{"id":12,"participants":[{"kind":"person","sex":"male","age":"unknown","role":"agent","status":"unknown"}],"acts":["vaginal"],"setting":"unknown","tone":"invective","consent":"undeterminable","confidence":"high","evidence":"mentula"}
```

| Field | Allowed values |
|---|---|
| `kind` | `person`, `animal`, `deity`, `unknown` |
| `sex` | `male`, `female`, `unknown` |
| `age` (persons; otherwise `unknown`) | `puer`, `iuvenis`, `adultus`, `senex`, `unknown` |
| `role` | `agent`, `recipient`, `both`, `unclear`, `none` |
| `status` | `free`, `slave`, `sex_worker`, `spouse`, `unknown` |
| `acts` (list) | `oral`, `vaginal`, `anal`, `manual`, `excitement`, `unspecified`, `other`, `no_act`, `castration`, `cross_dressing` |
| `setting` | `marriage`, `adultery`, `prostitution`, `medicine`, `religion`, `other`, `unknown` |
| `tone` (the dominant one) | `invective`, `humour`, `erotic`, `medical`, `technical` (agricultural, legal, scientific prose), `moralising`, `narrative` |
| `consent` | `mutual`, `coerced`, `violent`, `undeterminable`, `not_applicable` |
| `confidence` | `high`, `low` |
| `evidence` | a few words copied exactly from the excerpt that justify the judgement |
