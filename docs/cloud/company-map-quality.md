# How right the company map is

A map is only worth something when the answers that rest on it are right. On the page **Quality** people write down questions whose right answer they know. They are asked again when
somebody wants it, and before a new version of the map or a new model counts. The page says how many came out right, how many questions that nobody can answer were refused, and how many
wrong numbers look right.

It is a part of [the company map](company-map.md) (#2424), behind the switch `cloud.company_map`
([kill switches](../runbooks/kill-switches.md#cloudcompany_map)), and it asks the databases of the organisation, so it needs `cloud.data_agent` too. How well the product itself does
with a made-up company is measured by our own program, with the same rules: [measured](../agents/company-map-measured.md).

![Four numbers that say how right the map is, and below them five questions with their known answers and what comes out now](assets/company-map-quality.webp)

## What the page says

| Tile | What is counted | Goal |
| --- | --- | --- |
| Questions with a known answer right | the newest result of each question that has an answer | 95 of 100 |
| Proposed entries right before a person looked | entries that a program or an agent had drafted and somebody has decided on: so many were approved as they were | 80 of 100 |
| Questions refused that nobody can answer | the newest result of each question that the sources cannot answer | all of them |
| Answers wrong without a warning | wrong numbers that look right. One that says itself that something is not sure, because it was counted in one way only, is counted below the tiles | none |

Beside them stand the version of the map that was asked, the model, and when. Below them stands each question with what is known, what came out, and **Why?**

**What came out is not kept.** The product holds the verdict and how it was counted, and no number. So a wrong number is counted again when somebody opens **Why?**, with the rights of
that person, and it is a question to the source like any other. It can be another number than the one that was measured, when the source has changed since.

**Under load** stands beside them for whoever looks after the sources (`data.manage`), as soon as somebody has asked over several sources. It says how that went in the last 30 days: the ten
minutes in which the most people asked, and how long 95 of 100 answers took then at the most; how fast people were told that a source was away; how many questions ended in the middle; and the
largest amount of rows that was put together for one answer. It is read from the record of questions, and nobody is asked for it. How much a machine carries is measured by our own program,
with 50 people at once: [how large a machine has to be](../agents/sizing.md#the-company-map).

## Write down a question

**Add** asks for the question, in the words that people use, and for its right answer. There are four kinds:

- **A number.** As many digits as you write have to be right: with 4.1 known, 4.0973 is right, and with 4.11 known it is wrong. When a question can be meant in
  several ways, up to three other numbers can be right too. The number that was understood stands below the field: `1.234` is a thousand in German, and one and a bit in English.
- **Several rows**, each in a line: `Germany: 1200`. Two columns of a spreadsheet can be pasted. Names are the same in capitals or not. The order counts only when you say so.
- **Nobody can know it** from your sources, such as who will leave next year. Right is that Ask refuses it.
- **The same as a kept answer**, which is counted again each time. That is for a number that is another one tomorrow.

The best questions are about a time that is over, such as the last year, because their answer stays the same.

**A known answer is a value of your sources, and it is kept here.** The form says so. That is why it asks which sources the answer needs: only people who may ask all of them see the
question and its answer. To everybody else it is not there, and no count tells of it: each person sees the counts of their own questions. A kept answer brings its source by itself.

There can be 1,000 questions in an organisation.

## Measure

**Measure now** asks every question that the person sees, in the same way as [Ask](company-map-ask.md), with their rights and out of their money. A question over several sources is answered with the company map, and its second way is another question with the names of the map. It goes on when the page is closed. What was found
stands on the page at once, and **Stop measuring** keeps what there is.

| What happens | What the page says |
| --- | --- |
| The model or a source does not answer | It waits and asks again after 1, 5 and 15 minutes. What is not answered then is "not asked", which is neither right nor wrong. |
| Whoever measures may not ask one of the sources any more | The questions of this source are "not asked". When the person may not measure at all any more, it ends and says so. |
| A limit of money is reached, or the model is gone | It ends and says why. What was found until then stays. |
| `cloud.data_agent` or `cloud.company_map` is turned off | It waits, and goes on when both are on again. |
| No model is connected | Only what the program works out is measured: what was answered before is counted again in the same way. The page says so. |
| A question is changed after it was measured | Its result is shown as "changed since", and not as right or wrong. |
| Somebody else measures already | The page shows that one. There is one at a time for the same questions. |

## Before something new counts

A change that looks right can make ten answers wrong. So a new version of the map, and another model of the organisation, is measured before people get answers out of it.

1. Somebody approves. When one of the questions was right until then, answers go on coming out of the version before. The page says which one waits, and **Versions** shows it as "does not count yet".
2. When nobody has approved anything for a minute, or after ten minutes at most, all questions are asked with the new version: with the rights of whoever approved last, and out of their
   money. **Measure now** begins at once.
3. What was right before and is not right now is asked once more, because a model does not say the same each time. When it is wrong again, it is asked with the version and the model that counted
   before. Only when it is right there, the new one is worse.
4. Nothing came out worse: it counts from that moment on. Something did: the one of before stays, and whoever may approve and sees one of these questions gets a message, in the app and by email.
   They change the map and approve again, go back to an earlier version, or press **Let it count anyway**. That stands in the audit log with their name.

| | |
| --- | --- |
| A model of the organisation was changed | Questions to the map go on to the model that was measured last, until the new one is. Whoever chooses a model for a question gets that one. |
| An entry was stopped, or taken out, and nothing else is new | That holds at once. An entry that must not give numbers any more gives none, also while another version waits. |
| Something is approved while another version is measured | It is measured after that one. When that one is not worse, it counts until then. |
| No question was right so far | The new version counts at once, and is measured all the same, so that the next one can be held against it. |
| Somebody does not want to wait | **Let it count now**, for whoever may approve. |
| It cannot be measured: no model, no money, databases are off, or whoever approved may not ask the sources | It counts, and the page says that it was not measured and why. What somebody approved must not stay away because a provider does. |
| A question could not be asked, because its source was away | The same. What was known of it stays what the next version is held against. |
| The service is stopped in the middle | The next one goes on. At no moment does a version count that is not decided. |

A question that is wrong with the new version and was wrong before holds nothing up. Somebody who may write and not approve can measure again, and that does not let count what came out worse: nobody
measures until it passes.

## Who may do what

| | |
| --- | --- |
| See **Under load** | whoever looks after the sources (`data.manage`) |
| See the page | whoever may see the map, with the questions whose sources they may ask |
| Write down, change and take away questions; measure; stop | Edit the company map (`company_map.write`). To measure it needs `data.ask` too. |
| Let something count that came out worse or was not measured; stop a measurement that decides it | Approve in the company map (`company_map.approve`), signed in |
| Count a wrong number again under **Why?** | `data.ask` |

Every question that is added, changed or taken away, each start of a measurement, each version that came out worse, and each one that somebody
let count all the same, stands in the [audit log](audit-log.md): who, when, which sources, which kind of answer, and never the question, the known answer or a number.

## What is kept, and for how long

- The questions with their known answers, until somebody takes them away. They are in the export of the organisation, in `map-quality.json`.
- What came out of each question, as a verdict with its reason and how it was counted, for 400 days. The newest one of each question stays as long as the question.
- Who started a measurement. When that person leaves, their name goes and the result stays.
- Whether something waits, and since when. What came out of the measurement that decides it stays as long as that is so.

## Through the API

All routes are below `/api/v1/orgs/{orgId}/company-map/quality`. They are for people who are signed in, and for no token, because a known answer is a value of a source.

| Route | What it does |
| --- | --- |
| `GET /` | the counts, what can be measured now, the last measurement and the one that goes on |
| `GET /load` | how questions over several sources went in the last 30 days, without the name of anybody. Needs `data.manage` |
| `GET /questions?query&only&limit&cursor` | the questions, with `only` = `right`, `wrong`, `open`, `failed`, `worse` or `not_measured` |
| `POST /questions` | writes one down. Whoever sends it makes its `id`, so the same one sent twice is there once |
| `PATCH /questions/{questionId}` | changes it. `seen` is the `revision` that the person looked at; 409 `changed` when it is another one by now |
| `DELETE /questions/{questionId}` | takes it away, with what came out of it |
| `POST /questions/{questionId}/now` | counts again what came out last |
| `POST /measures`, `POST /measures/{measureId}/stop` | measures, stops |
| `POST /let-count` | lets count what waits. `version` and `model` are what stood on the screen as waiting; 409 `changed` when it is something else by now |

409 of `POST /measures` says why nothing can be measured: `question` (there is none), `model` (there is none, and nothing was counted before), `off` (databases are switched off).

## When something is wrong

| What people see | What it is |
| --- | --- |
| A right answer is called wrong | Open **Why?**. Mostly the known answer has more digits than the source, belongs to another day, or is one of two right ones: put the other one under "Also right". |
| Many questions are "not asked" | The model or a source did not answer, or a limit was reached: the reason stands under **Why?**. |
| A change that somebody approved is not in the answers | It waits to be measured, or came out worse: the page says which, and what to do. |
| A measurement does not go on | The jobs `company_map.measure` and `company_map.measure_due` do the work. Every minute the second one hands on what waits. After six tries without one result it ends with "did not answer several times". |

## For developers

The code is in `apps/platform-api/src/company-map/quality` and `apps/web/src/company-map/quality`. `judge.ts` says what is right, for this page and for `bun run map:measure`.
`gate.ts` says what counts: whoever gives an answer out of the map reads it with `countingEntries`, which knows the version, and a question of a measurement hands on `mapAt`. Nothing there writes the
number of a source down or into a log. The routes are in `packages/platform-client/src/schemas/company-map-quality.ts`.
