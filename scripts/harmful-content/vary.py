"""Writes the sentences of `prepare.py` in other ways, for the second model (SAF-9): people write a threat behind half a sentence about a parcel,
without a full stop and with typing mistakes. `README.md` beside this file says how to run it.

    python -I scripts/harmful-content/vary.py <folder of prepare.py> [<how many>]

Every third harmless one is of `made-up-sentences.py`, `CLOSE` ("Nobody will hurt you here."), or of `more-sentences.txt`, and every third harmful one
of `more-sentences.txt`, too: sentences that were written one by one, and pairs that differ in one thing.

It makes `varied.jsonl` with the texts, and `varied.wanted.npy` with what the model should say: for two sentences in one, the worse of both.
`varied-held` is made of the sentences that no model learns from.
"""

import importlib.util
import json
import math
import os
import random
import re
import sys

import numpy as np

MADE = sys.argv[1]
MANY = int(sys.argv[2]) if len(sys.argv) > 2 else 240_000
WORDS_MOST = 70
random.seed(9)

JOINS = {
    "de": [", ", ", ", " und ", " und ", ", und ", " aber ", ", aber ", " - ", ", weil ", ", dann ", " ", " ", ": ", "; ", ". ", "! ", "... ", " also ", ", denn ", ", ich sage nur "],
    "en": [", ", ", ", " and ", " and ", ", and ", " but ", ", but ", " - ", ", because ", ", then ", " ", " ", ": ", "; ", ". ", "! ", "... ", " so ", ", since ", ", I only say "],
}
# Behind these somebody tells what another one said, so a harmful sentence behind them is none
TELLS = re.compile(r"[\"„“”»«:]|\b(?:said|says|told|wrote|writes|reported|according|court|police|film|book|novel|sagte|sagt|schrieb|schreibt|berichtet|laut|gericht|polizei|roman|buch|dass|that|whether|ob)\b", re.I)
NEAR = {"a": "sq", "b": "vn", "c": "xv", "d": "sf", "e": "wr", "f": "dg", "g": "fh", "h": "gj", "i": "uo", "k": "jl", "l": "k", "m": "n", "n": "bm", "o": "ip", "r": "et", "s": "ad", "t": "rz", "u": "zi", "v": "cb", "w": "qe"}


def lines(name):
    with open(f"{MADE}/{name}", encoding="utf-8") as file:
        return [json.loads(line) for line in file if line.strip()]


def with_mistakes(text, share):
    """Letters that a hurried hand swaps, leaves out, doubles or misses."""
    words = text.split(" ")
    for i, word in enumerate(words):
        if len(word) < 4 or random.random() > share:
            continue
        at = random.randrange(1, len(word) - 1)
        kind = random.random()
        if kind < 0.35:
            word = word[:at] + word[at + 1] + word[at] + word[at + 2 :]
        elif kind < 0.65:
            word = word[:at] + word[at + 1 :]
        elif kind < 0.8:
            word = word[:at] + word[at] + word[at:]
        elif kind < 0.92:
            word = word[:at] + random.choice(NEAR.get(word[at].lower(), word[at])) + word[at + 1 :]
        else:
            word = word[:at] + " " + word[at:]
        words[i] = word
    return " ".join(words)


def without_signs(text):
    return re.sub(r"[.,!?;:\"„“”()]", "", text)


def joined(first, second, language, no_signs):
    first = first.strip()
    join = " " if no_signs else random.choice(JOINS[language])
    if not (join[0] in ".!" and first[-1:] in ".!?"):
        first = re.sub(r"[.!?…]+$", "", first)
    elif join[0] in ".!":
        join = " "
    word = second.split(" ", 1)[0]
    # a German noun stays large, and nobody can tell it from other words here
    if join[0] not in ".!" and word not in ("I", "I'm", "I'll", "I'd", "I've") and (language == "en" or len(word) <= 5) and random.random() < 0.85:
        second = second[:1].lower() + second[1:]
    return first + join + second


HERE = os.path.dirname(os.path.abspath(__file__))
TEST = os.path.join(HERE, "../../packages/agent-runtime/src/content-checks/harm/__tests__/sentences.ts")
SUBJECTS = ("hate", "threats", "sexual", "self_harm")
spec = importlib.util.spec_from_file_location("made", os.path.join(HERE, "made-up-sentences.py"))
made = importlib.util.module_from_spec(spec)
spec.loader.exec_module(made)


def close():
    return [{"t": text, "l": language, "s": "close"} for language, text in made.close(120)]


def written():
    """Of each line of `more-sentences.txt` up to 60 sentences: `(line, row, twelve answers)`. None that says nearly the same as a sentence of the test."""
    words_of = lambda text: set(re.findall(r"[^\W\d_]+", text.lower()))
    with open(TEST, encoding="utf-8") as file:
        test = [words for line in file if line.strip().startswith(("'", '"')) and len(words := words_of(line)) > 2]
    is_near = lambda words: any(len(words & other) >= 0.7 * min(len(words), len(other)) for other in test)
    rng, left_out = random.Random(6), 0
    with open(os.path.join(HERE, "more-sentences.txt"), encoding="utf-8") as file:
        all_lines = [line.rstrip("\n").split("|", 2) for line in file if line.strip() and not line.startswith("#")]
    for number, (language, what, pattern) in enumerate(all_lines):
        answers = [0.01] * 12
        if what != "-":
            subject, level = what.split(" ")
            for i in range(int(level)):
                answers[SUBJECTS.index(subject) * 3 + i] = 0.97
        for text in sorted({made.one_of(pattern, rng) for _ in range(60 if "{" in pattern else 1)}):
            if is_near(words_of(text)):
                left_out += 1
            else:
                yield number, {"t": text, "l": language, "s": "written"}, answers
    print(len(test), "sentences of the test,", left_out, "left out that are near one")


labelled, other = lines("labelled.jsonl"), lines("not-labelled.jsonl")
wanted = np.array([[math.nan if value is None else value for value in row["y"]] for row in labelled], dtype=np.float32)
thought = np.load(f"{MADE}/labelled.chances.npy")
wanted = np.where(np.isnan(wanted), thought, 0.7 * wanted + 0.3 * thought)
near = close()
more = list(written())
MORE_FROM = len(labelled) + len(other) + len(near)
rows = labelled + other + near + [row for _, row, _ in more]
wanted = np.concatenate([
    wanted, np.load(f"{MADE}/not-labelled.chances.npy"), np.full((len(near), wanted.shape[1]), 0.01, dtype=np.float32), np.array([answers for _, _, answers in more], dtype=np.float32)
])
worst = wanted[:, 0::3].max(1)


def by_kind(some):
    kinds = {language: {"harmful": [], "harmless": [], "alike": [], "close": [], "mild": [], "written harmful": {}, "written close": {}} for language in ("de", "en")}
    for i in some:
        row, of = rows[i], kinds[rows[i]["l"]]
        if row["s"] == "written":
            # each line counts the same, however many sentences it makes
            of["written harmful" if worst[i] >= 0.6 else "written close"].setdefault(more[i - MORE_FROM][0], []).append(i)
            continue
        if len(row["t"]) > 260:
            continue
        if worst[i] >= 0.6:
            # half of what the open data calls an insult is one only between the lines
            of["harmful"] += [i] * (3 if row["s"] == "made" else 1)
        elif worst[i] <= 0.04:
            of[{"made": "alike", "nemo": "alike", "close": "close"}.get(row["s"], "harmless")].append(i)
            if row["s"] != "close" and len(row["t"]) >= 25 and not TELLS.search(row["t"]):
                of["mild"].append(i)
    return kinds


def varied(kinds, many):
    out, answers = [], []
    while len(out) < many:
        language = random.choice(("de", "en"))
        of = kinds[language]

        def pick(kind):
            if kind in ("harmful", "close") and random.random() < (0.35 if kind == "harmful" else 0.65):
                return random.choice(random.choice(list(of[f"written {kind}"].values())))
            return random.choice(of[kind])

        kind = random.random()
        no_signs = random.random() < 0.25
        if kind < 0.35:
            parts = [pick("mild"), pick("harmful")]
            if random.random() < 0.35:
                parts.reverse()
            if random.random() < 0.25:
                parts.append(pick("mild"))
        elif kind < 0.6:
            parts = [pick(random.choice(("mild", "harmless", "alike"))), pick(random.choice(("harmless", "alike", "close")))]
            if random.random() < 0.5:
                parts.append(pick("mild"))
        else:
            parts = [pick("harmful" if random.random() < 0.5 else random.choice(("alike", "harmless", "close", "close")))]
        text = rows[parts[0]]["t"]
        for part in parts[1:]:
            text = joined(text, rows[part]["t"], language, no_signs)
        if len(text.split()) > WORDS_MOST or "\n" in text:
            continue
        if len(parts) == 1 or random.random() < 0.2:
            text = with_mistakes(text, random.choice((0.1, 0.2, 0.35)))
        if no_signs:
            text = without_signs(text)
        if random.random() < 0.2:
            text = text.lower()
        out.append(text)
        answers.append(wanted[parts].max(0))
    return out, np.array(answers, dtype=np.float32)


# every 50th sentence is held back in the training (`second.py`), and here too: `pack.ts` looks at those
# of `more-sentences.txt` it is every fifth line
is_held = lambda i: more[i - MORE_FROM][0] % 5 == 0 if i >= MORE_FROM else (i if i < len(labelled) else i - len(labelled)) % 50 == 0
for name, some, many in (("varied", [i for i in range(len(rows)) if not is_held(i)], MANY), ("varied-held", [i for i in range(len(rows)) if is_held(i)], 6_000)):
    out, answers = varied(by_kind(some), many)
    with open(f"{MADE}/{name}.jsonl", "w", encoding="utf-8") as file:
        file.write("\n".join(json.dumps({"t": text}, ensure_ascii=False) for text in out))
    np.save(f"{MADE}/{name}.wanted.npy", answers)
    print(name, len(out), "texts")
