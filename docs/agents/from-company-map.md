# A project and the company map

An agent for refunds and a chat in Cowork must count the same way. So what the company means by "turnover" is written once, in the
[company map](../cloud/company-map.md), and a project of Studio takes it from there: **things, objects, links, matches, numbers and words**. What a project
worked out itself can go the other way, as a proposal that somebody approves in the map.

A project takes a **copy**. Its workflows, its tests and its releases need nothing from outside, as with the
[library of decision tables](decision-tables.md#the-library-of-the-organisation), and nothing in it changes by itself. All of this is behind the
switch `cloud.company_map`.

## Take from the company map

What is taken becomes a file of the project, with one line more that says which text of the map it is:

```yaml
id: turnover
title: Turnover
object: invoice
formula: sum(net_amount)
unit: EUR
company_map: 2027-01-04T09:00:00Z
state: draft
source: { kind: person, ref: The head of finance }
owner: role:finance-head
valid: { from: 2027-01-01, until: null }
```

`company_map` is the moment from which on this text counts in the map. Studio writes it, and nobody has to. It says nothing about what the entry
does, so it changes no approval, and the Runtime does not look at it.

- **What belongs to it comes along.** A number brings its object, or its thing with the objects in which the thing lies and the
  [matches](matching.md) that find the same customers in them. Before you take anything you
  see the whole list, and why each one is there. An entry names others only when all of them are in the project, so none of them can be left out.
- **A source of the map becomes a connection of the project.** When the project has a connection for it already, that one is used. If not, you say how
  the connection is called. Taking never writes a password or an address: whoever runs the project enters them in the Runtime.
- **Who may see which rows** is a rule of the project. Where the map lets everybody who may ask the source see all rows, you choose a role of the project
  that sees them. Without one the agents get no row of the table, so a release opens it for nobody by accident.
  A source can show each person only their own rows, such as those of their region ([Databases](../cloud/data-rows.md)). That rule stands on the connection of the
  platform and not in an entry, so it does not come along. Studio names these sources before you take anything: in a Runtime, the account with which a person signs in
  to the database decides.
- **What a document says stays with the people who may open it.** An entry can rest on a document of Knowledge. The sentence itself never comes along.
  The copy names the document and its page, and has words that the entry took out of it, only when whoever takes it and everybody who can open the
  project may open the document. Otherwise the copy says that there is a document, and not which, and Studio says so before you take it.
- **It is a draft in the project.** Somebody who answers for the map of the project approves it there, as every other entry ([who decides](#who-may-do-what)).
- **Nothing is taken that you did not see.** When somebody approves another text while you look, Studio says so and shows the new one (409 `newer_map`).

**An entry of the project has the same id already.** Then you see what would be different with the text of the map, and say which of the two stays as
a whole. Nothing is replaced before that.

When a project starts, or connects a database that the company map knows, Studio offers what the map has about it.

**Where it is.** Under the steps of the project, above its rules, one line says what the project has of the map and what is newer, with the buttons
**Take from the company map** and **Give to the company map**. The page of each entry has the part **In the company map**. On the page of the map,
the tab [Versions](../cloud/company-map-versions.md) shows each project that has a copy, with the same buttons.

## A newer version is there

When somebody approves another text in the map, the projects that have a copy of it see that it is there. None of them changes.

- **What is different**, in words: "the formula of Turnover".
- **Which tests would give another result.** Studio works out every test of the project that asks for one of the numbers, over the rows that are in the
  test, once with the text of now and once with the newer one. No model and no source is asked. A test that it cannot work out is named as one that
  you have to look at yourself.
- **What the [check](checks.md) would find** that it does not find now.

**Take version 32** brings the newer texts in, as one new version of the project. One press is enough when nobody has to say anything. When somebody
does, it opens **See the difference** first.

- What the project changed in its copy and what the map changed both hold, when they are at different places.
- When both changed the same place, you say what holds: what the project says, or what the map says. Until you did, nothing is taken.
- What only the project says stays in it: who is responsible there, from when it is valid, and its rule about rows.

**You may not open the document of an entry.** When its words in the map are others now, you hear that you see only a part of it: somebody who may open
the document takes it. Everything else that is new you take as always, and the words that the project has stay.

**An entry was taken out of the map.** The project goes on with its copy and says so. Nothing is taken out of the project.

**A branch** has its own copies, and can be older than its project. It says what it has, and brings a newer text in like every other change.
When both have taken a newer text, the later one counts once they are joined.

## Give to the company map

An entry that a project wrote itself, or a copy that it changed, can be given to the map.

- **The map does not have it yet:** it becomes a draft there.
- **The map has it and says something else:** it becomes a proposal beside the text that counts. Two projects that say different things about the same
  word stand beside each other, each with the project it comes from. Somebody who may approve in the map chooses.
- **What it names goes along** when the map does not have it, and a table says which source of the map it lies in. Without that the map would not know
  whom to ask for the right to see it.

Nothing counts in the map before somebody there approves it. **Whoever wrote it in the project cannot be the one who approves it in the map**, and
neither can whoever gave it: for the map they are its writers. A later press gives the newer text in place of the older proposal of the same project.

Rows, results of tests and documents never go along. The sentence of a document goes along only when the document is in Knowledge: there the map asks for
every reader whether they may open it. Every other quotation stays in the project. What the map has out of a document that the copy is without is still
there when the copy comes back.

## Who may do what

| What | Needs in the project | Needs in the company map |
| --- | --- | --- |
| See what the project has of the map, and what is newer | look | look |
| Take, or take a newer version | change the package | look |
| Give an entry | look | write |
| Approve it in the project | approve entries there | nothing |
| Approve it in the map | nothing | approve, and not have written it |

The right of one side opens nothing on the other. Whoever approves in the company map approves nothing in a project by that, and the other way round.

Nobody takes an entry about a source that they may not ask, and it is not named to them. When a copy of the project is about such a source, they see
what the file of the project says, as everybody who may open the project, and not whether the map has a newer text. Before you take something about a
source that others of the project may not ask, Studio says how many of them would read its description then. A word for a number is about the source of
this number too, also when the project has the number already.

A thing such as "Customer" can lie in several sources. Somebody who may ask only some of them sees only this part of it in the map, and the project gets
only this part. Then another system can say which customers there are, and the agents of the project give other numbers than the map. Studio says so before
anything is taken. Somebody who may ask all of the sources can take the thing instead. When the part is in the project already, take the file of the thing
out of the project first. When a source is closed or opened for somebody while they look, they take nothing that they did not see (409 `newer_map`).

Only people do this: a [token for Studio](studio-for-programs.md) gets 401 `session_only`. What a token may see of the map is another question.

## Releases

A [release](studio-releases.md) says with which version of the company map it was made: the last one, when somebody asked for the release, in which
everything counted that the release has of the map. The audit log has the same (`studio.release.published`, `companyMap`). When the map goes on
afterwards, the release still says what it was. It works with the company map switched off too.

On the map's page **Versions**, and on the page of each entry, people see which projects have a copy and of which version. Projects that somebody may not
open are neither named nor counted for them.

## The routes

All of them are behind `studio.enabled` and `cloud.company_map`, and for people only. The schemas are in
`packages/platform-client/src/schemas/studio-company-map.ts`, the service is in `apps/platform-api/src/studio/company-map`, and what two texts have in
common is in `packages/agent-spec/src/library`, beside the one of the decision tables.

| Route | What it is for |
| --- | --- |
| `GET …/studio/projects/:projectId/company-map` | The copies of the project and how each stands beside the map, its own entries, and what the map has about its sources |
| `GET …/company-map/entries` | Search what can be taken |
| `POST …/company-map/effect` | What would change by taking these, or every newer text. Writes nothing |
| `POST …/company-map/take` | Take them: one new version of the project |
| `POST …/company-map/given` | What the map would get. Writes nothing |
| `POST …/company-map/give` | Give them |
| `GET …/studio/company-map/projects` | The projects with a copy that the caller may open, for the page of the map |

`take` and `give` say what they were asked with: the version of the project, and for `take` the moment of each text. 409 says what is different now:
`newer_version` (somebody saved the project), `newer_map` (another text counts by now), `same_place_changed` (somebody has to decide), `broken_file`
(nobody can read one of the files) or `not_given` (the map would not get one of them, and then it gets none).
