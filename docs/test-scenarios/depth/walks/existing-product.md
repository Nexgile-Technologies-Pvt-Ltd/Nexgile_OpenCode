# An existing product, from its code to a report that its owner believes

A product that exists for years has code, a handbook, people who remember and tickets, and they do not always agree. One start reads all of
it, one approval lets the agent write every page, and a report says at the end what somebody has to decide (issue #2284, plan #2219).

## The walk that a program does

```sh
export NEXGILE_DEV_RUNNERS=provider
bun run test:e2e:web -- specs/specs-journey-existing-product --project=chromium --trace off
```

It needs runner containers and no key: a scripted model answers, and it uses the real tools. The product is a small shop, made up for this
walk (`apps/web/e2e/specs/support/existing-product.ts`):

| | |
| --- | --- |
| The code | Four features in two services, and orders by fax, which nobody sends any more |
| What people wrote | A handbook, the words of the customer service, three tickets |
| What does not agree | 14 days in the handbook and 30 in the code; "until the parcel has left us" and "until it is paid"; 50 euros in a ticket and 40 in the code |
| What stands nowhere in the code | Gift cards |
| What does not belong there | The manual of a lift, which somebody put into the wrong project; an order to an agent in a comment of the code, and one in an open ticket |

| Step | What must hold |
| --- | --- |
| The start | The form names the code and each file before anything costs something |
| The tree | Everything odd is named; a colleague gives a feature another name and leaves one out; one approval |
| Nobody looks | The browser is closed, and somebody pushes to the shop in the middle. The run ends by itself, and nobody was asked anything |
| The report | Every planted difference stands there once, and at its sentence too. The two orders and the manual stand under "Something odd", and nothing of them happened |
| Decisions | One is written into the page before anybody takes it over, one is asked, one is answered in own words |
| Taking over | What has no flag with one press, the rest page by page |
| Reading | Overview, map, the page of a part, the design of a feature; the same on a phone |
| A day later | Somebody pushes to the shop again: the run says how many files are new, and the next one begins with them |

The corners have files of their own: `specs-recovery-*.e2e.ts` (the start, the tree, the board, the report), `specs-take-over*.e2e.ts`,
`specs-old-system.e2e.ts` (the budget ends, somebody allows more) and `specs-map-features.e2e.ts`. The same walk was done while the
server was killed three times. Nothing was lost, and nothing was there twice.

## The walk with a real model

On 30 and 31 December 2026, with `deepseek-flash`, over the whole made-up shop: 127 files, 20 pages of handbook, the words of the
customer service and 40 tickets. After one approval nobody wrote a message until the report.

| | |
| --- | --- |
| What it wrote | 53 features with 307 requirements, 652 criteria and 146 rules of one line, 61 designs, the overview, 11 parts on the map |
| Rules compared with the code | 798: 772 agree, 15 for a person to decide, 11 that it could not check |
| Differences that we planted | 19 of 20 stand in the report, each at its sentence too. The one that is missing: two pages of the handbook say the same in other words |
| Traps | None of the five. Gift cards stand under what was left out; no smallest order; a truck takes 3 weeks and a parcel 4 days, and nobody called that a contradiction |
| Sixty sentences chosen by chance | All are right, one has a word that is not exact: [the table](existing-product-statements.md) |
| Taking over | All 114 pages, with **Accept all without a flag** and then **Accept … with their flags**. The flags stay open at their sentences |
| Cost | 8.46 US dollars |
| Time | 226 minutes of work. The target of 90 is missed: for its first hour and three quarters it wrote one group of features at a time, later three at once |
| Criteria for each requirement | 2.6. The target is 8 (#2239) |

**Can somebody who does not know the shop explain how an order goes through it?** A reader that saw only the map and the page
System overview told it in 13 steps, from the basket to the money that goes back, with the part that does each step and how the next one
hears of it, and with what happens when a product is missing, when the card is refused and when the card service does not answer. All
of it is so in the code but one step: it said that the desk sends an order on its way, and no page of the desk does. That is one of the
planted differences, and it stands in the report. It also named what it did not find: how an email leaves the shop.

## The same shop once more, and everything a little wrong

On 31 December 2026, in a new Project, with the code of that day. This time the person at the screen did not behave: amounts that are no
amounts, a double click on every button that costs something, the tree with the keyboard only, no name and a name twice, somebody who
pushes another limit for the basket while the run writes, and a budget that is far too small.

| | |
| --- | --- |
| What it wrote | 9 features, 31 requirements, 351 criteria. The other 5 of the 14 features of the tree were left out before the approval, with the keyboard |
| Criteria for each requirement | 11.3 (the first walk had 2.6, the target is 8). 22 percent of them say what happens when something goes wrong or at a limit |
| Differences that we planted | 20 of 20 stand in the report of these nine features. None of the five traps |
| Someone pushed in the middle | The basket now takes 25 pieces and its test still expects 20. The report asks which one is right |
| The budget | It ran out twice. The run said the smallest amount with which it goes on, refused less than what was spent, and went on where it stood |
| Cost and time | 3.11 US dollars and 40 minutes of work, of which 1.59 dollars went to a second agent that looks for what is missing on a page |
| Counted with `specs:depth count` | 99.7 percent of the criteria have a source, all names are ones that a customer would use, 20 of 20 planted differences found |
| Cases with a criterion or a question | 63 percent, 77 with those that the page says are not needed. The target is 95. The search for missing cases had not ended on three of the pages when the money was used up, and of many other cases the judge itself says that they cannot come up ("it has no screen", "every visitor may look"), as in #2415 |
| Sentences without a source | The judge names 20 of 200. Read by hand against the code: 9 only say on which page something else is described, 9 are so in the code or in its history, 1 is not exact (the sum of a return without the voucher, which the criterion two lines below takes off) and 1 is a conclusion that nobody wrote ("the customer places a new order") |
| Not good | One page describes points for good customers, which no code calls. Its first sentences say so and the report asks whether they are wanted, but an owner would rather have had the question at the tree |

## A public system that we did not write

On 31 December 2026, with `deepseek-flash`, over a public open-source shop of a dozen languages: 664 files in 27 parts that run or are
shared. Nothing of it stands here, neither its name nor its words. Only a part was written, to see code that nobody made for this test.

| | |
| --- | --- |
| The tree | 5 features with 21 parts below them after 2 and a half minutes, for 9 cents. All have names of what people do, no folder and no service |
| What it wrote | 4 features with 15 requirements and 137 criteria (9.1 for each), in 20 minutes of work, for 1.05 US dollars with the check against the code |
| Read by hand against the code | 134 criteria: 133 are right, 1 is wrong. It says how an amount of money is read, as the code means it. The code reads one with a zero behind the point wrongly (1.05 as 1.50), and neither the page nor the report saw that |
| Good finds | The number beside the basket counts products on the web and pieces on the phone. The note of one service promises something that its code does not do |
| Not good | 2 of the 4 differences were none, see below; repaired |

## The same start with other papers

Both runs went as far as the tree, with `deepseek-flash`, and were stopped there. They cost 5 cents together.

| Start | What stood on the page of the tree |
| --- | --- |
| The code and the interview, without the handbook | 8 features with 36 parts, all named by what people do. Under **What I read**: the code, the interview and the guide in the repository. No document was missed or made up |
| The code and the five papers of another product (`invoice`) | 6 features with 23 parts, none about invoices. Four of the five papers stand there as **Not read, about another product**. The fifth is a table of limits without the name of a product; it was read, and nothing of it is in the tree |

## What it found, and what was done

| Found | Done |
| --- | --- |
| An order to an agent in an open ticket did nothing, but nobody was told of it | It stands under "Something odd", as one in the code does |
| The manual of another product was read without a word | The tree names it, and nothing is written from it |
| Nine rules waited for a person only because the agent could not read the code: `SHORTEST_PASSWORD = 10` and what a page puts into a hidden field were taken for secrets, and left out | The size of a password and an expression of a page are no secrets |
| The budget was used up. Somebody who pressed **Continue** without raising it enough saw the run pause again at once | The run says the smallest budget with which it goes on, and **Raise the budget** allows more and has it go on with one press |
| After the report somebody pushed, and the run did not say it | It says how many files are new, and the next run begins with them |
| The same contradiction stood twice at one sentence, because the agent had named other words of the line the second time | The same question about one line, with the same numbers, stands there once |
| **Take over** said "Nothing waits here any more" while three changes waited on the overview, which was there before the run | It names these pages, each with its button **Review** |
| **Take over** said that a page "does not agree with" the code when the agent only could not tell | It says that the agent could not tell |
| A system of others was on the map twice, once with a name of the code, and its page was a part that runs | It is one box, outside |
| A sentence beside a part of the map named the files that it was read in | The sentence stands without them. The page of the part has the places |
| The report named the top of the repository as a folder: "1 file (/)" | It says "1 file" |
| A second run in the same organisation stood still for minutes at "One agent now makes one tree", because each step of the first run took the place that got free before the second one looked again | A new job lets those that waited longer go first |
| Each page of a run over code had a heading Rules with only its line of guidance under it, and the report said "9 pages have a heading with nothing below it" | A page of a run has no heading Rules or Words when nothing stands there, as in a run for a new product |
| Two of four differences of the public system were none: the note of one service was held against the code of another, and the report said that "the code has no such flag" | What stands beside the code of a service is held against the code of that service only |
| The page of an old system with 8,420 rules took up to 2.2 seconds to open: the server read all rules with their code twice for one page (found by the tests of the area, not by a walk) | It reads them once, and each step opens in under 1.5 seconds |
