# The review of the business map

The [business map](business-map.md) says what a company's objects, links, reads, rules, actions, [numbers](questions.md) and [examples of right answers](questions.md#examples-of-right-answers) are. A program or a person writes an
entry, and a person who answers for it approves it. This page is about that decision: who may make it, what it is bound to, and where it is
kept.

The code is in `apps/platform-api/src/studio/ontology`, the schemas are in `packages/platform-client/src/schemas/studio-map.ts`, the
rules of the states are in `packages/agent-ontology/src/entry`, and the page is in `apps/web/src/studio/ontology`.

## Where an entry stands

**What an entry says stands in its file of the package**, such as `ontology/rules/refund-limit.yaml` of a [project](projects.md). So the
canvas, the chat, the code page and Git change the map without knowing anything about it. When somebody looks at the map, it first takes
over what changed since the last look.

Beside the files, the table `studio_map_entries` keeps what a file has no place for: what is still open, what a machine found since, and
drafts that wait outside the package. A draft of a machine gets its file when a person approves it. So 3,000 drafts from a database do not
fill a package, and a draft that nobody needs does not stop a release.

**An approval counts only when the map knows it.** Anybody who may edit can type `state: approved` into a file. The map shows such an entry
as a draft and says that nobody approved it here. `approvedHere` in `catch-up.ts` tells a release which entries somebody approved.

**The file has to say it too**, because a Runtime reads the file and knows nothing of the map. When an old version of a project comes back
from before an approval, its files have the approved words and do not say so. The map shows these entries as drafts, with who approved these
words before. Somebody approves them again, or goes back to the approved version, and either writes the approval into the file.

**A file that comes back brings its approval with it**, when it has the approved words and says so: nobody decided against the entry when its
file was deleted. After `reject` it is a draft, whatever its file says.

## Who approves

| Who is the owner of the entry | Who can approve it |
| --- | --- |
| `role:finance-lead` | everybody with the right `studio.entry.approve`: Owners and Admins of the organisation, and [Studio approvers](../cloud/organisations-and-roles.md#studio-approvers). Which person has the role is decided in the area of a Runtime, and Studio does not know it |
| `person:mia@acme.test` | only this person, and only with the right. Where two people are needed, this person is one of them, and the other one is anybody with the right |
| a person who left, or who lost the right | nobody. The entry is given to somebody else first. What that person approved before stays approved: they had the right when they signed |
| nobody | nobody, until it has an owner |

An entry also needs a source, every field that its kind needs, and a last day that is not over. A [number](questions.md#a-number-with-one-meaning)
and the rows of a role need columns that their table has, and a formula that can be worked out. The answer names what is missing (`blocks` and
`problems`).

**An action that cannot be taken back** (`effect: final`) needs two people. An Admin can set one to three for a project. The same person
counts once. After any change of the entry, everybody approves it again. In a personal space one person is enough, because nobody else is
there.
The file names the owner, or whoever approved last, and says the others in the note of the approval (`Also approved by person:…`), with their
addresses, because programs read it. The page says all of them by their names, and of somebody who has left only that they are not here any more.

### A variant of a decision table

A decision table can have [variants](decision-tables.md#variants-for-a-region-a-customer-or-a-plan) for a region, a customer or a plan. Each of
them is an entry of its own in the map, with the name of the rule and its own (`refund-limit.austria`), and **each is approved alone**:

- The rule is approved with the basis, and with what each variant is called, by which field it is chosen, for which values it holds and who owns it.
- A variant is approved with what is different in it, and with the field and the values that choose it. A changed cell of the basis leaves its
  approval alone, and the page shows where it says something else than the basis now.
- **The owner of a variant can approve this one without the right `studio.entry.approve`**, when it is a person and the approved basis names them. They
  can approve neither the basis nor another variant. What the file says since then does not count, so nobody writes themselves into it.
- A changed variant goes back to a draft, and the basis and the other variants keep their approval, whoever changed the file and with what: the page
  of the table, the text, Git, a program or the assistant.

## What a decision is bound to

A page sends the digest of the content that the person saw (`seen`), and the number of the entry's last change (`revision`). When one of
them is not what is there now, the answer is 409 `conflict` and nothing happens. `details.reason` says why: `changed` when the entry says
something else now, and `decided` when another person was faster, with who it was and what they decided (`last`). A comment in the file, or
another order of its fields, changes nothing about an approval.

| Decision | What happens |
| --- | --- |
| `approve` | The file says `state: approved`, with who, when and the digest. The version of the project has `madeBy: review`, because who approves an entry has not written it. When the entry waited outside the package, everybody who wrote it there, or put it in for a program, [counts as its author](studio-releases.md#the-second-person) and does not approve the release |
| `reject`, with a reason | A change of an approved entry goes back to what was approved (`means: back`). Any other entry goes out of the package (`means: out`). Its id stays taken, and what a machine finds there again stays out |
| `change` | The content of a person takes the place of the draft. The source stays. What was approved stays beside it, and the page shows the difference |
| `give` | Another owner, who approves the entry again |
| `take`, `turn_down` | What a machine found for an entry that a person had changed or approved. It never takes the place of a person's words by itself |
| `bring_back` | An entry that was out is a draft again |
| `stop`, with a reason | The approval is taken back. The entry is outdated until its owner confirms it |

**Agents that run** keep the content of their release. A rejection or a stop reaches them with the next release, not before.

Every decision is in the audit log with the entry, the digest and the person (`studio.entry.*` in [the audit log](../cloud/audit-log.md)),
and in the history of the entry with the note.

## The order of the review

What can do the most harm comes first: actions, and rules and numbers about money. Then guesses of a machine with a high risk, other rules and
numbers, examples, tables that agents may be asked about, links, reads and objects. Among equals, what a model wrote comes before what a key of the database proves (`reviewRank`).

Who approved how many, and in which time, is there for every member. 50 approvals of one person within two minutes are marked, and written
to the audit log once.

## Several entries at once

`POST /approvals` approves up to 50 entries that the person has seen, with one click and one new version of the project. Each entry comes
with its own `seen` and `revision`, and gets its own line in the history and in the audit log. It is all of them or none: when one cannot be
approved, the answer names every one that is in the way (`reason: some`, `entries`), and nothing changed.

An action, a rule or a number about money, a table that agents may be asked about and an entry with a guess are never among them (`alone`):
each needs a look of its own.

## Drafts of a program

`POST /drafts` takes what [`draft-map`](business-map.md#drafts-from-a-database) wrote: `kind`, `content` and `open` of each entry, up to 20,000
in one call. They wait outside the package until a person decides about them. In the code, `putDrafts` in `drafts.ts` does the same for a program of the
platform, which can also say which file of Knowledge a document is.

A map can have 20,000 entries. What somebody took out does not count: it is only remembered, so that no program brings it in again. When the
map is full, new finds are refused until somebody takes out entries that no agent needs. Finds for entries that are there already still work.

- The same file twice changes nothing, so it can be read again every night.
- A draft that nobody touched says what was found last. What a person changed or approved stays as it is, and the find waits beside it as a
  proposal.
- What a person took out stays out.
- A file cannot approve anything: `state` and `approved` in it are not read.
- **The owner and the days can be said once for the whole file**: `owner` and `valid` beside `entries`. No program can know them, and nobody can
  approve an entry without them. They fill what an entry does not say itself, in new entries and in drafts of a program that nobody has touched,
  so a wrong owner is put right by sending the file again. An entry that somebody changed or approved keeps its own. An owner who is not in the
  organisation or may not approve is refused, as with `give`.
- A find that waits beside an entry says only what its source says. Whoever takes it keeps the owner and the days of the entry.
- An entry without a source is not taken, and neither is one with a value that no entry can have, such as a number with a point, or one of more than 4 MB. The answer
  counts both.

## Results of the checks

`POST /checks` takes the file that [`map check --results`](map-checks.md#the-results-in-studio) wrote: for each entry the digest of what was checked and what each check said, up to 20,000 entries in one call (`putChecks` in `checks.ts`).

- A result is taken only when the entry still has this digest, is not taken out, and has no newer result. The answer counts the others and names the first 50, with the reason: `changed`, `not_there` or `newer`.
- Only `recordChecks` of `packages/agent-ontology` gives the state `tested`: when every check has passed. A result approves nothing, and an approved entry stays approved whatever it says.
- The same results again change only their time, not the `revision`. So somebody who has the entry open can still approve it.
- Results stand beside the entry and not in its file, so they make no new version of the project.
- Every change of the entry takes its results away.

## Documents that a reader cannot open

A source can be a document of Knowledge. When it was deleted, or the reader may not open it, the answer has its name and the place in it, and
not its words. Which of the two it is, is not said.

## The page

A [project](projects.md) shows its business map in the step **Rules**: `/o/<organisation>/studio/projects/<project>/map`. The address
keeps the filters and what is open, so a link leads somebody else to the same entry.

- **The list** shows what waits for a decision, the riskiest first, 50 at a time. On a phone the entry takes the place of the list.
- **An entry** says in words what its file says, with the same words as the [comparison of two versions](versions-page.md). How a program calls the
  system is folded in, because it is a part of what somebody approves. Behind it come the source with its words, what a machine guessed, the
  approved version with what is different since, what was found since then, what the checks said and when, and who uses it in the package.
  When a check has failed, that stands before what the entry says. It stands beside the entry on the page for several at once too.
- **After a decision** the next entry opens and gets the focus. **Later** leaves one out without a decision.
- **A change** is a form with every single value, or the whole entry as text. Whoever approves can save and approve in one go.
- When the entry changed while it was open, nothing is decided, and the page says above everything else who was faster and what is different
  now (`EntryStore.was`).
- What somebody wrote and did not send [stays in the tab](code-editor.md#what-was-typed-into-a-form). When the entry changed since, their values
  are put on the newest one, the form says that it is older, and it names what has no place any more, such as a row that somebody took out. A
  change written as text takes the place of the whole entry, and the form says that too.
- **Several at once**: the page reads each chosen entry and shows it whole. It says which ones cannot be approved before anybody presses the
  button.
- **A file with drafts**: the page counts how many of them do not say who is responsible and from when they hold, and asks for both once. Whoever
  leaves it empty says it for each entry later.
- **What was decided** about an entry stands under it, the last decision first: 50 of them, and **Show older decisions** brings the 50 before.
- **Take in a service** reads the description of a service or cURL commands on the page and drafts what a person chooses
  ([Drafts from the description of a service](drafts-from-openapi.md#in-studio)). A newer file is compared first.
- **Take in a file** has one place for both files, drafts and results. The page knows which one it is, and says what was taken and what was not.
- Somebody without the right to approve sees the same entry without a button.

A draft can hold anything in any field. The words of a field give way to the value itself when they do not fit (`entry-words.ts`), so the page
never hides a part of an entry.

## The routes

All of them are under `/api/v1/orgs/:orgId/studio/projects/:projectId/map`. Every member reads, and whoever has the right decides. A project of another organisation answers 404.

| Route | What it does |
| --- | --- |
| `GET /` | the entries, the riskiest first, with filters: `state`, `kind`, `risk`, `owner`, `source`, `search`; up to 100 a page, `after` for the next one |
| `PATCH /` | how many people approve an action that cannot be taken back |
| `GET /reviewers` | who approved, rejected and changed how many, and when somebody was very fast. Where the organisation [shows nobody what single people do](members.md#show-what-single-people-do), the sum of all, and of people only whoever asks |
| `GET /entries/:kind/:entryId` | one entry with its source, what is open, what changed since the approval, its last 50 decisions (`history`, and `olderHistory` when there are more), and why the reader cannot approve it |
| `GET /entries/:kind/:entryId/history` | older decisions, 50 at a time: `before` is the id of the last one that is there |
| `POST /entries/:kind/:entryId` | a decision |
| `POST /approvals` | up to 50 entries approved together |
| `POST /drafts` | drafts of a program. Everybody who may edit the project can send them |
| `POST /drafts/compare` | what `POST /drafts` would do with the same body: which entries are new, change, get a proposal or stay, with the fields. It writes nothing |
| `GET /source?ref=…` | the entries that came from one service, with the place of each in its description. Every member reads it |
| `POST /service-file` | reads the description of a service at an address and gives its text. Everybody who may edit the project |
| `POST /checks` | results of the checks. Everybody who may edit the project can send them |
