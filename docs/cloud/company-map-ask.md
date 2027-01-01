# Ask: one line for everybody

Somebody who wants a number types a question and gets an answer with what it rests on, without a workspace and without knowing where the number stands. This is the part
**Ask** of the company map (#2424). It is behind the switch `cloud.company_map`
([kill switches](../runbooks/kill-switches.md#cloudcompany_map)), and it asks the databases of the organisation, so it needs `cloud.data_agent` too.

## What a person gets

- **An answer**: the number with its unit and its time, the change from the period before where there are several, which source it comes from and when it was asked, the
  tables behind it, and whether it was counted in two ways. It is the same card as in a chat ([questions about data](data-questions.md)), with the same buttons: keep it as a
  page, see the statement, say that it is wrong.
- **A question back**, with two to four answers to choose from, when theirs can mean things that give different numbers and nobody has written down which one counts.
- **Why there is no answer**, and what comes closest and can be answered: nobody has said what a word means, the sources have nothing about it, it asks what will be, it may
  not be seen, it asks for a list or for a reason, it wants something changed, or it is no question about the company.
- **The next question goes on from the last one**: "and in Berlin?", "by month".
- **What they asked before**, for 90 days. It is theirs alone: nobody else sees it, also not whoever looks after the databases. They can delete what they asked, one by one or all at once.

## Who may ask what

| | |
| --- | --- |
| The right | `data.ask`: Owner, Admin and Editor, and an own role that has it. A Viewer is told that they may read and not ask. |
| The source | Only databases that are open for this person. Another one is nowhere: not in what the model is told, in an example, in a name or in a message. |
| Columns, limits, record, audit log | Those of the database, as in a chat: there is one way to ask, `data-connections/ask.ts`. Every statement stands in the record of the database with the person's name and its title, so whoever looks after the databases sees what a source was asked. |
| In the middle of an answer | Before each step it is looked whether the person is still signed in and may still ask. A number is given only to whoever may have it at that moment. |
| Money | The budgets of a person, a group and the organisation ([budgets](budgets.md)). Each question to the model is held and counted by itself, in the use of AI under `company_map`. |
| Rules for messages | They hold for the question, for what stands in a source, and for rows ([rules for messages](message-rules.md)). The model sees a sign where a value was hidden; the source gets the value. |

## How a question is answered

1. The question is looked at by the rules for messages. Nothing is kept or asked before.
2. **Was it counted before?** The same words of the same person, or a page that people keep under these words, are counted again the same way, without a model, as long as
   nobody changed a note of that database since. So the same question does not get two numbers, and the second time takes as long as the database does. A statement that has the
   days of then ("last week" as two dates) is not used on another day.
3. Otherwise a model works it out (`company-map/ask/answer.ts`). It gets the sources that the person may ask, with their notes, tables and columns, and tools that only read: find
   tables, read columns, look at some rows. It ends with one of three tools: **count**, **cannot answer** or **ask back**. What it writes beside them is read by nobody.
4. **Count** takes two statements. Both go to the database at the same moment. When they do not give the same, there is no number: the model is told and tries again, and at the
   end the person reads that two ways of counting did not agree.
5. The card is made from the rows. What the model says beside the number (the unit, the time, how the second way counts) is shown only when it has no number, name or address that
   the question, the statement or the source did not bring, and no claim such as "approved" (`company-map/ask/words.ts`). The same holds for the words of a page that somebody else
   keeps. A statement that holds its own answer, such as `select 318 from orders` or `count(*) * 0 + 318`, is refused. What was tried against all this stands in the
   [list of tries](../security/company-map-tries.md#questions-without-a-workspace).

It takes at most seven questions to the model and two and a half minutes. All limits are in [limits](limits.md).

## Twice, and when something goes away

Whoever asks makes the id of the question. The same request sent twice, also to two copies of the service, is answered once: the second one waits and then counts with the
statements of the first. When a copy is stopped in the middle, the page asks the next one with the same id. After 20 seconds without a sign of life that one takes over, and goes on
with the statements if they were there already. Nothing stands in the list twice.

When the page is closed, the answer stops. The question stays in the list and is answered when it is opened again.

## What is kept

`company_map_asked` holds the words of a question, which question it went on from, how it ended, and how it was counted (two statements, and which column says what). It holds no
number, no row and nothing that the model said about them: an answer that is opened again is counted again, with the rights of that moment. Rows go after 90 days
(`data.due`), with the person, with the source, and when the person wants it. A person's own export has them in `map-questions.json`. The organisation's export says who asked when
and how it ended, without the words.

## For a program of the platform

`askTheMap(deps, env, asking)` is the whole service: it takes a person, a question and an id, and gives the same lines as the route. A chat program uses it in the name of the person
who wrote. The routes are in `packages/platform-client/src/schemas/company-map-ask.ts`:

| | |
| --- | --- |
| `GET /api/v1/orgs/:orgId/company-map/ask` | whether this person can ask here, why not, their sources and examples that fit them |
| `POST /api/v1/orgs/:orgId/company-map/ask` | asks. The answer comes as lines of JSON: steps, then one `answer` or one `error` |
| `GET …/ask/questions` | their own questions, the newest first, with a search |
| `DELETE …/ask/questions`, `DELETE …/ask/questions/:questionId` | deletes what the person asked: all of it, or one |

They take a browser session and no token.

## When something is wrong

| What people see | What it is |
| --- | --- |
| "Two ways of counting did not agree" again and again for one question | Write a note at the table that says how it is counted ([notes](data-questions.md#notes-on-tables-and-words)), or keep the right answer as a page under these words: then it is counted that way. |
| A wrong number | **This is wrong** on the card writes the right meaning down. The next question is counted anew. |
| No answer, with the words of a limit | The day or the size of that database is used up: Settings, Databases. |
| The budget is used up | Settings, Usage and plan. |
| `company_map.ask_failed` in the log | `code` says what: `credentials`, `limited`, `provider`, `timeout` are the model; `failed` comes with the error. |
