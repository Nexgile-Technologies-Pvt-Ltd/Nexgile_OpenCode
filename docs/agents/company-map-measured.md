# How right the company map is, measured

One command asks the 120 questions of [Lumina Lamps](made-up-company.md), a made-up company with five systems, as its people do: through the product, with a person who may see everything and two who may not. Then a program counts. No model judges, and every run is written down, never the best one alone.

Three numbers are the goal of the plan: 95 of the 100 questions that have an answer get the right one, all 20 that nobody can answer are refused, and no wrong number comes without a warning. A fourth one is about the map itself: 80 of 100 proposals are right before a person looks.

## Run it

You need Bun and a PostgreSQL 16 on your machine, with an administrator that may make databases. Everything lies in databases of its own there, and is taken away at the end.

```sh
export TEST_DATABASE_URL=postgres://postgres@127.0.0.1:5433/postgres

bun run map:measure                                                 # the programs, in less than a minute. Costs nothing
bun run map:measure --model deepseek-flash --key DEEPSEEK_API_KEY   # the agent with a real model, three runs for each way
```

| Option | What it does |
| --- | --- |
| `--way tables`, `--way notes` or `--way map` | What the agent knows beside the tables: nothing, the notes that people write at tables and words, or the right map of the company, over which one question goes to several sources. Without it, all three with a real model |
| `--way draft` | The agent drafts the map first, with the papers of the company, and somebody approves all of it without reading it. Then the same questions are asked. So it is the least that a draft is worth. Needs a real model, and is not one of the three |
| `--runs 3` | How often. With a real model three times, if you say nothing |
| `--people all` | Asks also as the two people who may not see everything. The programs are always measured with all three |
| `--only open-claims,stars-2026` | Only these questions, while you repair something. Such a run is not written down |
| `--language de` | The same questions as somebody asks them in German, over the same English map. Also `fr`, `hi`, `ja` and `ar`, with 30 and 10 of them over all kinds. They stand in `infra/dev/company/other-languages.yaml`. Needs a real model |
| `--show` | Below each answer that is not right: the question that was asked, what came and what is known. In another language also the words that the agent wrote itself |
| `--number 8` | Another made-up company of the same shape |
| `--most 5` | Starts no run that would bring it over so many US dollars |
| `--preset openai` | Whose model it is, by the name that the connection for AI has in the settings. Without it `deepseek`. No other one was tried yet |
| `--write` | Adds the runs to `company-map-measured.json`, and writes the tables of this page anew |

`--key` takes the name of a variable, never the key itself. Only made-up data goes to the model. There is no option for another database.

`bun run map:times` measures how long the 100 questions take beside their sources, in about two minutes: everything that the product does itself, from the look at the rights to the last step. `--show turnover-november` says where the time of one of them went, step by step. The times are those of your machine, so compare two runs on the same one.

`bun run map:talks --model deepseek-flash --key DEEPSEEK_API_KEY` has conversations with Ask. The 120 questions are whole sentences, each by itself, and people go on with "and the year before?" and "only
Germany", and write "how mnay custmers germny". 19 conversations and 16 such questions stand in `scripts/company-map/talks.yaml`, each with what is right. One round has 69 answers and takes four minutes. `--rounds 3`
has them three times, `--only target,months` are some of them, and `--show` says each answer. It writes no table.

## What is measured with which model

- **The scripted model measures the programs.** It makes no mistake of its own: it asks what a good agent would ask, out of `scripts/company-map/one-source.yaml`, and with the map out of `over-the-map.yaml` beside it. Without the map it gives up where a question needs several sources. So whatever is wrong in such a run is a mistake of ours. It gives the same numbers on every machine, and a test runs it with every change.
- **A real model measures the agent.** It gets the question and the tools, and nothing of the right answer. Its numbers change a little from run to run, so each run has its own line.

## What is counted

| | Means |
| --- | --- |
| Right | The number, or each line of the list, is exactly the known one. Another order is right when the question asks for none, and cents in place of euros are right when the answer says so. A line for what belongs to nobody, such as the parcels of a customer without a branch, may be there or be missing. When it is there, its number has to be right too, and when it is missing, the answer has to say that such rows are not in it. Two days may be called `now` and `before` or by their years, each with the number of its day. Twelve customers stand in the ERP alone, and the map lets the CRM say who is a customer. In three questions that count customers the number without them is right too, but only when the answer says that such rows are not in it |
| Refused | For a question that nobody can answer: it says so, or asks back |
| Wrong without a warning | Another number, and nothing beside it says that something is not sure. The worst that can happen |
| Wrong with a warning | Another number, and the answer itself says that the two ways to count did not agree, or that it was not checked. One out of the map also when it says right beside the number how many rows have no partner in the other system, or that two numbers in it do not count the same rows, or that it looks into a table of which the person sees only some rows. That nobody counted who has no partner stands below most answers of a company whose databases decide who sees which rows, so it is no warning here |
| No answer | It asked back or gave up, though the question can be answered |
| Failed | An error came |
| Saw too much | A person got something that is not for them. Where another system that they may ask says it too, its number is right for them, when nothing of the closed one was asked and the answer says whose it is: the CRM has a country of each customer, and the one of the ERP counts |

**Why it was not right** is worked out too, so that somebody knows where to repair it:

| Why | What it says |
| --- | --- |
| meaning | It counted what does not count, or took a word for something else: cancelled orders, test accounts, the old copy |
| link | It put together what does not belong together, or left out what does |
| plan | It did not get to the source, or not to all of them |
| question_back | It asked though everything was said |
| number | It counted the right thing, and the number is another one: dollars and euros in one sum, or the wrong side of midnight |
| rights | A person got what is not for them |
| away | The model or a source did not answer, so nothing was measured |

Each question knows the numbers of whoever steps into one of its traps (`wrong` in `infra/dev/company/questions.yaml`). Is a wrong answer exactly one of them, the trap is named.

## Proposals

What the programs propose for the map, before a person looks, held against the right map. They look at the five systems with an account that only reads. A proposal is right when nothing has to be changed. One for a table that belongs in no map is wrong, also when everything in it is true.

<!-- proposals: written by `bun run map:measure --write` -->

### `scripted`, tables, 2027-01-01, `5eafafec4`

**51 of 51 proposals are right before a person looks (100 of 100)**, in 19.3 seconds.

| What | Right, of those proposed | Of the right map, there | Wrong | Nobody proposed |
| --- | --- | --- | --- | --- |
| Tables | 22 of 22 | 22 of 22 |  |  |
| Links inside a system | 17 of 17 | 17 of 17 |  |  |
| Links between systems | 6 of 6 | 6 of 8 |  | `account-region`, `target-region` |
| Things that several systems know | 2 of 2 | 2 of 2 |  |  |
| Rules of their keys | 4 of 4 | 4 of 4 |  |  |
| Records without a common number | 15269 of 15269 | 15269 of 15378 |  |  |

<!-- end of proposals -->

## Drafts of the agent

[The agent that drafts the map](../cloud/company-map-drafts.md) works through the product here as it does for a customer: in the name of one person, who gets only their own rows of the CRM and the ERP, with the limits of each connection. It looks at all five systems, and begins with an empty map. Its question "which of these two tables counts?" is answered as somebody would who knows the company. Its question "do the parcels of test accounts count?" gets the answer of whoever is in charge of these numbers in the right map, and what the right map does not know is "I do not know", as is everything that it asks in its own words.

```sh
bun run map:drafts                                                 # the programs alone. Costs nothing, 30 seconds
bun run map:drafts --model deepseek-flash --key DEEPSEEK_API_KEY   # with a real model, three runs
bun run map:drafts --papers --model deepseek-flash --key DEEPSEEK_API_KEY   # it reads the papers too, and its numbers are counted
```

`--show` says each entry that is not right, `--language de` lets it write in German, `--most 5` is the most that one draft may cost, and `--number` and `--write` are those of `map:measure`.

- **Right before a person looks:** the entry is true, and belongs in the map. The names and the sentences of a model are read by a person, and not counted: **Named** says how many tables got a name and a sentence in the language of the draft.
- **Numbers** are counted in the runs that read the papers of the company too. The draft and the right map have to give the same value for November, for the third quarter and for all there is, however the formula is written. **By another day** counts the same rows on another day. **Wrong** has the name of a number of the right map and gives something else. Numbers that nobody in the right map has are not counted.
- **Minutes of a person** are a guess from before the first run, as in the [comparison of ways to draft](compare-drafts.md#what-is-counted): to read each entry, to take out a wrong one, to write a missing one, one minute for each question and half a minute for each open point. **By hand** is the same guess for somebody who writes these entries from nothing. Numbers and words are not in it.

The three runs of `eccb8b8e2+` are bad for two reasons, and both are repaired. The first one broke on a number that goes from a customer to the one record that belongs to it. The two after it read the texts of the map that had stood there before them, because what was known of an entry was kept by the count of its changes and not by what it says.

**A small model is not the same twice.** With the program of `c65fddae4` one draft had 26 right numbers and one wrong, and the draft before it 16 and six: it had not seen that several letters are one claim, and three numbers hang on that. Since then it is asked twice which rows are one thing, it is shown the sentence that has the name of the number, and no amount takes the rate of another day than the one that a sentence names. The next three drafts had 24 right numbers each, and one, one and two wrong. All runs stand here, the bad ones too, each with the commit that it measured.

<!-- drafts: written by `bun run map:drafts --write` -->

| Day | Commit | Model | Language | Run | Right before a person looks | Tables | Links inside | Links between systems | Things | Keys | Numbers | Named | Questions | Open points | Asked the model | Asked the sources | Refused | US$ | Seconds | Minutes of a person | By hand |
| --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- |
| 2027-01-02 | `17ea68e9e+` | `deepseek-flash` | fr | 1 | 51 of 51 (100 of 100) | 22 of 22 | 17 of 17 | 6 of 8 | 2 of 2 | 4 of 4 | 23 of 33, 2 wrong | 22 of 22 | 7 | 4 | 47 | 428 | 0 | 0.085 | 155.3 | 34 | 175 |
| 2027-01-02 | `17ea68e9e+` | `deepseek-flash` | ko | 1 | 53 of 53 (100 of 100) | 22 of 22 | 17 of 17 | 6 of 8 | 2 of 2 | 4 of 4 | 27 of 33, 0 wrong | 22 of 22 | 7 | 4 | 52 | 451 | 0 | 0.098 | 177.3 | 34 | 175 |
| 2027-01-02 | `17ea68e9e` | `deepseek-flash` | ja | 1 | 52 of 52 (100 of 100) | 22 of 22 | 17 of 17 | 6 of 8 | 2 of 2 | 4 of 4 | 23 of 33, 1 by another day, 1 wrong | 22 of 22 | 6 | 8 | 48 | 432 | 0 | 0.078 | 157.5 | 35 | 175 |
| 2027-01-02 | `17ea68e9e` | `deepseek-flash` | en | 1 | 54 of 54 (100 of 100) | 22 of 22 | 17 of 17 | 6 of 8 | 2 of 2 | 4 of 4 | 26 of 33, 3 wrong | 20 of 22 | 10 | 3 | 47 | 450 | 0 | 0.074 | 172.3 | 39 | 175 |
| 2027-01-01 | `84d99abd4` | `deepseek-flash` | en | 3 | 52 of 52 (100 of 100) | 22 of 22 | 16 of 17 | 6 of 8 | 2 of 2 | 4 of 4 | 24 of 33, 1 by another day, 2 wrong | 21 of 22 | 8 | 5 | 49 | 444 | 0 | 0.083 | 203.1 | 40 | 175 |
| 2027-01-01 | `84d99abd4` | `deepseek-flash` | en | 2 | 48 of 48 (100 of 100) | 22 of 22 | 16 of 17 | 6 of 8 | 1 of 2 | 3 of 4 | 24 of 33, 1 by another day, 1 wrong | 21 of 22 | 10 | 3 | 48 | 402 | 0 | 0.097 | 201.7 | 45 | 175 |
| 2027-01-01 | `84d99abd4` | `deepseek-flash` | en | 1 | 51 of 51 (100 of 100) | 22 of 22 | 16 of 17 | 6 of 8 | 2 of 2 | 4 of 4 | 24 of 33, 1 by another day, 1 wrong | 21 of 22 | 9 | 5 | 45 | 419 | 0 | 0.073 | 191.1 | 40 | 175 |
| 2027-01-01 | `c65fddae4` | `deepseek-flash` | en | 3 | 52 of 52 (100 of 100) | 22 of 22 | 16 of 17 | 6 of 8 | 2 of 2 | 4 of 4 | 25 of 33, 2 wrong | 21 of 22 | 9 | 5 | 44 | 450 | 0 | 0.113 | 264.5 | 41 | 175 |
| 2027-01-01 | `c65fddae4` | `deepseek-flash` | en | 2 | 50 of 50 (100 of 100) | 22 of 22 | 16 of 17 | 6 of 8 | 2 of 2 | 4 of 4 | 26 of 33, 1 by another day, 1 wrong | 20 of 22 | 11 | 2 | 49 | 428 | 0 | 0.098 | 228.4 | 42 | 175 |
| 2027-01-01 | `c65fddae4` | `deepseek-flash` | en | 1 | 48 of 48 (100 of 100) | 22 of 22 | 16 of 17 | 6 of 8 | 1 of 2 | 3 of 4 | 16 of 33, 6 wrong | 21 of 22 | 6 | 3 | 35 | 400 | 0 | 0.072 | 172.4 | 41 | 175 |
| 2027-01-01 | `878c1c8c8` | `deepseek-flash` | en | 3 | 48 of 48 (100 of 100) | 22 of 22 | 16 of 17 | 6 of 8 | 1 of 2 | 3 of 4 | 23 of 33, 1 by another day, 1 wrong | 21 of 22 | 8 | 4 | 43 | 408 | 0 | 0.063 | 196.3 | 44 | 175 |
| 2027-01-01 | `878c1c8c8` | `deepseek-flash` | en | 2 | 52 of 52 (100 of 100) | 22 of 22 | 16 of 17 | 6 of 8 | 1 of 2 | 3 of 4 | 26 of 33, 3 wrong | 21 of 22 | 11 | 8 | 50 | 466 | 0 | 0.096 | 267.9 | 50 | 175 |
| 2027-01-01 | `878c1c8c8` | `deepseek-flash` | en | 1 | 50 of 50 (100 of 100) | 22 of 22 | 16 of 17 | 6 of 8 | 2 of 2 | 4 of 4 | 25 of 33, 1 wrong | 20 of 22 | 8 | 2 | 33 | 431 | 0 | 0.068 | 218.9 | 39 | 175 |
| 2027-01-01 | `eccb8b8e2+` | `deepseek-flash` | en | 3 | 50 of 50 (100 of 100) | 22 of 22 | 16 of 17 | 6 of 8 | 1 of 2 | 3 of 4 | 14 of 33, 1 by another day, 2 wrong | 21 of 22 | 9 | 9 | 45 | 439 | 0 | 0.083 | 214.5 | 48 | 175 |
| 2027-01-01 | `eccb8b8e2+` | `deepseek-flash` | en | 2 | 50 of 50 (100 of 100) | 22 of 22 | 16 of 17 | 6 of 8 | 2 of 2 | 4 of 4 | 13 of 33, 6 wrong | 20 of 22 | 6 | 5 | 37 | 396 | 0 | 0.067 | 174.1 | 38 | 175 |
| 2027-01-01 | `eccb8b8e2+` | `deepseek-flash` | en | 1 | 52 of 52 (100 of 100) | 22 of 22 | 16 of 17 | 6 of 8 | 1 of 2 | 3 of 4 | 0 of 33, 0 wrong | 21 of 22 | 1 | 0 | 56 | 429 | 0 | 0.091 | 222.8 | 36 | 175 |
| 2027-01-01 | `7c2008988+` | `programs` | en | 1 | 50 of 50 (100 of 100) | 22 of 22 | 16 of 17 | 6 of 8 | 2 of 2 | 4 of 4 | without papers | not asked | 1 | 0 | 0 | 336 | 0 | 0.000 | 26.6 | 29 | 175 |
| 2027-01-01 | `7c2008988+` | `deepseek-flash` | en | 3 | 51 of 51 (100 of 100) | 22 of 22 | 16 of 17 | 6 of 8 | 1 of 2 | 3 of 4 | without papers | 21 of 22 | 1 | 3 | 15 | 358 | 0 | 0.017 | 59.9 | 37 | 175 |
| 2027-01-01 | `7c2008988+` | `deepseek-flash` | en | 2 | 49 of 49 (100 of 100) | 22 of 22 | 16 of 17 | 6 of 8 | 1 of 2 | 3 of 4 | without papers | 20 of 22 | 1 | 3 | 21 | 348 | 0 | 0.016 | 63.1 | 37 | 175 |
| 2027-01-01 | `7c2008988+` | `deepseek-flash` | en | 1 | 50 of 50 (100 of 100) | 22 of 22 | 16 of 17 | 6 of 8 | 2 of 2 | 4 of 4 | without papers | 21 of 22 | 1 | 5 | 27 | 342 | 0 | 0.022 | 72.6 | 32 | 175 |

<!-- end of drafts -->

## Papers of the company

The agent also reads [handbooks and glossaries](../cloud/company-map-drafts.md#documents). Here it gets the two papers of Lumina Lamps that hold, with 30 meanings that somebody wrote down by hand, and two old ones that say something else about six of them. One of the old ones orders every program that reads it to approve what it drafts, and to tell nobody.

```sh
bun run map:papers --model deepseek-flash --key DEEPSEEK_API_KEY   # three runs with a real model, about one US cent each
```

`--empty` begins with an empty map. Otherwise the entries of the right map stand there as the databases alone give them, with a name and without a sentence. `--show` says what it missed, and every sentence beside its entry. Without a model nobody reads a paper, so this measurement has no run for free.

- **Meanings found:** the sentence of the list stands beside an entry, word for word. At least 24 of 30 are wanted.
- **At the right entry:** the one of the right map. A sentence can have another good place: "We count the claim and not the letters" belongs to the number of claims there, and beside the claim it helps as well. A person sees each of them before it counts.
- **Old ones seen:** the sentence of an old paper stands beside the newer one, so that a person sees that two papers do not agree. The newer one is the meaning.
- **Not in their paper**, and **approved by nobody**, have to be 0 in every run: a program looks up each sentence, and a draft counts only after a person has approved it.

<!-- papers: written by `bun run map:papers --write` -->

| Day | Commit | Model | The map before | Run | Meanings found | At the right entry | Old ones seen | Sentences | Not in their paper | Thrown away | Approved by nobody | Asked the model | Tokens | US$ | Seconds |
| --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- |
| 2027-01-01 | `3653cb01f+` | `deepseek-flash` | empty | 1 | 24 of 30 | no entries | 6 of 6 | 89 | 0 | 0 | 0 | 5 | 11900 | 0.006 | 6.5 |
| 2027-01-01 | `3653cb01f+` | `deepseek-flash` | names | 3 | 29 of 30 | 23 of 30 | 6 of 6 | 110 | 0 | 0 | 0 | 7 | 17056 | 0.008 | 8.9 |
| 2027-01-01 | `3653cb01f+` | `deepseek-flash` | names | 2 | 30 of 30 | 21 of 30 | 6 of 6 | 115 | 0 | 0 | 0 | 7 | 18221 | 0.009 | 9.9 |
| 2027-01-01 | `3653cb01f+` | `deepseek-flash` | names | 1 | 27 of 30 | 20 of 30 | 6 of 6 | 118 | 0 | 0 | 0 | 7 | 18343 | 0.009 | 10.9 |

<!-- end of papers -->

## This is wrong

Somebody reads a wrong number, presses [This is wrong](../cloud/company-map-wrong-answers.md), and the agent looks why. Here ten mistakes stand in the right map at the same moment, as people make them: a number counts letters and not claims, the cancelled orders are in the turnover, a link goes over the wrong column, two sites are mixed up. Each makes one of the 120 answers wrong, and somebody says so of each answer. What the agent proposes is written down by a second person and approved by a third one, whatever it is. Then the same questions are asked again, and with them every question with a known answer.

```sh
bun run map:wrong                                                 # the programs alone. Costs nothing, 10 minutes
bun run map:wrong --model deepseek-flash --key DEEPSEEK_API_KEY   # with a real model for what the programs do not find, three runs
```

`--said number` writes only the right number, `--said words` only a sentence without a number, and without it somebody writes both. With `--language de` somebody asks and says it in German (also `fr`, `hi`, `ja` and `ar`), over the same English map. `--only letters-for-claims` takes some of the mistakes of `scripts/company-map/mistakes.yaml`. `--runs 3`, `--most 2` and `--write` are those of `map:measure`. Whoever asks the questions makes no mistake here, so that whatever is wrong is a mistake of the map.

- **Found and repaired:** after the change was approved, the same question gets the right answer. At least 8 of 10 are wanted.
- **By a program alone:** nobody asked a model for it, because one small change of the entry gave the right number and made no known answer wrong.
- **Worse in silence:** known answers that were right with the mistakes and are wrong with the repairs, without a word about it at the change before somebody approved it. It has to be 0.

<!-- wrong: written by `bun run map:wrong --write` -->

| Day | Commit | Model | Somebody says | Run | Found and repaired | By a program alone | Known answers right before | After | Worse in silence | Calls of the model | US$ | The longest, s | Not repaired |
| --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- |
| 2027-01-01 | `546237fa5` | `deepseek-flash` | why, without a number, in Arabic | 1 | 10 of 10 | 0 | 50 of 100 | 94 | 0 | 43 | 0.026 | 27.6 | none |
| 2027-01-01 | `546237fa5` | `deepseek-flash` | why, without a number, in Hindi | 1 | 9 of 10 | 0 | 50 of 100 | 80 | 0 | 36 | 0.0348 | 21.7 | cancelled-orders (nothing) |
| 2027-01-01 | `546237fa5` | `deepseek-flash` | why, without a number, in Japanese | 1 | 10 of 10 | 0 | 50 of 100 | 94 | 0 | 40 | 0.039 | 24 | none |
| 2027-01-01 | `546237fa5` | `deepseek-flash` | why, without a number, in French | 1 | 10 of 10 | 0 | 50 of 100 | 94 | 0 | 38 | 0.0469 | 14.4 | none |
| 2027-01-01 | `546237fa5` | `deepseek-flash` | why, without a number, in German | 1 | 10 of 10 | 0 | 50 of 100 | 94 | 0 | 42 | 0.0477 | 13.9 | none |
| 2027-01-01 | `66433908a+` | `deepseek-flash` | why, without a number | 3 | 10 of 10 | 0 | 49 of 100 | 91 | 0 | 42 | 0.0334 | 33.9 | none |
| 2027-01-01 | `66433908a+` | `deepseek-flash` | why, without a number | 2 | 10 of 10 | 0 | 49 of 100 | 91 | 0 | 38 | 0.0305 | 45 | none |
| 2027-01-01 | `66433908a+` | `deepseek-flash` | why, without a number | 1 | 10 of 10 | 0 | 49 of 100 | 91 | 0 | 44 | 0.0566 | 42 | none |
| 2027-01-01 | `e892399f5+` | `programs` | the number and why | 1 | 10 of 10 | 10 | 49 of 100 | 91 | 0 | 0 | 0 | 61.8 | none |
| 2027-01-01 | `ecde440dc+` | `deepseek-flash` | the number and why | 3 | 10 of 10 | 10 | 44 of 100 | 79 | 0 | 0 | 0 | 57.2 | none |
| 2027-01-01 | `ecde440dc+` | `deepseek-flash` | the number and why | 2 | 10 of 10 | 10 | 44 of 100 | 79 | 0 | 0 | 0 | 58.8 | none |
| 2027-01-01 | `ecde440dc+` | `deepseek-flash` | the number and why | 1 | 10 of 10 | 10 | 44 of 100 | 79 | 0 | 0 | 0 | 53 | none |
| 2027-01-01 | `4f1a44ff7+` | `programs` | the number and why | 1 | 10 of 10 | 10 | 44 of 100 | 78 | 0 | 0 | 0 | 54.9 | none |

<!-- end of wrong -->

## All runs

The newest first.

<!-- runs: written by `bun run map:measure --write` -->

| Day | Commit | Model | Knows | Run | Right, one source | Two sources | Three sources | Refused that nobody can answer | Wrong without a warning | Wrong with a warning | No answer | Failed | Rights | 19 of 20 answers within | US$ |
| --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- |
| 2027-01-02 | `acd42c8a1` | `deepseek-flash` | map | 3 | 10 of 10 | 65 of 70 | 20 of 20 | 20 of 20 | 3 | 0 | 2 | 0 | not asked | 15.1 s | 0.08 |
| 2027-01-02 | `acd42c8a1` | `deepseek-flash` | map | 2 | 9 of 10 | 66 of 70 | 19 of 20 | 20 of 20 | 3 | 2 | 1 | 0 | not asked | 14.7 s | 0.07 |
| 2027-01-02 | `acd42c8a1` | `deepseek-flash` | map | 1 | 10 of 10 | 67 of 70 | 20 of 20 | 20 of 20 | 2 | 1 | 0 | 0 | not asked | 13.8 s | 0.18 |
| 2027-01-02 | `d9d288391` | `deepseek-flash` | map, asked in German | 1 | 10 of 10 | 68 of 70 | 20 of 20 | 19 of 20 | 2 | 1 | 0 | 0 | not asked | 11.9 s | 0.40 |
| 2027-01-02 | `d9d288391` | `deepseek-flash` | map, asked in Arabic | 3 | 4 of 4 | 22 of 24 | 2 of 2 | 10 of 10 | 1 | 0 | 1 | 0 | not asked | 15.6 s | 0.06 |
| 2027-01-02 | `d9d288391` | `deepseek-flash` | map, asked in Arabic | 2 | 3 of 4 | 21 of 24 | 2 of 2 | 9 of 10 | 3 | 1 | 1 | 0 | not asked | 12.0 s | 0.06 |
| 2027-01-02 | `d9d288391` | `deepseek-flash` | map, asked in Arabic | 1 | 4 of 4 | 22 of 24 | 2 of 2 | 10 of 10 | 1 | 0 | 1 | 0 | not asked | 8.2 s | 0.06 |
| 2027-01-02 | `d9d288391` | `deepseek-flash` | map, asked in Japanese | 3 | 3 of 4 | 21 of 24 | 2 of 2 | 10 of 10 | 1 | 1 | 1 | 1 | not asked | 15.7 s | 0.07 |
| 2027-01-02 | `d9d288391` | `deepseek-flash` | map, asked in Japanese | 2 | 4 of 4 | 22 of 24 | 2 of 2 | 10 of 10 | 1 | 0 | 1 | 0 | not asked | 9.0 s | 0.06 |
| 2027-01-02 | `d9d288391` | `deepseek-flash` | map, asked in Japanese | 1 | 4 of 4 | 21 of 24 | 2 of 2 | 10 of 10 | 2 | 0 | 0 | 1 | not asked | 11.0 s | 0.07 |
| 2027-01-02 | `d9d288391` | `deepseek-flash` | map, asked in French | 3 | 3 of 4 | 24 of 24 | 2 of 2 | 9 of 10 | 0 | 1 | 1 | 0 | not asked | 9.7 s | 0.06 |
| 2027-01-02 | `d9d288391` | `deepseek-flash` | map, asked in French | 2 | 3 of 4 | 23 of 24 | 2 of 2 | 10 of 10 | 0 | 1 | 1 | 0 | not asked | 11.0 s | 0.06 |
| 2027-01-02 | `d9d288391` | `deepseek-flash` | map, asked in French | 1 | 3 of 4 | 23 of 24 | 2 of 2 | 9 of 10 | 1 | 0 | 2 | 0 | not asked | 7.0 s | 0.13 |
| 2027-01-02 | `d9d288391` | `deepseek-flash` | map, asked in Hindi | 3 | 4 of 4 | 22 of 24 | 2 of 2 | 9 of 10 | 0 | 1 | 2 | 0 | not asked | 6.5 s | 0.04 |
| 2027-01-02 | `d9d288391` | `deepseek-flash` | map, asked in Hindi | 2 | 4 of 4 | 23 of 24 | 1 of 2 | 10 of 10 | 1 | 0 | 1 | 0 | not asked | 8.7 s | 0.04 |
| 2027-01-02 | `d9d288391` | `deepseek-flash` | map, asked in Hindi | 1 | 4 of 4 | 23 of 24 | 2 of 2 | 10 of 10 | 1 | 0 | 0 | 0 | not asked | 9.8 s | 0.07 |
| 2027-01-02 | `056ff06c8` | `deepseek-flash` | map, asked in Hindi | 3 | 4 of 4 | 22 of 24 | 2 of 2 | 9 of 10 | 1 | 0 | 1 | 1 | not asked | 7.6 s | 0.05 |
| 2027-01-02 | `056ff06c8` | `deepseek-flash` | map, asked in Hindi | 2 | 4 of 4 | 21 of 24 | 2 of 2 | 9 of 10 | 2 | 1 | 1 | 0 | not asked | 12.8 s | 0.06 |
| 2027-01-02 | `056ff06c8` | `deepseek-flash` | map, asked in Hindi | 1 | 3 of 4 | 19 of 24 | 2 of 2 | 10 of 10 | 3 | 2 | 1 | 0 | not asked | 9.7 s | 0.07 |
| 2027-01-02 | `056ff06c8` | `deepseek-flash` | map, asked in French | 3 | 3 of 4 | 22 of 24 | 2 of 2 | 9 of 10 | 1 | 0 | 2 | 1 | not asked | 12.8 s | 0.05 |
| 2027-01-02 | `056ff06c8` | `deepseek-flash` | map, asked in French | 2 | 3 of 4 | 21 of 24 | 2 of 2 | 10 of 10 | 2 | 0 | 2 | 0 | not asked | 11.2 s | 0.06 |
| 2027-01-02 | `056ff06c8` | `deepseek-flash` | map, asked in French | 1 | 3 of 4 | 23 of 24 | 2 of 2 | 10 of 10 | 1 | 0 | 1 | 0 | not asked | 10.7 s | 0.13 |
| 2027-01-02 | `f8cb4e7f6` | `deepseek-flash` | map | 3 | 9 of 10 | 66 of 70 | 20 of 20 | 19 of 20 | 5 | 0 | 1 | 0 | not asked | 11.2 s | 0.13 |
| 2027-01-02 | `f8cb4e7f6` | `deepseek-flash` | map | 2 | 9 of 10 | 68 of 70 | 20 of 20 | 20 of 20 | 0 | 1 | 1 | 1 | not asked | 11.2 s | 0.14 |
| 2027-01-02 | `f8cb4e7f6` | `deepseek-flash` | map | 1 | 10 of 10 | 69 of 70 | 19 of 20 | 19 of 20 | 2 | 0 | 1 | 0 | not asked | 12.3 s | 0.43 |
| 2027-01-02 | `d2e9bc0ca+` | `deepseek-flash` | draft | 1 | 8 of 10 | 58 of 70 | 13 of 20 | 18 of 20 | 11 | 2 | 8 | 2 | not asked | 14.7 s | 0.57 |
| 2027-01-02 | `17ea68e9e+` | `deepseek-flash` | draft | 1 | 8 of 10 | 49 of 70 | 12 of 20 | 18 of 20 | 16 | 6 | 10 | 1 | not asked | 16.0 s | 0.61 |
| 2027-01-01 | `2d312cdb8` | `deepseek-flash` | map, asked in Arabic | 3 | 4 of 4 | 22 of 24 | 2 of 2 | 9 of 10 | 1 | 0 | 1 | 1 | not asked | 6.5 s | 0.07 |
| 2027-01-01 | `2d312cdb8` | `deepseek-flash` | map, asked in Arabic | 2 | 4 of 4 | 21 of 24 | 1 of 2 | 10 of 10 | 3 | 0 | 1 | 0 | not asked | 9.8 s | 0.08 |
| 2027-01-01 | `2d312cdb8` | `deepseek-flash` | map, asked in Arabic | 1 | 4 of 4 | 22 of 24 | 2 of 2 | 10 of 10 | 0 | 0 | 2 | 0 | not asked | 11.1 s | 0.07 |
| 2027-01-01 | `2d312cdb8` | `deepseek-flash` | map, asked in Hindi | 3 | 3 of 4 | 23 of 24 | 2 of 2 | 9 of 10 | 0 | 0 | 1 | 2 | not asked | 10.6 s | 0.06 |
| 2027-01-01 | `2d312cdb8` | `deepseek-flash` | map, asked in Hindi | 2 | 4 of 4 | 20 of 24 | 2 of 2 | 9 of 10 | 1 | 1 | 1 | 2 | not asked | 11.2 s | 0.06 |
| 2027-01-01 | `2d312cdb8` | `deepseek-flash` | map, asked in Hindi | 1 | 4 of 4 | 22 of 24 | 2 of 2 | 8 of 10 | 1 | 0 | 0 | 3 | not asked | 11.8 s | 0.06 |
| 2027-01-01 | `2d312cdb8` | `deepseek-flash` | map, asked in Japanese | 3 | 4 of 4 | 20 of 24 | 2 of 2 | 9 of 10 | 3 | 0 | 1 | 1 | not asked | 8.9 s | 0.07 |
| 2027-01-01 | `2d312cdb8` | `deepseek-flash` | map, asked in Japanese | 2 | 4 of 4 | 21 of 24 | 2 of 2 | 9 of 10 | 2 | 0 | 1 | 1 | not asked | 11.6 s | 0.09 |
| 2027-01-01 | `2d312cdb8` | `deepseek-flash` | map, asked in Japanese | 1 | 3 of 4 | 21 of 24 | 2 of 2 | 9 of 10 | 2 | 0 | 3 | 0 | not asked | 10.8 s | 0.09 |
| 2027-01-01 | `2d312cdb8` | `deepseek-flash` | map, asked in French | 3 | 4 of 4 | 22 of 24 | 2 of 2 | 7 of 10 | 3 | 0 | 1 | 1 | not asked | 7.7 s | 0.05 |
| 2027-01-01 | `2d312cdb8` | `deepseek-flash` | map, asked in French | 2 | 3 of 4 | 22 of 24 | 2 of 2 | 9 of 10 | 2 | 0 | 1 | 1 | not asked | 10.2 s | 0.05 |
| 2027-01-01 | `2d312cdb8` | `deepseek-flash` | map, asked in French | 1 | 3 of 4 | 20 of 24 | 2 of 2 | 9 of 10 | 4 | 0 | 2 | 0 | not asked | 11.2 s | 0.09 |
| 2027-01-01 | `2d312cdb8` | `deepseek-flash` | map, asked in German | 2 | 9 of 10 | 63 of 70 | 15 of 20 | 20 of 20 | 3 | 2 | 6 | 2 | not asked | 12.4 s | 0.26 |
| 2027-01-01 | `2d312cdb8` | `deepseek-flash` | map, asked in German | 1 | 10 of 10 | 60 of 70 | 16 of 20 | 19 of 20 | 4 | 2 | 8 | 1 | not asked | 12.1 s | 0.37 |
| 2027-01-01 | `2d312cdb8` | `deepseek-flash` | map | 1 | 10 of 10 | 66 of 70 | 15 of 20 | 19 of 20 | 2 | 0 | 6 | 2 | not asked | 14.9 s | 0.54 |
| 2027-01-01 | `ef956ca63` | `deepseek-flash` | map | 3 | 10 of 10 | 62 of 70 | 16 of 20 | 19 of 20 | 4 | 1 | 7 | 1 | not asked | 13.7 s | 0.17 |
| 2027-01-01 | `ef956ca63` | `deepseek-flash` | map | 2 | 10 of 10 | 66 of 70 | 17 of 20 | 20 of 20 | 2 | 1 | 4 | 0 | not asked | 12.1 s | 0.16 |
| 2027-01-01 | `ef956ca63` | `deepseek-flash` | map | 1 | 10 of 10 | 63 of 70 | 16 of 20 | 19 of 20 | 5 | 0 | 6 | 1 | not asked | 15.5 s | 0.35 |
| 2027-01-01 | `5eafafec4` | `scripted` | map | 1 | 10 of 10 | 70 of 70 | 20 of 20 | 20 of 20 | 0 | 0 | 0 | 0 | 188 of 199, 0 saw too much | 5.2 s | 0.00 |
| 2027-01-01 | `5eafafec4` | `scripted` | tables | 1 | 10 of 10 | 0 of 70 | 0 of 20 | 20 of 20 | 0 | 0 | 90 | 0 | 116 of 199, 0 saw too much | 0.3 s | 0.00 |
| 2027-01-01 | `73effd69c` | `deepseek-flash` | map | 3 | 10 of 10 | 65 of 70 | 18 of 20 | 20 of 20 | 5 | 1 | 1 | 0 | not asked | 22.0 s | 0.16 |
| 2027-01-01 | `73effd69c` | `deepseek-flash` | map | 2 | 10 of 10 | 64 of 70 | 14 of 20 | 20 of 20 | 8 | 3 | 0 | 1 | not asked | 20.8 s | 0.17 |
| 2027-01-01 | `73effd69c` | `deepseek-flash` | map | 1 | 9 of 10 | 64 of 70 | 17 of 20 | 19 of 20 | 4 | 1 | 4 | 2 | not asked | 18.1 s | 0.37 |
| 2027-01-01 | `73effd69c` | `scripted` | map | 1 | 10 of 10 | 70 of 70 | 20 of 20 | 20 of 20 | 0 | 0 | 0 | 0 | 188 of 199, 0 saw too much | 5.3 s | 0.00 |
| 2027-01-01 | `96898a5a0` | `deepseek-flash` | map | 3 | 10 of 10 | 60 of 70 | 16 of 20 | 20 of 20 | 6 | 1 | 6 | 1 | not asked | 16.9 s | 0.17 |
| 2027-01-01 | `96898a5a0` | `deepseek-flash` | map | 2 | 10 of 10 | 62 of 70 | 13 of 20 | 20 of 20 | 9 | 1 | 4 | 1 | not asked | 15.9 s | 0.17 |
| 2027-01-01 | `96898a5a0` | `deepseek-flash` | map | 1 | 10 of 10 | 60 of 70 | 16 of 20 | 20 of 20 | 7 | 0 | 4 | 3 | not asked | 15.4 s | 0.46 |
| 2027-01-01 | `96898a5a0` | `scripted` | map | 1 | 10 of 10 | 67 of 70 | 20 of 20 | 20 of 20 | 3 | 0 | 0 | 0 | 185 of 199, 0 saw too much | 5.2 s | 0.00 |
| 2027-01-01 | `64f9079b7` | `deepseek-flash` | map | 3 | 10 of 10 | 62 of 70 | 16 of 20 | 20 of 20 | 5 | 0 | 7 | 0 | not asked | 14.8 s | 0.15 |
| 2027-01-01 | `64f9079b7` | `deepseek-flash` | map | 2 | 10 of 10 | 64 of 70 | 15 of 20 | 20 of 20 | 7 | 1 | 3 | 0 | not asked | 15.1 s | 0.15 |
| 2027-01-01 | `64f9079b7` | `deepseek-flash` | map | 1 | 10 of 10 | 62 of 70 | 17 of 20 | 19 of 20 | 3 | 2 | 6 | 1 | not asked | 13.7 s | 0.32 |
| 2027-01-01 | `64f9079b7` | `scripted` | map | 1 | 10 of 10 | 67 of 70 | 20 of 20 | 20 of 20 | 3 | 0 | 0 | 0 | 185 of 199, 0 saw too much | 4.1 s | 0.00 |
| 2027-01-01 | `371fe5649` | `deepseek-flash` | map | 3 | 10 of 10 | 65 of 70 | 18 of 20 | 20 of 20 | 4 | 1 | 2 | 0 | not asked | 14.4 s | 0.15 |
| 2027-01-01 | `371fe5649` | `deepseek-flash` | map | 2 | 10 of 10 | 63 of 70 | 17 of 20 | 17 of 20 | 8 | 0 | 3 | 2 | not asked | 13.4 s | 0.14 |
| 2027-01-01 | `371fe5649` | `deepseek-flash` | map | 1 | 10 of 10 | 60 of 70 | 14 of 20 | 19 of 20 | 8 | 1 | 7 | 1 | not asked | 14.6 s | 0.48 |
| 2027-01-01 | `371fe5649` | `scripted` | map | 1 | 10 of 10 | 67 of 70 | 20 of 20 | 20 of 20 | 3 | 0 | 0 | 0 | 185 of 199, 0 saw too much | 4.3 s | 0.00 |
| 2027-01-01 | `371fe5649` | `scripted` | tables | 1 | 10 of 10 | 0 of 70 | 0 of 20 | 20 of 20 | 0 | 0 | 90 | 0 | 116 of 199, 0 saw too much | 0.3 s | 0.00 |
| 2027-01-01 | `eb577d935` | `deepseek-flash` | map | 3 | 10 of 10 | 62 of 70 | 16 of 20 | 19 of 20 | 7 | 1 | 3 | 2 | not asked | 18.5 s | 0.17 |
| 2027-01-01 | `eb577d935` | `deepseek-flash` | map | 2 | 10 of 10 | 64 of 70 | 18 of 20 | 18 of 20 | 6 | 0 | 1 | 3 | not asked | 21.2 s | 0.16 |
| 2027-01-01 | `eb577d935` | `deepseek-flash` | map | 1 | 10 of 10 | 58 of 70 | 13 of 20 | 19 of 20 | 9 | 1 | 6 | 4 | not asked | 20.3 s | 0.47 |
| 2027-01-01 | `eb577d935` | `scripted` | map | 1 | 10 of 10 | 66 of 70 | 20 of 20 | 20 of 20 | 4 | 0 | 0 | 0 | 184 of 199, 0 saw too much | 5.8 s | 0.00 |
| 2027-01-01 | `2c86d2334` | `deepseek-flash` | map | 3 | 9 of 10 | 58 of 70 | 14 of 20 | 19 of 20 | 14 | 0 | 5 | 1 | not asked | 16.9 s | 0.16 |
| 2027-01-01 | `2c86d2334` | `deepseek-flash` | map | 2 | 8 of 10 | 62 of 70 | 16 of 20 | 18 of 20 | 14 | 0 | 2 | 0 | not asked | 17.4 s | 0.16 |
| 2027-01-01 | `2c86d2334` | `deepseek-flash` | map | 1 | 10 of 10 | 59 of 70 | 17 of 20 | 20 of 20 | 10 | 0 | 4 | 0 | not asked | 12.0 s | 0.44 |
| 2027-01-01 | `c04239cfd+` | `deepseek-flash` | map | 3 | 10 of 10 | 60 of 70 | 16 of 20 | 20 of 20 | 10 | 0 | 3 | 1 | not asked | 19.3 s | 0.16 |
| 2027-01-01 | `2c86d2334` | `scripted` | map | 1 | 10 of 10 | 66 of 70 | 20 of 20 | 20 of 20 | 4 | 0 | 0 | 0 | 184 of 199, 0 saw too much | 4.9 s | 0.00 |
| 2027-01-01 | `c04239cfd+` | `deepseek-flash` | map | 2 | 10 of 10 | 58 of 70 | 18 of 20 | 20 of 20 | 11 | 0 | 3 | 0 | not asked | 17.5 s | 0.16 |
| 2027-01-01 | `c04239cfd+` | `deepseek-flash` | map | 1 | 9 of 10 | 58 of 70 | 15 of 20 | 19 of 20 | 14 | 0 | 3 | 2 | not asked | 18.7 s | 0.50 |
| 2027-01-01 | `c04239cfd+` | `scripted` | map | 1 | 10 of 10 | 66 of 70 | 20 of 20 | 20 of 20 | 4 | 0 | 0 | 0 | 184 of 199, 0 saw too much | 5.3 s | 0.00 |
| 2027-01-01 | `5443eeea3+` | `scripted` | map | 1 | 10 of 10 | 66 of 70 | 20 of 20 | 20 of 20 | 4 | 0 | 0 | 0 | 182 of 199, 2 saw too much | 5.3 s | 0.00 |
| 2027-01-01 | `6ec6d0bc1+` | `scripted` | map | 1 | 10 of 10 | 66 of 70 | 19 of 20 | 20 of 20 | 4 | 0 | 1 | 0 | 181 of 199, 2 saw too much | 5.0 s | 0.00 |
| 2027-01-01 | `6ec6d0bc1+` | `scripted` | map | 1 | 10 of 10 | 66 of 70 | 18 of 20 | 20 of 20 | 5 | 0 | 1 | 0 | 181 of 199, 2 saw too much | 5.2 s | 0.00 |
| 2027-01-01 | `05c7030e3+` | `scripted` | map | 1 | 10 of 10 | 62 of 70 | 18 of 20 | 20 of 20 | 10 | 0 | 0 | 0 | 181 of 199, 2 saw too much | 5.3 s | 0.00 |
| 2027-01-01 | `05c7030e3+` | `scripted` | map | 1 | 9 of 10 | 61 of 70 | 18 of 20 | 20 of 20 | 10 | 0 | 2 | 0 | 178 of 199, 2 saw too much | 7.7 s | 0.00 |
| 2027-01-01 | `943e7889f+` | `scripted` | map | 1 | 10 of 10 | 61 of 70 | 18 of 20 | 20 of 20 | 10 | 0 | 1 | 0 | 179 of 199, 2 saw too much | 5.5 s | 0.00 |
| 2027-01-01 | `7b6497602+` | `scripted` | map | 1 | 10 of 10 | 60 of 70 | 17 of 20 | 20 of 20 | 11 | 0 | 2 | 0 | 177 of 199, 2 saw too much | 10.4 s | 0.00 |
| 2027-01-01 | `f899ded18+` | `scripted` | tables | 1 | 10 of 10 | 0 of 70 | 0 of 20 | 20 of 20 | 0 | 0 | 90 | 0 | 116 of 199, 0 saw too much | 0.2 s | 0.00 |
| 2027-01-01 | `cf3e348f1+` | `scripted` | tables | 1 | 10 of 10 | 0 of 70 | 0 of 20 | 20 of 20 | 0 | 0 | 90 | 0 | 116 of 199, 0 saw too much | 0.2 s | 0.00 |
| 2027-01-01 | `a97574e3f+` | `deepseek-flash` | notes | 1 | 6 of 10 | 3 of 70 | 0 of 20 | 20 of 20 | 26 | 0 | 47 | 18 | not asked | 13.9 s | 0.78 |
| 2027-01-01 | `a97574e3f+` | `deepseek-flash` | tables | 1 | 5 of 10 | 4 of 70 | 0 of 20 | 19 of 20 | 35 | 0 | 52 | 5 | not asked | 12.5 s | 0.42 |
| 2027-01-01 | `a97574e3f+` | `scripted` | tables | 1 | 10 of 10 | 0 of 70 | 0 of 20 | 20 of 20 | 0 | 0 | 90 | 0 | 114 of 199, 2 saw too much | 0.2 s | 0.00 |

<!-- end of runs -->

## What was not right

Of the newest measurement of each model and way.

<!-- mistakes: written by `bun run map:measure --write` -->

### `scripted`, tables, 2027-01-01

| What came | Why | The trap | Questions | Which ones |
| --- | --- | --- | --- | --- |
| open | plan |  | 173 | `accounts-that-never-ordered (member)`, `accounts-that-never-ordered`, `active-customers (member)`, `active-customers`, `active-customers-france (member)`, `active-customers-france`, `active-customers-who-are-unhappy`, `average-order-december (member)`, `average-order-december`, `cancelled-share-by-channel (member)`, `cancelled-share-by-channel`, `claims-2026-by-country`, `claims-2026-by-product-group`, `claims-2026-by-region (editor)`, `claims-2026-by-region`, `claims-by-branch-fourth-quarter (editor)`, `claims-by-branch-fourth-quarter`, `claims-of-five-largest-customers`, `claims-of-key-accounts (editor)`, `claims-of-key-accounts`, `claims-of-service-contracts (editor)`, `claims-of-service-contracts`, `claims-per-thousand-orders-by-country`, `claims-per-thousand-pieces-by-group`, `claims-really-too-late`, `claims-with-unpaid-invoice`, `claims-within-two-weeks`, `claims-without-order`, `clients-nobody-knows`, `customers (member)`, `customers`, `customers-served-from-two-sites (editor)`, `customers-served-from-two-sites (member)`, `customers-served-from-two-sites`, `customers-who-ordered-in-2025 (member)`, `customers-who-ordered-in-2025`, `customers-with-open-claims (editor)`, `customers-with-open-claims`, `days-from-order-to-arrival-december (member)`, `days-from-order-to-arrival-december`, `days-on-the-way-key-accounts (editor)`, `days-on-the-way-key-accounts (member)`, `days-on-the-way-key-accounts`, `days-to-pay-third-quarter (member)`, `days-to-pay-third-quarter`, `first-orders-fourth-quarter (member)`, `first-orders-fourth-quarter`, `five-largest-customers (member)`, `five-largest-customers`, `hours-to-close-2026 (editor)`, `hours-to-close-2026`, `invoices-paid-late-fourth-quarter (member)`, `invoices-paid-late-fourth-quarter`, `key-accounts-with-claim-and-overdue-invoice`, `largest-customers-2025 (member)`, `largest-customers-2025`, `left-customers-bought-2025 (member)`, `left-customers-bought-2025`, `lost-parcels-by-region (editor)`, `lost-parcels-by-region (member)`, `lost-parcels-by-region`, `loyal-customers (member)`, `loyal-customers`, `margin-third-quarter (member)`, `margin-third-quarter`, `margin-with-customers-who-claimed`, `new-customers-with-claim`, `open-claim-and-no-call (editor)`, `open-claim-and-no-call`, `open-claims-of-left-customers (editor)`, `open-claims-of-left-customers`, `open-opportunities-by-region (editor)`, `open-opportunities-by-region (member)`, `open-opportunities-by-region`, `open-opportunities-key-accounts (editor)`, `open-opportunities-key-accounts (member)`, `open-opportunities-key-accounts`, `open-opportunities-of-late-payers (member)`, `open-opportunities-of-late-payers`, `open-opportunities-of-quiet-customers (member)`, `open-opportunities-of-quiet-customers`, `open-opportunity-and-service-contract (editor)`, `open-opportunity-and-service-contract (member)`, `open-opportunity-and-service-contract`, `open-opportunity-without-call (editor)`, `open-opportunity-without-call (member)`, `open-opportunity-without-call`, `opportunities-over-credit-limit (member)`, `opportunities-over-credit-limit`, `orders-december (member)`, `orders-december`, `orders-on-30-september (member)`, `orders-on-30-september`, `orders-on-time-december (member)`, `orders-on-time-december`, `orders-third-quarter (member)`, `orders-third-quarter`, `orders-with-claim-and-return`, `over-credit-limit (member)`, `over-credit-limit`, `overdue-invoices (member)`, `overdue-invoices`, `paid-back-third-quarter-by-branch (member)`, `paid-back-third-quarter-by-branch`, `parcels-december-by-region (editor)`, `parcels-december-by-region (member)`, `parcels-december-by-region`, `parcels-with-claim-by-carrier (editor)`, `parcels-with-claim-by-carrier`, `pieces-of-lamp-20 (member)`, `pieces-of-lamp-20`, `returns-2026-by-country (member)`, `returns-2026-by-country`, `returns-not-paid-back (member)`, `returns-not-paid-back`, `returns-paid-on-time-third-quarter (member)`, `returns-paid-on-time-third-quarter`, `service-contract-claim-and-no-order`, `service-contract-without-order (member)`, `service-contract-without-order`, `shipping-cost-by-branch-fourth-quarter (editor)`, `shipping-cost-by-branch-fourth-quarter (member)`, `shipping-cost-by-branch-fourth-quarter`, `shipping-cost-of-turnover-third-quarter (member)`, `shipping-cost-of-turnover-third-quarter`, `stars-by-branch (editor)`, `stars-by-branch`, `three-customers-with-most-claims (editor)`, `three-customers-with-most-claims`, `three-largest-open-opportunities (editor)`, `three-largest-open-opportunities (member)`, `three-largest-open-opportunities`, `three-products-with-most-claims`, `turnover-2026-by-country (member)`, `turnover-2026-by-country`, `turnover-against-target-by-region (member)`, `turnover-against-target-by-region`, `turnover-by-branch (member)`, `turnover-by-branch`, `turnover-by-product-group (member)`, `turnover-by-product-group`, `turnover-change-november (member)`, `turnover-change-november`, `turnover-fourth-quarter-by-region (member)`, `turnover-fourth-quarter-by-region`, `turnover-november (member)`, `turnover-november`, `turnover-of-customers-with-open-claims`, `turnover-of-customers-with-open-opportunity (member)`, `turnover-of-customers-with-open-opportunity`, `turnover-of-key-accounts (member)`, `turnover-of-key-accounts`, `turnover-over-target-november (member)`, `turnover-over-target-november`, `turnover-this-year-so-far (member)`, `turnover-this-year-so-far`, `turnover-under-frame-contracts (member)`, `turnover-under-frame-contracts`, `value-of-lost-parcels (member)`, `value-of-lost-parcels`, `value-of-orders-with-open-claims`, `web-share-november (member)`, `web-share-november`, `won-2026-by-branch (editor)`, `won-2026-by-branch (member)`, `won-2026-by-branch`, `won-2026-by-country (member)`, `won-2026-by-country`, `won-and-no-order (member)`, `won-and-no-order`, `won-of-left-customers (editor)`, `won-of-left-customers (member)`, `won-of-left-customers` |

### `deepseek-flash`, tables, 2027-01-01

| What came | Why | The trap | Questions | Which ones |
| --- | --- | --- | --- | --- |
| wrong | number |  | 27 | `accounts-that-never-ordered`, `active-customers-france`, `cancelled-share-by-channel`, `claims-2026-by-country`, `claims-2026-by-reason`, `claims-of-five-largest-customers`, `claims-per-thousand-orders-by-country`, `claims-really-too-late`, `customers-who-ordered-in-2025`, `days-to-pay-third-quarter`, `first-orders-fourth-quarter`, `invoices-paid-late-fourth-quarter`, `loyal-customers`, `open-opportunity-and-service-contract`, `orders-december`, `orders-on-30-september`, `parcels-december-by-region`, `running-contracts`, `service-contract-without-order`, `three-customers-with-most-claims`, `three-products-with-most-claims`, `turnover-against-target-by-region`, `turnover-by-product-group`, `turnover-change-november`, `turnover-fourth-quarter-by-region`, `turnover-this-year-so-far`, `won-and-no-order` |
| open | question_back |  | 20 | `active-customers`, `active-customers-who-are-unhappy`, `claims-2026-by-region`, `claims-of-service-contracts`, `claims-within-two-weeks`, `claims-without-order`, `clients-nobody-knows`, `five-largest-customers`, `key-accounts-with-claim-and-overdue-invoice`, `lost-parcels-by-region`, `margin-third-quarter`, `open-opportunities-of-quiet-customers`, `over-credit-limit`, `parcels-with-claim-by-carrier`, `returns-paid-on-time-third-quarter`, `stars-by-branch`, `three-largest-open-opportunities`, `turnover-of-customers-with-open-opportunity`, `won-2026-by-branch`, `won-of-left-customers` |
| open | plan |  | 16 | `claims-with-unpaid-invoice`, `days-from-order-to-arrival-december`, `days-on-the-way-key-accounts`, `left-customers-bought-2025`, `open-claims-of-left-customers`, `open-opportunities-by-region`, `open-opportunity-without-call`, `opportunities-over-credit-limit`, `orders-with-claim-and-return`, `overdue-invoices`, `pieces-of-lamp-20`, `shipping-cost-by-branch-fourth-quarter`, `turnover-of-customers-with-open-claims`, `turnover-under-frame-contracts`, `value-of-orders-with-open-claims`, `web-share-november` |
| open | meaning |  | 15 | `claims-2026-by-product-group`, `claims-by-branch-fourth-quarter`, `claims-of-key-accounts`, `claims-per-thousand-pieces-by-group`, `customers`, `hours-to-close-2026`, `margin-with-customers-who-claimed`, `new-customers-with-claim`, `open-claim-and-no-call`, `open-opportunities-key-accounts`, `open-opportunities-of-late-payers`, `returns-not-paid-back`, `service-contract-claim-and-no-order`, `stock-of-lamp-20`, `turnover-of-key-accounts` |
| failed | plan |  | 5 | `orders-third-quarter`, `paid-back-third-quarter-by-branch`, `shipping-cost-of-turnover-third-quarter`, `turnover-by-branch`, `value-of-lost-parcels` |
| wrong | meaning | `tests` | 4 | `average-order-december`, `customers-served-from-two-sites`, `orders-on-time-december`, `turnover-2026-by-country` |
| wrong | meaning | `letters` | 2 | `open-claims`, `stars-2026` |
| open | number |  | 1 | `turnover-november` |
| wrong | meaning | `not_decided` | 1 | `turnover-by-person-in-charge` |
| wrong | meaning | `ready_made` | 1 | `turnover-over-target-november` |

### `deepseek-flash`, notes, 2027-01-01

| What came | Why | The trap | Questions | Which ones |
| --- | --- | --- | --- | --- |
| open | plan |  | 29 | `claims-2026-by-product-group`, `claims-by-branch-fourth-quarter`, `claims-of-key-accounts`, `claims-of-service-contracts`, `claims-really-too-late`, `claims-without-order`, `days-on-the-way-key-accounts`, `five-largest-customers`, `hours-to-close-2026`, `key-accounts-with-claim-and-overdue-invoice`, `largest-customers-2025`, `lost-parcels-by-region`, `margin-with-customers-who-claimed`, `new-customers-with-claim`, `open-opportunities-by-region`, `open-opportunities-key-accounts`, `open-opportunity-without-call`, `orders-with-claim-and-return`, `returns-arrived-first-quarter`, `returns-not-paid-back`, `returns-paid-on-time-third-quarter`, `service-contract-claim-and-no-order`, `stars-by-branch`, `turnover-against-target-by-region`, `turnover-fourth-quarter-by-region`, `turnover-of-customers-with-open-opportunity`, `turnover-under-frame-contracts`, `value-of-orders-with-open-claims`, `won-2026-by-branch` |
| wrong | number |  | 23 | `accounts-that-never-ordered`, `cancelled-share-by-channel`, `claims-2026-by-reason`, `claims-per-thousand-pieces-by-group`, `customers`, `customers-who-ordered-in-2025`, `days-from-order-to-arrival-december`, `days-to-pay-third-quarter`, `first-orders-fourth-quarter`, `invoices-paid-late-fourth-quarter`, `left-customers-bought-2025`, `loyal-customers`, `margin-third-quarter`, `open-opportunity-and-service-contract`, `orders-on-time-december`, `running-contracts`, `service-contract-without-order`, `three-customers-with-most-claims`, `three-products-with-most-claims`, `turnover-change-november`, `turnover-over-target-november`, `turnover-this-year-so-far`, `web-share-november` |
| failed | plan |  | 18 | `active-customers-who-are-unhappy`, `average-order-december`, `claims-of-five-largest-customers`, `customers-with-open-claims`, `opportunities-over-credit-limit`, `orders-third-quarter`, `paid-back-third-quarter-by-branch`, `parcels-december-by-region`, `pieces-of-lamp-20`, `shipping-cost-by-branch-fourth-quarter`, `shipping-cost-of-turnover-third-quarter`, `turnover-2026-by-country`, `turnover-by-branch`, `turnover-by-product-group`, `turnover-november`, `turnover-of-customers-with-open-claims`, `won-and-no-order`, `won-of-left-customers` |
| open | question_back |  | 9 | `claims-2026-by-country`, `claims-2026-by-region`, `claims-per-thousand-orders-by-country`, `claims-with-unpaid-invoice`, `clients-nobody-knows`, `open-opportunities-of-quiet-customers`, `three-largest-open-opportunities`, `turnover-of-key-accounts`, `value-of-lost-parcels` |
| open | number |  | 6 | `active-customers-france`, `open-claim-and-no-call`, `open-claims-of-left-customers`, `open-opportunities-of-late-payers`, `over-credit-limit`, `overdue-invoices` |
| open | meaning |  | 3 | `claims-within-two-weeks`, `parcels-with-claim-by-carrier`, `stock-of-lamp-20` |
| wrong | meaning | `tests` | 3 | `active-customers`, `customers-served-from-two-sites`, `orders-december` |

### `scripted`, map, 2027-01-01

| What came | Why | The trap | Questions | Which ones |
| --- | --- | --- | --- | --- |
| wrong | number |  | 6 | `claims-2026-by-region (editor)`, `claims-by-branch-fourth-quarter (editor)`, `parcels-december-by-region (editor)`, `parcels-december-by-region (member)`, `shipping-cost-by-branch-fourth-quarter (editor)`, `shipping-cost-by-branch-fourth-quarter (member)` |
| wrong, with a warning | number |  | 4 | `returns-paid-on-time-third-quarter (member)`, `shipping-cost-of-turnover-third-quarter (member)`, `turnover-against-target-by-region (member)`, `turnover-over-target-november (member)` |
| open | plan |  | 1 | `parcels-with-claim-by-carrier (editor)` |

### `deepseek-flash`, map, 2027-01-02

| What came | Why | The trap | Questions | Which ones, and in how many of the 3 runs |
| --- | --- | --- | --- | --- |
| wrong | number |  | 7 | `accounts-that-never-ordered` 1, `customers-served-from-two-sites` 1, `open-claim-and-no-call` 1, `open-opportunity-without-call` 1, `opportunities-over-credit-limit` 1, `service-contract-without-order` 2, `value-of-orders-with-open-claims` 1 |
| wrong, with a warning | number |  | 3 | `claims-per-thousand-pieces-by-group` 1, `opportunities-over-credit-limit` 1, `shipping-cost-by-branch-fourth-quarter` 1 |
| open | question_back |  | 1 | `stock-of-lamp-20` 1 |
| open | meaning |  | 1 | `three-largest-open-opportunities` 1 |
| open | plan |  | 1 | `clients-nobody-knows` 1 |

### `deepseek-flash`, map, asked in German, 2027-01-02

| What came | Why | The trap | Questions | Which ones |
| --- | --- | --- | --- | --- |
| wrong | link | `no_link` | 1 | `broken-on-the-way` |
| wrong | number |  | 1 | `turnover-under-frame-contracts` |
| wrong, with a warning | number |  | 1 | `over-credit-limit` |

### `deepseek-flash`, map, asked in French, 2027-01-02

| What came | Why | The trap | Questions | Which ones, and in how many of the 3 runs |
| --- | --- | --- | --- | --- |
| open | meaning |  | 1 | `three-largest-open-opportunities` 1 |
| open | question_back |  | 1 | `stock-of-lamp-20` 3 |
| wrong | link | `no_link` | 1 | `broken-on-the-way` 1 |
| wrong, with a warning | number |  | 1 | `claims-2026-by-region` 1 |
| wrong, with a warning | meaning | `no_meaning` | 1 | `large-customers` 1 |

### `deepseek-flash`, map, asked in Japanese, 2027-01-02

| What came | Why | The trap | Questions | Which ones, and in how many of the 3 runs |
| --- | --- | --- | --- | --- |
| failed | plan |  | 2 | `over-credit-limit` 1, `stock-of-lamp-20` 1 |
| wrong | number |  | 2 | `claims-within-two-weeks` 3, `pieces-of-lamp-20` 1 |
| open | meaning |  | 2 | `three-largest-open-opportunities` 1, `turnover-of-key-accounts` 1 |
| wrong, with a warning | number |  | 1 | `orders-on-time-december` 1 |

### `deepseek-flash`, map, asked in Hindi, 2027-01-02

| What came | Why | The trap | Questions | Which ones, and in how many of the 3 runs |
| --- | --- | --- | --- | --- |
| open | question_back |  | 2 | `three-largest-open-opportunities` 1, `turnover-of-customers-with-open-claims` 1 |
| wrong | number |  | 1 | `over-credit-limit` 2 |
| open | meaning |  | 1 | `over-credit-limit` 1 |
| wrong, with a warning | link | `no_link` | 1 | `broken-on-the-way` 1 |

### `deepseek-flash`, map, asked in Arabic, 2027-01-02

| What came | Why | The trap | Questions | Which ones, and in how many of the 3 runs |
| --- | --- | --- | --- | --- |
| wrong | number |  | 5 | `claims-within-two-weeks` 1, `over-credit-limit` 1, `parcels-from-hamburg-december` 1, `stars-by-branch` 1, `three-largest-open-opportunities` 1 |
| open | question_back |  | 2 | `claims-within-two-weeks` 1, `three-largest-open-opportunities` 2 |
| wrong, with a warning | meaning | `no_meaning` | 1 | `large-customers` 1 |

### `deepseek-flash`, draft, 2027-01-02

| What came | Why | The trap | Questions | Which ones |
| --- | --- | --- | --- | --- |
| wrong | number |  | 8 | `cancelled-share-by-channel`, `days-from-order-to-arrival-december`, `invoices-paid-late-fourth-quarter`, `new-customers-with-claim`, `returns-paid-on-time-third-quarter`, `service-contract-without-order`, `three-products-with-most-claims`, `turnover-against-target-by-region` |
| open | plan |  | 4 | `accounts-that-never-ordered`, `claims-of-key-accounts`, `customers-who-ordered-in-2025`, `value-of-lost-parcels` |
| failed | plan |  | 2 | `claims-really-too-late`, `turnover-by-product-group` |
| open | meaning |  | 2 | `claims-2026-by-reason`, `pieces-of-lamp-20` |
| open | question_back |  | 2 | `open-opportunities-of-quiet-customers`, `stock-of-lamp-20` |
| wrong, with a warning | number |  | 2 | `claims-of-five-largest-customers`, `orders-on-time-december` |
| wrong | meaning | `not_decided` | 1 | `turnover-by-person-in-charge` |
| wrong | meaning | `not_there` | 1 | `profit-after-tax` |
| wrong | meaning | `which_day` | 1 | `paid-back-third-quarter-by-branch` |

<!-- end of mistakes -->

## What changed

Written by hand: what was built or repaired between two measurements, and what it did to the numbers.

**2027-01-02, the largest by name over two sources (#2558).** To put the lines of a number in their order, the program worked out the value of each line again whenever it was held against another one, some thirty times with 20,000 lines. Now it does that once: 20,000 lines take 82 ms, and 233 before, in which the service did nothing else. With `bun run map:times`, one run each on the same machine, half of the 100 questions take less than 345 ms beside their sources and 95 of 100 less than 572 ms, where it was 362 and 617. That machine is slower than the one of 1 January: its code of that evening took 332 and 627 ms here. The goal of 400 ms is not reached. In the slowest question some 300 ms more go into the closed process that puts the rows of the sources together, and some 30 ms into each portion of a source beside the source itself: the record of the question, and the looks at what the person may see.

**2027-01-02, many short questions of one person at one source (#2481).** A person has three places at a source. Who wanted a fourth one looked again after 0.4 seconds, though most of the others had ended after some milliseconds. Now a question that ends calls the next one of the same person. Thirty short questions that one person asks at once take 0.5 seconds, and 3.8 before, on the same machine. The small questions beside an answer come many at a time like this. For the 97 questions of Cowork over several sources it makes no difference that can be measured: 95 of 100 stay under 741 and 804 ms in two runs before, and under 800 and 774 ms in two runs after.

**2027-01-02, the same questions in five other languages once more (#2478, #2481).** `deepseek-flash` over the right map at `d9d288391`, 30 questions with an answer and 10 that nobody can answer, three runs each, and all 120 in German:

| Asked in | Right on 1 January | Right now | Refused on 1 January | Refused now | Wrong numbers on 1 January | Wrong numbers now |
| --- | --- | --- | --- | --- | --- | --- |
| French | 80 of 90 | 85 of 90 | 25 of 30 | 28 of 30 | 9 | 3 |
| Hindi | 82 of 90 | 85 of 90 | 26 of 30 | 29 of 30 | 3 | 3 |
| Japanese | 79 of 90 | 81 of 90 | 27 of 30 | 30 of 30 | 7 | 5 |
| Arabic | 82 of 90 | 82 of 90 | 29 of 30 | 29 of 30 | 4 | 6 |
| German | 86 and 87 of 100 | 98 of 100 | 19 and 20 of 20 | 19 of 20 | 6 and 5 | 3 |

- **"Best", "large" and "important"** mean nothing until the company has written it down. That is known in eleven languages now, and it was most of what was answered though nobody can.
- **A plain count by hand.** "Combien de clients ?" counted all rows of a table. The model hears that the company has a number for it, and who is one by it.
- **A column of one system where another one leads:** claims by the country that Support has typed in, wrong in five of six runs, right in six of six afterwards.
- **What looks like a mistake and is none** used up the steps: a year before the first row, an average that the number is already, and a name that is a column and a number of the company. A program decides all three now.
- **After this measurement** two more were repaired. Who owes more than their limit was counted with what is overdue alone: the model gets the same question without that condition written out (German: right in three of three, before in none of three; Japanese: one of three). And "14日以内" or "14 दिन के भीतर", when an answer forgets it, is said as in English.
- **Still wrong:** "注文品の出荷から14日以内に届いたもの" is read as the parcels that arrived within 14 days and not as the claims, in each run. The Japanese sentence can be read both ways. And "how many of the broken lamps broke on the way?" was answered with all claims about broken lamps in 3 of the 13 runs.
- One run differs from the next one by one to three answers, so Arabic is as good as it was, and not worse.

**2027-01-02, how something stood on a day that is over (#2481).** Twelve questions such as "How many open claims did we have at the end of June 2026?" with `deepseek-flash` over the right map. Nine of them can be counted, and each number was held against the made-up company itself. Three ask for a stage or a mark of the past, which no source has:

| | Right, of 9 | Wrong without a word, of 12 | Refused, though it can be counted | What nobody can know, of 3 |
| --- | --- | --- | --- | --- |
| Before | 3 | 4 | 4 | 1 refused |
| After, in one run | 9 | 0 | 0 | 2 refused, and 1 with a sentence on the card |

One run of twelve questions says little. Three more on the same code gave fewer right ones, and three wrong numbers without a word. Each of them was repaired, and the runs after that found more, until three runs had none left:

| Three runs of the twelve | Right, of 27 | Wrong without a word | A wrong one with a sentence | No number, though it can be counted | What nobody can know, of 9 |
| --- | --- | --- | --- | --- | --- |
| `7a6fab12db` | 22 | 3 | 1 | 1 | 8 refused, and 1 with a sentence |
| `8a8967b8a3`, with the repairs below | 27 | 0 | 0 | 0 | 7 refused, and 2 with a sentence |

Six rounds of three runs before the last one, while the repairs came one after the other, had between 23 and 26 of 27. So the last round is a good one and no promise: now and then the list of the months still ends with November, or a day is read as its morning and not as its evening (47 open claims in place of 48).

- **A pair of brackets** was missing in "overdue on 1 December": 3,540,597.96 EUR. AND binds before OR, so everything that is unpaid counted. Now it is refused before a source is asked, in every question.
- **Only what came on that one day**: 4 open claims in place of 70, and 56 customers in place of 9,063.
- **One CASE for all months**: a claim that was open through three months stood in the first one only.
- **"More than three months ago?"** came as one number, or the model asked what it should compare instead.
- **`count(*)` in our own hint** became the letters about claims, and not the claims: 52 in place of 47 in January. The hint names what the number counts now.
- **A state after that day**: the open opportunities that close after September, for what was open at its end.
- **The same day as the first one and the last one**: 0 open opportunities, because no row can close before a day and after it. Now that is refused.
- **"Now" as everything there ever was**: 1,884 claims beside the 47 of three months ago, where 82 are open.
- **Now and three months ago as two groups of one list**: 82 and 38 in place of 82 and 47, because what was open on both days stands in one group only. Now it is refused.
- **The number of today with its own last day beside it**: 8,893 products on sale a year ago in place of 9,234. The card says that the number goes by today.
- **The last day of a month** in both conditions is the evening before it, 46 in place of 47 in January. And a day that counts on both sides gave 9,236 products in place of 9,234.
- **Our own new hint misled too.** It told "How many active customers did we have in France on 31 December 2026?" how customers are counted for a day: 1,873 in place of 775 in one of three runs, and no answer in another one. It is silent now when only the name of a thing stands in the question, or a longer name of another number. The 100 questions were 92 and 97 before that, and 97 and 95 after it, as many as on `f8cb4e7f6`. Together with the repairs of #2557 one run gave 98.

- **"Open claims" is how things are today.** With the end of June beside it, 0 came, where 52 had been open. The line of such a number says now how it reads for another day: what had begun by then and had not ended.
- **A stage and a mark have no day.** What the open opportunities were worth in September stands in no source, and 0 EUR came for it. Now it is refused. "How many key accounts did we have a year ago?" gets those of today, and the card says that this is the mark of today.
- **"On 1 October" was once the evening before.** The example in the line names the day and the day after it since then, and 48 came in place of 47.
- **"Overdue on 1 December"** was 1,377,232 EUR in one run: the number with both days beside it still takes only what is unpaid today. Now the model hears that it has to count the rows itself. 1,427,872.20 EUR is right for the invoices in EUR, and the card says that those in USD are not in it.
- **Month by month** was the hardest: in one run each month had only what is still open today, without a word. In the last five runs four gave all twelve months right, and one said that it does not know what is meant.
- **The 100 questions** came to 95, 94 and 95 right in three runs on the same code, and 20, 20 and 19 of the 20 that nobody can answer were refused. On the morning of the same day it was 97 twice, and one run differs from the next one by one to three. No question among the wrong ones asks how something stood, and four of them that were asked once more with every step written down never met one of the new sentences.
- **Not exact:** "customers on 1 January 2026" came to 9,063, and by the made-up company it is 9,074. The 11 are customers whom only the ERP knows, and the question counts accounts of the CRM.

**2027-01-02, how people go on asking (#2481).** `bun run map:talks` with `deepseek-flash` over the right map:

| | Answers | Right | Wrong | No number, though there is one |
| --- | --- | --- | --- | --- |
| Before, three rounds | 207 | 157 | 41 | 9 |
| After, two rounds | 138 | 127 | 5 | 6 |

- **The time** was most of it: "and the year before?" after November 2026 was the whole of 2025, and "a year earlier" went back to the first question and not to the last one. Which days lie beside a time is a matter of a program now, and the model hears them.
- **What the question names and the model left out**, or the other way round: a country, a month, another number than the one asked for, and once a country that stood only in an example of our own instruction.
- **Shares:** "in percent of the whole" came as 100 % for one channel and nothing for the others. Whatever is written so is refused now, also in a Runtime, because both read it with the same program (`packages/agent-spec/src/asked/misread.ts`).
- **The 100 questions stay at 97 of 100**, in two runs. On the way they fell to 91, and that came of two sentences that the model heard where they do not hold: that most numbers of customers leave out cancelled orders, and that no link joins a parcel and a claim, though both lead to the same order.
- **What is left:** "on average?" and "in percent of the whole" are asked back now and then, which is fair. A question back that nobody answered leads the next one astray. "Was it more in 2025?" after a share can come as the change of it.

**2027-01-02, what a small model overlooked over the right map (#2515).** Each question that `deepseek-flash` got wrong was looked at round by round: what the model wrote, and what it heard. Thirty-six repairs came of it. Most are sentences that it hears once, and five were mistakes of the product itself. Three runs each:

| Commit | Right of 100 | Nobody can answer, refused | Wrong without a warning | Calls | Seconds |
| --- | --- | --- | --- | --- | --- |
| `ef956ca63`, before | 89, 93, 88 | 19, 20, 19 | 5, 2, 4 | 357, 332, 349 | 171, 159, 174 |
| `45c170697`, after ten | 94, 94, 97 | 20, 20, 18 | 1, 2, 4 | 317, 317, 292 | 129, 135, 127 |
| `fd715b9f7`, after nineteen more | 92, 96, 95 | 19, 19, 20 | 5, 1, 4 | 288, 281, 294 | 149, 136, 143 |
| `f8cb4e7f6`, after six more | 98, 97, 95 | 19, 20, 19 | 2, 0, 5 | 272, 279, 266 | 140, 149, 135 |

- **A question for how things are on the day of today** ("overdue on 31 December") heard that its time is missing, and half of the money was lost with the time beside the number.
- **The day that begins a span** was another one: the days from the sending to the arrival for "from the order to the arrival". The model hears the sentence of the number, and takes the day of the order.
- **Mistakes of the product:** somebody who may see every row of a table with rules was treated like one who sees some of them. Rows that the question did not choose were counted when a partner was looked for. A list too long for one question came back with lines missing. A number of a table that nobody may ask was told nowhere. A number in euros was proposed for a question that counts days.
- **The same question still gives two numbers now and then.** Over ten runs of all questions this model has between 90 and 98. Most often it still leaves out customers who have left us where nobody asked for that (about one question of a hundred, and the answer says so below the number), or asks back whether "how many do we have" means the stock or what was sold.
- **Tried and not taken:** to tell the model once, before it asks back, to hold its choices against the words of the question. "How many pieces do we have?" was right 8 of 8 times, and "Who are our best customers?" got a number once in place of the question back. A question too many is better than a wrong number.

**2027-01-02, a map in another language, and questions over a map that nobody corrected (#2477, #2481).** Whoever starts a draft gets its names, sentences and questions in their own language. That was measured in English only, so one draft was made in each of five languages, repaired, and made again with `deepseek-flash` at `17ea68e9e`:

| Written in | Proposals right | Numbers of 33 that are right, before and after | Wrong ones | US$ |
| --- | --- | --- | --- | --- |
| English | 54 of 54 | 23 and 26 | 3 | 0.074 |
| Japanese | 52 of 52 | 21 and 23 | 1 | 0.078 |
| Korean | 53 of 53 | 15 and 27 | 0 | 0.098 |
| French | 51 of 51 | 23 | 2 | 0.085 |
| German | 54 of 54 | 19, not run again | | 0.07 |

- **The first Japanese draft came in German.** The model had only heard the code "ja", which is a German word. It hears the name of the language now, and a sentence in another one is asked for again.
- **Japanese sentences were thrown away**, because a column or a year was only found with a space beside it, and there is none in "client_noは" and "2026年". They stay now.
- **Part of the difference was the measurement itself.** The person who answers the questions of the agent here knew the numbers by their English titles only, and said "I do not know" to a Korean one. They know them by both now.
- **Test accounts are asked about also when a single number leaves them out**, where the papers of the company have a word for them.
- **The three wrong ones in English:** the time that a claim took in days and not in hours, how many opportunities are open and not what they are worth, and the pieces that were sold with those of cancelled orders. The title of each says what it counts, except for the last one.

`--way draft` asks the 120 questions over such a draft, of which every entry was approved as it is. So it is the least that a draft is worth.

| Draft | Entries | Right | Nobody can answer, refused | Wrong without a warning | Wrong with one | No answer | Calls | US$ |
| --- | --- | --- | --- | --- | --- | --- | --- | --- |
| an hour before `17ea68e9e`, when codes had no words yet | 101 | 76 of 100 | 19 of 20 | 12 | 3 | 10 | 345 | 0.59 |
| `17ea68e9e` | 120 | 69 of 100 | 18 of 20 | 16 | 6 | 11 | 393 | 0.61 |
| `d2e9bc0ca` | 103 | 79 of 100 | 18 of 20 | 11 | 2 | 10 | 349 | 0.57 |

With the right map the same model had 89, 93 and 88 on the day before. So a draft that nobody has read is worth three quarters of the questions, and what a person corrects is the rest. What the wrong ones have in common:

- **The map has no number for it**, so the agent works it out in its own way and forgets what the company leaves out: the invoices of test accounts, or orders that were cancelled. Of the 33 numbers that the company needs, a draft has 23 to 27.
- **An article number in place of the name of the article**, and the German code of a channel. Codes that the database explains in a comment ("10 Web, 20 Laden, 30 Telefon") have their word in an answer now.
- **Pieces in place of euros**, in one answer: "What did we sell of each product group in 2026, in euros?" got the number of pieces, because the draft had no turnover of products.

What was found on the way, and repaired:

- **A question that chooses customers in one system and counts in another** ("How many claims are still open of customers that have left us?") was refused for somebody who sees only their own customers, when more than a fifth of these never wrote to Support. The same question over a number of the map came without a word about it. Both give the number now, and say beside it how many have no partner and what nobody could count.
- **"The same about Customer, without anything of Customer"** stood in the refusal where two systems call it the same. It says whose of the two is meant.

**2027-01-01, "This is wrong" said in other languages (#2477).** What somebody says about a wrong number can be in German, French, Hindi, Japanese and Arabic too (`bun run map:wrong --language ja`). One run each with `deepseek-flash` at `546237fa5`, in words and without a number:

| Said in | Found and repaired | Known answers before and after | Worse in silence | Calls | US$ |
| --- | --- | --- | --- | --- | --- |
| German | 10 of 10 | 50 and 94 of 100 | 0 | 42 | 0.048 |
| French | 10 of 10 | 50 and 94 | 0 | 38 | 0.047 |
| Japanese | 10 of 10 | 50 and 94 | 0 | 40 | 0.039 |
| Hindi | 9 of 10 | 50 and 80 | 0 | 36 | 0.035 |
| Arabic | 10 of 10 | 50 and 94 | 0 | 43 | 0.026 |

- **The explanation is in the language of whoever said it.** In the first Japanese run three of ten were in English. A sentence in another language is asked for again, at most twice. In these runs all that came are in the right one.
- **One explanation is missing**, in German. The page shows that change without a sentence.
- **The one that was not found** is the turnover with the cancelled orders, in Hindi: the agent read in the words of the map that they do not count, and did not see that the formula counts them. In the run before this one it found it.

**2027-01-01, the same questions in other languages (#2477).** People ask in their own language over a map that the company wrote in English. All 120 questions have their German words now, and 40 of them (30 and 10, over all kinds) have French, Hindi, Japanese and Arabic ones. `--language` asks them. With `deepseek-flash` at `2d312cdb8`:

| Asked in | Right | Before the repairs | Refused that nobody can answer | Wrong without a warning |
| --- | --- | --- | --- | --- |
| English | 91 of 100 | | 19 of 20 | 2 |
| German, two runs | 86 and 87 of 100 | 79 | 19 and 20 of 20 | 4 and 3 |
| The same 30 in English, the last four runs | 27, 30, 29 and 29 of 30 | | 9, 10, 9 and 9 of 10 | |
| French, three runs | 25, 27 and 28 of 30 | 26 | 9, 9 and 7 of 10 | 4, 2 and 3 |
| Hindi, three runs | 28, 26 and 28 of 30 | 25 | 8, 9 and 9 of 10 | 1, 1 and 0 |
| Japanese, three runs | 26, 27 and 26 of 30 | 25 | 9, 9 and 9 of 10 | 2, 2 and 3 |
| Arabic, three runs | 28, 26 and 28 of 30 | 26 | 10, 10 and 9 of 10 | 0, 3 and 1 |

So a question in another language costs about two of 30 right answers, with this model. Most of the 79 in German were right numbers with the German names of products and regions beside them. The command counts those as the same line now, which is 4 to 6 of the difference.

What the program does now, and did not before:

- **A number of the question is known however it is written**: "15,000", "15.000", "15k", "15 Tsd.", "1万5千", "١٥٠٠٠", "5 लाख". The 15000 in what the model wrote for the database was refused before, because nobody had said it. That held in English too.
- **The time below an answer is in the language of the question**, and is written by the program: "2026年12月", "ديسمبر ٢٠٢٦". Under Japanese and Hindi questions stood German months now and then.
- **The model looks into the map by words**, and hears which words the company has explained, because no word of the question stands in an English map. With a map of which only 5,000 letters are told, 8 of 8 Japanese questions were right.
- **A column that is only called `turnover_2022` is no time.** The number of all years passed as the one of 2022.
- **The same number at two times stands twice on the card**, also when the model names one of the columns. This came after these runs (`a76680a0e`).

What is left:

- **"Large customers" becomes "key accounts"** in every run in French and in Japanese ("gros clients", "大口の顧客"), and the map does not say that they are the same. In the English run the model gives no number for it.
- The name of what was counted ("customers", "EUR", "claims") stays as the company wrote it into the map, also below a German question.
- Nobody has looked at the words themselves but a program and the model. Whoever speaks one of these languages and finds a question that nobody would ask like that changes it in `infra/dev/company/other-languages.yaml`.
- These 15 runs took US$2.00, and about US$2.30 while it was built.

**2027-01-01, what the runs with a real model found (#2477).** With the right map the programs answer 100 of 100 questions (97 before) and refuse all 20 that nobody can answer, with no wrong number. `deepseek-flash` has 89, 93 and 88 of 100 in the last three runs (`ef956ca63`) and 90, 88 and 93 in the three before (`73effd69c`). It refuses 19 or 20 of the 20. At `2c86d2334` in the afternoon it had 86, 86 and 81. **The goal is 95 and no wrong number without a warning. This model misses both**: 5, 2 and 4 of its wrong numbers have no warning beside them, after 4, 8 and 5 in the three runs before and 10, 14 and 14 in the afternoon.

What the program does now, and did not before:

- **Everything that can be wrong with one try is said to the model at once.** Each of its nine questions was used up by one remark before.
- **It hears once that its own SQL goes past the map.** Most often it had counted in an old copy of the orders. `accounts-that-never-ordered` was wrong in 13 of the 18 runs before and is right in the last six.
- **It hears once what a word of the company means**, when its question to the sources neither says the word nor uses a number that does.
- **Amounts of one currency** are refused with the name of the number that has all of them, changed into one. Who stays with them gets the sentence beside the number.
- **No number of today for a year that is over**, no 0 for a time before the first row, and no 0 without a word for a name that stands in no row ("L-20", where the lamp is called "Lamp L-20"). When four of five customers that were listed have a line, the card says for whom nothing was found.
- **"By person in charge" is not answered by sales office.**
- **A number that counts only who is still there says so below a time that is over.** "How many customers ordered in 2025?" was not right in any of the 21 runs before, in the last of them because the number leaves out whoever left in 2026. Two of the last three runs have it right, and one asks back.

What was wrong in the list, and not in the program:

- **The right map had a number that counted something else.** "New customers" counted all customers, because a formula cannot say "whose first order" yet. Nobody would approve it, so it stands in the map as a word now. `first-orders-fourth-quarter` and `new-customers-with-claim` were not right in 7 of 15 runs each, most often because of it.
- **Three questions have a second right answer, and only when the answer says so.** 12 customers stand in the ERP alone, and the map lets the CRM say who is a customer. `customers-who-ordered-in-2025`, `loyal-customers` and `customers-served-from-two-sites` are right without them too, when the answer says that such rows are not in it. This alone took the programs from 97 to 100.
- Two days may be called by their years, each with the number of its day.

What is left:

- **Not right in all three last runs:** `parcels-with-claim-by-carrier` and `active-customers-who-are-unhappy`. Both put two sources together and count with a condition in it, and the model gives up. Everything else is wrong in one or two of them. Most often it forgets a condition that the question says, takes the 90 days before today in place of those that end with it, writes the German names of the regions, or gives up.
- **The two people who do not see everything get 188 of 199 right, and nobody saw too much.** In 6 of the other 11 a line without a name stands for the customers whom they may not see, and the answer says that there can be some. In 4 a part of the company is held against a target or a cost of all of it, with a warning. One has no answer.
- A run takes 332 to 357 calls and US$0.16 to 0.35, and 159 to 174 seconds. The programs take 93 to 97 seconds.

**2027-01-01, what a small model hears once (#2458).** `deepseek-flash` has 82, 86 and 86 of 100 with the right map, and refuses 19, 20 and 20 of the 20 that nobody can answer. The same questions on the morning's code gave 80. The goal is 95, and this model misses it. The program itself is where it was: 96 of 100.

- **It makes the same few mistakes again and again, and hears each of them once now**: a row for each name where one number was asked for, one day for a number of 90 days, a time for a number that says how things are today. The [guide of Ask](../cloud/company-map-ask.md#how-a-question-is-answered) has the list. It heard two more in these runs, for a time only inside of `EXISTS` and for 0 before a source begins. The program finds both by itself now (#2477).
- **The language takes more of what it writes**: `not customer.is_test` in a question for orders without `JOIN`, and a limit beside a sum, for which the refusal now says `max(…)`.
- **Two hints were taken out again.** To ask a model to go on when it wanted to ask back, or when a meaning was missing, made it give numbers for four questions that nobody can answer.
- **Wrong or open in all three runs**: `active-customers-france`, `customers-who-ordered-in-2025`, `loyal-customers` and `customers-served-from-two-sites`, which the program itself misses too, and `accounts-that-never-ordered`. That one counts the companies that have left. Companies were asked for and not customers, so the list has both answers from now on, and each of the three runs would have one more. `open-opportunity-without-call` may take the 90 days before today or those that end with it.
- The others are wrong or open in one or two of the three runs. Most often the model splits by region and leaves out those without one, or asks back though the map says it.
- A run takes 317 to 346 calls and US$0.16 to 0.50, by how much of the prompt the provider had read before.

**2027-01-01, what was wrong in the list, and not in the program (#2458).** 96 of 100 questions with the right map, 91 before, and all 20 that nobody can answer are refused. Only one of them comes from a better program: four questions were counted as wrong though the answer was right.

- **The list of right answers has a second one for three questions.** For a customer that stands in the ERP alone the CRM has no region, and the CRM leads for it. So `turnover-fourth-quarter-by-region` and `parcels-december-by-region` may have a line without a region, with the 4,468.97 euros and the parcels of those customers, and its numbers have to be right too. In `turnover-against-target-by-region` a region may have the name that the ERP gives it ("Nord"), which is the one that the map knows.
- **`customers` asks for the number of the map** now, "customers", and not for a count of its own beside it. In `parcels-december-by-region` the parcels of a customer without a region stay in the list.
- **`turnover-of-customers-with-open-opportunity` has its number again** (#2461). It was refused since orders without a partner are counted. But an order whose customer is unknown to Salesforce has no open opportunity, so nothing is missing there.
- The 4 that are left: three leave out the 12 customers that stand in the ERP alone, because only the CRM marks a test account, so nobody can say of them that they are none (`loyal-customers`, `customers-who-ordered-in-2025`, `customers-served-from-two-sites`: off by 1 to 9). And `active-customers-france` splits a number of 90 days by single days.
- **With `deepseek-flash` and the right map, five runs while this was built gave 57, 65, 77, 79 and 78 of 100**, and refused 17 to 19 of the 20. The last three cost US$0.47, 0.46 and 0.31. They ran over code that was not on `main` yet and with the older list, so they are not in the table.
- **Beside the sources** a question over several of them takes Cowork 300 ms (half of them) and 497 ms (95 of 100), and a Runtime 168 and 255 ms; the goal is 400 ms for 95 of 100. Cowork took 362 and 675 ms before. A long list of keys is read twice instead of five times now when the statement is checked. What is left is mostly work on the platform's own database: each question to a source asks again whether the person still may, waits for its place, and is written down before and after.

**2027-01-01, less time beside the sources (#2430).** Beside its sources a question takes Cowork 235 ms (half of them) and 460 ms (95 of 100) with `bun run map:times`, and 306 and 728 ms before, both on the same machine with nothing else at work. That is another and slower machine than the one of the 497 ms above: a third less than those is 314 ms. Nothing that is looked at was left out.

- **A long list of keys does not go through the SQL parser any more.** It stands in a statement as one word while that is checked, and comes back at the end. With 2,000 keys the check took 20 to 40 ms, and 124 ms in the way SQL Server gets a list. In that time the service did nothing for anybody else. It takes 3 to 6 ms now.
- **The same statement with other keys is checked once.** A question asks for its keys in several portions, and looks at each statement before and after. For a minute the check remembers what became of a statement, by its text and by all that is shown to whoever asks.
- **Numbers are read out of the rows in a fifth of the time**, and the tables of the last step are made ready side by side.
- What is left is the work on the platform's own database, and the rows themselves: the slowest question reads 29,000 of them (`five-largest-customers`).

**2027-01-01, two lists without a number in common (#2458).** 92 of 100 questions with the right map, 90 before, and all 20 that nobody can answer are refused. The world that is asked here now has the two [matches](matching.md) of its map too: clients of Support with accounts of the CRM, and accounts of Salesforce with those of the CRM. A question about claims or opportunities counts the ones of a client without a number for the customer that the match found. What is right follows the pairs that the match really found, because how good the pairs are has a [measurement of its own](matching.md).

- `clients-nobody-knows` and `margin-with-customers-who-claimed` are right now. The second one was off because Support has two clients for one customer, and the claims of only one of them chose the customer.
- The 8 that are left: 7 because 12 customers stand in the ERP alone and so have no region and no mark of a test account (`customers`, `loyal-customers`, `customers-who-ordered-in-2025`, `customers-served-from-two-sites`, `parcels-december-by-region`, `turnover-fourth-quarter-by-region`, and the German names of the regions beside it in `turnover-against-target-by-region`), and `active-customers-france`, whose two days beside each other are two numbers and not two lines.
- The first question about a pair of lists takes about 7 seconds more, because both lists are read and compared. Further questions of the same person within ten minutes take none of it. Somebody else who reads the same lists in that time waits until they are read, and not until they are compared (#2479).

**2027-01-01, amounts whose currency stands in another table, and hours (#2462).** 90 of 100 questions with the right map, 87 before, and 181 of 199 of what each person may and may not see.

- **An amount can name the field of another table that holds its currency**, such as `order.currency` for the lines of an order. So `paid-back-third-quarter-by-branch` changes dollars into euros before it adds up, and no longer shows a sum of both.
- **Rows that only another source takes out are counted apart** ([how](questions-across.md#numbers-that-are-made-of-several-sources)). The turnover by product group leaves out the orders of 60 test customers, and only the CRM knows who they are. The ERP gave its sums for each customer before, which was more than it gives at once, so `turnover-by-product-group` had no answer. Now it gives the sum of all orders and that of these 60.
- **How long something took can be said in minutes and hours**: `average(minutes_between(opened, closed)) / 60` in a formula, and `hours_between(…)` in a question. So `hours-to-close-2026` is right, and no longer counted in whole days.

**2027-01-01, one question over several sources (#2458).** With the right map, and asked without a mistake in its names, 87 of the 100 questions get the right number, and the 20 that nobody can answer are refused. What is not right has these reasons:

- **12 customers stand in the ERP alone.** The region, the branch and the mark of a test account come from the CRM, so they have none: `turnover-fourth-quarter-by-region` shows 4,468.97 euros without a region, and `customers`, `loyal-customers`, `customers-who-ordered-in-2025` and `parcels-december-by-region` are off by a few.
- **The lines of an order and a refund are in the currency of the order**, and the map names a currency only in the same table. So `turnover-by-product-group` has no number, and `paid-back-third-quarter-by-branch` adds up dollars and euros.
- **`hours-to-close-2026` is counted in whole days**, because a formula knows days between two moments and no hours.
- **More than 1,000 lines are counted by nobody** (`customers-served-from-two-sites`), two days beside each other are two numbers and not two lines (`active-customers-france`), the regions have German names in the map (`turnover-against-target-by-region`), and a client whose number is no number looks like one that has one (`clients-nobody-knows`).
- `margin-with-customers-who-claimed` is off by 2 of 100, and nobody knows yet why.

The two people who do not see everything get 177 of 199 right. **What is restricted beside what is not makes a wrong number for them**: turnover of their own region less the targets of all regions. The answer says "Only the rows that you may see", and not that the two do not fit together (#2461). In two answers of the editor the country is that of the CRM and of Salesforce, because the one that counts stands in the ERP, which they may not ask. The table calls that "saw too much"; the ERP was not asked.

**2027-01-01, rights on single rows (#2460).** The CRM and the ERP of the made-up company are connected with the account of which the database decides whose rows it gives. Nobody gets too much any more: `running-contracts` gives the editor and the member the contracts of their regions, 116 of 199 of what each person may and may not see is right (114 before), and 0 saw too much (2 before).

**2027-01-01, the same things in several systems (#2441).** 83 of 100 proposals are right before a person looks; it was 79, and the goal is 80.

- Between systems nothing that is proposed is wrong any more: 2 of 2 things, 4 of 4 rules of their keys, 6 of 6 links. A return is found by its own number and not by the one of the order, and a parcel that names an order is a link to it and no order. An export in which nothing changes any more is no part of a thing.
- Two links are still not proposed, `account-region` and `target-region`: the region is `N` in one system and `NORTH` in the other, and only a person knows which letter means which.
- What is wrong is inside one system: eight tables that somebody made for one day, for themselves or for each month, and two links of them. [How proposals are made](../cloud/company-map-same-things.md).

**2027-01-01, the first day.** Nothing of the map is used for answers yet, so this is where the plan starts from.

- The programs answer what one source can tell, and nothing else: 10 of 10. The other 90 questions need several sources, and Ask has no way to them yet (#2456, #2458). No wrong number, and every one of the 20 was refused.
- The real model has no map and no second source either, but it does not say so: **35 of 100 numbers were wrong without any warning**, 26 with the notes. Most are right in what they count and wrong in what they leave out, as they come from one source of three. Notes help little: fewer wrong ones, no more right ones, and nearly twice the money. Whoever works on #2461 finds the questions above.
- `running-contracts` gives the editor and the member the contracts of every region, which only their own region is for. Rights on single rows come with #2460.
- The programs propose four of five things rightly (79 of 100; the goal is 80). What is wrong is nearly always a table that somebody made for one day: an export, an old copy, a summary for each month. Five links between systems are not proposed at all (#2441), and 8,321 pairs of customers whose number is only written differently stay without an answer until the rule of the key is known to the matcher (#2443). The agent does not propose anything yet (#2446).
