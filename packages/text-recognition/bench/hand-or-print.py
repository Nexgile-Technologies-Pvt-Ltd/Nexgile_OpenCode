#!/usr/bin/env python3
"""Teaches the small model that tells a line written by hand from a printed one (BLD-4): `src/pieces/here/hand.onnx`.

  python3 hand-or-print.py <fonts> <texts> <out.onnx>

<fonts>: a folder with `hand-*.ttf` and `print-*.ttf`. The model in the repository has learned from 96 hands and 292 printed fonts of Google Fonts (all under
the Open Font License or the Apache License), without the 12 hands and the 3 printed fonts of the test pages (`src/pieces/test-pages/LICENCES.md`).
<texts>: files with English and German text, of which only the words are taken. Needs numpy, Pillow and torch. It takes 25 minutes on four processors, and
nothing of it is part of the product.

A line comes in as ink from 0 to 1, 32 dots high and as wide as it is. A short one is repeated. What comes out is more than 0 for a hand.
Every eighth font is kept apart: of 3,000 lines in those fonts, 94.5 percent came out right (91.7 of the hands, 97.4 of the prints).
"""
import glob, os, random, re, sys

import numpy as np
import torch
import torch.nn as nn
import torch.nn.functional as F
from PIL import Image, ImageDraw, ImageFilter, ImageFont

HEIGHT = 32
LINES, LINES_APART, ROUNDS, AT_ONCE = 36_000, 3_000, 5, 64
NAMES = ['Schulz', 'Petrov', 'Garcia', 'Weber', 'Nilsen', 'Adeyemi', 'Keller', 'Rossi', 'Dubois', 'Tanaka', 'Young', 'Zimmer']


def text(chance, words):
    kind = chance.random()
    if kind < .12:
        return str(chance.randint(1, 9999))
    if kind < .2:
        return f'{chance.randint(1, 28)}.{chance.randint(1, 12)}.{chance.randint(2019, 2029)}'
    if kind < .27:
        return f"{chance.randint(1, 9999)},{chance.randint(0, 99):02d} {chance.choice(['EUR', 'USD', 'kg', 'm', 'Stk'])}"
    count, at = chance.choice([1, 1, 2, 2, 3, 4, 5, 6]), chance.randrange(len(words) - 8)
    said = [chance.choice(words) for _ in range(count)] if chance.random() < .5 else words[at:at + count]
    if chance.random() < .3:
        said.append(chance.choice(NAMES))
    if chance.random() < .25:
        said.insert(0, str(chance.randint(1, 40)))
    if chance.random() < .05:
        said = [word.upper() for word in said]
    return ' '.join(said)


def line(chance, fonts, words, is_hand):
    """One line as a scan or a photo shows it."""
    while True:
        size = chance.randint(24, 60)
        font, said = ImageFont.truetype(chance.choice(fonts), size), text(chance, words)
        if not 8 <= font.getlength(said) <= size * 26:
            continue
        picture = Image.new('L', (int(font.getlength(said) * 1.35) + 80, size * 4), 0)
        draw, x, y = ImageDraw.Draw(picture), 30.0, size * 4 * .62
        if is_hand:
            slope, wobble = chance.uniform(-.015, .015), chance.uniform(0, .04) * size
            for letter in said:
                draw.text((x, y + chance.gauss(0, wobble) + slope * x), letter, fill=255, font=font, anchor='ls')
                x += font.getlength(letter) * chance.uniform(.96, 1.06) + (chance.uniform(0, .25) * size if letter == ' ' else 0)
        else:
            room = chance.choice([0, 0, 0, .05, .1]) * size
            for part in [said] if room == 0 else said:
                draw.text((x, y), part, fill=255, font=font, anchor='ls')
                x += font.getlength(part) + room
        box = picture.getbbox()
        if not box or box[2] - box[0] < 8 or box[3] - box[1] < 6:
            continue
        # each pen has its own width
        if chance.random() < .35:
            other = picture.filter(ImageFilter.MaxFilter(chance.choice([3, 3, 5])) if chance.random() < .6 else ImageFilter.MinFilter(3))
            if np.asarray(other, np.float32).sum() > np.asarray(picture, np.float32).sum() * .35:
                picture = other
        picture = picture.rotate(chance.gauss(0, .7), resample=Image.BILINEAR)
        box = picture.getbbox()
        more = [chance.uniform(0, .3) * (box[3] - box[1]) for _ in range(4)]
        picture = picture.crop((int(box[0] - more[0]), int(box[1] - more[1]), int(box[2] + more[2]), int(box[3] + more[3])))
        # the rule under it, or the frame of a table
        if chance.random() < .2:
            down = (chance.uniform(0, 1) if chance.random() < .5 else chance.choice([.02, .97])) * picture.height
            ImageDraw.Draw(picture).line((0, down, picture.width, down + chance.uniform(-2, 2)), fill=chance.randint(120, 255), width=chance.randint(1, 3))
        wide = max(16, min(640, round(picture.width * HEIGHT / picture.height)))
        picture = picture.resize((wide, HEIGHT), Image.BOX if picture.height > HEIGHT else Image.BILINEAR)
        if chance.random() < .5:
            picture = picture.filter(ImageFilter.GaussianBlur(chance.uniform(.2, 1.1)))
        ink = np.asarray(picture, np.float32) / 255
        if chance.random() < .15:
            ink = (ink > chance.uniform(.3, .6)).astype(np.float32)
        ink = ink * chance.uniform(.55, 1) + np.random.default_rng(chance.getrandbits(32)).normal(0, chance.uniform(0, .05), ink.shape)
        return np.clip(ink, 0, 1).astype(np.float32)


class HandOrPrint(nn.Module):
    def __init__(self):
        super().__init__()

        def step(before, after, by):
            return nn.Sequential(nn.Conv2d(before, after, 3, by, 1, bias=False), nn.BatchNorm2d(after), nn.ReLU())

        self.see = nn.Sequential(step(1, 16, 2), step(16, 32, 1), step(32, 32, 2), step(32, 48, 1), step(48, 48, 2), step(48, 64, 1), step(64, 64, (2, 1)),
                                 nn.Conv2d(64, 64, (2, 3), 1, (0, 1)), nn.ReLU())
        self.say = nn.Conv1d(64, 1, 1)

    def forward(self, lines):
        return self.say(self.see(lines).squeeze(2)).mean(2).squeeze(1)


def main(fonts, texts, out):
    chance, pick = random.Random(5), np.random.default_rng(1)
    words = re.findall(r"[A-Za-zÄÖÜäöüß][A-Za-zÄÖÜäöüß'-]{1,14}[.,]?", ' '.join(open(file, encoding='utf-8').read() for file in sorted(glob.glob(texts))))
    kinds = [sorted(glob.glob(os.path.join(fonts, f'{kind}-*.ttf'))) for kind in ('print', 'hand')]
    apart = [set(chance.sample(kind, max(10, len(kind) // 8))) for kind in kinds]

    def lines(count, is_apart):
        pools = [[font for font in kind if (font in some) == is_apart] for kind, some in zip(kinds, apart)]
        return [line(chance, pools[at % 2], words, at % 2 == 1) for at in range(count)], np.arange(count) % 2

    def part(some, wide, is_any):
        def one(ink):
            if ink.shape[1] < wide:
                return np.tile(ink, (1, wide // ink.shape[1] + 1))[:, :wide]
            at = int(pick.integers(0, ink.shape[1] - wide + 1)) if is_any else (ink.shape[1] - wide) // 2
            return ink[:, at:at + wide]
        return torch.from_numpy(np.stack([one(ink) for ink in some])[:, None])

    (to_learn, is_hand), (to_try, was_hand) = lines(LINES, False), lines(LINES_APART, True)
    net, steps = HandOrPrint(), ROUNDS * LINES // AT_ONCE
    learn = torch.optim.AdamW(net.parameters(), 3e-3, weight_decay=1e-3)
    pace = torch.optim.lr_scheduler.OneCycleLR(learn, 4e-3, total_steps=steps)
    for _ in range(ROUNDS):
        order = pick.permutation(LINES)
        for at in range(0, LINES - AT_ONCE + 1, AT_ONCE):
            some = order[at:at + AT_ONCE]
            said = net(part([to_learn[i] for i in some], int(pick.choice([64, 96, 160, 256])), True))
            loss = F.binary_cross_entropy_with_logits(said, torch.from_numpy(is_hand[some].astype(np.float32)) * .96 + .02)
            learn.zero_grad()
            loss.backward()
            learn.step()
            if pace.last_epoch < steps - 1:
                pace.step()
        net.eval()
        with torch.no_grad():
            said = np.concatenate([net(part(to_try[at:at + 128], 256, False)).numpy() for at in range(0, LINES_APART, 128)])
        net.train()
        print('right:', round(float(((said > 0) == (was_hand == 1)).mean()), 4), 'of the hands', round(float((said > 0)[was_hand == 1].mean()), 4), flush=True)
    net.eval()
    torch.onnx.export(net, torch.zeros(1, 1, HEIGHT, 160), out, input_names=['line'], output_names=['hand'], dynamic_axes={'line': {0: 'n', 3: 'width'}, 'hand': {0: 'n'}}, opset_version=17, dynamo=False)


if __name__ == '__main__':
    if len(sys.argv) != 4:
        sys.exit(__doc__)
    main(*sys.argv[1:])
