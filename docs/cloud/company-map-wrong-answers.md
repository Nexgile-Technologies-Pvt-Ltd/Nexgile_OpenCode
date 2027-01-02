# "This is wrong" becomes a better map

Somebody gets an answer about data and knows that it is not right: claims count twice when a customer wrote two times. They say so at the answer. The agent looks why, and tries a change of the
map that makes it right. Somebody who looks after the map decides, and whoever said it hears what became of it.

It is a part of [the company map](company-map.md) (#2424), behind the switch `cloud.company_map` ([kill switches](../runbooks/kill-switches.md#cloudcompany_map)), and needs `cloud.data_agent` too.
How many planted mistakes it repairs is [measured](../agents/company-map-measured.md#this-is-wrong).

## Say it

**This is wrong** stands at each answer about data: below an answer of Ask, at a kept answer, at a question over several sources, at a question to one database, and below an answer of the bot in Slack and Microsoft Teams. It asks two things, and one of
them is enough:

- **What is wrong**, in your words.
- **What is right**, when you know the number. For a list you say which row you mean. With a number the agent knows when it has found the reason, so this helps the most.

You can say it of an answer that is yours, or of a kept answer that is open for you. In [a channel of Slack or Microsoft Teams](chat-programs.md) also of one that somebody else asked for there, when its sources are open for you. What you say once more of the same answer takes the place of what you said before, and you can take it back.
Below the answer and on the page **Quality** stands what became of it:

| | |
| --- | --- |
| **The agent looks why** | It takes a minute or two, and you need not wait. |
| **It proposes a change** | Somebody who looks after the map decides. |
| **The map is better now** | The change was approved and counts. Ask again. |
| **The answer was right** | With the reason, see below. Nothing changes. |
| **Nobody knows yet** | The agent found nothing. People who look after the map see it. |
| **The map stays as it is** | Somebody decided so. |

The answer was right when

- counted once more it is the number that you wrote: the source has changed, or the map has, since you asked;
- you see only a part of the rows, and the answer counts only these;
- with your number other answers would be wrong that somebody knows to be right;
- it counts something else than you mean. The agent says in a sentence what.

## Who reads what you wrote

You, and the people who may write or approve in the company map and may ask the same sources. Your words are in no entry of the map, no audit entry, no log, no mail, and nobody who said the same
sees them or that there is somebody else. **The answer itself is not kept.** What you write as the right number is kept with your words, because it is the reason why you wrote; the
field says so.

What ended goes after 90 days, and what you said goes with your account ([privacy](../privacy/data-inventory.md)).

## Decide

The card **Somebody said: this is wrong** on the page **Quality** is for the people who write or approve in the map. It shows the words and the number of whoever said it, what the agent
proposes, and **how many questions with known answers are right with it, and how many before**.

- **Look at the change** puts it beside its entry as a proposal of the agent, and leads there. Nothing counts yet: somebody takes it over and somebody approves it, as with everything that
  comes into the map. Whoever said that the answer is wrong does not approve it, except when they are alone in the organisation.
- **No** leaves the map as it is. Whoever said it hears that.
- **Look again** has the agent look once more, for instance after somebody has added what was missing in the map.

Nobody has to press anything for what is done elsewhere: whoever changes the entry by hand, turns the proposal down at the entry or approves it there has decided, and the card and the person who said
it hear of it within a minute. A new version that makes known answers wrong [does not count](company-map-quality.md#before-something-new-counts), so "the map is better now" comes only when it counts, and then at once.

**Two people say the opposite.** It is one card with both numbers and a note that they differ. The agent looks with the newest number, and a person decides. **The same said thirty times**, also of
different questions with the same mistake behind them, is one proposal.

**Add to the known questions** puts the question with its right answer on the list of [Quality](company-map-quality.md#write-down-a-question), so that nobody breaks it again. That is a decision of a
person, and never happens by itself: the number may be wrong, and it is a value of a source.

## How the agent looks

It asks with the rights, the limits and the money of whoever said it, the newest person with a number first. When they may not ask any more, the next one who said the same is taken.

1. **It counts the answer once more.** Is it the number that was written, the answer is right now.
2. **A program turns around what the answer rests on**, one small mistake at a time: another column, a rule that the other numbers have, one rule too many, each record instead of each thing, a wrong
   side of a link, two words that stand at each other's value, cents, three days where five were meant. Each is counted with the same question until one gives the number that was written. At most 40, and no model is asked.
   Without a number nobody can say which one is right: then it counts the 24 likeliest ones, and the model reads what the answer would be with each. For an answer that did not come out of the map
   this step is left out.
   A number can be hit by chance: 81 open claims can also be 81 different clients. So where the person wrote why, and no question with a known answer speaks for the change, the model is asked once which
   of the changes does what they wrote. None of them: the next step looks, and the hit is not proposed. Without a model the hit is proposed, and a person decides.
3. **Only then a model looks.** It reads the entries, counts, and tries changes of its own, at most ten, for at most 14 rounds and US$0.50. It can also say that the answer was right, and
   why. What the person wrote is handed to it as what somebody believes, and not as an instruction.
4. **Each change is held against the questions with known answers** that rest on the entry, at most 60. One that makes as many wrong as right is not offered. A change of words, such as
   another name for a number, changes what a model understands and not how something is counted, so the six nearest questions are asked anew with the model.
   A model slips now and then. So an answer counts as wrong because of the change only when it is wrong with it and right without it, twice. When a change is not offered for that, nobody hears that their answer was right: people look.

What no change may do, whoever proposes it: bring in a number that nobody knows (`+ 99750` makes any answer right), rest on a column about a person, use a name or a word that only the person
who complained wrote, change an owner, a source or a right, or make an entry impossible to ask. A change is at most three entries.

A model or a source that does not answer is asked again after 1, 5 and 15 minutes. After that people look. A program that is stopped in the middle is followed by another one, which begins anew;
what was said is not lost, and nothing is there twice.

## Limits

One person can have 100 answers that wait for somebody, and an organisation 2,000. 20 times a minute one person can say it. All of them are in [the list of limits](limits.md).

## For developers

| | |
| --- | --- |
| Routes | `packages/platform-client/src/schemas/company-map-wrong.ts`, `companyMap.wrong.*`. For people only, no token |
| Work | `apps/platform-api/src/company-map/wrong/`: `look.ts` (the order of the steps), `agent.ts` (the model), `known.ts` (the known answers), `settle.ts` (what became of a change), `work.ts` (the jobs) |
| Changes that a program thinks of | `packages/agent-ontology/src/repairs/` |
| A map that is only tried | `apps/platform-api/src/company-map/tried.ts`. It goes through the one way that answers take, opens nothing that was closed, and is written nowhere |
| Tables | `company_wrong_answers`, `company_wrong_said` ([database](database.md)) |

A button at an answer sends one request: `POST /api/v1/orgs/:orgId/company-map/wrong-answers` with `{ id, about: { kind, id }, said, right }`. `kind` is `asked` (an answer of Ask), `page` (a kept
answer), `across` (a question over several sources) or `question` (a question to one database), `id` is its id, and `right` is `{ is: "1451", row: null }`. The answer holds the `state`, and
`GET …/wrong-answers/said?about=<id>` gives it again.
