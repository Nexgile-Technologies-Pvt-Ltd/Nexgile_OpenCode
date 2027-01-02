# Versions of the company map

Each approval makes a new version of [the company map](company-map.md). Any version can be read and compared with any other one, in the words of the entries. Before somebody approves or stops something they see who uses it. And when a change was a mistake, the map goes back to what counted before.

The switch is the one of the map, `cloud.company_map`.

![Two versions beside each other: in words what is different in Turnover, and what it was and is for December and for the year](assets/company-map-versions.webp)

## Where to find it

- **The tab Versions of the map** has the list on one side, the last version first, with what changed, who did it and when. On the other side stands what is different between the version that is open and the one before it, or any other one under "Compared with". Below it is who uses what changed.
- **The page of an entry** says in how many places it is used and which, leads to its versions alone ("All its versions"), and shows what a change of a number does before somebody approves it.
- **What counted on** a day: with more versions than the first part of the list shows, a field above it takes a day and opens the version that counted at its end, by the clock of the reader. An older version says since when it counted.
- A link to a version or to a pair of them opens the same two for everybody who may see them. On a phone the list and the two versions are one page each.
- **Below the two versions**, on a phone below the list, stands each project of Studio that has a copy of the map: of which version, what is newer for it, and the buttons to take it ([a project and the company map](../agents/from-company-map.md)).

The page reads itself again when another version counts.

## What a version is

A version is made when something begins to count, counts no more, or counts with other words: by an approval, by stopping or taking out an entry, by the daily look at the sources, and by going back. It has the person, the time, and the sentence that they wrote. Nothing in it is ever changed.

It is named by its moment, which is the same for everybody. Its number is shown only to people who may ask every source: for everybody else there would be gaps, and a gap says that something changed which they may not see.

For the same reason the list leaves out a version in which nothing changed for the reader, and what somebody wrote is not shown where it can be about more than the reader sees.

## What is different between two

For each entry: whether it is new, changed, outdated or gone, and each field before and after. Those that alter numbers come first.

**A change alters numbers** unless it is only in words that people read: the name, the description, who is responsible, where the entry was found, the other words for a number, and its known answer. Everything else counts as one, also where it is not sure. So a change of words is never announced to people who use the entry.

## What does this change?

Before somebody approves a number they see what it was and what it will be: for the last whole month and the last whole year, by the clock that the object names (`questions.time_zone`). A number without a day has one value, over everything. Two versions of the map are compared in the same way.

Both values are counted now, in the source, and with the rights of the person who looks. Each question stands in the record of questions as theirs, under "Before and after: Turnover", and counts for their limits. Nothing of a value is kept. Where the source shows somebody only some of the rows (docs/cloud/data-rows.md), the values are theirs and not those of the company, and the page says so.

When the text that waits has a known answer, its value for the days of that answer is counted too, and the page says whether the two are the same. A change that makes a known answer wrong can still be approved: perhaps the answer was wrong. A known answer for some of the rows only (`known.where`) is left to the check of the map, and for somebody who sees only some of the rows there is nothing to compare.

A side without a value says why:

| Reason | What it means |
| --- | --- |
| `not_there` | This text did not count then |
| `not_complete` | Something is missing in the text or in its object, or the source shows no such table or column |
| `closed` | The person may not ask for something in it, such as a hidden column |
| `away` | The source did not answer. It is not asked for the other values then |
| `too_long` | The time of a question is over, its answer is too large, or 40 seconds for all values together are over |
| `limit` | A limit leaves no room for it, such as what one person may read at this source in a day. The sentence beside it says which one. |
| `no_day` | The text does not say on which day a row counts, or the days of its sources begin by different clocks, and the other side has a month |
| `other` | The message says it, such as: questions to databases are switched off |

A number over the rows of one object for which no row counts, or a number in which something is divided by zero, has no value and no reason.

A number over a thing is asked as one question of all its sources, as in a chat ([One question over several sources](questions-over-several-sources.md)), and has the same value there. It is all or nothing: when one source does not answer, there is no value, and the reason names the source. Each side goes by its own map:

- **A version** is the map as it counted then: the number, the numbers inside of it, its things with their key rules, the links and the tables.
- **A text that waits** is the map of today with this text. What the text names is taken as it counts, and where nothing of it counts yet, as somebody has written it. So the numbers of a new map have a value before anybody approves the first entry. What was stopped is not taken.

In the record such a question stands once, with a part for each question to a source. With a text that waits it names no version of the map. A sum of no row is 0 there, as in every question. Where only words were changed, in the number or in what it goes over, the sources are asked once for both sides. When somebody changes one of the texts while the sources are asked, there is no value, and the page says so.

**Approving stays possible without values.** When the source did not say them, or has not said them yet, the button asks for a second, clear yes, and says why. What is missing in a text is no reason to ask twice: that stands at the text itself.

On the page both values of the first changed number are asked for by themselves, and those of every other one with a press, because each look asks the source.

## Who uses it

| Where | What is in the list | Who sees it there |
| --- | --- | --- |
| The map itself | another entry that names it | as in the map |
| Studio | a project that has a [copy](../agents/from-company-map.md) of it | whoever may open the project |
| Cowork | a kept answer, and an answer that somebody gets by the clock | whoever may ask the database; a schedule only its own person |
| The map itself | a [number that somebody watches](company-map-watched-numbers.md) | only its own person |
| Cowork | the [goal of a workstream](workstream-goals.md#a-goal-that-a-number-of-the-company-map-measures) that it measures | whoever may open the workspace |
| Specs | an automation, a term, a document that names it, with [the requirements in which it stands](../specs/terms.md#words-of-the-company-map) | whoever may open the project |
| Other programs | a token that asked for it | its own person; of a service whoever looks after the tokens |

A place works with what counts now, or with one version, such as an answer that was kept in October. When the entry says something else since then, or another entry that it rests on, the place is **behind**.

**A project of Studio is a copy of one version**: the last one in which everything counted that it has of the map. It is behind when the map has a newer text of one of its copies. Who is responsible for an entry and who sees which rows is for each project to say, so a text that is different in nothing else does not put it behind. Which project has which copy stands in the files of the project and is written down with each save, so it is right as well for a project that came from a repository or a file. A branch is no place of its own: its project is, once it has the change.

**Places that somebody may not see are "others"**, without a name. How many there are is told only to people who may write in the map. To everybody else a "1" beside a place that they know of would say which one it is. To a token all places outside of the map are others, whoever it works for: the right to read the map does not open the names of projects, answers and documents.

The name of a place is asked for when somebody looks, so one that was renamed has its new name, and one that is gone is in no list.

## A version that does not count yet

Where the map has questions with known answers, a new version is measured before answers come out of it
([before something new counts](company-map-quality.md#before-something-new-counts)). Until then it stands in the list as "does not count yet", and "counts now" stands at the one before it. It can be
compared and gone back from like any other. Who uses an entry hears of the change when the version counts.

## Who hears of a change

Who uses an entry hears of a change that alters numbers: once, in the app, and by email when they turn that on for "Something that you use changed in the company map". The message names the entry, what became of it, up to three of their places, and leads to the two versions beside each other.

- **When.** The clock (`company_map.tell`, once a minute) waits until the map has rested for two minutes, or a quarter of an hour at most. So ten approvals in a row are one message, and a change that was taken back in between is none.
- **Who.** The person of the place: whoever made a Studio project or manages who is in it, kept an answer, has a schedule, runs an automation, owns a term or a token. Nobody hears of what they have decided themselves.
- **About what.** An entry that they use, and one that this rests on, such as the table under a number. What somebody may not see, an entry or a place, is not said, and neither is that there is something.
- **A place that works with one version** hears of it when the entry says something else since that version.

The messages are written in one transaction with the version up to which people were told (`company_maps.told_version`), so a worker that is stopped in the middle has told everybody or nobody, and the next one goes on from there.

## Go back

Somebody who may approve goes back to an earlier version, with all of it or with some of its entries. This makes a new version in which the words of then count again:

- What was changed, stopped or taken out since then says and counts what it did then.
- What is new since then is a draft again, and counts for nobody.
- A change that waits for its approval goes on waiting.
- What is outdated because its source changed stays outdated: whatever version counts, the source is another one.

On the page, "Go back to 31" first lists what becomes of each entry. The list is the one that the person has read: when another version counts meanwhile, nothing goes back, and they look again. What they wrote stays. A single entry goes back with "Go back with this one only".

It is an approval, with the same rules:

- Whoever wrote the words that would count again cannot bring them back alone.
- An action that needs several people needs them here too. Those who approved it then count.
- Who may not ask every source cannot go back with everything when there is more than they see. They choose the entries that they do see.
- When something else counts by now than when the person looked, they look again first.
- All of it happens, or nothing. It is one row in the audit log (`company_map.went_back`), and a decision in the history of each entry.

Of a choice of entries none may name another one that counts no more and was not chosen: it would give no answer.

## An answer and its version

A kept answer that rests on the map says with which version it was worked out, and so does each time that a schedule asked. With this version it can be worked out again, with the words of then.

## Through the API

All routes are below `/api/v1/orgs/{orgId}/company-map`. A moment is written like `2027-01-04T08:15:30.000Z`, an entry like `number/turnover`.

| Route | What it does | Right | Token |
| --- | --- | --- | --- |
| `GET /versions?before&entry&limit` | the versions, the last one first; of one entry only those in which it changed | none | `company_map:read` |
| `GET /versions/changes?from&to&entry&after&limit` | what is different between two; without `to` it is what counts now, without `from` the version before `to` | none | `company_map:read` |
| `GET /versions/entry?entry&at` | an entry as it counted at a moment | none | `company_map:read` |
| `GET /uses?entries` | who uses these entries, up to 50 of them, with commas in between | none | `company_map:read` |
| `POST /values` | what a number is before and after, by a moment (`at`) or a change that waits (`revision`) on each side | Ask the company's data | never |
| `POST /versions/back` | what counted at `to` counts again; `seen` is the version that the person looked at | Approve in the company map | never |

The answer 409 says why nothing went back: `changed` (look again), `more` (there is more in it than you may see), or `some` with the entries and the reason of each: `you_wrote`, `more_people`, `not_complete`.

## For developers

The code is in `apps/platform-api/src/company-map/versions`.

**A new place that uses the map** reports it in the transaction that makes the place, and nothing else has to know of it:

```ts
const { version, entries } = await countingEntries(tx, viewer, { now, keys })
// … the place is made …
await reportUse(tx, { part: 'answer', id: pageId, entries: keys, version, at: now })
```

- `part` is one of `COMPANY_MAP_USE_PARTS`. What its places are called, who may see one, where it is and who hears of a change stands in `places.ts`, one row for each part. A part without a row cannot report a use.
- `version` is the one that `countingEntries` said, or `null` for a place that always works with what counts.
- What the place reported before and does not name any more is over. A place that asks one entry now and another one later says `adds: true`.
- `endUse` when the place works without the map from now on. One that is gone needs nothing.
- `usedVersions` gives the version of a place, and `countingEntries(tx, viewer, { at, now, keys })` what counted then, cut down to what this person may see today.

The test `company-map/__tests__/rules.test.ts` fails when a file reads the map and is not in its list of readers.

The table is `company_map_uses`. `company_map_texts.meaning` is a digest of the part of a text on which answers hang (`packages/agent-ontology/src/entry/meaning.ts`): two texts with the same one give the same numbers.
