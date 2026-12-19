# Features

A spec is a **change**: it says what to build or fix, it is approved, its work items are done, and then it is
finished. A **feature document** is the **current truth**: what one feature of the product does today, written so
that someone who was not in the room could build the feature from that document alone. A project keeps both. Each spec
names the features it changes, and when the spec is finished the agent suggests the edits that bring each of those
features up to date. Nothing changes in a feature until a person accepts the suggestions, so the features stay what
the team agreed, and the specs stay the record of how they got there.

The web side is `apps/web/src/specs/features/`; the API is the "Feature documents" section of
[`apps/platform-api/README.md`](../../apps/platform-api/README.md#feature-documents) (DOC-1, issues #693 to #696).

## The Features tab

A project's **Features** tab (`/o/<org>/specs/<KEY>/features`) lists its feature documents by title, with the file each
one becomes in a repository (`.nexgile/features/<name>.md`) and when it last changed. Everyone in the project sees the
list. People who may create specs (Editors and above) see **New feature** and **Rename** on each row; Admins and
Owners also see **Delete**. A project holds at most 200 features: at 200 the page says so and New feature is off
until one is deleted. The list follows changes made by others (another tab, another person) without a reload: a
new or renamed feature shows within seconds, and one that was deleted is gone within a minute.

**New feature** asks for a title and a name. The name follows the title (lower-case letters, digits and dashes) until
you change it, and the dialog shows the file it becomes. A title in a script without Latin letters, such as "支払い",
gives no name: type one. A name another feature of the project has, or had until it was deleted in the last 30 days,
is refused under the name. Create opens the new feature in the editor. A double click creates one feature.

A new feature starts with five sections, each with a line of guidance in italics to replace:

| Section | What goes in it |
|---|---|
| Overview | What the feature is for, who uses it and where it starts |
| Terminology | The words the feature uses, and what each one means here |
| Requirements | What the feature does today, one requirement a line |
| Behaviour and rules | How it behaves in each case: limits, errors, who may do what, and what happens at the edges |
| Out of scope | What it does not do, so nobody assumes it |

## A feature's page

A feature's page (`/o/<org>/specs/<KEY>/features/<name>`) is the editor every project document has: editing together,
Suggesting, comments, the History tab with named versions, and the Checks tab. Its side bar adds a **Changes** tab,
which lists the specs that change the feature, newest link first. Each one shows:

- the spec's title, linked to the spec, and its type;
- where it stands: **Open** with how many of its work items are still to do, or **Finished on** its date;
- what its latest finish did to the feature: queued, the agent at work, **The agent suggested 3 changes: see the
  Suggestions tab**, **The agent found nothing in this feature to change**, or **Not updated automatically** with the
  reason (the table below).

The tab reads the list again when something in the project changes, and every 15 seconds while an update is queued or
running. Viewers and Commenters see the tab as everyone else does; it changes nothing.

## Linking a spec to its features

- **New spec** lists the project's features under **Features** once the project has one. Tick the ones the spec
  changes.
- A spec's header has a **Features** field: the features it changes, each linked to its page, or "None". People who
  may edit the spec's documents (Editors and above) see **Edit**, which opens the same list and saves the whole set.
  When two people change it at the same moment, one of the two sets is kept.

A spec changes at most 20 features; past 20 the other boxes are off. A feature that is deleted drops out of every
spec's list; the specs themselves are kept.

## When a spec is finished

A spec is **finished** when every phase of its flow is approved and every one of its work items is Done or Canceled,
with one Done at least. A Quick spec has no phases, so its work items decide. When a spec turns finished, the agent
runs once for each feature it changes: it reads the feature and the spec's documents (its requirements or bug analysis,
then its design) and answers with the feature brought up to date. The answer becomes **suggestions** on the feature,
from the agent and labelled with the run, which a person accepts or rejects in the Suggestions tab like any other. A
feature the spec did not change gets no suggestion.

- The agent writes the feature as it works now, in the present tense, and keeps everything the spec did not touch. A
  requirement the spec removes is not just dropped: a line in italics says why.
- A bugfix spec changes the feature only where its expected behaviour changes. A fix that restores what the feature
  already describes changes nothing.
- It runs once per finish. Reopen a phase or a work item and finish the spec again, and it runs again; finishing it
  the same way twice does not.
- The update runs as the person whose change finished the spec (else the spec's author), on the organisation's shared
  AI connection, and counts toward the organisation's daily agent cost and job limits. More in
  [agent-jobs.md](agent-jobs.md#feature-updates-when-a-spec-is-finished).

### Not updated automatically

When the agent did not update a feature, the Changes tab says **Not updated automatically** and why. The finish is
still recorded, so the spec shows as finished with its date either way.

| What the Changes tab says | Why | What to do |
|---|---|---|
| Automatic feature updates are turned off. | The `specs.feature_updates` switch is off. | Update the feature by hand. |
| Agent suggestions are turned off for this organisation. | The `specs.agent_drafting` switch is off. | Update the feature by hand. |
| The agent had no AI connection it could use, and the other messages of an agent job | The agent job was refused or failed ([when the agent cannot start](agent-jobs.md#when-the-agent-cannot-start)). | Fix the cause (an owner or admin sets up the organisation's AI connection), then update by hand or ask the agent. |
| The organisation's agent cost limit was reached. | Its daily agent cost limit. | Wait for the next day, or update by hand. |
| The organisation's limit of agent jobs was reached. | Its limit of agent jobs. | Wait until the limit resets, or update by hand. |
| The person the update ran as may no longer edit this feature. | Their role changed or they left. | Update by hand. |
| The feature is approved: reopen it to let the agent suggest changes. | An approved document takes no suggestions. | Reopen it, then update by hand. |
| The feature is too large for the agent to read. | Past the agent's limit for one document. | Split the feature, or update by hand. |
| The spec was reopened before the update ran. | A phase or a work item was reopened. | Finish the spec again: that runs a new update. |
| The spec was deleted before the update ran. | | Nothing, or restore the spec and finish it again. |
| The feature was deleted before the update ran. | | Nothing, or restore the feature. |
| The feature or the spec changed before the update ran. | The link between them was gone when the agent job was made. | Nothing, or link the spec again and update by hand. |
| Another agent job on this feature was still running after ten minutes. | The update waited two minutes at a time, six times. | Update by hand once that job ends. |
| Nobody could be named to run the update. | The person and the spec's author have both left. | Update by hand. |
| The agent job could not start. | Anything else. | Update by hand. |

## In a repository

The repository export ([repository.md](repository.md)) writes each feature to `.nexgile/features/<name>.md`, the
document's text byte for byte, whatever the repository's specs and steering folders are. The export includes them
with the product, steering and design documents and the skills.

The import reads them back. Each `.nexgile/features/<name>.md` goes to the feature last synced from that path, else to
the feature of that name, and is planned like any document (unchanged, the repository's side, merged, or a conflict to
resolve). A file with no feature of its name becomes a new feature, titled by its first `# ` heading (its name when it
has none). Files in a folder under `.nexgile/features/`, and files that are not `.md`, are left alone. A file name the
name rule refuses is `invalid_name`, a file over 256 KB is `too_large`, and a new feature whose name a feature deleted
in the last 30 days still holds is `name_reserved`.

Once a feature has been exported, its name is its file name in the repository: Rename then changes its title only, and
a new name is refused.

## The feature tree

Features can sit under other features: "Saved cards" under "Checkout", "Card token" under "Saved cards", and so on,
five levels at most. Each feature keeps its place among the features beside it, for everyone in the project, until
someone moves it.

- A new feature goes last at the top level.
- A feature cannot go under itself or under one of its own sub-features, and a move that would take it or its
  sub-features past five levels is refused. The answer says why: "The feature cannot go there."
- When a feature is deleted, its sub-features move up to where it was: under its parent (or at the top level), in
  its place among the features there, in their order.
- Moving a feature changes neither its text nor when it was last edited.
- Under each feature are the specs that change it, open ones first, and each feature and spec says how many comment
  threads hold a comment you have not read yet. A thread counts until you open it, and again when someone else
  answers.
- The agent can propose a move in the chat ("put Saved cards under Checkout"). Nothing moves until you confirm it, and
  it is refused if the tree changed since in a way that no longer allows it.
- **Copy project** keeps the tree of the features it copies.

The features a project had before the tree came were put in the order of their titles.

## Renaming and deleting

**Rename** changes the title, and the name while the feature has never been exported. **Delete** (Admins and Owners)
asks first. The specs that changed the feature are kept, the feature drops out of their lists, and its name stays
reserved for 30 days.

## Who can do what

| | Owner, Admin | Editor | Commenter | Viewer |
|---|---|---|---|---|
| See the Features tab, a feature and its Changes tab | yes | yes | yes | yes |
| Comment and suggest on a feature | yes | yes | yes | |
| Edit a feature, accept its suggestions | yes | yes | | |
| New feature; link a spec to features (New spec, Edit in the header) | yes | yes | | |
| Rename a feature; move it in the feature tree | yes | yes | | |
| Delete a feature | yes | | | |

The server checks each of these; the page only hides what a person may not do. Another organisation's people never see
the project's features.

## Limits

| What | Limit |
|---|---|
| Features in a project | 200 |
| Features a spec changes | 20 |
| A feature's text | 256 KB |
| A name | 64 characters: lower-case letters, digits and dashes, starting with a letter or digit |
| A title | 200 characters |
| Levels of the feature tree | 5 |
| Specs listed under a feature in the tree | 50 (with the whole number) |
| Specs listed in a feature's Changes tab | 1,000 |
