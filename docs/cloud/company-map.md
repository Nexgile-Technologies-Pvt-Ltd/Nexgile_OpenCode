# The company map

What the data of an organisation means, once for all of it: which table holds the customers, how an order belongs to one, what "turnover" counts and in which currency, and what people also say for it. People approve each entry, and every answer rests on approved entries only. The words of this page stand in [the words of the company map](company-map-words.md), and how two sources agree on a number in [keys and key rules](company-map-keys.md).

The switch is `cloud.company_map`. It is off until the owner of the installation turns it on: [the switches, for whom, and what to watch](company-map-run.md). Whoever begins reads [from nothing to the first answer](company-map-begin.md). Each page of the map has its guide under **Help**: **How this page works**.

How right the answers are is measured on the page [Quality](company-map-quality.md), and an answer that somebody calls [wrong](company-map-wrong-answers.md) becomes a change of the map. What counted when stands under [Versions](company-map-versions.md), and the map [can be files](company-map-as-code.md#the-map-as-files) too.

![The map as a graph around the customer: boxes for things, numbers and words, lines that say how they belong together, and beside them what a customer is in the CRM and in the ERP](assets/company-map-graph.webp)

## What is in it

An entry is one meaning. It has a name, a sentence that says what it means, who is responsible, the days between which it holds, and the source that it was found in. What else it says depends on its kind: an object names a table and its key, a link says how two objects belong together, a number says what is counted, a thing says where one and the same customer stands in several sources.

**No row of a source is ever in the map**, only names of tables and fields, rules, and shares such as "98 of 100".

An area such as Sales or Finance groups entries. It is no part of what an entry says, so changing it needs no approval.

## Who may do what

| Right | What it opens | Who has it at first |
| --- | --- | --- |
| none | read what counts | everybody in the organisation |
| **Write in the company map** | make and change drafts, take over what a program found, try an entry, set areas, take out what nobody has approved, and bring back what was taken out, as a draft | Owners, Admins, Editors |
| **Approve in the company map** | approve, reject, stop, take out what was approved, and say how many people an action needs that cannot be taken back | Owners, Admins |

An organisation can put both rights into roles of its own ([roles](roles.md)).

**Nobody sees more of a source here than they may ask.** An entry about a source that somebody may not ask is not there for them: not in the list, not in a count, a search, a filter, the history or the live changes, and asking for it by its name gives the same answer as for an entry that nobody has. A thing in three sources is cut down to the parts that they may see, and what people wrote when they decided about it, or why it was stopped, is left out, because it can be about the other parts. Only people who write are told that there is more, and they cannot change or approve such an entry, because they would change what they do not see. That is so, too, when a change waits that takes out a part which they may not see. Who may ask which source is said under **Settings**, **Databases** ([databases](data-connections.md)).

What is kept and for how long, what never is, and what goes to a model stands on [one page for whoever decides about it](company-map-privacy.md).

## The life of an entry

1. **Draft.** Somebody writes it, or a program finds it. It counts for nobody. People who only read do not know that it is there.
2. **Tested.** Its checks ran: are its table and its fields in the list that was read from the source, is the right answer of an example still right? Three checks speak up only when something is wrong (`warnings.ts`): a word, a number or a thing has the same name as another one that means something else (a word that stands for a thing may be called as the number that counts it), and a field that links two sources may not be used to join them, so a question across both is refused, and a system leads for a field that is kept out of every answer there while another system has it open, so nobody gets an answer about it. The first one also speaks up when a thing and a table have one id: a question names both by their ids and means the table, so nobody gets an answer out of the thing. The map gives each an id of its own (`sharedIds`), and only a file or a program can bring the same one twice. None of them stops anybody: whoever approves reads it beside the entry, and decides that entry by itself and not together with others.
3. **Approved.** A person who did not write it has said that it is right. From this moment it counts for everybody who may see it, and the map has a new version. A version is named by the moment in which it was made, which is the same for everybody. Its number is there only for people who may ask every source, because to anybody else the gaps would say how often something was approved that is not for them.
4. **Outdated.** Somebody stopped it, or the daily look at the sources found that a table or a field is not there any more. Nobody gets an answer out of it until somebody approves it again, or says that [the change of the source](company-map-changes.md) is put right. It stays readable, with the reason.
5. **Taken out.** It is gone for everybody who reads. People who write can bring it back, as a draft. An entry that names it, such as a link with this table at one end, says so, gives no answer, and cannot be approved again before the other one is back or the entry names something else.

**Taking out** what counts is a decision about what counts, so it needs the right to approve. Whoever only writes proposes it, with a reason: the entry stands under *To decide* with who wants it
out, and counts as before until somebody takes it out or keeps it. What nobody has approved yet is taken out by whoever writes.

What is approved stays in use while somebody writes a change: the change waits beside it as a draft, and only its approval puts it in the place of the old text. The same is so for what a program, a file or a repository proposes for it. An entry with such a change stands under *To decide*.

**Whoever wrote something does not approve it**, not even a part of it, and not when it came in through a file, a token of theirs or a token of a service that they made. The one exception is an organisation with one person. An action that cannot be taken back needs two people, or as many as the setting says (one to three). An approval names exactly the text that was on the screen: when somebody changed it in the same second, nothing is approved, and the page shows what is there now.

Up to 50 entries can be decided together: all of them or none, in one version. These are decided one by one: actions, numbers and rules about money, everything with a high risk, what something speaks against, what has a question, and a guess that is not sure (less than 0.9 of 1, or nobody says how sure). Of a thing that is approved with what belongs to it, a question or a guess in the thing itself is answered by whoever has it open.

## What programs and agents may do

They put in drafts, and nothing else. A file that says "approved" gives a draft.

- New finds become drafts.
- An agent [drafts the map over several sources](company-map-drafts.md), with the rights of the person who starts it. It asks what it cannot find out.
- What several systems know, such as the customer of the CRM and of the ERP, is proposed [as one thing](company-map-same-things.md), with the rights of one person.
- What dbt, Power BI, Snowflake or Databricks know already [comes in as drafts](company-map-models.md), out of the files of that model.
- The map itself [goes out as files and comes in again](company-map-as-code.md#the-map-as-files), to keep it in Git or to change many entries at once.
- [Another AI tool](company-map-from-other-tools.md) of a person, such as a coding agent, proposes entries in their name, when the person agreed to it.
- What people wrote in notes on databases and in terms of Specs [becomes drafts](company-map-notes.md), and two that say something else about one word are shown.
- The documents of Specs [mark its words](../specs/terms.md#words-of-the-company-map), say what a number should be, and are checked against it.
- The same find again changes nothing. A draft that nobody touched takes the newer words.
- A table has many numbers and many links. Another number of the same table is an entry of its own. Only the same formula over the same rows, or a link of the same columns, is the entry that is there, also under a new name.
- What a person wrote or approved stays. The find waits beside it as a proposal, and a person takes it over or turns it down. What was turned down does not come again.
- What somebody took out stays out. The entry says that it was found again.
- Without a source, with values that no entry can have, or about a source that the sender may not ask, and everything that names such a find: it is not taken, and the answer says how many and why.

The [daily look at the sources](company-map-changes.md) can stop an entry. It can approve none.

## Through the API

All routes are below `/api/v1/orgs/{orgId}/company-map`. The [API reference](rest-api.md) has every field.

| Route | What it does | Right | Token |
| --- | --- | --- | --- |
| `GET /` | the list, with filters, search and counts. `draft` and `group` name what [the agent wrote](company-map-drafts.md) in one draft | see | `company_map:read` |
| `GET /entries/{kind}/{id}` | one entry with what is wrong in it, its checks and its last decisions | see | `company_map:read` |
| `GET /entries/{kind}/{id}/history` | older decisions | see | `company_map:read` |
| `GET /events` | what changed, as it happens (Server-Sent Events) | see | no |
| `POST /drafts` | puts in what a program found | write | `company_map:write` |
| `POST /try` | checks a text before it is saved, and keeps nothing | write | `company_map:write` |
| `POST /drafts/compare` | what `POST /drafts` would do | write | no |
| `POST /entries`, `PUT /entries/{kind}/{id}` | writes an entry by hand | write | no |
| `POST /entries/{kind}/{id}/try` | runs the checks and keeps what came out | write | no |
| `POST /entries/{kind}/{id}`, `POST /decisions` | decides about one entry, or about up to 50 | by the decision | no |
| `POST /graph/changes` | saves everything that somebody changed [in the graph](company-map-graph.md#changing-the-map), all of it or nothing | write | no |
| `GET /numbers`, `GET /numbers/{id}/value` | [the value of a number](company-map-as-code.md), for a program those that a person chose for its token | ask the databases | `company_map:ask` |
| `GET /watched-numbers` and below | [the numbers that somebody watches](company-map-watched-numbers.md): their own only | ask the databases | no |
| `GET /files` | [the whole map as files](company-map-as-code.md#the-map-as-files), as far as the caller sees it | see | `company_map:read` |
| `POST /files/compare`, `POST /files` | what a set of files would change, and bringing them in as drafts | write | `company_map:write` |
| `GET /source-changes` and below | [what changed in the sources](company-map-changes.md), and what people say to it | by the route | `company_map:read` |
| `PATCH /` | how many people an action needs that cannot be taken back | approve | no |

**A token never decides.** Those routes need a person who is signed in. A token also never gets a draft: it reads what counts, with the rights of its person at this moment. A token of a service reads what is open for everybody.

```sh
curl -H "Authorization: Bearer $TOKEN" "https://nexgile.example.test/api/v1/orgs/$ORG/company-map?state=approved&kind=number"
```

Two writes at the same moment: each change names the `revision` that it is about. When somebody else was first, the answer is 409 with `details.reason` `changed` and the entry as it is now. An `Idempotency-Key` makes a second attempt of the same request harmless.

## Limits

At most 20,000 entries in a map, 4 MB for one entry, 50 entries in one decision, and 10 open pages for each person. A page whose network went away takes the place of its own earlier connection and no second one; a page that gets no connection, or that sits behind something which holds it back, reads the map again every half minute while somebody looks at it. The list answers in under 0.1 seconds with 10,000 entries and in under 0.2 seconds with 20,000 (measured on 2027-01-01). All of them stand in [limits](limits.md).

## For developers

Everything is in `apps/platform-api/src/company-map/`, and the shapes are in `packages/platform-client/src/schemas/company-map.ts`. What an entry says and how a draft becomes approved is the code of the business map of Studio (`packages/agent-ontology/src/entry`), not a second one.

**Read the map through these functions, never from its tables** (`rules.test.ts` fails otherwise):

| Function | For |
| --- | --- |
| `countingEntries(tx, viewer, { now })` in `counting.ts` | everything that gives an answer: what is approved and holds today, for this person, with the version. An entry with something in `missing` names what does not count, such as the table of a number that is outdated: answer nothing out of it, and say what is missing |
| `seenEntries(tx, viewer)`, `seenEntry(tx, viewer, key)` | a page that shows the map: people who write also see drafts |
| `entriesOfSources(tx, keys)` | a program that looks after a source. Ask `seenEntry` before you tell somebody a name |
| `putDrafts(…)` in `drafts.ts` | a program or an agent that found something |
| `outdate(…)` in `service.ts` | the daily look at the sources. It names the text that it looked at, so an entry that was approved again in the meantime goes on |
| `countAgain(…)` in `service.ts` | a person who says what a change of a source means: the entry has the approval that it had, or that of this person where it got a new name |

A `Viewer` is a person with their rights of this moment. `isPerson` is false for a token, a job and an agent, and then no draft comes out, whoever they work for.

- **One way to make something count.** `settle` in `service.ts` takes a `SignedIn`, which only a request with a browser session gives (`people.ts`). Every route that decides uses it.
- **Rights are in the statement.** Each entry keeps the sources that somebody has to be allowed to ask (`needs`), worked out over everything that it names. Every read compares them in the database, before anything is counted or sorted (`access.ts`).
- **Five tables** (`0784_company_map.sql`): `company_maps` with the version, `company_map_entries` as they are written now, `company_map_texts` with every text that counted and in which versions, `company_map_versions`, and `company_map_decisions`. One write holds the lock of the map, and everything of a decision is in one transaction with its rows in the audit log.
- **A new kind** needs its shape in `packages/agent-ontology`, a place in `COMPANY_MAP_KINDS`, and, when it names other entries, a line in `namesIn` (`needs.ts`). No migration.

What is tried: `apps/platform-api/src/company-map/__tests__/` holds the life of an entry, 47 attempts to see something that is not for somebody, 500 changes by 20 writers at once, 30 writes that were cut off in the middle, and a map with 10,000 entries. The [threats](../security/company-map.md) name the test that holds each of them.

### For programs: files and numbers

The guide is [the company map for programs](company-map-as-code.md). Its examples are run as they stand there by `guide.integration.ts` in `numbers/__tests__/` and in `files/__tests__/` of `apps/platform-api/src/company-map/`.

`apps/platform-api/src/company-map/files/`: `format.ts` says how each entry is written and reads the files, `archive.ts` opens what somebody sends, both on a thread (`worker.ts`, `thread.ts`), `bring-in.ts` compares and writes drafts (`putFinds` with `named`, so that a file is the entry of its own name), `kept.ts` keeps one entry in code (`InCode` beside the entry is what the code said last), and `routes.ts` has the routes. The kind `company-map-entries` of the settings API (`modules/settings-api/kinds/company-map.ts`) calls these. Reading, comparing and checking happen without holding the map; the write holds it, and only happens when nobody has written since. `format.test.ts` tries thousands of made-up entries: whatever one of them says, its file says it, and the file of that is the same byte for byte.

`apps/platform-api/src/company-map/files/home/` holds the home in a repository. `routes.ts` says where it is, and a job does the work (`jobs.ts`): `run.ts` is one look, `come-in.ts` brings a commit in, and `request.ts` brings the pull request up to date. For an organisation one program at a time works, as long as it holds the row of `company_map_homes`, and it asks for that again before everything that it changes at the host. Each step is written down before it is done, so a program that goes on after another one stopped finds its branch, its commit and its pull request. `home-kills.integration.ts` stops a look at each call and each transaction, and also lets it go on after another one has taken over (`COMPANY_MAP_EVERY_STEP=1` tries all of them; without it every fourth).

`apps/platform-api/src/company-map/numbers/`: `offers.ts` makes out of the map which numbers there are and the one statement for each, `chosen.ts` keeps what was chosen (`api_token_numbers`), `give.ts` asks and words the answer, `routes.ts` has the routes. The statement goes the same way as a question of an agent over several sources (`company-map/across/ask.ts`), with the same checks, rights, limits and the same record. `more-than-its-numbers.integration.ts` holds 25 ways to get more than was chosen; whoever finds another one adds it there.
