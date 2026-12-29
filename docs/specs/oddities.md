# Oddities that somebody relies on

"The export has its columns in a strange order, and 40 customers read it by position. Someone will tidy it up." (IMP-7.)

An **oddity** is something the product does that looks wrong, and that somebody outside may rely on. The page
**Oddities** (`/o/<org>/specs/<KEY>/oddities`, beside **Open points**) lists them: what the product does, why it looks
wrong, who relies on it, where the code does it, and whether it **stays** or is **fixed**, until when. Whoever changes
that code later is told, before the change is approved and while it is built.

Nobody searches for who relies on something. A person says it, in the team's own words.

## What is on the list

It is a view of the [open points](open-points.md), with two of their kinds. Each has a key (`OP-12`), an owner, a date, a
history and a page of its own, and is decided, dismissed and opened again as any point.

| Kind | What it is |
| --- | --- |
| **Oddity** | Something the code does and no rule of a feature says. It names up to ten **places** in the code: a file, whole or with one to 20 of its lines |
| **Rule that looks wrong** | A rule of a feature document that something speaks against ([RUL-4](open-points.md#a-rule-that-looks-wrong)). Its places are its own lines of code |

Both have **Who relies on it** (at most 1,000 characters): a group, a system, a partner. Everyone who can open the
project reads it, so it is the wrong place for a person's name.

**The places** are read from the repository's host when somebody names them. A file or lines that are not there refuse the
entry (422 `source_refused`, `details.places` says which and why); a host that does not answer does not, and the place then
says that it could not be read. The lines are shown as they were then, with credentials masked, and
[follow the code after a push](#after-a-push). **An entry counts for its whole file**: whoever changes another line of it is told too.
An entry without a place warns nobody, and its page says so. A [guest](guests.md) of the project reads that there is a place, not which,
and names none.

**Not twice.** The same words, or the same lines of the same file, are named with a way to the entry that is there,
whatever became of it (409 `open_point_exists`). A person can add it all the same; an agent gets that entry as its answer.

## Where they come from

- **By hand**: **Add an oddity**, for everyone who may comment (`document.comment`). A rule that looks wrong is added from
  the section **Rules** of its feature.
- **From the agent**: **Find oddities** opens a chat with the skill of that name ([skills.md](skills.md#find-oddities)). It
  looks for fixed positions in files and messages, unusual rounding, special cases for one customer number, and misspelled
  values that leave the system. Each is a **proposal** with the lines that show it; a person accepts or dismisses it.
  An agent never decides, and does not guess who relies on something: it says so only when a source or the code does.

## Keep or fix

For people who may edit the project's documents (`document.edit`). Both answers also ask who relies on it and until when.

| | |
| --- | --- |
| **Keep it** | It stays on purpose, and why. With **It stays until**, the entry says when that day is over |
| **Fix the code** | What is right, and why. A [bug](tests.md#bugs) is filed with what the product does today, its files, what is right and the way back. The entry is done when the bug is resolved; when it is declined, the entry says so. **Fixed by** is the day by which it is to be fixed |
| **Not known yet** | It stays open; who finds out and until when are needed |

The bug says *that* somebody relies on it and names the entry, never who. After the decision an editor can still change who
relies on it, the places and the date (**Change who relies on it, and where it is**); the rest is opened again first. When the day of
**It stays until** comes, its owner is asked to look again, once for that day; without an owner, whoever added it. It stays until somebody
answers.

**A test that holds it.** Under what is kept stands **Plan a test that holds it**, for people who may write work items. It
makes one work item, once: a test of what the product does today, on the lines of the entry, as
[Hold today's behaviour](hold-behavior.md) asks for one of a rule. A coding agent or a person then writes it.

**After 30 days without a decision** an oddity is also on the list of open points, until somebody decides it. Before that
it is only on the page Oddities, so that a search which finds twenty candidates does not bury the questions that wait.
Oddities never keep a document from being approved.

## Do not touch

What is accepted and not to be fixed is a **"do not touch"** (MAP-5) at the piece of the system whose code it is in. It is seen in three
places, and each one reads the entry itself, so all of them say the same:

1. **In the design.** A block "Do not touch" stands at the top of the design document of its piece, in the card of a component, and on the
   component's page: the name, why it stays, who relies on it, the file and lines, and **Read why**.
2. **On the map.** The box has a sign, the list at the left has the group **Do not touch** with its number, and
   [the line at the lower end](design-documents.md#in-the-web-app) says the name, why, and who found it and when. The page of a box has it too.
3. **In what the builder is handed.** The brief of every work item that touches the file has it, and the agent that checks the work reads it there
   too. The comment on the pull request names it when the file is changed ([Who is warned](#who-is-warned)).

**Mark as do not touch.** Whoever may add an entry marks it where they read it:

| Where | How | What the form knows already |
| --- | --- | --- |
| A passage of a design | Select the text, then **Mark as do not touch** in the small bar at it (under **More** where the bar is short) | The passage is the name. The files that its links name are the places |
| A file or lines of code | **Mark as do not touch** beside the file: on the page of a box of the map, in the Sources of a rule, at the place of a difference | The file and its lines. A folder waits for the name of its file |
| A [difference](drift-checks.md#differences) | **It is not a difference**, then **The code must stay as it is: do not touch** | The reason of the answer, and the lines of the difference |

Only the name and why it stays are asked for. Who relies on it, until when, and who looks after it can be added. When something is
known of the same lines the form names it, and you add yours all the same or not. Whoever may only comment adds it as "not
decided yet", and somebody who may edit decides.

**Where it belongs.** On the [map](design-documents.md#the-map-of-the-system) and in a design document it stands at the smallest piece
that has the file: the piece that names the file, or the folder nearest above it, in its `code`. One with files in two pieces stands
at both. What is in no piece belongs to the whole system. Nothing is written into the document: decide that it is to be fixed, or
dismiss it, and it is gone there. On the new page of a design the entries of the document are one of the facts
[in the line under its name](editing.md#what-there-is-to-know-of-a-document-in-one-line), which a press opens; those of a component are in its card.

**A difference that must stay.** When a [drift check](drift-checks.md#differences) finds that the code does something else than the
documents, and it has to, the answer "It is not a difference" can say that **it must stay**, with a name and, when they are known, who relies
on it and until when. That makes an entry at the lines of the difference, kept for the reason of the answer. One that is there
for the same words or the same lines is taken instead of a second one; one that is to be fixed says the opposite, so the answer is refused with its
key. The difference shows the entry. When the answer is taken back the entry stays: it was somebody's decision about the code.

**The same difference is not found again** while each side says what it said, also not in the next pull request. When a side says something else,
it is asked again.

**Who sees where it is.** The name and the reason are for everybody who can read the designs. Files and lines are only for those who may open the
repository; the others read that it is in code which they cannot open. A guest reads no places.

## After a push

A push to the default branch moves the places of a "do not touch" with their code, on every Git host.

| What the push did | What becomes of the place |
| --- | --- |
| The lines stand elsewhere, or the file has another name | It is there now |
| Other lines stand in their place | It has the new lines, the history says so, and its owner is asked whether it still holds |
| They are gone, and no other file of the push has them | It is marked as gone, and they are asked, once. When a later push brings them back, it is there again |

Asked is the owner, or without one whoever added it, and whoever stands in for them. The message
names the project and the key only. An entry that is to be fixed is not followed: its bug says when the code changed.

## Who is warned

Whoever changes the code is told of every entry that a person accepted: kept, to be fixed, or not decided yet. Not of a
proposal nobody looked at, of one that was dismissed, or of a fix that is done.

- **The person who writes or approves the spec.** The [impact report](impact.md) has the group **Looks wrong, and somebody
  may rely on it** above all others: the entries in a file that the change touches, or whose rule it changes, each with
  what was decided and who relies on it. They are marked as looked at or not affected as any entry, and an entry that says something else since is open again.
- **The person who takes up a work item.** Its **Context** lists them, and so does the dialog that starts a cloud run.
- **The coding agent.** What it is handed has a section "Kept on purpose" with one line for each: "Kept on purpose: OP-12,
  The order export has the customer number after the total. In `src/export/orders.ts`, lines 2 to 4. Who relies on it: …", with
  the instruction to leave them as they are, and to stop and ask when the work cannot be done without changing one. It
  is part of the item's brief, so every way of handing an item over has it: a [cloud run](run-in-cloud.md), the MCP server, a copied brief.
- **The person who merges.** The [drift check](drift-checks.md#what-the-check-says) names in its comment, under **Do not touch**, each one in a file
  that the pull request changes, with its lines, and says whether it changes these lines or others. It is told, never blocked: the check stays a success.
- **The item that fixes it.** When the bug of the decision "to be fixed" is planned in the item (its page **links** it), the
  entry is not among those to leave alone. The brief has it under "What this item puts right", with what is right and who
  relies on how it is today, and the item's page and the dialog say **Fixed by this item**.
- **The item that changes its rule.** When a criterion of the item changes the rule that an entry is about, and nobody
  decided that it stays, the brief has the entry under "What looks wrong and changes with this item", and the item's page and
  the dialog say **Changed by this item**. An entry that is kept on purpose stays among those to leave alone, also when the
  spec changes its rule: the agent stops and asks, because the spec and the decision say different things.

For a work item these are the entries in files that the item's text or its spec's design names, those of rules the spec
changes, those in the spec's newest impact report, the one whose test the item is, and those that the item fixes. At most 20, the nearest first. An entry of
another project on the same repository counts too, for people who may open that project.

## Who may do what

| | Needs |
| --- | --- |
| Read the list, who relies on what, and the warnings | a role on the project (`project.view`) |
| Add an oddity, change one's own until it is decided, comment | `document.comment` |
| Accept, decide, dismiss, open again; change who relies on it later | `document.edit` |
| Plan the test | `workItem.write` |

Somebody with a role on [a part of the project](areas.md) only sees no open points, so no oddities and
no warning either.

## API

The routes are those of the [open points](open-points.md#api), with these additions:

| Route | |
| --- | --- |
| `GET /?view=oddities` | both kinds. Without `view` and `kind`, an oddity without a decision is left out until it is 30 days old |
| `POST /` | `kind: "oddity"`, `title`, `note?`, `reliedOnBy?`, `code?` (`{ repository?, path, lineFrom?, lineTo? }`, at most 10), no `sides`; `keep?` (`{ reason }`): added and kept in one step, needs `document.edit` |
| `PATCH /:number` | `reliedOnBy`, `code` |
| `POST /:number/decisions` | `keep` and `fix` take `reliedOnBy` and `dueOn` |
| `POST /:number/test` | `{ updatedAt }`: the work item of the test, once; `Idempotency-Key` |

What stands beside a design is read with `GET …/design-map/marks?documentId=` or `?component=` (`specs.designMap.marks`). A difference is
answered with `mustStay: { title, reliedOnBy?, until? }` beside `not_a_difference` and its `reason`.

Agents read them with `list_open_points` (`kind: "oddity"`), propose them with `propose_open_point`, and see them in
`get_spec_impact` and `get_work_item` ([mcp.md](mcp.md)). Who relies on something, the reason and the words of an entry are
never in a log, an audit entry or a metric.

The kill switch is `specs.oddities` ([kill-switches.md](../runbooks/kill-switches.md#specsoddities)); `specs.open_points`
turns the page off too. The columns are in `open_points`, the places in `open_point_code`
([database.md](../cloud/database.md)). The code is `apps/platform-api/src/specs/open-points/` (`oddities.ts`,
`oddity-rows.ts`, `oddity-brief.ts`, `oddity-follow.ts`, `warned.ts`) and `apps/web/src/specs/open-points/`.
