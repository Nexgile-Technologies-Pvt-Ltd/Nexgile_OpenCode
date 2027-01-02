# 0056. Records without a common number are matched by our own small method, in a closed process

- Status: Accepted
- Date: 2027-01-01
- Decision: D56
- Decided by: dev6, in ONE-3, as the plan #2424 of the owner asks for a choice by measuring and leaves it to the developer; the owner can change it until the issue's criteria are signed off
- Decision record: https://github.com/Nexgile-Technologies-Pvt-Ltd/Nexgile_OpenCode/issues/2443

## Context

A support system often knows a customer only by a name and a mail address, and the CRM has neither of them written in the same way. Somebody who asks "how many open cases have our ten largest customers" gets no answer until the program knows which records mean the same customer. Nobody has a list of right pairs to learn from, and the rows may not stay with us.

The method for this is old and good: each field that agrees gets a weight, a rare name a higher one than a common name, and the weights are learned from the two lists themselves, without examples (Fellegi and Sunter 1969, Winkler 1988). The open library Splink (MIT licence) does it, as SQL for DuckDB. Three ways were compared on made-up lists of 4,000 and 4,000 customers of five countries with 3,090 true pairs (`packages/data-across/bench/match`). The lists are made to be hard: father and son in one house, a GmbH and an AG with one name, companies of one group, people who moved, companies with a new name, mistyped and empty fields, one phone number for a whole house.

Middle of three lists, on a machine with 4 cores:

| | Splink 5.0.0, fields as they are | Splink 5.0.0, fields cleaned by us | Our own |
|---|---|---|---|
| Sure pairs that are right (0.9 and more; ours 0.92) | 97.4 % | 97.8 % | 99.8 % |
| True pairs among the sure ones | 78.9 % | 89.9 % | 94.8 % |
| True pairs found, with the ones to look at | 80.7 % | 91.5 % | 97.9 % |
| 4,000 and 4,000 records | 3.8 s, 199 MB | 3.5 s, 191 MB | 1.3 s, 123 MB |
| 200,000 and 200,000 records | not measured | not measured | 43 s, 1.9 GB; 99.3 % of the sure pairs right, 93.5 % found |
| What the image grows by | 276 MB, and Python | the same | nothing |

On a list that others have made and published for this purpose (Febrl, data set 4: 5,000 and 5,000 made-up people of Australia) ours takes 4,628 pairs by itself with a day of birth, none of them wrong, and shows another 230, all of them right.

The sure pairs of Splink stay under 99 % with every border that was tried (98.1 % at 0.99). Nearly all of its wrong ones are neighbours: a son is taken for his father, because the address, the phone and the family name agree, and each of them counts as if it agreed by itself.

## Options

| Option | What it costs | What it gives | Risk |
|---|---|---|---|
| A. Splink in a closed Python process | Python, DuckDB, Arrow and their updates in the image of the platform and of the Runtime in a customer's network | A known library with its own charts | Misses the target of 99 %, and neighbours cannot be told apart without changing the library |
| B. Its method as our own SQL for DuckDB | The same statements as Splink writes, so the same results; DuckDB comes with ACR-2 anyway | No Python | The same neighbours; comparing words of a name, one by one, is hard to say in SQL |
| C. Its method written by us in TypeScript, with two things added | About 1,200 lines that we look after | Runs where the platform and the Runtime run, in the closed process that is there already; no new library | Mistakes of our own, so the measurement is a test that runs with each change |

## Recommendation

C. It reaches the targets, which the others do not, and it adds nothing to the image.

## Decision

C, on 2027-01-01, in `packages/data-across/src/match`. Added to the known method:

1. **Neighbours are a third kind of pair**, beside "the same" and "two strangers": people of one family, companies of one group, two names in one house. What they share they share for one reason, and so it does not count three times.
2. **What strangers share is counted**, in all records of both lists, and is no guess from a sample. A phone number that 400 records have says nothing.
3. **Some pairs are never taken by the program alone**, whatever else agrees: two forms (GmbH and AG), jun. and sen., two days of birth, two tax numbers, two names of which no word agrees, and since 2027-01-01 a name with nothing beside it, because whoever writes a record in one system can give it the name of another company. Somebody looks at them. The last one makes about 1 of 100 records more to look at, and no true pair is lost.

The borders come from the measurement: from 0.92 on more than 99 of 100 pairs are right, between 0.60 and 0.92 about 80 of 100, and under 0.60 every second one.

## Consequences

- No new library and no new licence.
- The measurement is a script that anybody can run (`bun packages/data-across/bench/match/measure.ts`), and a test with three lists that fails under 99 % and 95 %.
- Names are cleaned with the rules of Germany, France, the United Kingdom, Poland and the United States. Others work, with less: the forms of their companies count as words of the name.
- Nothing is learned from what people answer yet. That is ONE-4 (#2444).

## Issues this unblocks

ONE-4 (#2444).

## Until accepted

Nothing waits: the choice is made.

## How to revisit

When a customer's real lists, measured on pairs that somebody of them knows, stay under 99 % for the sure ones, or when a list has more than 200,000 records. A changed decision gets a new ADR that supersedes this one.
