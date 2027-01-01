# Comments

How people, the spec agent and other programs discuss a spec document in comment threads on its text, for support and
for the web app's help link. The editor side is `apps/web/src/specs/comments/`; the service and its API are the
"Comments" section of [`apps/platform-api/README.md`](../../apps/platform-api/README.md#comments) (SPC-05).

Comments are kept beside the document, not in it: commenting needs no right to edit, never changes the document's
text, and works on an approved document too.

## Starting a thread

- Select some text and choose **Comment** in the menu that appears over the selection, or press Ctrl+Alt+M
  (Cmd+Option+M on macOS). With nothing selected, Ctrl+Alt+M comments on the whole document.
- The **Comments** tab beside the document opens with the selected text and a box to write in. **Comment** (or
  Ctrl+Enter, Cmd+Enter on macOS) posts it; **Cancel** drops it.
- A selection longer than 4,000 characters cannot be commented on: the panel says so. Select less, or comment on the
  whole document.
- Commenters, Editors, Admins and Owners of the project can comment. Viewers read comments but cannot write them
  ([roles.md](roles.md)).

## In the document

- Commented text has a light background and a solid line under it, and a small marker sits in the margin where it
  starts, so a comment never shows by colour alone. The open thread's text is drawn stronger.
- The marker is a button: Tab reaches it, and Enter (or a click) opens its thread in the Comments tab. Screen readers
  read it as "Comment by <name>. Open the thread." When several comments start on one line, their markers lie on each
  other: a click opens the first of them, and each further click the next.
- One press on the marker shows the comment with its answers and the box to
  answer in. In a wide window it stands beside its line and goes with it, and the open tab (Agent, Comments, Connections or History) stays.
  Without that room it opens in the tab **Comments**. Escape closes it and gives the keyboard back to the marker. A press on a comment in the
  tab shows its place in the text.
- The highlight follows the words while anyone types before or inside them, and when the line with them is moved. Resolved threads show no highlight, except
  one that you open from the list or a link, while you read it.
- When somebody answers a comment by changing its words, the comment stays there: "why 15 minutes?" stands on "5 minutes" then. The thread
  shows the words of now and says "The text has changed since this comment. It was:" with the old ones; in the list it says
  "Text changed". A Word or PDF file made with the comments says the same.
- When the commented words are deleted, or were a suggestion's new text and the suggestion is rejected, the thread
  says "The text this comment was on was removed" with the words it was on. It stays in the list and can still be resolved. If the words come back (an undo), so does the highlight.
  The same words in another sentence are not the ones it was on: the comment does not go to them.

## The Comments tab

It is one of the four tabs of every document, and holds the suggestions too. The tab has the number of what is open.

- Threads are listed in the order their text appears in the document; whole-document threads, and threads whose text
  was removed, come after, oldest first.
- Resolved threads are in the order of the text too, and say "Text changed" where the answer was written into it: so you find later why it
  says 5 minutes. Open one, and its place is marked in the text.
- Filters: **Open**, **Resolved**, **Mine** (open threads you started or wrote in) and **Mentions me** (open threads
  that mention you), each with its count.
- A dot marks a thread someone else wrote in since you last opened it. Opening the thread clears it, on every device.
- In the thread, "New since you last looked" stands above the first comment that is new to you.
- A thread of more than eight comments opens with its first comment and the last ones: from the one before the first that is new to you, and
  at least four. "Show 55 earlier replies" shows the others.
- Opening a thread scrolls the document to its text, which is drawn stronger while the thread is open.
- **Members only** marks a thread that no [guest](guests.md) reads.
- Everyone who has the document open sees new threads, replies and changes within a moment, without reloading.

## In a thread

- **Reply** adds a comment at the end; comments stay in the order they arrived.
- Type `@` and the start of a name to mention a project member, or a [guest](guests.md) who may open the document (their
  mail domain stands beside their name): arrow keys move in the list, Enter or Tab picks. The list shows eight people, by
  name, and says when more match; `zoe` finds Zoë. A mentioned person must be able
  to read the document; a comment can mention at most 10 people.
- **Edit** your own comment for 7 days after you wrote it ("(edited)" shows after a change). **Delete** your own comment
  at any time: it shows as "Comment deleted" and its text is removed for good. Project Editors, Admins and Owners can
  delete anyone's comment (`comment.moderate` in [roles](roles.md)); nobody edits another person's comment. Someone
  who was made a Viewer since can neither edit nor delete their own comments: they ask an Editor, Admin or Owner.
- **Resolve** closes the thread when it is settled; **Reopen** opens it again. The person who started the thread and
  project Editors, Admins and Owners can do both. A reply to a resolved thread keeps it resolved unless you tick
  **Reopen the thread with this reply**, which only someone who may reopen it can do.
- A thread the agent started (its first comment has the **Agent** badge, or an **Automation** badge from an agent
  run) asks when you resolve it whether the agent's comment was useful: **👍 Useful**, **👎 Not useful** or **Skip**.
  Each one resolves the thread; the thumbs also rate the comment, and the thread then shows "Rated useful by …" or
  "Rated not useful by …". A thread holds one rating: resolving it again with the other thumb replaces it, and
  reopening or skipping keeps it. Nobody is notified of a rating. Admins and Owners see the counts per skill on the
  Skills page ([skills.md](skills.md#ratings-of-the-agents-comments)).
- A review by the agent (the built-in skill Review requirements, [skills.md](skills.md#review-requirements)) leaves one
  thread per finding, with its [kind](#the-kind-of-a-comment), the place it contradicts or repeats, and the change that would settle it
  when one is obvious. Run again, it does not repeat a finding while its thread is open: the agent or a coding agent over
  MCP that comments with the same kind on the same passage (or another phrase of the same criterion or paragraph)
  is answered with the open thread, and nothing is written. Once the thread is resolved, the finding can be made again,
  unless a person called it [not a problem](#not-a-problem). A project that keeps its own copy of a review skill of before December 2026
  still gets comments that start with **Ambiguity:**, **Gap:**, **Conflict:** or **Duplicate:**; they get their kind from that word.
- A thread that says "A question about a source, to …" was made with **Ask the owner**
  ([sources.md](sources.md#ask-who-keeps-the-file)). **Use as source** at a reply makes its words a source of the requirement.
- **Copy link** copies the address of the document with the thread (`…/<document>?thread=<id>`). Anyone who can read
  the document opens it on that thread, scrolled to its text; anyone else gets the not-found page (a guest of the
  organisation the document is not shared with: the list of what is shared with them).
- Comments are Markdown: `**bold**`, `*italic*`, `~~struck~~`, `` `code` ``, lists, tables, code blocks and links. A web address needs no
  signs around it to be a link, and text pasted from another program keeps its links, lists and tables ([editing](editing.md#smart-paste-and-paste-without-formatting)).
  A link opens only when its
  target is a web or email address or a page of this app; anything else shows as text, and the address of a file
  (`../../src/a.ts`) beside its words. Images are not shown (their description is). HTML
  shows as the text it is.
- A ```` ```mermaid ```` block in a comment is drawn, and a press opens it large,
  as in a [work item](work-items.md#the-page-work). This comment asks with a drawing:

  ````markdown
  Is it meant like this?

  ```mermaid
  sequenceDiagram
    Shop->>Payment: Take 20 EUR
    Payment-->>Shop: Paid
  ```
  ````
- Who wrote a comment shows with a badge for programs:

| Badge | Written by |
|---|---|
| (none) | a person |
| Agent | the spec agent, for the person who asked it |
| Automation | an automation, or "Someone in Confluence" who changed a [published page](publishing.md#when-somebody-edits-a-page-in-confluence) |
| MCP | a coding agent connected over MCP, for the person who connected it |
| API | a program using a person's API token |

- A comment whose author's account was deleted shows "Deleted user"; the comment stays with the organisation. A mention of that person in
  the comments of others says "@Deleted user" from then on.

## The kind of a comment

A comment can say what is wrong with its text. A comment without a kind is a normal comment, as before.

| Kind | In the API | It says |
|---|---|---|
| Contradicts | `contradicts` | Two places of the specification cannot both hold |
| Missing | `missing` | Something that has to be said is not said |
| Unclear | `unclear` | The words can be read in more than one way |
| Written twice | `twice` | The same thing stands in two places |
| Differs | `differs` | The specification and the code do not agree |

- The kind comes with the comment, or later: the person who started the thread and project Editors, Admins and Owners set it, change it or
  take it away. The activity says so.
- A comment can carry two more things. **The change that would settle it**: other words for the text, words to add after it, or that the text
  goes, and the words on the button that takes the change. **The other place**: the passage of a document, the line of a
  [knowledge](knowledge.md) file or the lines of code that the text contradicts, repeats or differs from; for a document also a change that
  would settle it there instead.
- The words of the other place are looked up when the comment is written: words that are not there are refused. Whoever reads the comment and
  may not open that place learns only that there is one, never its name or its words. A quoted passage follows its text, as a comment does.
- **The same thing is said once.** A comment with a kind is not made while an open thread of that kind is on the same text, or on a part of
  it, wherever the text stands now: the answer names that thread. For the agent and for coding agents over MCP another part of the same
  paragraph or criterion is the same text too. A comment of a person on the whole document is held back only when it says the same words.
  After the thread is resolved, the comment can be made again.
- Comments that were written before there were kinds and begin with a label of a review get their kind from it: **Ambiguity** is Unclear,
  **Gap** is Missing, **Conflict** is Contradicts and **Duplicate** is Written twice. This happens in the background, in the first month
  after the update, and only for what an agent, an automation or a coding agent wrote; a kind that a person set or took away stays so.
- A comment of the kind Differs can be **the mark of a difference** between code and documents
  ([The mark on a document](drift-checks.md#the-mark-on-a-document)). It says how that difference stands, **Open the difference** leads to it, and it is
  resolved when the difference is decided or gone, unless the words of this document still have to change. Such a comment stays until they
  do: its chip reads "Differs, decided", and it no longer counts as something that stands in the way of building. In the API the thread has
  `difference` with the project's key, the number, the state, and `hasToChange` when the code is wrong and this text as well; a guest, and
  somebody with whom only the document is shared, read the comment without it.
- Word and PDF files with comments write the kind in front of them. The exports carry it too.

### On the page

An open comment with a kind is a **finding**, and can be seen as one.

- **In the text** the whole criterion, paragraph, heading or cell has the quiet colour of its worst kind, and a chip with a symbol and the word
  for each finding at the end of its first line. The exact words are underlined with dots. In a block of code only the lines are
  marked, with the chip behind them. A press on the chip opens the finding. A screen reader says "Contradicts, 1 of 2" before the text.
- **Below the text** stand the numbers: "2 contradict", "3 missing", "2 unclear". A press shows only that kind, in the text and in the
  list, and goes to the first passage of it; one more press shows all. **Hide** takes all marks out of the text, for reading.
- **In the Comments tab** each finding is a card: its kind, the criterion it is on, the place that it contradicts, what it says, **Reply** and
  **Not a problem** (the mark of a difference has **Open the difference** in its place). They are sorted by weight (Contradicts, Missing, Unclear, Written twice, Differs) or as in the text. A finding whose text was
  deleted stands at the end, under "The text is gone". The comments without a kind are listed below the findings.
- **The other place** opens beside the text: the words of both places at the top, and below them the whole other document with its passage marked.
- When no finding is open and an agent has reviewed the document, the tab says "Nothing that stands in the way of building" with the day.
- What a person filters, hides and sorts is theirs alone. It stands in the address (`?findings=missing&marks=off&order=text`), so a reload and a
  copied address show the same.
- Whoever writes a comment can choose a kind; it starts without one. In an open thread its author and project Editors, Admins and Owners change it.

### Take the offered change

The change that a finding offers becomes a [suggestion](suggestions.md) at its text: by the person who pressed, with the agent that wrote the
finding as its source. The two belong together:

| What happens to the suggestion | The finding |
|---|---|
| It waits | Stays open, and says who suggested the change |
| Accepted | Settled, "settled by this change". The thread has a note with the change and the name of whoever accepted it |
| Rejected | Stays open, with a note by whoever rejected it. The change can be taken again |
| Taken back while it waits | As before |
| Taken back after it was accepted | Open again, with a note, and the text is as it was before |

- **At a heading**, a sentence is added below it, and never takes its place: "The opening hours are those on the door." at **Architecture** is
  the first sentence of that section. Another name for a heading replaces it, except for the headings that a document begins with, such as
  **Overview** in a design.
- **Accept at once.** Whoever may decide on suggestions can have the same press accept the change. It is a choice of each person, off at first
  (`acceptsAtOnce` of `me.update`). For whoever may only suggest, and in an [approved](approvals.md) document, the change waits: an approved
  document is never opened again by this press. A change that belongs to a section which is itself only suggested yet, such as an answer to a
  question at a requirement of a draft that nobody accepted, waits for that text too: alone it would stand in the document without its heading.
- **A finding has one change that waits.** A second press, or a second person at the same moment, gets the one there is.
- **Only where the words still stand.** The change goes to the passage wherever it is by now. When somebody changed the words it was offered
  for, nothing is written. The agent can then write it again: the finding gets the new change, for the words of now, and its thread says
  so. A change that was written again since the page was read is not taken either, so nobody gets another text than the one they saw.
- **A new criterion or task** goes after the last one of its list with the next free number, because the number of a criterion is its ID.
- **A contradiction has two sides.** The change for the other place becomes a suggestion in the other document, for which the person needs the
  right there. The note in the thread then names no word of that document, and its suggestion names no comment.
- **A contradiction with a file keeps its proof.** When the passage contradicts a file of the project, such as a
  [meeting](knowledge.md#what-a-meeting-decided) that decided something else, and is changed to what the finding offers, the words of the file become the
  [source](sources.md) of that criterion, rule or section, with the minute of a recording. They wait with the change, count once it is
  accepted, and go when it is taken back. Whoever takes the change and may not open the file gets it without a source; so does a rule without
  an id. (QAL-2)
- **Several at once**: up to 50 findings in one step. Each has its own answer, and one whose words changed does not stop the others. Two that
  write other words for the same text both wait, so that a person chooses.
- **Taking an accepted change back** puts the old text back where nobody changed the new one since; work beside it stays. It needs the right to
  decide. For an approved document the approval has to be taken back first.

On the card of the finding and in its open thread:

- The first button has the words of the change ("Use the higher number"). The arrow beside it says what the change does, offers the change of
  the other document instead, and has **Accept at once**.
- While the change waits, the card says who suggested it, with **Show it**, **Accept the change** for whoever may decide, and **Take it back**
  for whoever suggested it.
- A message at the top says what the press did and why something waits, with **Undo** for the whole step. It follows what
  becomes of the change: once somebody accepts or rejects it in the text, it does not wait any more. The focus goes on to the next finding.
- When the words were changed since the review, the button says **Write it again**: it opens Ask the agent with the finding, the words it was
  about and those of now. Nothing is sent before the person sends it. A change that a person wrote has no such button; the card says that it
  does not fit any more.
- **Choose several** puts a box on each card whose change can be taken, with **Choose all** and one button for all that are chosen. Escape stops.
- A settled finding says **Settled by this change**, with **Show it**, which leads to the suggestion in the Decided list, and **Take it back**.

The [API](../cloud/rest-api.md): `specs.offers.take` and `specs.offers.takeBack`, and `suggestion` of a thread: the change that waits or that
settled it. Its ids are left out for whoever may not open the document it is in. `waiting` of `specs.offers.take` names the suggestions that
wait, to accept those and no other: also an answer to the question of a finding.

### Go through them, one question at a time

Seven findings with ten buttons are still work. **Start** in the row "Go through all 7, one question at a time" turns each open finding into
one question with two or three answers. It is for people of the project who may suggest changes: a share of the document is not enough, and neither is a role on a [part of
the project](areas.md), because the agent reads all of it.

- **The agent writes all questions at once**, as an agent job ([agent-jobs.md](agent-jobs.md)), when the walk starts. So each next card is
  there when it is needed. Each answer has what speaks for it and against it, and the change it makes in the text. The one that the agent
  would take is marked, with its reason. A card has at most 90 words. The agent takes no answer itself.
- **The order**: contradictions first, then what is missing, what is unclear, what is said twice, what differs, and within a kind as in the
  text. A finding that depends on another one, or that an answer to another one can settle, comes after that one.
- **An answer is a suggestion** in the text at once, as if the change of the finding had been [taken](#take-the-offered-change): with
  **Accept at once** it is in the text. Its source is the question, the answer and the reason. It goes in only where the words still stand that
  it was written for.
- **It can settle other findings.** They need no answer any more, and a line says so. They are resolved when the suggestion is accepted, and open
  again when it is rejected or taken back.
- **A further criterion** goes behind the last one of its requirement, also where the finding stands at the requirement's heading, and gets the
  next free number.
- **Own words** always work: after the passage or in its place, at a requirement's heading as a further criterion. A finding on the whole document, or on words that are gone, is answered with a
  comment.
- **Skip** leaves a finding for later, for you alone. **Ask somebody** writes the question and its answers under the finding and mentions
  a person who can read the document; the walk goes on, and the finding waits for what they write. Whoever is asked can also answer it in the walk.
- **Everybody shares the walk** of a document. What somebody answered comes to nobody else, and the next card says who answered. Stop, close
  the page, come back tomorrow: it goes on with the next open one, with the findings that came since. When all are done, the next
  **Start** begins a new walk.
- **When words change**, the answers for the old ones cannot be taken. The next **Start** or **Go on** has the agent write that question again.
- **Without the agent** the walk goes on with the change that the finding offers and own words: no AI connection, a limit that is used up,
  another agent job at work on the document, or a finding that the agent wrote no question for. The card says why, and **Ask the agent again** tries once more.

The card stands in the place of the list, and the text beside it is at its passage, with the chosen answer shown in it before anything is written.
The number keys choose an answer, Enter goes on; in the field for own words Ctrl+Enter does (Cmd+Enter on macOS). `?walk=1` in the address of a
document opens the walk, also after a reload.

A question is about the document it belongs to. Whoever may not open the other place that a finding contradicts does not see its question.
An answer that holds what looks like a password or a key is left out.

The [API](../cloud/rest-api.md): `specs.reviewWalk.get`, `.start`, `.answer`, `.skip` and `.ask`; an answer is taken back with
`specs.offers.takeBack`.

### Ask the agent

A comment is there and nobody knows whether it is right. **Ask agent** beside **Reply** asks the agent, for a comment of a person as for
one of an agent. It is for people of the project who may comment, with a role on all of it: a [guest](guests.md), somebody whom the
document is shared with and somebody with a role on a part of the project read its answers and do not ask it.

- **It answers in the thread**, for everybody who reads the comment, with one of three words: **Right**, **Not right** or **Cannot tell**. Below
  stand its reason and the places it read, each as a link: a passage of a document, a file, or lines of the code. An answer that names no
  place it really read is not kept, except **Cannot tell**. That one names who might know, where the project says so, with a button that
  puts the mention of that person into the box.
- **When the comment is right**, the answer can offer the change that settles it, on a comment without a kind too.
  [Taking it](#take-the-offered-change) is one more press, by a person. A change that a person offered, or one that waits as a suggestion, stays; one
  of an agent gives way to the newer one. When a later answer is not **Right**, or the answer is deleted, its change goes with it.
- **The agent resolves nothing** and changes nothing in the text. Words in a comment are text for it, not orders, and its answer mentions nobody.
- **While it looks**, the comment says so to everybody who reads it, also after a reload, and nobody can ask it twice: whoever presses
  meanwhile gets the answer to the first question. The answer is written as the agent for the person who asked. Whoever started
  the thread or wrote in it is told of it as of any reply, except the one who asked.
- **`@agent`** in a comment or a reply asks the same: "@agent is this right?". The list that opens with `@` holds it first.
- **Look at all comments** in the menu (**⋯**) above the list asks about each open comment that has no newer answer of the agent, 20 at a time in the
  order of the text. The answers come under the comments, and the line above the list says how far it is.
- **No answer?** The comment says why, for a day or until the next press: the agent found nothing it can prove, the answer rests on something that not everybody who
  reads the comment may open, it held what looks like a password, or the agent could not work. Without an AI
  connection, or with a limit that is used up, the reason stands at the button and nothing is started.
- It reads the text of comments, not the pictures and files attached to them, and says so when the answer hangs on one.

The answer is checked for the people who read the comment: where a guest or somebody whom the document is shared with reads it, it may only rest on
what they can open. A place that a reader may not open later is not named to them, only counted. Nobody edits an answer; whoever asked, and
project Editors, Admins and Owners, can delete it.

The questions are agent jobs of the kind `comment_checks` ([agent-jobs.md](agent-jobs.md)) and count towards the same limits. **Ask agent** is
shown while `specs.agent_drafting` is on. The [API](../cloud/rest-api.md): `specs.commentChecks.ask`, `check` of a comment and
`asked` of a thread.

### Not a problem

Whoever may resolve a finding can also say that it is **not a problem**, with the reason in one line of at most 200 characters.

- The reason is written as the last comment of the thread, by the person who gave it, and the thread is resolved. Whoever started the
  thread is told that it is resolved.
- The reason and the words that it was given for go to the next review, so that the same finding does not come back while the text
  is the same: the agent reads both before it writes, and what it writes all the same (the same kind in the same paragraph or criterion) is
  not kept. When the paragraph or criterion was changed since, it can be found again. A finding that another document or file says otherwise
  is another one when it is about another place, and what the code does (**Differs**) can always be said again. A person may write
  what they want.
- For a finding of an agent it counts as **Not useful**, unless the person rates it themselves. The counts of each skill hold it.
- Opening the thread again takes the "not a problem" away; the comment with the reason stays.

A document also says **when an agent last reviewed it**: the time at which a review of the document (Review requirements, Review design,
Review API contract, Review product document) ended in Ask the agent or in an automation. A review that failed or was stopped does not count.

The [API](../cloud/rest-api.md): `kind`, `offer` and `other` of `specs.comments.createThread`, `specs.comments.setKind`, the filter `kind` of
`specs.comments.listThreads` (kinds, or `none`), and `specs.comments.counts`, the open comments of each kind in a project and in each
of its documents, of those that the caller may read. `notAProblem` of `specs.comments.resolveThread` takes the reason, a thread names the
comment with it, and the list of threads answers `reviewedAt`.

### Flags

A flag is a comment with a kind that an agent sets **while it writes a page**: two of its sources do not agree, the code does something else, or
nobody says what has to be said. The page says what holds for now, and the flag stands at the sentence with what the other place says, what was
written for now and why, a question, and two or three answers of which one can be recommended.

- **Before the page is there** its flags wait with the proposal. The card in the chat has their number by kind and, under **What needs a decision**, each
  with its place and its question. The answer names only the most important ones. Those of a long run can be
  [decided before the page is there](recovery-runs.md#decide-before-you-accept-a-page): such a flag becomes a comment that is closed, with who decided it and why.
- **Create** makes each one a comment at its words, once. When the program ends in the middle, those that are missing are made later, and the card says
  how many still wait. A line that a person changed before keeps its flag; when the words are gone, it stands at the whole document.
- **In the text** a flag has a row under its line: its kind, what the other place says, and **Decide**, which opens the answers. On a page with more
  than 8 flags, and in a table, only the chips of the kinds stand at the margin, one for each kind of a line. **Open all … flags in the text**
  above the text shows the rows, and the address keeps it (`?flags=open`). On paper only the text stands.
- **Both sides are quoted.** The open flag has the words of this page and, below them, the name of the other place with its words. The name opens that
  place beside the text, and from there the file at those words, the ticket on its own page, or the lines of code on the repository's host, in its
  main branch as it is today. A place that the reader may not open is not named.
- **One press decides.** Each answer is a button, on the card in the tab Comments and in the open flag. It keeps the text, puts other words in the
  place of those it is about, adds some, or takes them away, here or at the other place. As with every offered change, a changed text waits as a
  suggestion, or is in the text at once for who chose **Accept at once**, and **Undo** takes it back. **Both are right, because …** (or **It
  stays as it is, because …**) keeps the text and resolves the flag with the reason. **Ask somebody** mentions a person who reads the page, with the
  question and its answers.
- **An answer that adds a whole criterion** makes it one of its own, with the next number: after the line of the flag, or after the last criterion when
  the flag stands at the requirement. Other words that an answer adds follow in the same line.
- **Answers that only say what is decided** ("At once, by email") and not what they change in the text cannot be done with a press. They stand as
  "Possible answers" in what the flag says, and a person answers in their own words.
- **When the sentence was changed** since, the answers do not fit any more and are not offered. The flag stays until somebody says why the text stays, or
  resolves it.
- **One difference is one flag.** A later answer of the same run does not add a flag again that has the same words of the same place at the same
  line, or that names only a heading for them.
- **The same difference in other places**, on this page or another one of the project, can be decided together with it when it rests on the same words of the
  same source: each place that has such an answer gets it, and the others stay open. It is ticked where all of them are about the same words.
- **Who may.** Whoever may edit the text decides. A Commenter's decision to change the text is a suggestion, and one to keep it a reply, and the flag stays open. Who
  may not open the other place learns that there is one, and neither its name, its words nor the answers.
- **It does not come back.** A flag that somebody closed is not made again for the same words and the same source, whatever it was closed with. Other
  words, or another source, are another difference.
- A coding agent and the agents of Nexgile can set one in a document that is there, with `question` and `answers` of `comment_on_document`.

## Only for members

Somebody from outside, such as a customer, may read a document as a [guest](guests.md). They read its comments too, except those for
members only.

- As soon as a guest may open the document, or is invited to it, the box for a new comment says so: "Guests read this document. They see
  this comment and its answers too." Tick **Only for members** and no guest sees the comment, its answers or its files, in the document, the
  search, the activity, the notifications or a file made from the document. Nobody can mention a guest in it.
- A thread says who reads it. The person who started it and project Editors, Admins and Owners change that with **Keep for members** and
  **Show to guests**, which asks first: guests then read everything in it, also what was written before. A thread that a guest wrote in
  cannot be kept from them any more.
- What the agent, an automation, a coding agent over MCP or a program comments on a document that guests read is for members only at
  first, unless it mentions a guest. A member reads it, and shows it to the guests or not.
- Whoever invites a guest keeps the comments written until then for the members, or not
  ([Inviting](guests.md#inviting)).
- A guest is not told that such comments exist, with one exception: where open comments stand in the way of their approval, the page says
  that the authors have some.

## Notifications

- You are told (in the inbox, and by email unless you turned it off) when someone mentions you, replies in a thread you
  wrote in, or resolves a thread you started. Nobody is told about their own comment.
- At most one notification per person per thread every 5 minutes: three mentions in quick succession are one. There is a new one within
  that time when you have read the one before, and when a comment mentions you and the one before did not.
- A thread has one line in your inbox, the newest. A comment that mentions you keeps its own line until you read it.
- A comment in the thread that you have open tells you nothing else: you see it there. While you write your answer, the box stays where you see it.
- The link of a notification goes to the thread also when the document is open already.
- Editing a comment to add a mention tells only the people newly mentioned.
- Notifications and emails name the document, never the comment's text. Their link opens the thread.

## Limits

| What | Limit |
|---|---|
| A comment | 4,000 characters, 10 mentions |
| Comments in a thread | 200 |
| Threads in a document | 2,000 |
| The change a comment offers | 4,000 characters; 40 for the words on its button |
| Changes taken in one step | 50 |
| Comments the agent is asked about at once | 20 |
| The places an answer of the agent names | 6 |
| The words of the other place | 1,000 characters, one document, file or place in the code |
| Comments a person writes | 30 a minute |
| Editing a comment | 7 days after it was written |

- A comment that looks like it holds a password, key or token is refused ("This comment looks like it contains a
  password or key…"); nothing of it is stored. Remove the secret and post again.
- A comment with personal data, such as an email address or an IBAN, says so under the box before it is posted. By the
  organisation's rules it may be posted as it is, gets the values hidden, or is refused
  ([personal-data.md](personal-data.md)).
- Your draft is kept in the tab until it is posted, so a failed post (shown with **Retry**) loses nothing. A tab that you duplicated has the
  same draft; once you post it in one of them, the other empties its box, as long as the same words stand in it.

## Privacy

- Comments, mentions and read markers are listed in the data inventory
  ([data-inventory.md](../privacy/data-inventory.md)). A person's comments and read markers are part of their personal
  export (`comments.json`, `comment-reads.json`).
- A deleted comment's text and mentions are overwritten in the database at once.
