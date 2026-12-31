# How well recorded meetings are written down (DRD-14, SWI-3)

Two programs measure the speech models of [recorded meetings](../../../../docs/adr/0029-recorded-meetings.md) in the process and with the
limits of the product: how many words are right, who said them, how long it takes and how much memory it needs. Everything that is said
is made up, and so are the voices.

```sh
bun run models:fetch-speech                                  # the models of the product, 733 MB
bun apps/platform-api/bench/recordings/speak.ts --voices <folder> --out talk.wav --minutes 30
bun apps/platform-api/bench/recordings/measure.ts talk.wav --said talk.wav.said.json --show
```

`speak.ts` needs a free voice for `sherpa-onnx`, which nobody commits here: a folder with `model.onnx`, `tokens.txt` and, for the English
one, `lexicon.txt`. Measured with `csukuangfj/vits-vctk` (`vits-vctk.onnx` as `model.onnx`; 109 voices, `--voice 10 --voice 30`) and, for
German, `csukuangfj/vits-mms-deu`, both on huggingface.co. `--text <file>` speaks a list of `{ "who": 0, "text": "…" }` of your own.

`measure.ts` takes any recording. Without `--said` it only tells time, memory and lines, and whether it cannot be written down.

## How it counts

- **Words right:** the fewest changes that make the written text of the said one, for each 100 words that were said. A word that nobody
  said counts as a mistake too. Capitals, punctuation, and digits instead of words do not.
- **Who spoke:** the share of the spoken time that stands with its own person. What the speakers are called does not matter.

## What was measured (31 December 2026)

On a machine with 4 processors, 2 threads, in the process of the product. "Who spoke" of the table is the share of all spoken time, so that pauses between two sentences of one
person cost two to four points; of the time that was written down, 98 % stand with their person in the half hour.

| Recording | Words right | Who spoke | Time for each minute | Memory at most |
|---|---|---|---|---|
| Half a minute, 2 people | 97.4 % of 155 | 95 % | 30 s, most of it for loading the models | 1.1 GB |
| 31 minutes, 2 people | 97.7 % of 7,487 | 96 % (51 % before the turns were cut where the voice changes) | 16 s | 2.1 GB |
| 3 hours, 2 people | 96.8 % of 43,509 | 98.8 % of the words; 3 speakers found where 2 spoke, the third beside 4 of 2,137 lines | 23 s, beside other work of the machine | 1.7 GB |
| Two people, one in English and one in German, half a minute | 98.8 % of 80 | 97 % | as above | 1.1 GB |
| Three talks with 2, 3 and 4 other voices, 11 to 13 minutes | not counted | 97 to 98 % | not counted | not counted |
| Silence, noise, music, 2 minutes each | no line is written | | 5 to 10 s | 1.0 GB |

What cannot be written down says so within a second: an empty file, a text or other bytes with the ending `.mp3`, half a video. A file that was cut off or has a hole is
written down as far as it can be heard, and one whose name has the wrong ending (`.mp4` for an MP3) is read as what it is.
