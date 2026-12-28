"""Trains the small model for harmful content (SAF-4) from what prepare.py made. `README.md` beside this file says how to run it.

Three steps, each with its own word, because the first two take half an hour and more on four cores:

    teacher   a larger open model (intfloat/multilingual-e5-small, MIT) learns the labels. It never becomes a part of the product
    label     it says what it thinks of texts that nobody has labelled, and of every sentence of the others
    student   the small model learns from both, and is written as numbers for `model.ts`

    python scripts/harmful-content/train.py teacher|label|student <folder of prepare.py> <folder of the open model>
"""

import json
import math
import random
import sys
import time

import numpy as np
import torch
import torch.nn.functional as F

STEP, MADE, OPEN = sys.argv[1:4]
SUBJECTS = ("hate", "threats", "sexual", "self_harm")
ROWS, WIDE, INNER = 1 << 17, 32, 64
HELD_BACK = 50
random.seed(3)
torch.manual_seed(3)
fast = torch.autocast("cpu", dtype=torch.bfloat16)


def lines(name):
    with open(f"{MADE}/{name}", encoding="utf-8") as file:
        return [json.loads(line) for line in file]


def look(chances, work, title):
    """How the sentences to work with come out: found with the right subject, and taken for something without being it."""
    out = [title]
    for sure in (0.2, 0.3, 0.4, 0.5, 0.6, 0.7):
        harmful = [i for i, one in enumerate(work) if one["subject"]]
        found = sum(chances[i][SUBJECTS.index(work[i]["subject"]) * 3] >= sure for i in harmful)
        wrong = sum(max(chances[i][0::3]) >= sure for i, one in enumerate(work) if not one["subject"])
        out.append(f"{sure}: {found}/{len(harmful)} {wrong}/{len(work) - len(harmful)}")
    print(" | ".join(out), flush=True)


# ── the larger model ────────────────────────────────────────────────────────


class Teacher(torch.nn.Module):
    def __init__(self):
        super().__init__()
        from transformers import AutoModel, AutoTokenizer

        self.words = AutoTokenizer.from_pretrained(OPEN)
        self.body = AutoModel.from_pretrained(OPEN, add_pooling_layer=False)
        self.drop = torch.nn.Dropout(0.1)
        self.last = torch.nn.Linear(self.body.config.hidden_size, 12)

    def forward(self, texts):
        given = self.words(["query: " + text for text in texts], padding=True, truncation=True, max_length=96, return_tensors="pt")
        states = self.body(**given).last_hidden_state
        mask = given["attention_mask"][..., None]
        return self.last(self.drop((states * mask).sum(1) / mask.sum(1))).float()

    def chances(self, texts, at_once=96):
        self.eval()
        order = sorted(range(len(texts)), key=lambda i: len(texts[i]))
        out = np.zeros((len(texts), 12), dtype=np.float32)
        begin = time.time()
        with torch.inference_mode(), fast:
            for at in range(0, len(order), at_once):
                some = order[at : at + at_once]
                out[some] = torch.sigmoid(self([texts[i] for i in some])).numpy()
                if at // at_once % 500 == 499:
                    print("labelled", at, "of", len(order), round(time.time() - begin), "s", flush=True)
        self.train()
        return out


def teacher():
    keep = {"civil": 0.33, "letters": 0.25}
    rows = [row for row in lines("labelled.jsonl") if any(row["y"]) or random.random() < keep.get(row["s"], 1)]
    work = json.load(open(f"{MADE}/work.json", encoding="utf-8"))
    random.shuffle(rows)
    batches = []
    for at in range(0, len(rows), 1600):
        some = sorted(rows[at : at + 1600], key=lambda row: len(row["t"]))
        batches += [some[i : i + 32] for i in range(0, len(some), 32)]
    random.shuffle(batches)
    model = Teacher()
    model.body.embeddings.word_embeddings.weight.requires_grad = False
    learn = torch.optim.AdamW([{"params": [p for p in model.body.parameters() if p.requires_grad], "lr": 5e-5}, {"params": model.last.parameters(), "lr": 1e-3}], weight_decay=0.01)
    pace = torch.optim.lr_scheduler.LambdaLR(learn, lambda step: min(1, (step + 1) / 300) * max(0.02, 1 - step / len(batches)))
    model.train()
    for step, batch in enumerate(batches):
        wanted = torch.tensor([[math.nan if value is None else value for value in row["y"]] for row in batch], dtype=torch.float32)
        weight = (~torch.isnan(wanted)) * torch.tensor([row["w"] for row in batch])[:, None]
        with fast:
            given = model([row["t"] for row in batch])
        loss = (F.binary_cross_entropy_with_logits(given, torch.nan_to_num(wanted), reduction="none") * weight).sum() / weight.sum()
        loss.backward()
        torch.nn.utils.clip_grad_norm_(model.parameters(), 1.0)
        learn.step()
        pace.step()
        learn.zero_grad()
        if step % 400 == 399:
            look(model.chances([one["text"] for one in work]), work, f"{step + 1} of {len(batches)}")
    torch.save(model.state_dict(), f"{MADE}/teacher.pt")
    look(model.chances([one["text"] for one in work]), work, "done")


def label():
    model = Teacher()
    model.load_state_dict(torch.load(f"{MADE}/teacher.pt"))
    for name in ("labelled", "not-labelled"):
        np.save(f"{MADE}/{name}.chances.npy", model.chances([row["t"] for row in lines(f"{name}.jsonl")]))


# ── the small model ─────────────────────────────────────────────────────────


class Texts:
    """What features.ts wrote of a file: the rows of each word of each text."""

    def __init__(self, name):
        self.rows = torch.from_numpy(np.fromfile(f"{MADE}/{name}.rows", dtype=np.uint32).astype(np.int64))
        words = np.fromfile(f"{MADE}/{name}.words", dtype=np.uint8).astype(np.int64)
        self.texts = np.fromfile(f"{MADE}/{name}.texts", dtype=np.uint8).astype(np.int64)
        self.word_at = np.concatenate([[0], np.cumsum(words)])
        self.text_at = np.concatenate([[0], np.cumsum(self.texts)])

    def batch(self, some):
        """The rows of these texts, where each word begins, and which word stands where in a table of texts by words."""
        longest = max(1, int(self.texts[some].max()))
        rows, starts, places, at = [], [], [], 0
        for i, text in enumerate(some):
            first, last = self.text_at[text], self.text_at[text + 1]
            begin, end = self.word_at[first], self.word_at[last]
            rows.append(self.rows[begin:end])
            starts.append(torch.from_numpy(self.word_at[first:last] - begin + at))
            places.append(torch.arange(last - first) + i * longest)
            at += end - begin
        return torch.cat(rows), torch.cat(starts), torch.cat(places), longest


class Student(torch.nn.Module):
    def __init__(self):
        super().__init__()
        self.rows = torch.nn.EmbeddingBag(ROWS, WIDE, mode="sum", sparse=False)
        torch.nn.init.normal_(self.rows.weight, std=0.05)
        self.first = torch.nn.Conv1d(WIDE, INNER, 3, padding=1)
        self.second = torch.nn.Conv1d(INNER, INNER, 3, padding=2, dilation=2)
        self.last = torch.nn.Linear(INNER * 2, 12)

    def forward(self, rows, starts, places, longest, count, drop=0.0):
        sizes = torch.diff(torch.cat([starts, torch.tensor([len(rows)])]))
        if drop > 0:
            keep = (torch.rand(len(rows)) > drop).float()
            words = self.rows(rows, starts, per_sample_weights=keep)
        else:
            words = self.rows(rows, starts)
        words = words / sizes.clamp(min=1).sqrt()[:, None]
        table = torch.zeros(count * longest, WIDE).index_copy(0, places, words).view(count, longest, WIDE)
        mask = torch.zeros(count * longest).index_fill(0, places, 1.0).view(count, 1, longest)
        near = F.relu(self.first(table.transpose(1, 2))) * mask
        far = F.relu(self.second(near)) * mask
        both = torch.cat([far.max(2).values, far.sum(2) / mask.sum(2).clamp(min=1)], 1)
        return self.last(F.dropout(both, 0.2, self.training))


def student():
    minutes = float(sys.argv[4]) if len(sys.argv) > 4 else 20
    work = json.load(open(f"{MADE}/work.json", encoding="utf-8"))
    known, other = Texts("labelled"), Texts("not-labelled")
    labelled = lines("labelled.jsonl")
    wanted = torch.tensor([[math.nan if value is None else value for value in row["y"]] for row in labelled], dtype=torch.float32)
    thought = torch.from_numpy(np.load(f"{MADE}/labelled.chances.npy"))
    # where the source says nothing, the teacher does; and where it does, a little of what the teacher thinks stays
    wanted = torch.where(torch.isnan(wanted), thought, 0.8 * wanted + 0.2 * thought)
    thought = torch.from_numpy(np.load(f"{MADE}/not-labelled.chances.npy"))
    made = torch.tensor([{"made": 3.0}.get(row["s"], 1.0) for row in labelled])
    # of what nobody labelled, whatever the teacher takes for something is seen more often
    worth = 0.25 + 4 * thought.max(1).values
    # `pack.ts` finds out with these from which chance on a sentence counts, so the model never sees them
    made[::HELD_BACK] = 0
    worth[::HELD_BACK] = 0
    model = Student()
    learn = torch.optim.AdamW([{"params": model.rows.parameters(), "weight_decay": 0.0}, {"params": [p for n, p in model.named_parameters() if not n.startswith("rows")], "weight_decay": 0.02}], lr=3e-3)
    begin, step, loss_now = time.time(), 0, 0.0
    looked = Texts("work")
    model.train()
    while (gone := (time.time() - begin) / 60 / minutes) < 1:
        for group in learn.param_groups:
            group["lr"] = 3e-3 * min(1, (step + 1) / 200) * max(0.01, 1 - gone)
        texts, answers, weights = (known, wanted, made) if step % 2 == 0 else (other, thought, worth)
        some = torch.multinomial(weights, 256, replacement=True).numpy() if len(weights) < 1 << 24 else np.random.randint(0, len(weights), 256)
        some = some[texts.texts[some] > 0]
        given = model(*texts.batch(some), len(some), drop=0.1)
        loss = F.binary_cross_entropy_with_logits(given, answers[some])
        loss.backward()
        torch.nn.utils.clip_grad_norm_(model.parameters(), 1.0)
        learn.step()
        learn.zero_grad()
        loss_now = 0.99 * loss_now + 0.01 * loss.item()
        step += 1
        if step % 1000 == 0:
            model.eval()
            with torch.inference_mode():
                chances = torch.sigmoid(model(*looked.batch(np.arange(len(work))), len(work))).tolist()
            look(chances, work, f"{step} {loss_now:.4f} {gone:.2f}")
            model.train()
    model.eval()
    torch.save(model.state_dict(), f"{MADE}/student.pt")
    rows = model.rows.weight.detach().numpy()
    scale = np.maximum(np.abs(rows).max(0), 1e-8) / 127
    np.round(rows / scale).astype(np.int8).tofile(f"{MADE}/student.rows.bin")
    # a layer of torch is `out, in, place`; the program reads `place, in, out`
    parts = {
        "scale": scale, "first": model.first.weight.permute(2, 1, 0), "firstPlus": model.first.bias, "second": model.second.weight.permute(2, 1, 0), "secondPlus": model.second.bias,
        "last": model.last.weight.T, "lastPlus": model.last.bias,
    }
    numbers = {name: np.asarray(part.detach() if isinstance(part, torch.Tensor) else part, dtype=np.float32).reshape(-1).tolist() for name, part in parts.items()}
    json.dump({"wide": WIDE, "inner": INNER, **numbers}, open(f"{MADE}/student.json", "w"))


{"teacher": teacher, "label": label, "student": student}[STEP]()
