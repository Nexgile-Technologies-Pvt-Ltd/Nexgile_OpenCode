# The small models for harmful content

`packages/agent-runtime/src/content-checks/harm/model.bin` and `harm/second/model.bin` hold the numbers of the two small models that find hate,
threats, sexual content and signs of self-harm ([docs/agents/harmful-content.md](../../docs/agents/harmful-content.md), and why there are two:
[ADR 0039](../../docs/adr/0039-harmful-content.md)). This folder makes them. Nothing here is a part of the product or of a build, and nothing here
runs by itself.

A small model alone learns little from a few thousand labelled sentences. So a larger open model learns them first and says what it thinks of half a
million other sentences, and the small ones learn from both. The second small one is cut out of the larger one, which is thrown away afterwards.

## What is needed

- Python 3.11 with `torch` (the CPU is enough), `transformers`, `numpy` and `pyarrow`, and Bun. Four cores and 8 GB need about three hours.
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

bun scripts/harmful-content/pack.ts $MADE
bun test ./packages/agent-runtime/src/content-checks/harm
```

| File | What it does |
| --- | --- |
| `prepare.py` | Brings the labels of all sources into the four subjects and three levels, and leaves out every sentence of the test |
| `made-up-sentences.py` | Patterns for what the open texts hardly have: threats, self-harm and insults in German and English, and sentences that only sound alike |
| `features.ts` | Writes what the program sees of each text, with the program's own code |
| `train.py` | The larger model, its opinion, and the first small model |
| `second.py` | The second small model, which reads the sentences that the first one is not sure of |
| `pack.ts` | Chooses from which chance on an answer counts, and writes the two files |
| `sentences-to-work-with.ts` | 406 sentences to look at while something is changed |

## Rules for whoever changes it

- **Never train with, or change something for, a sentence of `harm/__tests__/sentences.ts`.** What the models are worth is measured with them, and that
  number means something only as long as nobody has looked at them while they worked.
- A change in `features.ts`, `words.ts` or `plain-words.ts` of `packages/agent-runtime/src/content-checks/harm` needs new models.
- Nothing about sexual content with minors is written here as a sentence. That level is learned from the labels of the open data alone.
