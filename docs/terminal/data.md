# Ask the company map from the terminal

`nexgile data` asks a question in words and shows the number that your organisation counts with: the page Ask of the web app, in a terminal and for a script. It is part of
[nexgile, the program for the terminal](https://github.com/Nexgile-Technologies-Pvt-Ltd/Nexgile_OpenCode/blob/main/docs/terminal/README.md). Issue USE-2 (#2466) built it.

```sh
nexgile login cloud https://app.example.com
nexgile data "turnover of December by country"
```

```text
  DE   168,200.10   ████████████████████
  FR   104,900.00   ████████████
  NL    81,400.00   ██████████

  Turnover in EUR (checked number) · December 2026 · ERP, just now · as Mia Member
  --json, --csv, --statement
```

- [What you need](#what-you-need) · [The answer](#the-answer) · [In a script](#in-a-script) · [What it ends with](#what-it-ends-with) · [On a build server](#on-a-build-server)
- [When something is wrong](#when-something-is-wrong) · [What goes where](#what-goes-where) · [How it works](#how-it-works)

## What you need

An organisation with a [company map](https://github.com/Nexgile-Technologies-Pvt-Ltd/Nexgile_OpenCode/blob/main/docs/cloud/company-map.md), and the right to ask its sources, which the role Editor has. `nexgile login cloud ADDRESS` signs this computer
in. If you signed in before this command was there, it says so, and the same sign-in asks you once more.

It asks the sources of your organisation, with your rights, and not a database on your own computer: for that one the agent writes a program as before.

## The answer

Where the question names an approved number, this number is used, and the line below the answer says **checked number**. Where the map has nothing for it, the answer says that it is not out
of the company map. Anything else that belongs beside the number stands there too: that you see only your own rows, that two systems do not say the same, or that two ways of counting differ.

When a word can mean several things, the program asks you which one you mean. In a script nobody answers, so it ends with 3 and names them.

| Option | What it does |
|---|---|
| `--json` | the answer for a program: every digit, what counted, and the statement |
| `--csv` | its lines as a file for a spreadsheet |
| `--semicolon` | with `--csv`: semicolons, and commas in the numbers, as Excel opens it in German and many other languages |
| `--statement` | under the answer also how it was asked, in both ways of counting |
| `--org NAME` | the organisation, when you can ask in several. `NEXGILE_ORG` does the same |

## In a script

```sh
nexgile data "turnover of December by country" --csv > turnover.csv
nexgile data "turnover of December by country" --json > turnover.json
echo "turnover of December" | nexgile data --json
```

The answer goes to the output, and everything else, such as why there is none, to the error output. With `--json` there is one object on one line, also when there is no answer. Only a call that is wrong (2) has
nothing there:

| Field | What it is |
|---|---|
| `answered` | `true`, or `false` with `why`, `message` and `instead`, which are questions that have an answer |
| `value` | the number as a text with all its digits, such as `"354500.10"`. `null` when there are `lines` |
| `lines` | `of`, the names of the line such as `["DE"]`, and its `value`. `null` for a single number |
| `unit`, `period` | such as `EUR` and `December 2026` |
| `number` | the `id` and `title` of the approved number that was used, or `null` |
| `counted` | everything out of the company map that it rests on |
| `counted_in` | `one way`, `two ways`, or `two ways that differ` |
| `counted_also_in` | the sources that only the second way asked, such as `["CRM"]`: another system says so too |
| `notes` | sentences that belong beside the number |
| `statements` | how it was asked |
| `sources`, `asked_at`, `map_at` | where, when, and with the map of which moment |
| `copies` | those of the sources that are copies of a database, such as `[{"source":"CRM","behind_seconds":7200}]`. `null` instead of the seconds: a little behind, and nobody can say how much |
| `is_cut` | there are more lines than an answer has |
| `organisation`, `as`, `question`, `id`, `model_cost_usd` | where and in whose name it was asked, and what the model cost |

## What it ends with

| Number | What happened |
|---|---|
| 0 | there is an answer |
| 2 | the call is wrong: an option that there is not, no question, or several organisations and none was named |
| 3 | this question has no answer, and the same one gets none again: the word means several things, nobody has said what it means, or the sources have nothing about it |
| 4 | you may not ask this: nobody is signed in, the organisation is none of yours, the map is not switched on, or the source is not open for you |
| 5 | the source, the model or the cloud does not answer now. Later it can work |
| 130 | somebody stopped it |

## On a build server

Put a token into the environment, and the address of the app beside it. No option takes a token, because the list of processes would show it.

```sh
export NEXGILE_TOKEN="$COMPANY_MAP_TOKEN" NEXGILE_API="https://app.example.com"
nexgile data "turnover of 2026-12 by country" --csv > turnover.csv
```

There are two kinds of [API tokens](https://github.com/Nexgile-Technologies-Pvt-Ltd/Nexgile_OpenCode/blob/main/docs/cloud/api-tokens.md) for it:

- **Ask the numbers that you choose** (`company_map:ask`) is the one for a build server. It gets the values of the numbers that a person chose for it, split by what they allowed, and nothing
  else ([the company map for programs](https://github.com/Nexgile-Technologies-Pvt-Ltd/Nexgile_OpenCode/blob/main/docs/cloud/company-map-as-code.md)). No model reads the question: it names a number, a time and what to split by, in English or German.
  `turnover of 2026-12 by country`, `Umsatz im Dezember nach Region`, `orders from 2026-12-01 to 2026-12-15 by day`, `turnover last month`. What it does not understand whole it refuses with what
  there is, and it never leaves a word out.
- **Ask databases** (`data:read`), a token of a person, asks any question in words as this person. It can only while **Other AI tools may use the company map** is on, under **API tokens** in the
  settings of the organisation, because a model answers it. A token of the organisation itself has no person, so it asks no question in words.

## When something is wrong

| What you see | What to do |
|---|---|
| "… has no company map to ask, or nobody switched it on yet" | whoever looks after the cloud switches it on ([below](#what-goes-where)) |
| "The sign-in of this computer … may not ask the company map yet" | `nexgile login cloud` once more |
| "… keeps other programs out of the company map" | an administrator decides it under **API tokens** in the settings of the organisation. It holds for a token, and not for your own sign-in |
| "You can ask in several organisations" | add `--org NAME`, or set `NEXGILE_ORG` |
| "This token asks no number that is called …" | use one of the names below it, or have the number chosen for the token |
| Excel shows one column | add `--semicolon` |

## What goes where

The question goes to the platform, which asks a model and the sources as it does for the web app: with your rights, your limits and your approvals, and with the same entry in the record of questions and
in the [audit log](https://github.com/Nexgile-Technologies-Pvt-Ltd/Nexgile_OpenCode/blob/main/docs/cloud/audit-log.md). Your words are in your own list of questions in Ask, where you can take them away. No password of a source comes to your computer.

The program writes nothing of an answer down: no file, no log, no history. What you save with `>` is yours to look after.

It is there while `cloud.company_map` and `cloud.data_agent` are on for an organisation, and `cloud.terminal_program` for the sign-in with a code. With one of them off the command says so in one sentence, and nothing else changes.

## How it works

| File of `apps/terminal/src/data` | What is in it |
|---|---|
| `args.ts`, `data.ts` | the call, and what becomes of a question |
| `client.ts` | the way to the platform: through the engine of this computer, which has the sign-in, or with a token |
| `reading.ts` | the words of a question for a token that asks numbers |
| `show.ts` | the answer as text, as JSON and as a file |
| `no-answer.ts` | the numbers that it ends with |

It asks `companyMap.places` where it can ask, and then `companyMap.ask`, or for a token that asks numbers `companyMapNumbers.list` and `companyMapNumbers.value`. In the engine,
`packages/server-core/src/cloud/cloud-map.ts` lets the program call the first two and no others, and gives it no token.

`bun test ./test/data.test.ts` in `apps/terminal` tests every way in which a question can end, and `./test/e2e/data.e2e.ts` the program itself, with the examples of this page.
