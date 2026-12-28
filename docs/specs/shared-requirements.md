# Shared requirements: one requirement, used in several projects

Twelve projects have to end a session after twelve hours, because the security team says so. Copied by hand, the sentence stands
twelve times in twelve wordings, and nobody knows where when it becomes fourteen. SGN-6 lets one project say "this is for others
too", lets the others put it in as a requirement of their own, and asks each of them when it changes.

Each project **has the whole text** in its own document. It is a requirement there like any other: people approve it, tasks and
tests name it, and a coding agent reads all of it, not a pointer to a project it cannot open.

**What it does not do:** nothing changes a text by itself. A new version is a suggestion in each project until somebody there
accepts it.

## Share a requirement

Open a requirements document, select **For other projects** in its menu, under **Take it with you**, and choose the requirement. The place of the cursor is
chosen already. This is for the project's Owners and Admins, because everybody who can open the project can then copy the text
into other projects, where people read it who cannot open this one. The dialog says so.

A good home for such requirements is the documents of a [programme](programmes.md), or a project that everybody can open. Any
project can share its own.

What is shared is plain text: a requirement with its story, its criteria and their formatting, up to 20,000 characters. One with a
picture, an embedded file or a link into the project is refused, because the others could not open it. So is an ID that the document
uses twice.

**Shared requirements** under **Features** lists what the project shares (`…/specs/<KEY>/shared-requirements`): those with
something to do first, the withdrawn ones last. A project can share 200.

## Put it into a spec

In the requirements of a spec, select **Insert a shared requirement**. The window lists what the other projects share that you can
open, those of a programme you are in first. Search by words of the title or the text, by ID or by project, read the text, and select **Insert**.

- It goes in after the last requirement, **with an ID of its own**: the next number of the document, or the next ID of the spec
  where the project gives [requirement IDs](checks.md#requirement-ids). Its criteria are numbered as this document does.
- A [source](sources.md) stands beside it that names the project, the ID there and the version: "SEC REQ-SEC-003: Session timeout
  (v2)".
- Who may only suggest, or has **Suggesting** on, gets a suggestion with the same text. The source counts from the moment somebody
  accepts it.
- It can be changed like any text. Wording it for this project is no problem: the source still says where it came from.

## When it changes

The document of the project that shares it can change without anybody hearing of it. Its page says "Its document says something else"
then, with the words that differ, and an Owner or Admin selects **Publish version 3**, at best with a line about what is new.

Each place that uses it then has two things:

- an entry in [**Sources to check**](sources.md#sources-to-check), with what was, what is now and the line about it. The people who
  look after the document are told once;
- a suggestion in the document that makes the same change there. Only the words that changed are suggested, so what the project
  worded for itself around them stays. Where the document words the changed sentence itself, the suggestion brings the new sentence
  for somebody to compare.

An approved document gets both too. It has to be reopened before the suggestion can be accepted.

| Answer | What it does |
| --- | --- |
| Accept the suggestion | The text changes and the place has the newest version |
| **Suggest the new text** | Prepares the suggestion once more, when it was rejected or could not be made |
| **The text here says it already** | The text stays, and the place has the newest version |
| **Different on purpose…** | The text stays. The reason, with your name, is read by the project that shares it. The next version asks again |

Answering needs the right to edit the document, on an approved one too: it changes no text. A suggestion that was only prepared goes
away once somebody answers without it. Rejecting a suggestion does not answer: the place stays open.

When two people answer at once, the first answer counts. The second person reads that somebody was first, and keeps the reason they
typed until they close the window.

## Where it is used

The page of a shared requirement says **8 taken over, 3 open, 1 different on purpose**, and lists the places below: the project, the
spec, the requirement there, the version it has, and why it is different. The numbers count every place. A project you cannot open is
**only counted**: "3 more projects use it that you cannot open", without a name.

## Withdraw it

**Withdraw** stops the sharing: nobody can insert it any more, and each place is asked. **Keep it here** makes it the project's own
requirement for good. **Suggest taking it out** makes a suggestion that removes it. Until somebody decides, the text stays. Publishing
the requirement again shares it again, as the next version, and the places that kept it are asked about that one too.

Nothing is asked when the project that shares it is archived or deleted. The places keep their text and the name of the project.

## Who may do what

| | Needs |
| --- | --- |
| See what a project shares and where it is used | a role on that project |
| Share, publish a version, withdraw | Owner or Admin of that project |
| Insert into a document | to suggest in the document, and to open the project that shares it |
| Answer | to edit the document; a suggestion: to suggest in it |

**Somebody who cannot open the project that shares it** reads the text, the version, what changed, and the project's name, because
that is written in their own document. There is no link, and they can still answer. This is also how it is for somebody who loses the
access later: the text is theirs. [Guests](guests.md), people with one [part of a project](areas.md) and people a document is shared
with see the source and share or insert nothing.

## In files and for agents

- A downloaded file has the text as it stands in the document. A [Word or PDF file](word-and-pdf.md) with **Sources** names the
  project, the ID and the version too.
- In a repository, `sources.json` names it as `"shared": { "project": …, "requirement": …, "version": … }`
  ([repository.md](repository.md)). An import keeps the name and does not follow the requirement: in another
  organisation the same ID may be another requirement.
- An agent reads the text with the document's other requirements, and is told which of them are those of another project, in
  which version, and whether a newer one waits (`sharedRequirements`, [mcp.md](mcp.md#read_spec_document)). It can neither
  share nor answer.

## For developers

- **Tables** (`0312_shared_requirements.sql`): `shared_requirements` (one for each place that is shared, with its last version and whether
  it is withdrawn), `shared_requirement_versions` (the texts) and `requirement_source_shared` (one for each place that uses it: the
  version it has, the answers, and its own copy of the name).
- **How a place stands is worked out, not stored**: from the version it has, the last version and the answers
  (`stateOf` in `apps/platform-api/src/specs/shared-requirements/store.ts`). A new version writes one row, however many places
  there are.
- **The numbers of all projects** come from the function `shared_requirement_places`, which gives ids and states, never a name.
- **The job** `specs.shared_requirement.follow` tells people and prepares the suggestions, 40 places a run. It can run twice.
- **The text rules** are pure: `@nexgile/spec-model/shared-requirements` (what may be shared, which ID and level it gets) and
  `@nexgile/spec-editor/block-changes` (a change of one text applied to another one).
- **Routes**: `specs.shared.*`, in [apps/platform-api/README.md](../../apps/platform-api/README.md#shared-requirements).
- **Kill switch**: `specs.shared_requirements`, in [kill-switches.md](../runbooks/kill-switches.md#specsshared_requirements).
- **Web**: `apps/web/src/specs/shared-requirements/`; the journey is `apps/web/e2e/specs/specs-shared-requirements.e2e.ts`.
