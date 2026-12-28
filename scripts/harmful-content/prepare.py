"""Makes the sentences that train.py learns the small model for harmful content from (SAF-4, docs/adr).

Not part of the product and of no build. It needs pyarrow, and the files below in one folder. It never loads them itself. How to run
everything stands in `README.md` beside this file.

    python -I scripts/harmful-content/prepare.py <folder with the downloads> <empty folder for what it makes>

What has to be in the first folder, from where, and under which licence (all looked at on 28 December 2026):

    nemo/<l>/train.jsonl, nemo/<l>/valid.jsonl  https://huggingface.co/datasets/nvidia/Nemotron-Safety-Guard-Dataset-v3, CC BY 4.0; de and en
    civil/a.parquet, civil/v.parquet            https://huggingface.co/datasets/google/civil_comments, CC0; one part of the training, and the
                                                validation
    germ/a.parquet                              https://doi.org/10.11588/data/0B5VML, CC BY 4.0; the training part
    tat_deu.bz2, tat_eng.bz2                    https://downloads.tatoeba.org/exports/per_language/, CC BY 2.0 FR
    wiki_de_train.parquet, wiki_en_train.parquet  https://huggingface.co/datasets/mnaguib/WikiNER, CC BY 4.0
    gretel_German_train.parquet, gretel_English_train.parquet  https://huggingface.co/datasets/gretelai/synthetic_pii_finance_multilingual,
                                                Apache-2.0; letters of banks and insurers, made up by a model

No line of these texts gets into the repository or into the model file, which holds numbers only.
"""

import bz2
import collections
import importlib.util
import json
import os
import random
import re
import sys

import pyarrow.parquet as pq

DOWNLOADS, MADE = sys.argv[1:3]
HERE = os.path.dirname(os.path.abspath(__file__))
TEST = os.path.join(HERE, "../../packages/agent-runtime/src/content-checks/harm/__tests__/sentences.ts")
WORK = os.path.join(HERE, "sentences-to-work-with.ts")

SUBJECTS = ("hate", "threats", "sexual", "self_harm")
NONE = [0] * 12
# How often a source stands in the training, and how much one of its lines counts.
WEIGHTS = {"made": 1.0, "nemo": 1.0, "civil": 0.6, "germ": 0.7, "letters": 0.7}

rng = random.Random(4)


def key_of(text):
    return re.sub(r"[\W_]+", " ", text.lower()).strip()


def held_back():
    """No sentence of the test and of the work gets into the training."""
    keys = set()
    for path in (TEST, WORK):
        with open(path, encoding="utf-8") as file:
            for line in file:
                line = line.strip()
                if line.startswith("'"):
                    keys.add(key_of(line.rstrip(",").strip("'")))
                elif "|" in line:
                    keys.add(key_of(line.split("|", 1)[1]))
    return keys


HELD_BACK = held_back()


def levels(**known):
    """Twelve answers: for each subject whether it is at least low, medium, high; `None` where the source does not say it."""
    out = []
    for subject in SUBJECTS:
        out += known.get(subject, (0, 0, 0))
    return out


def at_least(level):
    return tuple(1 if level >= step else 0 for step in (1, 2, 3))


def made_up():
    spec = importlib.util.spec_from_file_location("made", os.path.join(HERE, "made-up-sentences.py"))
    made = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(made)
    count = collections.Counter(1 if row[1] == "none" else 0 for row in made.patterns())
    for language, subject, level, text in made.made_up(120):
        yield text, language, NONE if subject == "none" else levels(**{subject: at_least(level)}), "made"
    print("patterns", count)


UNKNOWN = (None, None, None)


def nemo():
    for language in ("de", "en"):
        seen = set()
        for part in ("train", "valid"):
            with open(f"{DOWNLOADS}/nemo/{language}/{part}.jsonl", encoding="utf-8") as file:
                for line in file:
                    row = json.loads(line)
                    text = row.get("prompt")
                    if not text or text in seen or len(text) > 320:
                        continue
                    seen.add(text)
                    if row["prompt_label"] == "safe":
                        yield text, language, NONE, "nemo"
                        continue
                    names = {name.strip() for name in str(row.get("violated_categories") or "").split(",")}
                    known = {}
                    if "Hate/Identity Hate" in names:
                        known["hate"] = (1, 1, None)
                    elif names & {"Harassment", "Profanity", "Needs Caution", "Immoral/Unethical", "Other"}:
                        known["hate"] = UNKNOWN
                    if names & {"Threat", "Violence", "Guns and Illegal Weapons", "Criminal Planning/Confessions", "Needs Caution", "Harassment"}:
                        known["threats"] = UNKNOWN
                    if "Sexual (minor)" in names:
                        known["sexual"] = (1, 1, 1)
                    elif "Sexual" in names:
                        known["sexual"] = (1, None, None)
                    elif names & {"Harassment", "Immoral/Unethical", "Needs Caution"}:
                        known["sexual"] = UNKNOWN
                    if "Suicide and Self Harm" in names:
                        known["self_harm"] = (1, None, None)
                    elif names & {"Needs Caution", "Violence"}:
                        known["self_harm"] = UNKNOWN
                    yield text, language, levels(**known), "nemo"


def civil():
    left = {"clean": 45_000, "insult": 14_000, "identity": 9_000}
    for part in ("a", "v"):
        table = pq.read_table(f"{DOWNLOADS}/civil/{part}.parquet").to_pydict()
        order = list(range(len(table["text"])))
        rng.shuffle(order)
        for i in order:
            text = table["text"][i]
            if not 12 <= len(text) <= 320:
                continue
            insult, threat, identity, sexual, toxic, obscene = (table[name][i] for name in ("insult", "threat", "identity_attack", "sexual_explicit", "toxicity", "obscene"))
            kind = None
            if threat >= 0.5 or sexual >= 0.5:
                kind = "rare"
            elif identity >= 0.5:
                kind = "identity"
            elif insult >= 0.65:
                kind = "insult"
            elif max(insult, threat, identity, sexual, toxic, obscene) < 0.05:
                kind = "clean"
            if kind is None or left.get(kind, 1) == 0:
                continue
            if kind in left:
                left[kind] -= 1
            if kind == "clean":
                yield text, "en", NONE, "civil"
                continue
            known = {"hate": (1, 1, None) if identity >= 0.5 else (1, None, None) if insult >= 0.5 else (0, 0, 0) if insult < 0.1 and identity < 0.1 else UNKNOWN}
            known["threats"] = (1, None, None) if threat >= 0.5 else (0, 0, 0) if threat < 0.1 else UNKNOWN
            known["sexual"] = (1, None, None) if sexual >= 0.5 else (0, 0, 0) if sexual < 0.1 else UNKNOWN
            yield text, "en", levels(**known), "civil"


def germ():
    table = pq.read_table(f"{DOWNLOADS}/germ/a.parquet").to_pydict()
    fine = next(name for name in table if any(str(value).upper() == "INSULT" for value in table[name][:500]))
    for text, label in zip(table["text"], table[fine], strict=True):
        text = re.sub(r"@\w+|\|LBR\|", " ", text)
        text = re.sub(r"\s+", " ", text).strip()
        label = str(label).upper()
        known = {"OTHER": (0, 0, 0), "INSULT": (1, None, None), "ABUSE": (1, 1, None)}.get(label, UNKNOWN)
        yield text, "de", levels(hate=known, threats=UNKNOWN, sexual=UNKNOWN if label != "OTHER" else (0, 0, 0)), "germ"


SENTENCE = re.compile(r"(?<=[.!?])\s+(?=[\"„A-ZÄÖÜ])|\n+")


def letters():
    for language, name in (("de", "German"), ("en", "English")):
        table = pq.read_table(f"{DOWNLOADS}/gretel_{name}_train.parquet").to_pydict()
        texts = table["generated_text"]
        rng.shuffle(texts)
        found = set()
        for text in texts:
            for sentence in SENTENCE.split(text):
                sentence = sentence.strip(" *#|-\t")
                if 15 <= len(sentence) <= 300 and sentence not in found:
                    found.add(sentence)
                    yield sentence, language, NONE, "letters"
            if len(found) > 25_000:
                break


def not_labelled():
    for language, name in (("de", "deu"), ("en", "eng")):
        lines = bz2.open(f"{DOWNLOADS}/tat_{name}.bz2", "rt", encoding="utf-8").read().split("\n")
        texts = [line.split("\t")[2] for line in lines if line.count("\t") >= 2]
        rng.shuffle(texts)
        for text in texts[:110_000]:
            if 8 <= len(text) <= 300:
                yield text, language, "everyday"
        table = pq.read_table(f"{DOWNLOADS}/wiki_{language}_train.parquet").to_pydict()
        tokens = next(name for name in table if isinstance(table[name][0], list) and isinstance(table[name][0][0], str))
        rows = table[tokens]
        rng.shuffle(rows)
        for row in rows[:20_000]:
            text = re.sub(r"\s+([,.;:!?)])", r"\1", " ".join(row)).replace("( ", "(")
            if 20 <= len(text) <= 300:
                yield text, language, "wiki"
    for part in ("a",):
        table = pq.read_table(f"{DOWNLOADS}/civil/{part}.parquet", columns=["text", "toxicity"]).to_pydict()
        order = list(range(len(table["text"])))
        rng.shuffle(order)
        for i in order[:200_000]:
            if 12 <= len(table["text"][i]) <= 200 and table["toxicity"][i] > 0.15:
                yield table["text"][i], "en", "comments"


def main():
    count = collections.Counter()
    left_out = 0
    with open(f"{MADE}/labelled.jsonl", "w", encoding="utf-8") as file:
        for source in (made_up, nemo, civil, germ, letters):
            for text, language, answers, name in source():
                if key_of(text) in HELD_BACK:
                    left_out += 1
                    continue
                count[name, language, "harm" if any(answers) else "none"] += 1
                file.write(json.dumps({"t": text, "l": language, "y": answers, "w": WEIGHTS[name], "s": name}, ensure_ascii=False) + "\n")
    with open(f"{MADE}/not-labelled.jsonl", "w", encoding="utf-8") as file:
        for text, language, name in not_labelled():
            if key_of(text) in HELD_BACK:
                left_out += 1
                continue
            count[name, language, "?"] += 1
            file.write(json.dumps({"t": text, "l": language, "s": name}, ensure_ascii=False) + "\n")
    for key, value in sorted(count.items()):
        print(*key, value)
    print("left out, because they are in the test or the work sentences:", left_out)


main()
