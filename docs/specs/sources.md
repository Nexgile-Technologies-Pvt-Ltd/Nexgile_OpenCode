# Sources of a requirement

Where a requirement comes from: the file, the version of the file and the sentence it rests on (TRC-1). A source is
attached to a place of a spec document and kept with it, so "Which version of the policy led to this requirement?" has
an answer in the document, not only in the note of an old suggestion.

## What a source is

- **Its place** (`anchor`): an acceptance criterion or a requirement by its ID as the document writes it (`1.2`, `3`,
  `REQ-CHK-003`, `AC-CHK-003.1`, `E2` in a bug report), or any other heading of any spec document by its slug after a
  `#` (`#payment-rules`). A number that the text uses twice names its places in their order: the first is `1.2`, the
  second `1.2~2`, the third `1.2~3`. Whoever adds a source says which one is meant (`1.2~1` for the first); the bare
  number is refused (`anchor_repeated`).
- **What it names:** a knowledge file of the project or of the organisation, a file attached to a chat, a web page, a
  work item, a comment, what a person said ("Decided by the head of support on 3 March 2026"), a ticket copied from Jira or Azure
  DevOps or a comment of it ([jira.md](jira.md#comments-and-attached-files)), a frame in Figma
  ([figma-frames.md](figma-frames.md)), a row of a configuration table ([config-tables.md](config-tables.md)), what was
  measured of the system that runs today, for a target that was set from it ([measurements.md](measurements.md)), a
  requirement that another project shares ([shared-requirements.md](shared-requirements.md)), what was
  seen on a screen of a program whose source is lost ([lost-programs.md](lost-programs.md)), or lines of code of a connected
  repository ([rule-evidence.md](rule-evidence.md)). Of a picture, a source can name the **part** it rests on, "picture, button Approve", with
  where that is in the picture ([ask-the-agent.md](ask-the-agent.md#from-a-picture)). A place can also name an
  **open point** that concerns it ([open-points.md](open-points.md)), an assumption marked as one; once that is decided or
  confirmed, its decision stands there instead. An assumption that was wrong stays named until the text is changed. Only the point's own page puts it there and takes it away. With them stands why the agent **concluded** a rule of
  a feature that no line of code says ([rule-evidence.md](rule-evidence.md#read-concluded-or-confirmed)): it is listed
  with the place, and is not counted as a source. What somebody wrote when they **changed the code** of a rule becomes a source
  with **Keep as source** under the answer to **Why?** ([rule-evidence.md](rule-evidence.md#why-a-rule-is-as-it-is)), and only there.
- **What people wrote of the project itself** (only by an agent, for [a product without code](recovery-runs.md#a-product-without-code)):
  its description, a product page, or an answer that the person gave in Get started. It is a source of the kind "what a person said", with the name of the
  text and its heading, or with who answered and when. The server finds the words in the text of that moment and keeps them; a later change of the text
  does not change the source, and it is not looked for again.
- **The words it rests on**, for a file: at most 1,000 characters, found by the server in the text of the file's version
  (`packages/spec-model/src/quote-find.ts`). Spaces, line breaks, hyphens, soft hyphens, Markdown's marks, a table's
  bars and capitals do not count; every other sign does, so `5-10 days` is not found in `510 days`, nor `10 days` in
  `5-10 days`. The source keeps the file's own words, the version and the headings above them. Words that are not in
  the file never become a source. A web page is not read: its quote is what the person or the agent says.
- A source never changes the document or its Markdown, and is never edited: another sentence is another source.

## Who may do what

| | Needs |
| --- | --- |
| See the sources of a document or of a version | `document.read` |
| Add or take away a source | `document.edit` (nobody on an approved document: reopen it first) |
| Add one to a suggestion of one's own that is waiting | `document.suggest` |

What a source says is shown only to people who may open what it names, checked at every read, so losing access later
counts. Anyone else gets its place, its kind and its date, and nothing more:

- a knowledge file: `knowledge.read` where the file is now (a role on its project; every member for an organisation's
  file). A deleted file keeps its name, version and words for the people of the document's project. When the file had to go
  because its original was deleted, or for legal reasons, they go too, and the source says since when
  ([removed-files.md](removed-files.md#what-goes));
- a work item or a comment: a role on the project (a comment on the same document: everyone who reads the document).
  The text of a comment is read when the source is shown, so a deleted comment leaves none; one that an agent or an
  automation wrote for somebody says so ("Comment by Ben's agent");
- a file attached to a chat: the person whose chat it is;
- a web page or a statement: everyone who reads the document;
- lines of code, a frame in Figma with its pictures, a copied ticket with its comments, what was measured, and an open point: a role on the
  project;
- a requirement of another project: everyone who reads the document, because its text stands there. The link to that project
  is only for who can open it;
- the reason of a change: a role on the project, and where the organisation lets agents read only what a person can open at
  the Git host, only who can open the repository.

## On the page

**The marks.** On the page of a spec's document, and of every other document of the project, a small page with the
number of sources stands after each requirement, criterion and heading that has one. It is drawn beside the text and is
never part of it: it is not in the Markdown and not copied. A press on it (or Tab to it and Enter) opens the
section **Sources** at that place. A mark says "2 sources: Criterion 1.2" to a screen reader. A source that somebody else adds appears within
two seconds, in every open tab.

**The section Sources** lists the sources by place, in the order of the text; a place's name leads back to it in the text.
Each source shows the file with its version, the headings and the quote, who named it and when, and says when:

- the file has a newer version now, or was deleted;
- the file changed so that the quoted passage says something else now, or is gone: the passage **as it was** and **as it is
  now** beside each other, the words that differ marked, with **Still right** ([below](#sources-to-check));
- somebody looked at it after a change: who, when, and their note;
- the file is a draft or was replaced, or looks like it ([knowledge.md](knowledge.md#draft-valid-or-replaced)). The mark in the text has
  a dashed line then and says it to a screen reader, and the Approve dialog counts these places;
- how much the file counts, **Approved**, **Working material** or **Conversation**, as it is now
  ([knowledge.md](knowledge.md#how-much-a-source-counts));
- the text of the place was changed after a suggestion's source was named;
- the source was found in the note of an old suggestion, or came with an import;
- lines of code are not checked yet, or are not what the file says, or a push changed them or took them away: the old and
  the new lines stand beside each other, with **Still right** and **No longer right**
  ([rule-evidence.md](rule-evidence.md#sources-to-check));
- a frame in Figma changed or is gone: its picture as it was and as it is now, with what is different in words
  ([figma-frames.md](figma-frames.md#when-a-frame-changes));
- a later export of a configuration table has another value in the cell, or no such row: both values with the days of their
  exports ([config-tables.md](config-tables.md#when-the-values-change));
- what a target rests on was measured again and got worse, or is beyond the limit: the values of then and those since, with
  **Still right** ([measurements.md](measurements.md#a-second-file));
- the project that shares a requirement published a newer version, or withdrew it: what was and what is now, with the
  [answers](shared-requirements.md#when-it-changes) in place of **Still right**;
- a ticket, or the comment, does not say the words any more, or is no longer in the copy. The source keeps the words, and its
  link still leads to the comment in Jira;
- the reader may not open it: "A source you cannot open", with its kind and its date only.

The file's name opens the version it was read from with the quote marked, on its page in a PDF
([knowledge.md](knowledge.md#the-text-of-a-file-and-the-address-of-a-passage)). "picture, button Approve" opens the picture with that part
marked. Sources that wait with a suggestion
stand below, under "Waiting with a suggestion". While an old version is shown in place of the text, the marks and the
section are those of that version.

**Add source** (in the section, in the document's menu under **Add to the text**, and in the bar at selected text; the place of the cursor is
chosen already) asks for the place and for what
it rests on:

| Kind | What is chosen |
| --- | --- |
| A knowledge file | the file by its name, then one of its sentences by its words (`GET …/knowledge/:fileId/quotes`), so the quote is always one that stands in the file |
| A web page | its address, a title and the words, which the person copies: Nexgile does not open the page |
| A frame in Figma | its link, of a file that the project reads ([figma-frames.md](figma-frames.md)) |
| A row of a configuration table | the table, then the row by one of its values, then the column with the value ([config-tables.md](config-tables.md)) |
| A work item | by its key or title |
| A comment of this document | by its words |
| What somebody said or decided | one sentence: who decided what, and when |
| A ticket in Jira or Azure DevOps | the ticket's key (`SHOP-14`, `#1234`), or the address of a comment (**Copy link to comment** in Jira), and the words, which must stand in the copy ([jira.md](jira.md#comments-and-attached-files)). Offered where tickets are copied into the project |

People who can only read or comment, and people the document is shared with, see the marks and the section and add nothing.
An approved document shows its sources and takes none: reopen it first. Removing a source asks once; versions saved until then still show it.

## From the sentence to the test

Each criterion has its number in the margin of the text. A press on it opens the
[map of that criterion](connections.md#the-line-of-one-criterion), where its source is the first step of a line: the meeting or the file,
the criterion, its design, the work item, the pull request, the code, and the test that proves it.

1. Press the number, for example **1.3**. The criterion is marked in the text.
2. Press the box of the source. The sheet shows the words, and for a transcript who said them and at what time. **Play from 12:36** plays the
   recording from that sentence on, when it is still kept and you may hear it.
3. Press the box of the code for its lines, or the box of the test for its last run with the evidence.

A criterion without a source has the box **No source** with the button **Who said it?**, which opens **Add source** at that place. Two
sources are two boxes. One whose file was withdrawn or deleted has an orange border and says so. The address in the browser leads whoever you send it to
to the same map, as far as they may read what is in it.

## In a repository

An export writes the sources of a spec into `sources.json` beside its documents, and those of the features into
`.nexgile/features/sources.json`; an import reads them back ([repository.md](repository.md#sources)).

## Sources the agent names

The agent says itself what its text rests on, with the sentence it copied from the file:

- **In a chat, and for any program that may suggest** (`sources` of `suggest_spec_change`, and of `propose_document` for
  a new document; [mcp.md](mcp.md#suggest_spec_change)): up to 50 a call, each with the place, the file (a knowledge
  file, or one attached to the person's chat), the heading and the quote; or a copied ticket with the number of a comment and the
  quote (JSY-3). The server looks each quote up in the file
  with the person's rights before it writes anything. One that is not there, a file the person may not open, a place
  that the text does not have, a number that the text has twice, or a place that the suggestion leaves as it was (the
  template's own `1.1`, when the agent's `1.1` is not a criterion) refuses the whole call with `source_refused`; the
  answer names each refused source and why, so the agent corrects it, or leaves it out, and calls again.
- **In a draft or a refine** ([agent-jobs.md](agent-jobs.md#what-the-agent-sees-and-keeps)): after the document, in a
  `sources` block of one JSON line per source, at most 300. There is nobody to correct one, so a source that is not
  what it says is left out and the log counts it by reason (`specs.agent_job.sources`), without a word of it.

The agent is asked for sources only where there is a knowledge file the person may read; other prompts are as they
were. A requirement's text then has no citation in brackets: the source stands beside it.

A source named with a suggestion **waits with it** (`state` `proposed`):

| The suggestion is | Its sources |
| --- | --- |
| accepted, alone or with others | count from then on, in the transaction of the decision, at the place the text has now; the same source of the same place from two suggestions counts once |
| taken back after it was accepted (the change that a [finding](comments.md#take-the-offered-change) offered) | count no more, as if the person had taken them away; an older source that gave way to one of them counts again |
| changed by a person, then accepted | the same, marked **changed after the source was named** (`changedAfterNamed`) |
| rejected, withdrawn or outdated | are deleted |

The sources of a proposed document wait in the chat's answer, which shows how many there are and never their quotes.
**Create** checks them again as the person and gives each to the suggestion of its section; those that no longer hold
are left out and counted (`applied.sourcesLeft`).

### Suggestions from before

Until then the agent wrote `(Source: <file>, <section>)` into its text and into the suggestion's note. The daily job
`specs.sources.from_notes` (`apps/platform-api/src/specs/sources-from-notes.ts`) reads the notes of accepted suggestions
made before there were sources, and attaches the file with that exact name to the place that rests on it: `origin`
`note`, shown as **found in the note**, with the section the note gives, the version the file had then, and no quote,
since nobody checked one. A file renamed, deleted or added since, and text that is gone, give no source. It runs any
number of times without adding one twice, and never brings back one that a person took away.

## When the text changes

Each time the document's Markdown is stored, its sources follow their places in the same transaction
(`followRememberedAnchors` in `packages/spec-model/src/source-anchors.ts`): a criterion that gets another number, moves
under another requirement or is reworded keeps its sources. A criterion that is **split in two** has them at both parts, and once again when the
parts are joined (`splitSourceAnchors`). A deleted criterion keeps them out of sight and gets them
back when its words come back (an undo, a cut and paste); its neighbour never takes them over with its number.

A version ([versions.md](versions.md)) lists the sources that counted when it was written, each at the place it had
then, also ones that were taken away since. Versions written before this release have none.

## When a source file changes

A knowledge file gets a new version by an upload, a push or a sync ([knowledge.md](knowledge.md)). Within a minute of its text being
read, each source that quotes the file is compared with the new text (TRC-2, `apps/platform-api/src/specs/source-changes/`): not the
quote alone, but the paragraph, list item or table row it stands in, sign by sign, without regard to spaces, capitals and Markdown's marks.

| What the new text says | What becomes of the source |
| --- | --- |
| the same words, in the same place or another | it moves on to the new version, silently |
| other words in that place: a number, a word, a sentence more | **changed**: it stays at its version, with the words before and now beside each other |
| nothing like it any more | **gone**: it stays at its version, with the words before |

- A change in another chapter leads to no entry. Of two equal sentences in two chapters each is followed on its own.
- A line that is what became of another line does not stand for one that was taken out. When a tariff of like lines loses the
  line of class 2 and the line of class 1 gets another number, the source of class 2 is **gone**, and that of class 1 changed.
- A version that takes the change back closes the entry. When versions follow one another, the last one counts, always compared
  with the version that the requirement was written from.
- When only the text of the file was read again (a better converter, a corrected scan) and its bytes are the same, the entry says so
  (`read_better`), and nobody is told.
- When a person said that **another file counts instead** ([knowledge.md](knowledge.md#copies-that-say-nearly-the-same)), the
  passage is looked for in that one.
- The text of an earlier version is kept as long as the version is, and goes with it: pruned, refused for a secret or personal data, or
  deleted with its file. The passages kept with a source go when the source or the file is deleted, and values that are hidden in
  a file are hidden in them too.
- An automation can start when a file has a new version: the trigger **A knowledge file has a new version**
  ([automations.md](automations.md#triggers)).

### When a passage can be read in two ways

A letter says "the new prices hold from 03/04/2027", and the requirement that names it as its source says "3 April 2027". The
requirement is clear. Nobody sees that somebody, or a program, has chosen: the letter may as well mean 4 March (#2547).

So the source in the tab **Sources** says which days and amounts of its passage can be two, with both readings, and a button for each:
**3 April 2027 is meant**. And **Checks** says it at the requirement that took one of the two, with the same buttons. What can be two and
what settles it is written down in [checks.md](checks.md#days-and-amounts-that-can-be-two); here the whole file settles it: when the letter
says `31/03/2028` on its next page, its days are clear, and nobody is asked.

- **Who says it**: who may say that a source is still right, so a person who edits the document, never an agent.
  The source keeps the answer with their name and the date. Nothing changes in the document. Somebody else can say the other one
  afterwards; when two say it at the same moment, the second is told.
- **For one file once**: the answer counts for every source of the document that quotes the same version of the file, because one letter
  writes its days in one way, and its amounts. When `03/04/2027` means 3 April 2027, its `02/04/2027` means 2 April 2027: the source says
  "read in the same way as 03/04/2027", and the other one can still be chosen for this day alone. Two answers that contradict each other
  settle nothing for the rest, which is asked about again.
- **On the page once**: a requirement that has the day as its letter writes it (`03/04/2027`) has the finding of its own document
  ([checks.md](checks.md#days-and-amounts-that-can-be-two)). Whoever presses a reading there, and may say of a source what it means, has said
  it of the letter too, so nobody is asked again once the page says "3 April 2027".
- **When the requirement says the other one**: **Checks** calls it an error, with **Replace**, which suggests the day that is meant.
- **What is asked about**: passages of files, pages and attachments, comments, tickets, and what somebody said. A place that says neither of
  the two, or that is written in two ways itself, has nothing of it: the second has the finding of its own document.
- Whoever may not open the file sees nothing of it, also not in **Checks**.
- **Agents** that read the document or build from it are told to ask: `twoWays` of `read_spec_document` has the value with its `source`,
  and the brief of a work item has it under **Ask before you build**, until somebody has said it.
- The answer goes with the words: with the passage of a file that had to be deleted, and with a passage in which personal data was hidden.

Kill switch: `specs.two_ways`.

### Sources to check

What changed waits until a person looked at it. A project's page **Sources to check**
(`/o/<organisation>/specs/<project key>/sources-to-check`) lists it for everyone who may see the project: passages of
files, lines of code that a push changed ([rule-evidence.md](rule-evidence.md#sources-to-check)), frames in Figma
([figma-frames.md](figma-frames.md#when-a-frame-changes)) and cells of configuration tables
([config-tables.md](config-tables.md#when-the-values-change)), of every document of the project, approved documents first, then the newest change first. Above the list stands how many there are, how
many of them are in approved documents and how many in files you cannot open. Each entry has the document with its place
and state, the words of the place, the passage as it was and as it is now, and who owns the spec. The list keeps itself
up to date.

A file you may not open ([Who may do what](#who-may-do-what)) shows nothing of itself: "A source changed that you cannot open", when, and who can: at most
five Owners and Admins of the file's project.

| Action | What it does | Needs |
| --- | --- | --- |
| **Still right** | The text stays. The passage of today becomes the source, with its version, and the entry goes. A note of at most 500 characters stays with the source. | `document.edit`; on an approved document, whoever decides its suggestions. You must be able to open the file. |
| **No longer right** | Only for lines of code: they do something else than the text says. Both become a [difference](drift-checks.md#differences), and its page opens, where somebody says which side is right. The entry stays until somebody did ([rule-evidence.md](rule-evidence.md#when-it-is-decided-which-side-is-wrong)). | as **Still right**, while `specs.drift_differences` is on |
| **Ask the agent for a change** | Opens a new chat with the request filled in; nothing is sent until you send it. The agent reads both passages (`read_spec_document`, [mcp.md](mcp.md#read_spec_document)) and suggests one change with the new passage as its source. Accepting it closes the entry. | `document.suggest`, and the agent switched on |
| **Reopen and change** | For an approved document: reopens the phase, with a reason ([approvals.md](approvals.md)), and opens the document at the place. | who may reopen the phase |
| **Ask the owner** | Asks who keeps the file ([below](#ask-who-keeps-the-file)). The entry stays until somebody decides. | `document.comment`. You must be able to open the file. |
| **Remove the source** | Offered when the passage is gone and nothing stands in its place. | `document.edit`, on a document that is not approved |

- **Two people at once**: the second one is told who was first and what they did, and nothing is overwritten. When the file changed
  again since the page was read, nothing is confirmed, and the page shows the newest words.
- After **Still right** the next change of the file is found again, compared with the passage that was confirmed.
- **It is not a difference**, as the answer to the question of **No longer right**, counts as **Still right**, unless the push changed more
  than the difference is about ([rule-evidence.md](rule-evidence.md#when-it-is-decided-which-side-is-wrong)).
- **Before an approval**, the bar above the document and the Approve dialog say how many sources of the phase changed. A spec's
  policy can keep a phase from being approved until each was looked at: **Changed or withdrawn sources block an approval**, off at first
  ([approvals.md](approvals.md#who-may-approve)).
- **Who is told**: who looks after the spec (whom it was [passed on](handover.md) to, else who made it) and the people who may approve the
  document, once a day for a file, as **Sources changed** in the app and by email ([notifications](../cloud/notifications.md)). It
  names the project and a number, never the file or its words. A text that was only read better is told to nobody.
- **The two versions of the file** stand beside each other on the Knowledge page: open **versions** on its row, then **Compare
  with now** ([knowledge.md](knowledge.md)).

The kill switch `specs.source_changes` turns all of this off for files ([kill-switches.md](../runbooks/kill-switches.md#specssource_changes)).

### A source that was withdrawn

A file whose original was archived or deleted, or that a person marked, is withdrawn ([knowledge.md](knowledge.md#withdrawn-files)).
Its words are the same, so there is nothing to compare: each requirement that rests on it is listed under **Sources to check** with
what it quotes and the question "The source was withdrawn on 12 January 2027. Does this still hold?" The section **Sources** asks the same,
the bar and the Approve dialog count it, and a policy that blocks on changed sources blocks on it too.

| Action | What it does |
| --- | --- |
| **Still right** | The text and its source stay as they are, and the entry goes. The file stays withdrawn, and the section **Sources** goes on saying so. |
| **Choose another source** | The dialog of [adding a source](#on-the-page) for this place; the new source takes the place of the old one in one step. Needs `document.edit`, on a document that is not approved. |
| **Ask the agent for a change**, **Reopen and change** | as above; the agent is asked to search for what holds now |
| **Remove the source** | the place stays, without this source |

- The author of the spec and the people who may approve are told once for all files that were withdrawn together, as **Sources changed**.
- After **No access to the original** nobody is asked or told for 7 days.
- When the original is back, or somebody says that the file counts again, what is still open goes away by itself.

### A source that ends

A file, or the one passage a source quotes, can say from which and until which day it holds
([knowledge.md](knowledge.md#when-a-rule-holds)). The section **Sources** shows these days at each source.

- **Before it begins:** the mark at the criterion says "from 1 Jul 2027", so that nobody takes the rule for one that holds today.
- **30 days before the last day** the requirement is listed under **Sources to check**: "What the source says ends on
  30 Jun 2027. Does this still hold until then?" **On the day after it** it is listed once more: "What the source says ended on
  30 Jun 2027. Does this still hold?" Each of the two is asked once. Another last day is asked about anew.
- **Still right** answers it, and the text and its source stay as they are. **Choose another source**, **Ask the agent for a change**,
  **Reopen and change** and **Remove the source** do the same as for [a source that was withdrawn](#a-source-that-was-withdrawn).
- The author of the spec and the people who may approve are told in the first hour of the day, once for each of the two, as
  **Sources changed**. A policy that blocks on changed sources blocks on it too.
- **Set the days of this passage** in the section **Sources** gives the passage days of its own, for a file with several rules that begin on
  different days. They count instead of the file's. When the quoted words name a day ("from 1 July 2027"), it is offered, and counts
  once somebody takes it. **Use the file's days** goes back. This needs the right to confirm sources.
- One entry has one answer. It says first that the file was withdrawn, then when it ends, then which words changed. Somebody who reads
  that a source was withdrawn and that it ends soon answers both with one **Still right**.

The kill switch is `specs.knowledge_validity` ([kill-switches.md](../runbooks/kill-switches.md#specsknowledge_validity)).

### Ask who keeps the file

The passage is unclear, or it changed and you do not know why. **Ask the owner** stands at each source that is a file, in the section **Sources**
and in **Sources to check**. You write a question of at most 3,000 characters, with the passage in front of you.

- **It goes to who keeps the file** ([knowledge.md](knowledge.md#who-keeps-a-file)), as a comment on the requirement that mentions them:
  they get the usual notification. The passage is not in the comment, because not everybody who reads the document may open the file.
- **Somebody else is asked, and the dialog says why,** when the owner has no account here, may not open the file or comment in this project, or is not known.
  Then the question goes to who looks after the document: whom it was passed on to, else who made it, else an Owner of
  the project. The owner is not told.
- One question at a time waits for a source. Whoever asks again is led to the open one. You cannot ask yourself about a file you keep.
- **Use as source** stands at each reply of a person. It makes the words of the reply a source of the requirement, with who said them and on which
  day. They stay when the reply is changed or deleted later, because the requirement rests on them. A long reply is cut at 1,000 characters.
- An answer is a reply of the person who was asked, or of anybody else but the one who asks. What an agent writes is none.

**Waiting for an answer** (`/o/<organisation>/specs/<project key>/questions`, linked from Sources to check) lists the open questions of the
project, the oldest first, with their age; **For me** keeps those that went to you. Whoever was asked is reminded after 5 working days
and once more after 10, in one notification for a project. An answer, or resolving the comment, takes a question off the list.

| | Needs |
| --- | --- |
| Ask, and answer | `document.comment`, and that you may open the file you ask about |
| **Use as source** | `document.edit`, and a role on the project |
| See the list | a role on the project; the name of a file only shows to who may open it |

People a document was only shared with see the comment as any other: not that it is about a source, nor who keeps the file. The kill switch is
`specs.knowledge_owners` ([kill-switches.md](../runbooks/kill-switches.md#specsknowledge_owners)).

## Requirements without a source

A requirement has a source when one stands on it or on any place inside it: one source on one criterion is enough. A source whose
place is gone from the text does not count, nor does one that still waits with a suggestion. Counted are the
requirements of the project's specs, with numbered and with stable IDs. Bug reports are not counted, and a requirement that is still the
template's, with nothing filled in, is not one yet. For the rules of a feature there is another number
([rule-evidence.md](rule-evidence.md#read-concluded-or-confirmed)).

**The project's home** says how many there are: "184 of 210 requirements have a source.", with a link to the rest.
**Requirements without a source** (`/o/<organisation>/specs/<project key>/requirements-without-source`) lists them for everyone
who may see the project, by document, the newest spec first, each document with its own number and whether it is approved. A
requirement leads to its place in the text, with the section **Sources** open. The list keeps itself up to date.

**Every requirement needs a source** is a switch of the project's [writing standard](templates.md#writing-standard-for-requirements), off
at first. While it is off, nothing else says anything. While it is on:

- the section **Checks** has a warning for each requirement without a source ([checks.md](checks.md)), with **Add source** for people who may
  edit the document. It goes as soon as a source is added, on every open page, and comes back when the last one is taken away;
- the section **Sources** of a requirements document says how many have one. **Show those without** lists the others, each with
  **Add source**;
- the Approve dialog says how many have none. Nobody is kept from approving;
- an agent that reads the document is told which ones (`withoutSource`, [mcp.md](mcp.md#read_spec_document)), and the skills
  Review requirements and Requirements done name them.

The number is the same in all of these places: they ask the same rule. The kill switch is `specs.source_coverage`
([kill-switches.md](../runbooks/kill-switches.md#specssource_coverage)).

## API

| Route | |
| --- | --- |
| `GET /api/v1/orgs/:orgId/documents/:documentId/sources` | `anchor`, `state` (`active` by default, `proposed`, `all`), `limit` up to 500, `cursor`. A source whose words can be read in two ways has `twoWays`: `values` (`kind`, `written`, both `readings`, the same for a program in `values`, and `meant` once somebody said it, with `like` when they said it of this other value of the file) and `said` (`byName`, `at`) |
| `POST /api/v1/orgs/:orgId/documents/:documentId/sources` | `{ anchor, target, suggestionId?, replaces? }`; `replaces`: the source of the same place that goes with it (**Choose another source**); `Idempotency-Key`. A source that cannot be attached is 422 `source_refused` with `details.problem` |
| `DELETE /api/v1/orgs/:orgId/documents/:documentId/sources/:sourceId` | 204, also for one already taken away |
| `POST /api/v1/orgs/:orgId/documents/:documentId/sources/:sourceId/confirm` | **Still right**, for a passage of a file, a frame, or code that a push changed ([rule-evidence.md](rule-evidence.md#api)): `{ changedAt, note? }`, the date of the change that was looked at (`change.changedAt`; for a file whose words are the same `withdrawn.at`, or `validity.asks.since`). 409 `conflict` with `details.reason`: `changed_again`, `no_passage`, `no_lines` or `no_frame` (nothing stands in its place), `removed` with `by`. When somebody else was first, 200 with the source and their name in `confirmed` |
| the same route with `reading` | which of two a value of the passage means: `{ reading: { written, value, instead? } }`, with `written` and one of the two `values` of the source's `twoWays`; `instead` is what somebody said before (`meant`). 409 `conflict` with `details.reason`: `no_such_value`, or `said_otherwise` with `by` |
| `PUT /api/v1/orgs/:orgId/documents/:documentId/sources/:sourceId/validity` | the passage's own days: `{ validity: { from, to } }` with days (`YYYY-MM-DD`) or null, or `{ validity: null }` for the file's. Answers the source with `validity`: `from`, `to`, `holds` (`now`, `not_yet`, `ended`), `own`, `asks` (the question that is open) and `found` (what its words name) |
| `GET /api/v1/orgs/:orgId/spec-projects/:projectId/sources-to-check` | the sources to check of the project: `document` (one document only), `limit` up to 50, `cursor`. `items` with the source, its document, `openers` and `allowed` (what the reader may do), and `counts` of the whole list |
| `GET /api/v1/orgs/:orgId/documents/:documentId/sources/:sourceId/question` | whom a question about the source would go to: `to`, `reason` (`owner`, `no_account`, `no_access`, `no_owner`), `ownerName`, and `open`, the question that waits already |
| `POST /api/v1/orgs/:orgId/documents/:documentId/sources/:sourceId/question` | **Ask the owner**: `{ question }`, `Idempotency-Key`. Answers the comment thread with `question`. 409 `conflict` with `details.reason`: `question_open` (with `threadId`), `your_own_file`, `no_file` |
| `POST /api/v1/orgs/:orgId/comments/:commentId/source` | **Use as source**: a reply becomes a source of the kind `statement`, with `said` (`byName`, `at`); `Idempotency-Key`. The same reply again is 422 `source_refused` (`already_there`) |
| `GET /api/v1/orgs/:orgId/spec-projects/:projectId/source-questions` | the questions that wait: `mine` (`true`), `limit` up to 50, `cursor`; `counts` (`all`, `mine`) of the whole list |
| `GET /api/v1/orgs/:orgId/spec-projects/:projectId/requirements-without-source` | the requirements without a source: `document` (one document only), `limit` up to 100, `cursor`. `counts` (`requirements`, `withSource`) of the whole list, `required` (the project's switch), `documents` with the number of each, and `items` with `documentId`, `anchor` and `title` |
| `GET /api/v1/orgs/:orgId/document-versions/:versionId/sources` | the sources of a version |
| `GET /api/v1/orgs/:orgId/knowledge/:fileId/quotes` | `q` (optional): the sentences of the file a source can quote, in the order of the file, with the headings above each; those that hold every word of `q`. At most 50, `more` says there are others. Needs `knowledge.read` |

A document holds 2,000 sources, one place 50 (422 `limit_reached`, `requirement_sources`). Adding, removing and confirming
are in the activity and the audit log as `specs.source.added`, `specs.source.removed` and `specs.source.confirmed`: ids
and the kind, never a name, a quote, a note or an address. A changed file is there once for each document, as `specs.source.changed`
with the number of its places, and so is a push that changed lines of code; files that were withdrawn as `specs.source.withdrawn`, those that are back as
`specs.source.returned`, and what ends or ended as `specs.source.ending` and `specs.source.ended`. Days that a person said are in the
audit log as `specs.source.dated`, and which of two a value means as `specs.source.meant`, without the value. The kill switch is `specs.requirement_sources`
([kill-switches.md](../runbooks/kill-switches.md#specsrequirement_sources)).
