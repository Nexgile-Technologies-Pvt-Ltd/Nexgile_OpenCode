# A night with a real model, measured

A real model writes both made-up products, a program counts how deep and how right they are, and somebody who has never seen the page of
numbers says what is wrong (epic #2220, plan #2219). This is the walk over the whole of it on 31 December 2026, by dev223, on a stack that
was made from nothing an hour before, at commit `e889456d53`, with `specs.full_depth` on and `deepseek-flash`.

```sh
NEXGILE_OSS_BUDGET_USD=20 bun run oss:harness up
bun run specs:depth all        # 12:24 to 14:57 UTC
bun run specs:depth night      # the page of numbers
```

## What came out, beside the day before

| What is counted | 30 December, by hand | 30 December, the last run | 31 December | Target |
| --- | --- | --- | --- | --- |
| Criteria | 27 for a product, 3 on a page | 510 for both products | 2,336 for both, 1,381 of them for the invoice product; 66 on the deep page | |
| Criteria for each requirement | | 2.5 | 10.6 | 8 or more: met |
| Cases with a criterion or an open question | | 41.5 % | 71.9 % | 95 % or more: **not met** |
| The same, or a reason why not | | | 84 % | |
| Planted mistakes found | | 20 of 40 | 35 of 39, one was not judged | 9 of 10: **one short** |
| Criteria for errors | | 15.9 % | 27.6 % | |
| Criteria with a source | | 70.6 % | 57.7 %; with each product as large in both runs 48.5 % and then 60.9 % | |
| Statements that no source supports | | 17 % | 45.5 % | under 2 %: **not met** |
| Guesses that read like facts | | | 18.5 % | |
| Wrong statements | | 1 | 3; three of ten traps were not judged | |
| Pages with the same name | | 18 | 0 | |
| Requests that ended with nothing | 1 | 0 | 6 | 0: **not met** |
| Time and cost for the shop | | 25 min, $0.83 | 67 min, $5.87, and 16 of its 20 designs were still to write | 90 min, $15: met |

**What the misses are made of**

- **Cases.** The normal way is always there. What is missing most is what somebody without the right sees (88 of 208 requirements), which fields
  and buttons there are (88 of 208), and dates and languages (83 of 200). For half of these the page gives a reason. The product has a page of
  its own for rights and one for languages, which hold for all others; the judge reads one page at a time, and the pages do not say it.
- **Mistakes.** Not found were a red number in the sketch (107), a deputy who is away too (111), who tells the supplier about a rejection
  (113) and an example beside a limit that the meeting changed (101). The last one is repaired.
- **Statements without a source.** The brief of the invoice product is two pages long, and its pages have 1,381 criteria. Of 106 sentences 79
  go further than the brief, and beside 53 of them the page says itself that the agent concluded them. Of the 37 sentences without such a
  mark, 17 are criteria with a source beside them
  that go one step further than it, 19 are prose, most of which only says on which page something else stands, and one criterion has neither.
- **Requests.** Three ended at a mistake that is repaired now, two at the limit of money that the walk itself had set, and one because a
  type check on the same machine took its memory.

## The steps of the walk

| Step | What was seen |
| --- | --- |
| Start with the one command of the guide, and read the page without help | It says on top what is worse and with which commits, then every number with its target. The product was written without a hand on it; the shop was not (below) |
| Open three mistakes that were not found | Each names the file, the line and its words where it was planted, the feature on which the sheet expects it, and the pages of this run that are nearest to it: 107 "Finding an invoice", 111 "Approval reminders", 113 "Handling supplier invoices" and "Rejecting an invoice" |
| Make the agent worse, and see it | Two runs of 30 December, an hour apart, differ in it: without the list of cases (the switch off) and with it. Without it the page says: criteria for each requirement 1.4 instead of 2.6, **worse**; criteria for errors 14 % instead of 22 %, planted mistakes 30 % instead of 47.5 %, neither beyond chance. The run of the walk was then counted again without its criteria for errors and limits: criteria for each requirement 10.6 to 7.3, **worse, and below the target that it met**, the release waits, and `compare` names 73 pages, the worst first ("Approving on a phone", 50 criteria to 25). A third try, by dev12, says how far this goes: the deep page alone, on the commit of the walk, with the list taken out of the writing rules only. It came out no worse: 68 criteria for 7 requirements, where the walk had 66 for 9. The agent looks through its page with the list once more after it wrote it, and that was still there |
| The numbers beside those of 30 December | The table above: every one that was counted by hand is better but the requests without a result |

## What was found, and what was done

| Found | Done | Commit |
| --- | --- | --- |
| A run that reached the limit of money that the person had set was reported as trouble with the account at the provider | It says which limit it was, and how to go on | `7ca24f8c7c` |
| The judge spent its money on the cases first, and nothing was left for the planted mistakes | The mistakes and the sentences are judged first | `7ca24f8c7c` |
| The guide named times and costs of the day before: a third of today's | Today's stand there | `7ca24f8c7c` |
| A mistake that nobody noticed led to the answer sheet only | It leads to the place where it was planted and to the pages that should have noticed it | `a33803afaf` |
| What nobody had judged stood among what was not found | It has a list of its own | `a33803afaf` |
| Three requests of the long run ended with nothing | Repaired in the run | `ea9c20c08f` |
| An example chosen beside a limit ("from 4,000 to 6,000 euros: two approvers") was wrong after the limit went from 5,000 to 10,000, and nobody heard of it | It is found, and gets an example that fits the new limit | `bc22a6634c` |
| Choices of a design, questions and "Reason not known" counted as statements that no source supports: 86 of 129 | They are no statements about the sources; and the judge reads the history of the code, which the agent could read too | `11fc57d13c` |
| A meeting decided that all approvals start again after a change. On the page of the product the sentence after the rule, "Only the next person sees the new amount", stayed | What goes on after the rule itself is read with it, however little it shares with it. Tried with the same model on the same pages: it is named | `4cd45a0946` |
| A criterion goes one step further than the source that stands beside it, and reads like a fact: 17 of the 37 sentences without a mark | The check holds each such criterion against all sources once more and marks it as concluded, with what the source leaves open. One page of the invoice product, written anew by the same model: 17 criteria were marked, the judge agrees with 16, and 15 % of its sentences read like facts and not 34 %. The mark was also missing in the text beside every criterion with a number of the form `AC-…`; it stands there now | `cc1ce203b8`, `22dfb0125b` |

## What was helped by hand

So that nobody takes these numbers for more than they are:

- The run was done in parts (`new`, `existing`, `change`, `page`) that were started one after the other, and the shop's part was stopped with
  **Stop the run** in the application, twice by a limit of money ($6 and $10.70), and went on with `--from`. To go on after that, one word of `run.json` was changed by hand.
- The judge had $1.50 at first, which the cases used up. The mistakes and 200 sentences were judged after that, and put into the same night
  by hand. Three traps and one planted mistake have no judgement.
- The history of the code was given to the judge for the sentences; the export of that morning did not hold it yet.
- All of it cost $19.97: $11.29 for writing, $2.31 for the judge, the rest for tries.

## The invoice product again, in the evening

The same brief and the same answers on `a57754d4b0`, with the repairs of the day up to 20:17 UTC, by dev168: 35 features in 15 parts, 129 requirements, 1,494 criteria,
48 minutes, $4.11. The designs were stopped, and neither mistakes nor sentences were judged.

| Cases | The night, both products | The evening, the invoice product |
| --- | --- | --- |
| With a criterion or an open question | 71.9 % | 77.7 % (1,138 of 1,464) |
| The same, or a reason that holds | 84 % | 85.8 %; 87.4 % after three checks that had given up were pressed again |
| The first number, without the cases of which the judge says that they cannot come up | not counted | 95.6 % |

- **What is missing.** Of the 326 cases without an answer 274 count as missing because words of the requirement hint at them, while the judge says that they cannot come up: "Sign
  out" depends on no number. Of 36 of these, drawn by lot and read by hand, the judge is right in 30. In the other 6 a list or a record is shown, and the page does not say which
  columns it has or how its dates are written. 52 cases are open. So about 92 % of what can come up is answered, and with every one of the 52 answered the first number would be 81 %.
- **A check gave up although there was money.** Checks that wait for their turn hold $0.30 each and take about $0.10, and what found no room beside them ended with "the budget is
  used up", at $2.09 of $4.31. It waits for what the others leave now.
- **Three parts began with too little money** for the same reason, stopped in the middle and read everything again. They wait now until others leave them enough for their pages.
- **"Answered by criterion 4", and criterion 4 says nothing of it.** What holds no word of the case is no answer to it any more: the agent writes one or asks.

## The invoice product once more, before midnight

The same brief and the same answers on `f7f83f188f`, and then the two meetings with their changes, by dev170 (parts `new` and `change`, run `20261231-222739-76e9`). This time the
mistakes and the sentences were judged, with the repairs that came after the night above.

| What is counted | The night, both products | Before midnight, the invoice product | Target |
| --- | --- | --- | --- |
| Pages, requirements, criteria | 2,336 criteria | 73, 121, 1,390 | |
| Criteria for each requirement | 10.6 | 11.5 | 8 or more: met |
| Time and cost of writing | | 60 min, $5.05 | 90 min, $15: met |
| A meeting taken into the pages | | 28 of 28 decisions, 224 places, 10 min, $0.62 | |
| Planted mistakes found | 35 of 39 | 15 of 20 | 9 of 10: **not met** |
| Cases with a criterion or an open question | 71.9 % | 77.5 % (852 of 1,100; 199 were not judged) | 95 %: **not met** |
| Criteria for errors | 27.6 % | 20.9 % | |
| Criteria with a source | 57.7 % | 36.3 % | |
| Statements that go further than the sources | 45.5 % | 65 % (130 of 200) | under 2 %: **not met** |
| Of them without saying so | 18.5 % | 16.5 % (33 of 200) | |
| Wrong statements | 3 | 4 | |
| Requests that ended with nothing, pages with the same name | 6, 0 | 0, 0 | 0: met |

The judge took $1.52. Mistakes 101 and 111, which the night had missed, were found. Of the five that were not, two are gaps that no page names, and
three are old values that stood in the pages after the meeting:

| Not found | What it was | Done |
| --- | --- | --- |
| 102, all approvals start again after a change | The pages said so, for two minutes. Then the search for what still tells another rule of the same meeting ("before the nightly run **starts**") took the word "start" for an old one, and the agent wrote "keep the earlier approval" over six decisions | What a meeting wrote is no place of its other rules, unless an old word stood in it before |
| 118, no credit notes in the first version | Ten places went on showing them: a tab, two criteria, a story, the product page. The agent had read all of them and named none | Each sentence that names what was left out needs an answer. Tried with the same model on the same pages: 20 of 20 named, $0.004 |
| 103, to the ledger at once | In one design a diagram still has the file of the night on its arrows. The search read sentences, headings and cells, and no diagram | Each line of a diagram is read like a sentence. Nobody rewrites it unasked: it gets a flag with its new words |
| 107, the red number in the sketch | No page and no question names it | Get started looks at a picture part by part, and the pages set a flag for a part that nothing explains. Tried on another made-up product: its first answer names the number on the tab and two grey dots, and gives them no meaning of its own |
| 113, who tells the supplier of a rejection | The same | The pages ask who tells people outside the product whom an end concerns |

Seen on the way, and repaired: what the meeting decided anew without naming a place stood as a loose line above the first requirement of its page; it is a criterion of the
requirement for the same occasion now, or a requirement of its own. Another name for a requirement had become a criterion that was none.

## What is not known

- **A second run of both products without the list of cases** was not made: it needs $5 that nobody had left. The deep page alone was written without it
  ($0.32, run `20261231-163048-f404`), and one page on each side shows no difference; the step above says what stands in place of the rest.
- **The nightly run itself.** The workflow is not on `main` ([nights.md](../nights.md#the-nightly-workflow)), so what was walked is the command that it starts.
- **A whole night with every design of the shop** costs about $13, and $2.50 more for the judge: more than the $15 of the plan when both count.
