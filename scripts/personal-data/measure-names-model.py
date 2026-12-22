"""Measures models that find people's names on the made-up texts of names-texts.ts (DSI-6, docs/adr/0020).

Not part of the product and of no build: it needs spaCy with xx_ent_wiki_sm, and onnxruntime and tokenizers (before
1.0) with the files of a token classification model in a folder.

    bun scripts/personal-data/names-texts.ts > texts.json
    python measure-names-model.py texts.json spacy
    python measure-names-model.py texts.json onnx <folder with model_quantized.onnx, tokenizer.json, config.json>

Printed for each language: the share of the names a mark overlaps, the marks beside every name for 100 sentences, and
the share of the technical sentences (they name nobody) with a mark.
"""

import json
import os
import sys
import time


def spacy_model():
    import spacy

    nlp = spacy.load("xx_ent_wiki_sm")
    return lambda text: [(e.start_char, e.end_char) for e in nlp(text).ents if e.label_ == "PER"]


def onnx_model(folder):
    import numpy as np
    import onnxruntime as ort
    from tokenizers import Tokenizer

    tokenizer = Tokenizer.from_file(os.path.join(folder, "tokenizer.json"))
    with open(os.path.join(folder, "config.json"), encoding="utf-8") as f:
        labels = {int(k): v for k, v in json.load(f)["id2label"].items()}
    options = ort.SessionOptions()
    options.intra_op_num_threads = 1
    session = ort.InferenceSession(os.path.join(folder, "model_quantized.onnx"), options)
    wanted = {i.name for i in session.get_inputs()}

    def find(text):
        encoded = tokenizer.encode(text)
        inputs = {
            "input_ids": np.array([encoded.ids], dtype=np.int64),
            "attention_mask": np.array([encoded.attention_mask], dtype=np.int64),
            "token_type_ids": np.array([encoded.type_ids], dtype=np.int64),
        }
        logits = session.run(None, {k: v for k, v in inputs.items() if k in wanted})[0][0]
        spans = []
        for token, (start, end) in zip(logits.argmax(-1), encoded.offsets):
            if end <= start or not labels[int(token)].endswith("PER"):
                continue
            if spans and start - spans[-1][1] <= 1:
                spans[-1][1] = end
            else:
                spans.append([start, end])
        return [tuple(s) for s in spans]

    return find


def main():
    with open(sys.argv[1], encoding="utf-8") as f:
        texts = json.load(f)
    find = spacy_model() if sys.argv[2] == "spacy" else onnx_model(sys.argv[3])
    started = time.perf_counter()
    marks = [find(t["text"]) for t in texts]
    seconds = time.perf_counter() - started
    characters = sum(len(t["text"]) for t in texts)
    for language in ("en", "de", "fr"):
        names = found = beside = sentences = technical = marked = 0
        for t, spans in zip(texts, marks):
            if t["language"] != language:
                continue
            overlaps = [any(s < e2 and s2 < e for s, e in t["names"]) for s2, e2 in spans]
            beside += overlaps.count(False)
            sentences += 1
            names += len(t["names"])
            found += sum(any(s < e2 and s2 < e for s2, e2 in spans) for s, e in t["names"])
            if not t["names"]:
                technical += 1
                marked += bool(spans)
        print(f"{language}: {found} of {names} names ({found / names:.0%}), {100 * beside / sentences:.0f} marks beside a name in 100 sentences, {marked} of {technical} technical sentences marked")
    print(f"{characters / seconds:.0f} characters a second on one core")


if __name__ == "__main__":
    main()
