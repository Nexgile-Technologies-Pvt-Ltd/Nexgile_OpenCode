"""Trains the second model for harmful content (SAF-4), which reads the sentences that the small one is not sure of. `README.md` beside this file says
how to run it.

It is cut out of the larger model that `train.py teacher` made: four of its twelve layers, half of the numbers inside of each, and only the pieces of
words that the texts have. Then it learns what the larger one says, for an hour and a quarter on four cores.

    python scripts/harmful-content/second.py <folder of prepare.py> <folder of the open model> [<minutes>]

When it has learned single sentences, it goes on with what `vary.py` made of them: sentences inside of longer ones, and with mistakes.

    python scripts/harmful-content/second.py <folder of prepare.py> go-on [<minutes>] [<how much of the numbers before stays>]

When only some sentences are new, the mean of the numbers before and after (0.5) knows them as well, and forgets less.
"""

import json
import math
import random
import sys
import time

import numpy as np
import torch
import torch.nn.functional as F
from tokenizers import Tokenizer, models, pre_tokenizers

MADE, OPEN = sys.argv[1:3]
GOES_ON = OPEN == "go-on"
MINUTES = float(sys.argv[3]) if len(sys.argv) > 3 else 75
STAYS = float(sys.argv[4]) if len(sys.argv) > 4 else 0
SUBJECTS = ("hate", "threats", "sexual", "self_harm")
LAYERS, HEADS, WIDE, BETWEEN, THIN = (0, 3, 7, 11), 12, 384, 768, 128
PIECES_MOST = 96  # `second/tokens.ts`
HELD_BACK, AT_ONCE = 50, 48
PADDING, BEGIN, END, UNKNOWN = range(4)
random.seed(5)
torch.manual_seed(5)
np.random.seed(5)
fast = torch.autocast("cpu", dtype=torch.bfloat16)


def lines(name):
    with open(f"{MADE}/{name}", encoding="utf-8") as file:
        return [json.loads(line) for line in file if line.strip()]


def look(chances, work, title):
    """How the sentences to work with come out: found with the right subject, and taken for something without being it."""
    out = [title]
    for sure in (0.3, 0.4, 0.5, 0.6, 0.7):
        harmful = [i for i, one in enumerate(work) if one["subject"]]
        found = sum(chances[i][SUBJECTS.index(work[i]["subject"]) * 3] >= sure for i in harmful)
        wrong = sum(max(chances[i][0::3]) >= sure for i, one in enumerate(work) if not one["subject"])
        out.append(f"{sure}: {found}/{len(harmful)} {wrong}/{len(work) - len(harmful)}")
    print(" | ".join(out), flush=True)


# ── the pieces of words ─────────────────────────────────────────────────────


def small_tokenizer(texts):
    """The tokenizer of the open model with only the pieces that the texts have, and where each stood in the large one."""
    whole = Tokenizer.from_file(f"{OPEN}/tokenizer.json")
    vocab = json.load(open(f"{OPEN}/tokenizer.json", encoding="utf-8"))["model"]["vocab"]
    often = np.zeros(len(vocab), dtype=np.int64)
    for some in texts:
        for at in range(0, len(some), 20_000):
            for one in whole.encode_batch(some[at : at + 20_000], add_special_tokens=False):
                np.add.at(often, one.ids, 1)
    # the last one of the large tokenizer is a sign for blanks to fill in
    keep = [i for i in range(4, len(vocab) - 1) if often[i] >= 4 or (often[i] >= 1 and len(vocab[i][0].replace("▁", "")) <= 1)]
    pieces = [("<pad>", 0.0), ("<s>", 0.0), ("</s>", 0.0), ("<unk>", 0.0)] + [tuple(vocab[i]) for i in keep]
    return tokenizer_of(pieces), pieces, [1, 0, 2, 3] + keep, torch.tensor([1.0] * 4 + [float(often[i]) for i in keep])


def tokenizer_of(pieces):
    small = Tokenizer(models.Unigram(pieces, unk_id=UNKNOWN))
    small.pre_tokenizer = pre_tokenizers.Metaspace(replacement="▁", prepend_scheme="always")
    return small


def cut(tokenizer, texts):
    out = []
    for at in range(0, len(texts), 20_000):
        out += [np.array([BEGIN] + one.ids[: PIECES_MOST - 2] + [END], dtype=np.int32) for one in tokenizer.encode_batch(texts[at : at + 20_000])]
    return out


# ── the model ───────────────────────────────────────────────────────────────


def linear(weight, plus):
    out = torch.nn.Linear(weight.shape[1], weight.shape[0])
    out.weight.data, out.bias.data = weight.float().clone(), plus.float().clone()
    return out


def even(weight, plus):
    out = torch.nn.LayerNorm(WIDE, eps=1e-6)
    out.weight.data, out.bias.data = weight.float().clone(), plus.float().clone()
    return out


class Layer(torch.nn.Module):
    def __init__(self, state, number):
        super().__init__()
        both = lambda name: [state[f"body.encoder.layer.{number}.{name}.{part}"] for part in ("weight", "bias")]
        self.q, self.k, self.v = (linear(*both(f"attention.self.{name}")) for name in ("query", "key", "value"))
        self.o = linear(*both("attention.output.dense"))
        (up, up_plus), (down, down_plus) = both("intermediate.dense"), both("output.dense")
        best = (up.norm(dim=1) * down.norm(dim=0)).topk(BETWEEN).indices.sort().values
        self.up, self.down = linear(up[best], up_plus[best]), linear(down[:, best], down_plus)
        self.one, self.two = even(*both("attention.output.LayerNorm")), even(*both("output.LayerNorm"))

    def forward(self, x, mask, drop):
        texts, pieces, _ = x.shape
        heads = lambda part: part(x).view(texts, pieces, HEADS, WIDE // HEADS).transpose(1, 2)
        near = F.scaled_dot_product_attention(heads(self.q), heads(self.k), heads(self.v), attn_mask=mask)
        x = self.one(x + F.dropout(self.o(near.transpose(1, 2).reshape(texts, pieces, WIDE)), drop, self.training))
        return self.two(x + F.dropout(self.down(F.gelu(self.up(x), approximate="tanh")), drop, self.training))


class Second(torch.nn.Module):
    def __init__(self, state, kept, often):
        super().__init__()
        whole = state["body.embeddings.word_embeddings.weight"][kept].float()
        weight = often.sqrt()
        mean = (whole * weight[:, None]).sum(0) / weight.sum()
        # the directions in which the pieces differ most
        thin = torch.linalg.eigh(((whole - mean).T * weight) @ (whole - mean)).eigenvectors[:, -THIN:]
        self.rows = torch.nn.Embedding.from_pretrained((whole - mean) @ thin, freeze=False)
        self.widen = linear(thin, mean + state["body.embeddings.token_type_embeddings.weight"][0].float())
        self.places = torch.nn.Parameter(state["body.embeddings.position_embeddings.weight"][:PIECES_MOST].float().clone())
        self.start = even(state["body.embeddings.LayerNorm.weight"], state["body.embeddings.LayerNorm.bias"])
        self.layers = torch.nn.ModuleList(Layer(state, number) for number in LAYERS)
        self.last = linear(state["last.weight"], state["last.bias"])

    def forward(self, pieces, drop=0.0):
        mask = pieces != PADDING
        x = self.start(self.widen(self.rows(pieces)) + self.places[: pieces.shape[1]])
        for layer in self.layers:
            x = layer(x, mask[:, None, None, :], drop)
        there = mask[..., None].float()
        return self.last(F.dropout((x * there).sum(1) / there.sum(1), drop, self.training)).float()


def table(some, rows):
    out = np.full((len(some), max(len(rows[i]) for i in some)), PADDING, dtype=np.int64)
    for j, i in enumerate(some):
        out[j, : len(rows[i])] = rows[i]
    return torch.from_numpy(out)


def chances(model, rows):
    model.eval()
    order = sorted(range(len(rows)), key=lambda i: len(rows[i]))
    out = np.zeros((len(rows), 12), dtype=np.float32)
    with torch.inference_mode(), fast:
        for at in range(0, len(order), 256):
            out[order[at : at + 256]] = torch.sigmoid(model(table(order[at : at + 256], rows))).numpy()
    model.train()
    return out


def write(model, pieces):
    """`second.numbers`: all numbers one behind the other. `second.json`: which they are."""
    names = ["rows.weight", "widen.weight", "widen.bias", "places", "start.weight", "start.bias"]
    names += [f"layers.{n}.{part}.{what}" for n in range(len(LAYERS)) for part in ("q", "k", "v", "o", "one", "up", "down", "two") for what in ("weight", "bias")]
    names += ["last.weight", "last.bias"]
    state = model.state_dict()
    assert sorted(names) == sorted(state)
    with open(f"{MADE}/second.numbers", "wb") as file:
        for name in names:
            file.write(state[name].float().contiguous().numpy().astype("<f4").tobytes())
    head = {"layers": len(LAYERS), "heads": HEADS, "shapes": {name: list(state[name].shape) for name in names}, "names": [name for name, _ in pieces], "worth": [worth for _, worth in pieces]}
    json.dump(head, open(f"{MADE}/second.json", "w", encoding="utf-8"), ensure_ascii=False)


def read_again():
    """What `write` wrote."""
    head = json.load(open(f"{MADE}/second.json", encoding="utf-8"))
    numbers = torch.from_numpy(np.fromfile(f"{MADE}/second.numbers", dtype="<f4").copy())
    state, at = {}, 0
    for name, shape in head["shapes"].items():
        size = math.prod(shape)
        state[name] = numbers[at : at + size].view(shape)
        at += size
    return state, list(zip(head["names"], head["worth"]))


def main():
    names = ("labelled", "not-labelled", "work") + (("varied", "work-varied") if GOES_ON else ())
    texts = {name: lines(f"{name}.written.jsonl") for name in names}
    if GOES_ON:
        state, pieces = read_again()
        tokenizer = tokenizer_of(pieces)
        # only the shape counts here: the numbers come from what was written
        kept, often = list(range(len(pieces))), torch.ones(len(pieces))
    else:
        tokenizer, pieces, kept, often = small_tokenizer([texts["labelled"], texts["not-labelled"]])
    rows = {name: cut(tokenizer, some) for name, some in texts.items()}
    print(len(pieces), "pieces", flush=True)
    work = json.load(open(f"{MADE}/work.json", encoding="utf-8"))
    labelled = lines("labelled.jsonl")
    wanted = torch.tensor([[math.nan if value is None else value for value in row["y"]] for row in labelled], dtype=torch.float32)
    thought = torch.from_numpy(np.load(f"{MADE}/labelled.chances.npy"))
    wanted = torch.where(torch.isnan(wanted), thought, 0.7 * wanted + 0.3 * thought)
    other = torch.from_numpy(np.load(f"{MADE}/not-labelled.chances.npy"))
    made = np.array([{"made": 3.0}.get(row["s"], 1.0) for row in labelled])
    worth = 0.25 + 4 * other.max(1).values.numpy()
    # `pack.ts` finds out with these from which chance on a sentence counts, so the model never sees them
    made[::HELD_BACK] = 0
    worth[::HELD_BACK] = 0
    sides = [("labelled", wanted, np.cumsum(made) / made.sum()), ("not-labelled", other, np.cumsum(worth) / worth.sum())]

    if GOES_ON:
        # what it knows already comes back now and then, so that it does not forget it
        varied = torch.from_numpy(np.load(f"{MADE}/varied.wanted.npy"))
        sides += [("varied", varied, np.arange(1, len(varied) + 1) / len(varied))] * 3

    model = Second(torch.load(f"{MADE}/teacher.pt"), kept, often)
    if GOES_ON:
        model.load_state_dict(state)
    body = [value for name, value in model.named_parameters() if name.startswith("layers")]
    rest = [value for name, value in model.named_parameters() if not name.startswith("layers")]
    top = 1.2e-4 if GOES_ON else 2e-4
    learn = torch.optim.AdamW([{"params": body, "top": top}, {"params": rest, "top": 2 * top}], lr=top, weight_decay=0.01)
    model.train()
    begin, step, loss_now, waiting = time.time(), 0, 0.0, []
    while (gone := (time.time() - begin) / 60 / MINUTES) < 1:
        for group in learn.param_groups:
            group["lr"] = group["top"] * min(1, (step + 1) / 300) * max(0.01, 1 - gone)
        if not waiting:
            # texts of about the same length go together, so that little is filled up
            for name, answers, up_to in sides:
                some = np.searchsorted(up_to, np.random.rand(AT_ONCE * 20)).clip(0, len(rows[name]) - 1).tolist()
                some.sort(key=lambda i: len(rows[name][i]))
                waiting += [(name, answers, some[i : i + AT_ONCE]) for i in range(0, len(some), AT_ONCE)]
            random.shuffle(waiting)
        name, answers, some = waiting.pop()
        with fast:
            given = model(table(some, rows[name]), 0.05)
        loss = F.binary_cross_entropy_with_logits(given, answers[some])
        loss.backward()
        torch.nn.utils.clip_grad_norm_(model.parameters(), 1.0)
        learn.step()
        learn.zero_grad()
        loss_now = 0.99 * loss_now + 0.01 * loss.item()
        step += 1
        if step % 500 == 0:
            look(chances(model, rows["work"]), work, f"{step} {loss_now:.4f} {gone:.2f}")
            if GOES_ON:
                look(chances(model, rows["work-varied"]), work * (len(rows["work-varied"]) // len(work)), "  in longer ones, and with mistakes")
    if GOES_ON and STAYS > 0:
        model.load_state_dict({name: STAYS * state[name] + (1 - STAYS) * value for name, value in model.state_dict().items()})
    write(model, pieces)
    look(chances(model, rows["work"]), work, "done")


main()
