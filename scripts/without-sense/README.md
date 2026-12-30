# The small model for text without sense

`packages/agent-runtime/src/content-checks/sense/model.bin` holds the numbers of the small model that tells random letters from words
([docs/agents/only-these-topics.md](../../docs/agents/only-these-topics.md)). This folder makes it. Nothing here is a part of the product or of a
build, and nothing here runs by itself.

The model knows no words. It sees which groups of one to four letters a word has, with its beginning and its end, and has a number for each group. It
learns these numbers from real sentences in 60 languages on one side, and from nonsense that a program makes up on the other: fingers that run over the
keys of eleven keyboards, letters by chance, words with their letters thrown into another order. The rest of the check is rules: rows of signs and of
little pictures, the same again and again, letters that a wrong encoding has broken, and all that only looks strange, such as numbers of articles, code,
tables and names (`sense/judge.ts`).

## How to make it again

Bun and one core are enough. It takes about four minutes and 2 GB of memory.

```sh
bash scripts/without-sense/get.sh /tmp/without-sense            # loads the open texts, 170 MB
ROUNDS=4 bun scripts/without-sense/train.ts /tmp/without-sense  # makes the model, and says what it is worth
bun test ./packages/agent-runtime/src/content-checks/sense
```

| File | What it does |
| --- | --- |
| `get.sh` | Loads the open texts |
| `texts.ts` | Reads them, and keeps one sentence in twenty back. Six languages are kept back as a whole: they show how the model takes one that it has never seen |
| `nonsense.ts` | Makes up nonsense |
| `short-words.txt` | Short words of many languages, abbreviations, and what people write in a chat: "ok thx", "bzgl.", "pls" |
| `train.ts` | Learns, writes the file, and prints how many of the sentences that were kept back are called nonsense. `SHOW=1` prints them, `TO=<file>` writes to another place |
| `choose-test.ts` | Writes the 5,000 real sentences of the test out of those that were kept back |

What the model sees of a word is in `sense/features.ts`, which the training and the Runtime share: a change there needs a new model.

## Rules for whoever changes it

- **Never train with a sentence of `sense/__tests__`, and change nothing for a single one of them.** What the model is worth is measured with them. When
  a whole kind of text is wrong there, repair the kind: more open texts of that language, or a rule for that kind of text. Then choose the 5,000
  sentences anew.
- A wrong alarm is worse than nonsense that goes through: a person whose message is not taken is annoyed, and nonsense costs one answer.

## Where the texts come from

[NOTICE](../../NOTICE) names them too. Sentences of the first four are in the repository, in the test, unchanged.

| Texts | Licence |
| --- | --- |
| [Tatoeba](https://tatoeba.org), sentences in 40 languages | CC BY 2.0 FR |
| [MASSIVE 1.1](https://github.com/alexa/massive), made by Amazon: what people say to a voice assistant, in 51 languages | CC BY 4.0 |
| [CLINC150](https://github.com/clinc/oos-eval), by Stefan Larson and others: what people ask an assistant | CC BY 3.0 |
| [BANKING77](https://github.com/PolyAI-LDN/task-specific-datasets), made by PolyAI: what people ask a bank | CC BY 4.0 |
| [GeoNames](https://www.geonames.org), names of places in the whole world and in Great Britain | CC BY 4.0 |
