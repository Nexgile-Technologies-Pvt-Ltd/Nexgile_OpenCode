# How right the company map is

A map is only worth something when the answers that rest on it are right. On the page **Quality** people write down questions whose right answer they know. They are asked again when
somebody wants it, and the page says how many came out right, how many questions that nobody can answer were refused, and how many wrong numbers look right.

It is a part of [the company map](company-map.md) (#2424), behind the switch `cloud.company_map`
([kill switches](../runbooks/kill-switches.md#cloudcompany_map)), and it asks the databases of the organisation, so it needs `cloud.data_agent` too. How well the product itself does
with a made-up company is measured by our own program, with the same rules: [measured](../agents/company-map-measured.md).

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

**Measure now** asks every question that the person sees, in the same way as [Ask](company-map-ask.md), with their rights and out of their money. It goes on when the page is closed. What was found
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

## Who may do what

| | |
| --- | --- |
| See the page | whoever may see the map, with the questions whose sources they may ask |
| Write down, change and take away questions; measure; stop | Edit the company map (`company_map.write`). To measure it needs `data.ask` too. |
| Count a wrong number again under **Why?** | `data.ask` |

Every question that is added, changed or taken away, and each start of a measurement, stands in the [audit log](audit-log.md): who, when, which sources, which kind of answer, and never the
question, the known answer or a number.

## What is kept, and for how long

- The questions with their known answers, until somebody takes them away. They are in the export of the organisation, in `map-quality.json`.
- What came out of each question, as a verdict with its reason and how it was counted, for 400 days. The newest one of each question stays as long as the question.
- Who started a measurement. When that person leaves, their name goes and the result stays.

## Through the API

All routes are below `/api/v1/orgs/{orgId}/company-map/quality`. They are for people who are signed in, and for no token, because a known answer is a value of a source.

| Route | What it does |
| --- | --- |
| `GET /` | the counts, what can be measured now, the last measurement and the one that goes on |
| `GET /questions?query&only&limit&cursor` | the questions, with `only` = `right`, `wrong`, `open`, `failed` or `not_measured` |
| `POST /questions` | writes one down. Whoever sends it makes its `id`, so the same one sent twice is there once |
| `PATCH /questions/{questionId}` | changes it. `seen` is the `revision` that the person looked at; 409 `changed` when it is another one by now |
| `DELETE /questions/{questionId}` | takes it away, with what came out of it |
| `POST /questions/{questionId}/now` | counts again what came out last |
| `POST /measures`, `POST /measures/{measureId}/stop` | measures, stops |

409 of `POST /measures` says why nothing can be measured: `question` (there is none), `model` (there is none, and nothing was counted before), `off` (databases are switched off).

## When something is wrong

| What people see | What it is |
| --- | --- |
| A right answer is called wrong | Open **Why?**. Mostly the known answer has more digits than the source, belongs to another day, or is one of two right ones: put the other one under "Also right". |
| Many questions are "not asked" | The model or a source did not answer, or a limit was reached: the reason stands under **Why?**. |
| A measurement does not go on | The jobs `company_map.measure` and `company_map.measure_due` do the work. Every minute the second one hands on what waits. After six tries without one result it ends with "did not answer several times". |

## For developers

The code is in `apps/platform-api/src/company-map/quality` and `apps/web/src/company-map/quality`. `judge.ts` says what is right, for this page and for `bun run map:measure`. Nothing there writes the
number of a source down or into a log. The routes are in `packages/platform-client/src/schemas/company-map-quality.ts`.
