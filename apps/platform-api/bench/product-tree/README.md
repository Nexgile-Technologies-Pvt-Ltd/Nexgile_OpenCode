# Measurements for the tree of a product

How good the tree is with which a long run begins (WHL-1, #2244;
[how the tree is made](../../../../docs/specs/recovery-runs.md#how-the-tree-is-made)), with a real model. The parts, the prompts, the
checks and the count are those of the product (`src/specs/recovery`, `@nexgile/spec-model/product-reading`). Only the queue,
the Git host and the database are left out.

```sh
cd apps/platform-api
DEEPSEEK_API_KEY=... bun bench/product-tree/tree.ts --code <folder> [--code <folder>] [--documents <folder or file>] [--keep <folder>] [--out tree.json]
```

`--code` is one repository each. `--quick` reads the code and compares, `--model` reads the documents and makes the tree; `--address` and
`--key` (the name of a variable) name another vendor. `--thinking code=low,tree=high` lets a step think. `--keep <folder>` keeps the answers by their
questions, so that a run that broke off, or a prompt that was changed for one step only, is not paid for twice. `--dry` counts the files and
the parts and asks nobody. Only a key of your own counts, never one of a customer: the code is sent to the vendor.

**Give the model neither the answer sheet nor the README of the material** (`docs/test-scenarios/depth/answers.json`): copy the shop without them.

## Measured on 2026-12-30

`deepseek-flash` for the code and the comparison, `deepseek-v4-pro` for the documents and the tree, nobody thinks.

| Product | Files, of them code | Documents | Time to the tree | Cost |
|---|---|---|---|---|
| The made-up shop (`docs/test-scenarios/depth/shop`) | 127, 107 | 22 | 38 to 53 s | 0.08 to 0.11 USD |
| An open-source shop with Chinese comments, Java | 782, 533 | 1 | about 40 s | 0.12 USD |
| An open-source register of births and deaths, TypeScript | 3,166, 1,557 | 37 | about 2 minutes | 0.40 USD |

Each file has exactly one place in all of them. The shop has 15 features on its answer sheet; nine runs found 131 of
the 135 (97 %), the last three of them, with the prompts as they are, 44 of 45. What was missing: the page of delivery prices went to an overview
page of the handbook, the message to the growers to the messages of the customers, and setting goods aside was only named by what happens after it
("Stock coming back").

**Names:** none is the name of a folder. Three fresh readers who saw nothing but the names were asked which of them they do not understand; a name
counts as unclear when two of the three say so. Before the prompt said what a feature is called: 7 of 145. After it: 3 of 91, all three for the
shop's own word for its warehouse ("Stock in the hall"). Two of 189 in the largest tree still hold a word for how code is built after both rounds
("Storing and retrieving files through the S3 API").

**In the application** each question goes through the queue and a machine of the project, and as many run at the same time as the organisation may
have agents less one (two by default, at most six), so the tree of the shop takes about five minutes there, not one. A connection to a server of one's
own (`pi_compat`), such as the one of `bun run oss:harness`, cannot say that a model should not think. A model that thinks by itself then takes about
three times as long.

## What we learned

- **Thinking is no help here and costs all of the time.** At the level that the vendor sets by itself the tree of about 100 findings did not end within nine minutes, and
  a part of 54 files took two minutes, 85 % of it thinking. `low` was hardly less. Without it the whole shop takes 50 seconds.
- **So the answer itself has to hold what is weighed.** Asked for differences, the model without thinking invents some or finds none. Asked to write for each question what
  the document says, what the code says and then whether both can be true (`same` too), it finds most planted ones. The same with what a page of the handbook is (`pieces`), and with the
  code and the documents of one thing side by side (`sorted`).
- **Examples come back word for word.** With examples from a shop the tree of the shop took their names over, whatever the code said. The examples in the
  prompts are now from other trades.
- **One question for each round.** Names, places and what one reader held apart fit into one. Whether a chapter and some code are the same feature needs a round of its own.
- **Ask for keys and show one.** "The findings of the code" brought names of files and of features. "By the letters and the number with which their lines begin (`a1`)" brought keys.
- **Do not ask about what the server knows.** Nobody has to say of 30 chapters without code that they have none: that was 50 of 60 differences of the largest system.
- **A long answer has a slip now and then**: a bracket too many, a colon that is missing, the tag of the block once more around it. It costs one entry, not the answer.
- Read the trees, not only the numbers. All of the above was found that way.
