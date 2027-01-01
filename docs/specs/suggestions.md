# Suggestions

How people, the spec agent and other programs propose changes to a spec document that its owners accept or reject,
for support and for the web app's help link. The editor side is `apps/web/src/specs/suggestions/`; the service and
its API are the "Suggestions" section of [`apps/platform-api/README.md`](../../apps/platform-api/README.md#suggestions)
(SPC-04).

## Suggesting a change

- Choose **Suggesting** in the mode picker (Ctrl+Alt+S, Cmd+Option+S on macOS). Commenters open a document in
  Suggesting; on an approved document Editors get Suggesting and Viewing only ([editing.md](editing.md#modes)).
- Type, delete or select text and type over it. New text is underlined and deleted text struck through, in your
  colour, with a marker in the margin of the paragraph; everyone who has the document open sees it within a moment.
  Screen readers read each piece as "Suggested insertion by <name>" or "Suggested deletion by <name>".
- What you write in one place within 30 seconds is one suggestion, also with pauses: a word that you take back letter by letter is one
  deletion. Enter inside a paragraph or an API contract suggests a line break.
- To suggest a new criterion, or a new item of another list, press Enter at the end of the one above it and write. The line begins with the
  number or bullet that it gets, and is an item of its own once it is accepted; every other criterion keeps its number. A line that begins
  with AND, OR, BUT or THEN, or with a space, goes on with the criterion above it. The steps of a task work the same.
- To suggest that a criterion, a step or a task goes, delete all of its text. Once that is accepted the line goes, with its quality target or
  its requirements; one that still has other lines below it stays, without words.
- Text is all that a suggestion holds. Bold, a tick, a heading, a task, a row of a table or code cannot be suggested: the page says so, and
  what to do instead (switch to Editing, or say it in a comment where you have no Editing).
- To correct a suggestion of yours, change its words: they are other words then, and nobody has to decide a second suggestion. That works
  as long as nobody has decided it, also on another day. Deleting text you suggested yourself removes it instead of striking it through;
  without any text left the suggestion is gone. What you write behind it more than 30 seconds later is a suggestion of its own.
- Formatting (bold, headings, lists), moving blocks and code blocks cannot be suggested: the page says so, and what puts in
  a link, a table, a picture or an EARS criterion is offered in Editing only. Switch to
  Editing to change those, or replace the text. Who may only suggest says it in a comment.
- What a dialog writes as a whole is one suggestion in Suggesting, also in an approved document: [for whom a rule is and its
  values](variants.md), quality targets, the section AI behaviour, and the headings and links that **Design level** adds. It is
  for people who may edit the project's documents.
- People who may only suggest (Commenters, and everyone on an approved document) see their change as a draft first,
  marked "Sending…", until the server has added it to the document; a draft the server refused stays visible with
  the reason and **Retry**. A draft that could not be sent, because there is no connection, says "Not sent yet" and is sent by
  itself when the connection is back; until then it is in this page only, and the browser asks before the page closes. It
  stays in its sentence when you choose Viewing meanwhile or others change the text, and is still sent after you open
  another page of the app. A draft is sent when you stop typing for a moment (0.8 seconds), type elsewhere or leave
  the document. The caret stays after your text when the server adds it, and what you typed on meanwhile goes on there. On
  a slow connection it waits as one text until the first stands in the document, so that your words keep their order, and
  Backspace takes the last letter of what you see, also when it is still on its way. When
  the line of a draft was deleted meanwhile, the draft says so and is not sent. **Undo** (Ctrl+Z, Cmd+Z on macOS) takes back your last
  change as a whole, typed or pasted, then the one before it, and **Redo** makes it again, as long as this page is
  open: a suggestion that you made is gone, one that you corrected says what it said before. One that somebody accepted or rejected
  meanwhile stays, and the page says so. **Take back** on your own suggestion in the
  Suggestions panel withdraws it while nobody has decided it.
- A pending suggestion is not part of the document's text yet: the Markdown that export, agents and search read holds
  the text as if every pending suggestion were rejected.

## The Suggestions panel

The section **Suggestions** beside the document lists the pending suggestions in document order. Each shows who it is from,
a badge for its source, when it was made, the text it deletes and inserts, and the note it came with:

| Badge | Made by |
|---|---|
| Person | a person in Suggesting mode |
| Spec agent | the spec agent, for the person who asked it |
| Automation "<name>" | an automation |
| The finished spec <name> | a [finished spec](features.md#its-requirements-come-word-for-word) whose requirement it is, word for word |
| Automation, from "Someone in Confluence" | somebody who changed the [published page](publishing.md#when-somebody-edits-a-page-in-confluence) |
| MCP "<client>" | a coding agent connected over MCP (its client name and version) |
| API "<token name>" | a program using an API token |

- A suggestion your own agent made in an [Ask the agent](ask-the-agent.md) chat shows **Open the chat**, which opens
  that chat on the Agent page (only you see it: chats are yours alone).
- A suggestion of the spec agent says what it rests on (SRC-16): "Based on working material: Team wiki, Refunds", "Based on a conversation: …"
  or "Based on an approved source: …", with up to three files and how many more there are. The name of a file opens the passage. A suggestion
  that rests on files of several levels has a line for each, the one that counts least first. The level is the one the file has now
  ([knowledge.md](knowledge.md#how-much-a-source-counts)); a file you may not read is not named. What the agent named as its source is
  checked when it suggests ([sources.md](sources.md)); a suggestion without a source has no such line.
- A suggestion that answers a comment (SYNC-4: the [Fix design from drift](drift-checks.md#fix-design-from-drift)
  skill links each of its suggestions to the drift comment it fixes) says "Accepting it resolves the comment it
  answers." with **Open the comment**, which opens the thread in the Comments tab. Accepting it resolves that comment
  with a note naming the change; rejecting it leaves the comment open, with a note that says who rejected it. The change that a
  [finding](comments.md#take-the-offered-change) offers is such a suggestion too, and can be taken back after it was accepted: the text is as
  before then, the comment is open again, and the suggestion is **withdrawn**.
- Choosing a suggestion's text selects it in the document and scrolls to it. A link to a suggestion that is decided already (**Show it** of a
  settled finding) opens this tab and marks it in the Decided list, also when it is older than the ones listed.
- **Accept** makes the change part of the document; **Reject** removes it. Both are for project Editors and above; on an
  approved document only for people who may [reopen it](approvals.md), and the panel says so to everybody else who could decide. When an
  accepted suggestion deletes all the text of a list item, a paragraph, a heading or a row of a table, the item, paragraph,
  heading or row goes too.
- **Reject and say why**, beside **Reject** in this tab, opens a field for the reason (up to 2,000 characters). It stands with the suggestion
  under **Decided**, where everybody who can open the document reads it, and whoever suggested it is [told](#notifications) that it is there.
  Your own suggestions do not have it.
- The spec agent and other programs can suggest rows of a table: a row that comes or goes is marked by itself, the other rows stay as they are, and
  other suggestions in the table can wait beside it.
- Filter by **Author** and **Source**, then **Accept all from…** or **Reject all from…** decides every suggestion
  the filters show at once (at most 500), after you confirm. Without a filter they decide all of the document's
  pending suggestions.
- A bulk accept leaves out a suggestion of the spec agent, an automation or another program that someone else typed in after
  it was proposed: it shows "Changed after it was proposed". Read it and accept it on its own. What another suggestion
  proposes inside it does not count as typed, nor does what an accepted one left in it. Words that you put right yourself are
  accepted with the rest, as long as nobody else wrote in the document since the suggestion was made.
- Suggestions that write different words for the same text wait for you as well: a bulk accept takes neither, and says that
  one of them has to be chosen. Accept the one you want; its words take the place of the text, and the others for that text
  become **Outdated**. Words suggested inside a text that another suggestion takes away wait in the same way: accepted
  together, they would go with it. When the same chat of the agent suggests a text again that it changed already, its new suggestion takes
  the place of its first one, which is withdrawn. Lines that it added and nobody decided yet it writes anew as well when you tell
  it what you decided; it takes back its own suggestions only, never yours or a colleague's.
- A suggestion inside the text of another one that still waits belongs to that one: accepted, its words wait with it.
  They come into the document when the outer one is accepted, and go when it is rejected.
- **Decided** lists the latest accepted, rejected, withdrawn and outdated suggestions with who decided and when: 20 at first,
  and **Show more decided ones** for the ones before them, up to 500. When somebody
  changed the words of an agent's suggestion before accepting it, the list has the words that were accepted, and says "Accepted by
  Ann Owner, with changed words".
- A suggestion becomes **Outdated** when the text it changed was deleted or rewritten by someone else; it can no longer
  be applied. When an undo brings the text back within a day, the suggestion waits again; sources that an agent had
  given with it have to be added again.
- A suggestion holds text only. Text that you paste comes in as lines: a list keeps its bullets and numbers, a row of a table is a line
  with `|` between the cells, and the page says so. To paste a table or a list as it is, switch to Editing.
- Text that you copy or cut is the text as it stands, without the suggestions in it: a paragraph that is cut and pasted
  elsewhere keeps its words, and the suggestions in it become **Outdated**. Moved with the mouse, it keeps them. When you
  copy nothing but suggested words, you get these words.
- If a decision could not be applied, the panel says "This change could not be applied. Try again." with **Retry**.
  Nothing was changed: all the suggestions of that decision are still pending.

## The review bar

A bar above the document steps through its pending suggestions one at a time (EDT-2). It shows while the document has
pending suggestions, or when the address names a filter, and stays at the top of the page as you scroll.

- **1 / 9** says which suggestion is shown and how many there are; screen readers hear "Suggestion 2 of 9, by Spec
  agent, replaces “…” with “…”." at each step (each text cut to 120 characters).
- **Next** and **Previous** move to the next and previous suggestion in document order, outline it in the accent
  colour and scroll it to the middle of the view. They stop at either end; **Next document** follows.
- **Accept** and **Reject** decide the suggestion shown and move to the next one, saying what happened ("Accepted.
  Suggestion 2 of 8, …"). They are for project Editors and above; Commenters and Viewers step through and filter only.
  On an approved document **Accept** asks first, naming the file, as the panel does: it changes the approved text and
  reopens its phase. **Reject** leaves the text and its approvals as they are.
- **Author** and **Source** are the panel's filters: a filter chosen in one is chosen in the other, and it stays in
  the address (`?author=`, `?source=`), so a reload, a link or Back keeps it. A chat's or a drift check's filter
  (`?chat=`, `?drift=`) shows with **Show all**. When the author or source chosen has nothing pending left in the
  document, the panel lists every suggestion again, while the bar keeps the filter: it says none is left here, and
  **Next document** goes on with it.
- Placing the caret in a suggestion makes it the one the bar shows, also one you have just typed in Suggesting mode.
- **Next document** opens the next document of the project with pending suggestions under the same filters, with the
  bar on its first suggestion and the focus in the bar. Documents go in the project's order (its specs oldest first,
  each one's documents in workflow order: requirements or bugfix, design, tasks; then the project's own documents),
  or, with a chat's filter, in the order the chat changed them. It starts again at the first after the last, and says
  "No other document has suggestions to review." when there is none. A document opened from a share link (someone
  outside the project) has no Next document.
- If someone else decided the suggestion first (in another tab, or another person at the same moment), the bar says
  "Someone already decided this suggestion." and shows the next one; nothing is decided twice. A decision that could
  not be applied says so with **Retry**.

### Keys

| Action | Windows and Linux | macOS |
|---|---|---|
| Next suggestion | Alt+] | ⌥] |
| Previous suggestion | Alt+[ | ⌥[ |
| Accept the suggestion shown | Alt+Enter | ⌥↩ |
| Reject the suggestion shown | Alt+Backspace | ⌥⌫ |

- The keys work while the focus is in the bar or in the document. In the document, Accept and Reject act only when
  the caret or selection is in the suggestion the bar shows; elsewhere the editor's own meaning of the key stays
  (⌥⌫ deletes a word on a Mac).
- On a Mac, ⌥] and ⌥[ type ‘ and “. In a document you can type in, they move only from inside the suggestion shown;
  from the bar, and in a document open for viewing, they always move.
- The keys are the physical keys right of P, so they work on keyboard layouts where [ and ] are elsewhere; AltGr is
  not Alt.
- Each button's tooltip and `aria-keyshortcuts` name its key. The keys and the browsers that keep keys for
  themselves are in [supported-browsers.md](../cloud/supported-browsers.md#keyboard-shortcuts-the-browser-keeps).

## The bar over several documents

One dark bar stands under the text (LIV-5). It leads through the changes of a document and on to the next document, so an answer of the agent that changed three documents
is decided in one go, also without the mouse.

- **At the change.** The change that is decided has a frame, with a line below it: who suggested it and why ("Agent, for Olivia Owner. As
  the meeting decided."), what it rests on ("Source: Weekly of 12 December, line 8", a link), and **Reject** and **Accept**. After a decision the next
  change is shown with the focus on the same button. Whoever may not decide sees "Editors of this project accept or reject them." in place of the buttons.
- **In the bar:** the previous change, **1** of 4 changes, the next change, **Reject all** and **Accept all** for this document, **Undo**, "Document
  1 of 3", and **Next: Checkout service (design)**. The menu (⋯) has **Accept all** and **Reject all** for every document of the chat, or of the run that
  [wrote them from the code](old-systems.md), which ask once with the numbers, and shows the changes that a filter hides. After the last one the bar says "All changes are decided", with what was accepted and
  rejected, and has **Approve** when you may approve the text now. While flags are open in the document it says how many, and **Go through them with me** stands in
  the place of **Approve**: a flag is a question about the text, and its answer can change it. You can still approve from the page's bar.
- **Approve waits for you**: when you look at another page first, the bar is gone when you come back, and a card over the chat has
  **Approve** instead, until it is approved or you press **Not now**.
- **Documents** go in the order of [Next document](#the-review-bar): with a chat's filter, the documents that the chat changed.
- **Undo** takes back your last decision, also **Accept all**, then the one before it, up to 100 decisions of the last day. It knows what you decided in
  this browser tab, also in the Suggestions panel and in another document, and also after a reload; it says in which document changes wait again and
  leads there. What the server refuses is under [Undo a decision](#undo-a-decision).
- **Ctrl+Z** (Cmd+Z on macOS) is the same **Undo** in the bar and at the change. In the text it takes back what you did last there, whichever
  it was: words that you typed, or a change that you decided since the page was opened. **Undo** in the document's menu on a phone, and in the
  menu of the browser, does the same. Pressed before the decision is stored, it waits for that. A decision of before a reload is for the button only.
- **While you decide.** You can decide while the agent still writes. When a change goes without you, because somebody decided it, the agent took it back or
  its text was deleted, the bar shows the next one and says why ("The agent took back its change “…”."). A press in the moment in which the change under your
  finger was replaced does nothing.
- **When it fails.** The change comes back, the bar stays at it, and **Retry** decides it again. In an approved document the owner is asked before **Accept** opens it again.
- **Keys** are the ones [below the review bar](#keys). **Alt+\\** (⌥\\) leads from the text into the bar and back.
- In a low window, such as a laptop at a zoom of 200 %, the bar is one line, so that the change and its buttons fit above it.

## Undo a decision

Whoever accepted or rejected suggestions can undo that decision for a day (LIV-5): with **Undo** in [the bar](#the-bar-over-several-documents), or over the API. `POST /api/v1/orgs/:orgId/documents/:documentId/suggestions/undo`
with `{ "ids": [...] }` undoes the decisions that you made on these suggestions, each as a whole: of an **Accept all**, one id is
enough.

- The document has the text of before, with the marks of the suggestions, and they wait for a decision again. So do those that an accepted
  one had taken along because they wrote other words for the same text.
- The sources that a suggestion named wait with it again, and those whose place they had taken count again. What changed at a source
  meanwhile (its file, its frame, its lines of code, its table, its measurement or its shared requirement) is found as at every other
  source. A comment that an accepted suggestion had settled is open again.
- What somebody changed since stays as it is: a suggestion whose place has other words now stays decided (`changed`), and the rest of the
  same decision comes back. Text elsewhere in the document does not matter.
- Only you can undo your decision (`not_yours`), and only for 24 hours (`not_kept`). A decision that changes more than 2 MB of text
  is not kept at all. Undoing twice does nothing the second time (`waiting`).
- Accepted text of an approved document is not undone: open the document again first (409 `document_locked`). A rejection is.
- If accepting opened an approved document again, it stays open.
- The activity and the audit log say who undid it (`specs.suggestion.reopened`). Nobody is notified; whoever wrote the suggestion hears of
  the next decision.

## From an agent chat

The suggestions and comments an **Ask the agent** chat makes in the project's documents carry the chat on their badge.
The chat's **Agent changes** box, above its question box, lists every document it changed with its counts, links to
each with this panel showing only the chat's suggestions, and has **Accept all** and **Reject all** across the
documents after a confirmation naming how many suggestions and documents ([Ask the agent](ask-the-agent.md#the-agent-changes-box)).
Two routes of the chat (EDT-1; its owner only, like the chat) do the work:

- `GET /api/v1/orgs/:orgId/agent-chats/:chatId/changes` lists every document the chat changed, the first changed
  first: its title and spec, whether it is approved, the chat's suggestions by status (pending, accepted, rejected,
  withdrawn, outdated) and the comments its agent wrote; and whether your role may accept and reject (`canDecide`).
- `POST /api/v1/orgs/:orgId/agent-chats/:chatId/changes/decide` with `{ "decision": "accept" }` or `"reject"`, and
  optionally `documentIds`, decides the chat's pending suggestions document by document, with the same rules as the
  panel's **Accept all**: Editors and above, all or nothing in each document, and a suggestion someone else typed in after
  the agent proposed it is left pending and reported as changed. With `until` (a time) only the suggestions made up to
  then are decided: the box sends the time of its question, so that what the agent writes while you read the question
  waits for its own answer. Each document answers on its own: decided, refused
  (your role cannot decide there, the document is approved, or it is gone) or failed (try again; nothing changed in it).

A document's link from the chat opens it with the Suggestions panel showing only that chat's suggestions
(`?chat=<chat id>`): "Showing the suggestions of one agent chat only." **Accept all from this agent chat** and
**Reject all from this agent chat** decide those; **Show all** shows every pending suggestion again.

## Notifications

- When someone accepts or rejects your suggestion, you get a notification (in the inbox, and by email unless you turned
  it off) that says who did which of the two. A bulk decision is one notification with the number of your suggestions it
  decided. Deciding your own suggestion tells nobody. The notification opens the document with your suggestion marked under **Decided**
  (of several, the first).
- When someone accepts another suggestion for the same text, so that yours becomes **Outdated**, you are told that too: "Ann Owner
  accepted another change of the same text, so your suggestion no longer applies". Not when both were yours and one was decided.
- When the reason of a rejection was written, the notification says that there is one. The reason itself is under **Decided** only.
- When the spec agent or an automation suggests changes, the people who may accept them are told, at most once per
  document every 10 minutes. The email goes out ten minutes later, and not at all when every one of them was decided by then.
- Notifications and emails name the document and who decided, never the suggested text.

## Limits

- At most 500 pending suggestions per document (fewer if the operators set `SPECS_MAX_PENDING_SUGGESTIONS`): accept or
  reject some before suggesting more.
- A suggestion adds at most 64 KB of text, and its note is at most 2,000 characters.
- Accepting is refused (422 `limit_reached`, `document_bytes`) when it would take the document past its size: 256 KB
  for a product, steering, system design, skill or feature document, 200 KB for a knowledge note, 512 KB for a spec's
  documents (less when the operators set `SPECS_MAX_DOCUMENT_BYTES`). Nothing changes and the suggestion stays
  pending; take text out of the document first.
- A person can suggest 60 changes a minute through the API; an API token or MCP client 30 a minute.
- A program source (one agent run, automation, MCP client, API token, or one Ask the agent chat, all its answers
  together) that makes 200 suggestions in a document within an hour is paused for that document until the hour is
  over, and the people who may decide are told once. One Ask the agent answer also makes at most 200 suggestions in
  all ([ask-the-agent.md](ask-the-agent.md#what-the-agent-may-change)).
- Operators can stop the agent's suggestions with the kill switch `specs.agent_drafting`, and all of Specs with
  `specs.enabled` ([kill-switches.md](../runbooks/kill-switches.md)).
