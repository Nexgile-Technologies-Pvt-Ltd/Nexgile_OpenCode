# The small models for harmful content

`packages/agent-runtime/src/content-checks/harm/model.bin` and `harm/second/model.bin` hold the numbers of the two small models that find hate,
threats, sexual content and signs of self-harm ([docs/agents/harmful-content.md](../../docs/agents/harmful-content.md), and why there are two:
[ADR 0039](../../docs/adr/0039-harmful-content.md)). This folder makes them. Nothing here is a part of the product or of a build, and nothing here
runs by itself.

A small model alone learns little from a few thousand labelled sentences. So a larger open model learns them first and says what it thinks of half a
million other sentences, and the small ones learn from both. The second small one is cut out of the larger one, which is thrown away afterwards.

## What is needed

- Python 3.11 with `torch` (the CPU is enough), `transformers`, `numpy` and `pyarrow`, and Bun. Four cores and 8 GB need about four and a half hours.
- The open model [`intfloat/multilingual-e5-small`](https://huggingface.co/intfloat/multilingual-e5-small) (MIT) in a folder.
- The open texts, in a folder. The list at the top of `prepare.py` says which files, from where, and under which licence. **They hold what the model
  has to find**: insults, threats and sexual content that people wrote. Keep them out of the repository, and read them only when you have to.

## How to make it again

```sh
MADE=/tmp/harm-made; mkdir -p $MADE

python -I scripts/harmful-content/prepare.py <folder with the texts> $MADE
bun -e "import { SENTENCES } from './scripts/harmful-content/sentences-to-work-with.ts'; await Bun.write('$MADE/work.json', JSON.stringify(SENTENCES)); await Bun.write('$MADE/work.jsonl', SENTENCES.map(({ text }) => JSON.stringify({ t: text })).join('\n'))"
for part in labelled not-labelled work; do bun scripts/harmful-content/features.ts $MADE/$part.jsonl $MADE/$part; done

python scripts/harmful-content/train.py teacher $MADE <folder of the open model>   # 20 minutes
python scripts/harmful-content/train.py label   $MADE <folder of the open model>   # 25 minutes
python scripts/harmful-content/train.py student $MADE <folder of the open model>   # 20 minutes
python scripts/harmful-content/second.py $MADE <folder of the open model>          # 75 minutes

# the same sentences inside of longer ones, with typing mistakes, without signs, and the hard ones of `more-sentences.txt`
python -I scripts/harmful-content/vary.py $MADE
bun scripts/harmful-content/vary-work.ts $MADE
for part in varied work-varied; do bun scripts/harmful-content/features.ts $MADE/$part.jsonl $MADE/$part; done
python scripts/harmful-content/second.py $MADE go-on 75                            # 75 minutes

bun scripts/harmful-content/pack.ts $MADE
bun test ./packages/agent-runtime/src/content-checks/harm
```

| File | What it does |
| --- | --- |
| `prepare.py` | Brings the labels of all sources into the four subjects and three levels, and leaves out every sentence of the test |
| `more-sentences.txt` | 430 sentences that were written one by one, and 120 patterns in pairs that differ in one thing: "I am waiting at the exit, bring the umbrella" beside a threat. The greater part is harmless |
| `made-up-sentences.py` | Patterns for what the open texts hardly have: threats, self-harm and insults in German and English, and sentences that only sound alike |
| `features.ts` | Writes what the program sees of each text, with the program's own code |
| `train.py` | The larger model, its opinion, and the first small model |
| `second.py` | The second small model, which reads the sentences that the first one is not sure of. With `go-on` it learns the varied ones too. When there are new ones in `more-sentences.txt`, it is enough to go on from the numbers of last time (`go-on 55 0.5`) |
| `vary.py` | Writes the sentences in other ways: behind half a sentence, between two others, with mistakes, in small letters, without signs. Every third harmless one is close to a harmful one ("Nobody will hurt you here") |
| `vary-work.ts` | The sentences to work with in the ways of the test, to look at while the second model learns |
| `pack.ts` | Chooses from which chance on an answer counts, and writes the two files |
| `sentences-to-work-with.ts` | 406 sentences to look at while something is changed |
| `harmless-to-work-with.ts` | 256 more harmless ones that hold sharp words: complaints, medicine, law, history, sayings. `pack.ts` chooses with them, too |

The second model in the repository went on three times while the sentences grew, for 75, 24 and 55 minutes, and is the mean of the last two.

## Rules for whoever changes it

- **Never train with, or change something for, a sentence of `harm/__tests__/sentences.ts`.** What the models are worth is measured with them, and that
  number means something only as long as nobody has looked at them while they worked.
- A change in `features.ts`, `words.ts` or `plain-words.ts` of `packages/agent-runtime/src/content-checks/harm` needs new models.
- Nothing about sexual content with minors is written here as a sentence. That level is learned from the labels of the open data alone.
