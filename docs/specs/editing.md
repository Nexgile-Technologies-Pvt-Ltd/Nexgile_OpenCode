# Editing specs together

How several people edit one spec document at the same time, for support and for the web app's help link. The
editor is SPC-03's (`apps/web/src/specs/editor/`); the service behind it (SPC-02) is the "Collaboration" section of
[`apps/platform-api/README.md`](../../apps/platform-api/README.md#collaboration), and the browser side is
`createCollabProvider` of [`packages/spec-editor`](../../packages/spec-editor/README.md#connecting-live-co-editing).

## What people see

- Everyone who has a document open sees each other's edits as they type, usually within a fraction of a second,
  and each other's cursors with their names.
- People who may edit the document (project role Editor or above: [roles](roles.md)) can type; Commenters and
  Viewers see the live document read-only. An approved document is read-only for everyone.
- A role change applies to an open document within a few seconds: a demoted person's editor turns read-only, and a
  person who lost access to the project is disconnected.
- When operators turn co-editing off (the kill switch `specs.coediting`, [runbook](../runbooks/kill-switches.md#specscoediting)),
  every document turns read-only within 30 seconds and the editor says "Editing is turned off for now, so this
  document is read-only."; once it is back on, people can type again without reloading. Suggestions and comments keep working meanwhile.
- Edits are saved on the server within a moment. The Markdown copy of the document (what export, agents and
  `GET …/documents/:id/markdown` read) follows within 2 to 10 seconds. There is nothing to press: Ctrl+S (Cmd+S on macOS) says
  "Saved. What you write is saved by itself, a moment later.", where the browser would offer to store the web page as a file.
  When the server is killed between the two, the next one that opens the document, for a person or for a change by the
  program, writes the copy; when nobody opens it, the worker does within two minutes (`specs.collab.copies`, every minute).
  For a document that was deleted in these seconds, a job writes the copy once the document, its spec or its project is restored.

## The editor

A spec document opens at `/o/<org>/specs/<project>/s/<spec>/<document>` (for example `…/requirements`). The page
shows, from top to bottom: the mode picker, the status line, the people in the document, any banner, the document
itself, and beside it the outline (one entry per heading; choosing one puts the cursor there) and the side panels.

### The page of a document

Every document is shown in a page of three parts beside the project's
menu: a spec with its contracts, its plan and what it touches, a feature, a design, a component of the design, a product or steering
document, a skill, and a page of the knowledge. The bar, the tree, the tabs and the first line of the text stand at the same place for
all of them. The page itself does not scroll, each part does (`editor/DocumentFrame.tsx`):

- **The tree**: everything written in the project, down to each requirement, with the document that is open marked, and the search above it
  ([The tree beside a document](spec-folders.md#the-tree-beside-a-document)).
- **The text**: one bar with the name, the state, a fact and the people who are here, under it the line of the phases, and below
  them the document, beginning with its name. What has to stay in sight (no connection, text that is not saved, suggestions to
  review) is below the text. On a phone the line of the phases is there too, where the thumb is.
- **The panel**: the four tabs **Agent**, **Comments**, **Connections** and **History**
  ([The four tabs beside the text](#the-four-tabs-beside-the-text)), and right below their row what needs you, whichever is open.

The outline, one entry per heading, stands below the tree once you choose it in the menu under See.

The widths of the tree (180 to 400 pixels) and of the panel (280 to 640), what is folded and the last open tab are remembered for each
person in the browser, for every document.
Drag an edge, or use the arrow keys on it; press it twice for the width it had at first. Beside the menu, under 1180 pixels the
tree folds by itself, under 860 the panel too: both then open over the text, and on a phone each as a page of its own.

F6 goes from the tree to the text to the panel and round, Shift+F6 back. Alt+J opens and closes the agent, and Escape closes what lies
over the text. Paper gets the text and nothing else.

### What there is to know of a document, in one line

A feature, a design, a product document and a skill have one line under their name, such as "2 open specs change it · In Release 3 ·
Olivia looks after it" (`editor/FactsLine.tsx`). A press opens it: every fact with its links and its buttons, such as **Change** for who
looks after it. A second press closes it. What there is nothing to say about is not in the line, and a document of which nothing is known
has none. Whoever may only read sees the same line without the buttons.

| Document | What the line says |
|---|---|
| **Feature** | its state while it is retired, where it is live, the open specs that change it, the releases it is in, [how it works inside](features.md#how-a-feature-works-inside), who looks after it, its places in the code, what is not decided, its rules |
| **Design** | the feature it belongs to, or how it works inside; [what must not be touched](oddities.md#do-not-touch) in its code; who looks after it, its places in the code, what is not decided |
| **Product or steering document** | when the agent reads it, what is not decided |
| **Skill** | what it is for, and that a newer version of the organisation's skill waits |

The fields themselves, such as the front matter of a product document or the category of a skill, are under **Connections**, and what was
written in the front matter by hand can be read there as text. The places in the code are there too, in the section **Code**: those that are gone
first, ten at a time. A check that is running, or that failed, is a line in that section.

### The four tabs beside the text

Every document has the same four tabs, each named by what you ask (`editor/side-panel-places.ts`):

| Tab | What you ask | What is in it |
|---|---|---|
| **Agent** | Ask it, and see what it does | your chats, and above them the job that it does for this document |
| **Comments** | What did people say? | the comments and the suggestions, and folded below them the checks, the standards and the analysis |
| **Connections** | What is it connected with? | how many things of each kind (**As a map** opens them large), the sources, the links to and from other documents, where it belongs |
| **History** | What happened to it? | the steps, approvals and signatures, the versions and what changed in them, where it is published, its place in the repository |

- A tab says what is new in it without a reload: the number of open comments and suggestions, a dot for an answer of the agent that you did
  not read, the number of versions that others made since you were here last.
- What you typed and did not send stays when you open another tab. Its tab has a pencil, and for a comment a card at the top of the panel
  leads back to it.
- A comment stands beside its line where there is room, and in the tab where there is none ([comments.md](comments.md#in-the-document)).
- Where a panel is too narrow for the four words, only the open tab has its word, the others their picture.
- A note in Knowledge has the same four. A file there has its versions under History and what people say about it under Connections; nobody
  comments on it.
- On a page where no document is open (the start of Knowledge, the map of designs) the panel is folded, and beside it stand only the buttons
  of the tabs that have something to say there. Opened, it has all four, and Comments and History say in a sentence that there is no text.
- A guest finds in the tabs what was shared with them, and no tab Agent while the organisation keeps the agent from guests.
- For developers: `registerSpecSidePanel` adds a section to one of the four tabs. A new panel needs a line in `PANEL_PLACES`, or
  `side-panel-places.test.ts` fails. `showSpecSidePanel(id)` opens the tab and goes to the section. What a tab says of itself is given with
  `useSideTabMark`. A page without a document gives `DocumentFrame` its `tabsWithWords` (`TABS_WITHOUT_DOCUMENT`).

### Where everything is

Above the text stands one bar, the same on every document (`editor/DocumentPageBar.tsx`).

| Place | What is there |
|---|---|
| **The bar** | the name, the state (Draft, In review, Approved, Needs a new look; Suggesting or Viewing while one of them is chosen), one fact, the people who are here, **Connections**, **Share**, and three dots for the menu. Two buttons at most, whatever else is added |
| **The line of the phases** | Requirements, Design and Tasks of the spec, with a tick at what is approved. **Build** stands there while it is open. An API contract is named as a part of the design. A document without phases has no line |
| **The menu** (the three dots, or Shift+F10 on the name) | everything else, in groups that always stand in the same order: **Work on it** (approve, send back, ask for approval, Editing, Suggesting and Viewing), **Add to the text**, **Agent**, **See** (history, a comparison with the last version, the outline, impact, the API contracts, Build), **Take it with you** (the downloads, Copy link and Copy link to this place), **Place** (rename, folder), **Repository**, **Danger**. The field at its top searches in it: type two letters and press Enter |
| **`/` in the text** | what can be added to the text, at the start of a line or after a space. Go on typing to search, Enter adds it, Escape leaves the `/` as a letter. The same entries are in the menu under Add to the text |
| **At selected text** | a small bar: Comment, Ask agent, bold, a link, and **More**, with a work item made of the words. Alt+F10 goes into it, the arrow keys go along it, Escape goes back to the text. At a change that was opened for you, from a link or as the next one of a review, it waits for that key, so that it covers nothing |
| **Needs you**, at the top of the panel | one card for each thing that a person has to do: an approval that you are asked for, a document that was sent back, a draft of the agent that waits, a change in the repository. Two are in sight, the others behind a button. A card that you close stays closed for you in this browser |

- Everybody finds only what they may do. A guest is offered nothing that asks the agent while the organisation keeps it from guests.
- An action that takes longer than a moment says so at the bar, and what the server refused stands there in words until it is closed.
- **Make a work item** at selected text opens the form with the words as the title and the purpose, and with the spec filled in. The item
  that was made opens beside the text; when it is closed, the cursor is where it was.
- For developers: `registerSpecDocumentAction` takes `place` (`bar`, `menu`, `selection`, `slash` or `panel`), `group` and `order`. One that names
  no place goes into the menu, so a new feature cannot fill the bar again.
  `editor/__tests__/document-bar.test.tsx` asks every registered action for its place and counts the bar.

### Modes

| Mode | What it does | Who gets it |
|---|---|---|
| Editing | Typing changes the document for everyone | Editors and above, on a document that is not approved, while co-editing is on |
| Suggesting | Typing proposes changes that others accept or reject (SPC-04) | Commenters and above, also while co-editing is turned off |
| Viewing | Read only | Everyone |

- A person starts in Editing if they may edit, else Suggesting, else Viewing. The browser remembers the last mode
  each person chose on each document (a convenience only: the server decides what is saved).
- Whoever was moved to Viewing because their role changed can type again as soon as they may, without reloading. A
  person who chose Viewing stays there, and nobody is moved from Suggesting to Editing.
- Shortcuts: Ctrl+Alt+E, Ctrl+Alt+S and Ctrl+Alt+V (Cmd+Option on macOS) switch to Editing, Suggesting and Viewing.
  A mode that is not offered is not in the picker; a mode change is announced to screen readers.
- What Suggesting does, and how suggestions are accepted and rejected, is in [suggestions.md](suggestions.md).
- Comment threads on the text (Ctrl+Alt+M, Cmd+Option+M on macOS, in any mode) are in [comments.md](comments.md).
- Ctrl+Shift+F (Cmd+Shift+F on macOS) moves the cursor from the document to the Specs search box; the search box and
  page are in [search.md](search.md#the-search-box-and-the-search-page).
- Images in a document, and files on comments and work items, are in [attachments.md](attachments.md).
- Work items made from a spec's tasks (the chip on each task line, the **Create work items** bar, and how ticks and statuses follow each other) are in [work-items.md](work-items.md).
- Approving a phase, which makes its document read-only until it is reopened, is in [approvals.md](approvals.md).
- An approved document shows "Approved on <date>. Changes are suggestions until someone reopens it." and offers
  Suggesting and Viewing only, to Editors too.
- When the server holds someone read-only, the page says why: their role only lets them read, their role changed
  while the document was open, or the document is approved. The page never decides rights itself; it shows what the
  server says.

### People and cursors

- The avatars above the document show who has it open (a person with two tabs counts once; past eight, the rest are
  counted). Each other person's cursor shows in the text with their name, in a colour chosen so the name stays
  readable. Cursors are redrawn at most every 50 ms, however often they move, and your own cursor is sent at most
  every 50 ms (the text itself is sent at once). When you have the document open twice, the cursor of the other place says "You, elsewhere".
- Screen readers hear "<name> is editing <section>" when someone moves to another section, at most once every 10
  seconds.

### When many people are at work

What others change shows without a reload: words and cursors in the document you have open at once, everything else within a second or two.
With more than five pages of a project open, the pages take turns, because each of them asks the server again after a change:

| What changed | With forty pages open it shows |
| --- | --- |
| Something you did yourself | At once |
| The words and the comments of the document you have open | At once |
| The document, the feature or the work item you have open, in another way | Within about 10 seconds |
| Anything else: a page beside it, the numbers in the menu, the numbers of the home | Within about half a minute |

Nothing is left out by this, it only comes a little later, and several changes come together. A reload shows all of it.

### Markdown as you type

In Editing, Markdown typed at the start of a line becomes what it stands for: `## ` a heading, `- ` or `1. ` a list, `> `
a quote, `---` a line across the page, and three backticks (or `~~~`) with a language if you like, then Enter or a space,
a block of code (`mermaid` draws a diagram). Within a line, `**bold**`, `*slanted*`, `` `code` ``, `~~struck~~`,
`==highlighted==` and `[words](address)` do the same at their last character. The marks have to touch the words:
`5 * 3 and 4 * 2` stays as it is. In Chinese, Japanese and Korean no space is needed around them, also beside a mark such as
`：` or `“` (`**注意：**每人限一张`); GitHub shows the stars of such a passage. Ctrl+Z right after takes it back to what you
typed. To leave a block of code, press ArrowDown on its last line or Ctrl+Enter.

### Task lines

In a `tasks.md`, Backspace or Delete in an emptied task line takes the line away together with its `_Requirements:`,
`_Depends:` and `_Item:` lines; its detail lines and sub-tasks stay. A selection that goes on into another task is deleted
(also with a cut) so that the task that is left keeps its own requirements and its own work item.

### Numbered lists

Backspace in an empty item takes it out of its list, and Backspace once more takes the line away: the items above and
below are one list again. At the start of a list that stands right under another of its kind, Backspace puts the two
together.

**Acceptance criteria keep their numbers.** A criterion's ID is its number as written (`2.3` is number 3 of Requirement
2), and designs, tasks and tests name it. So in a requirements document the numbers under Acceptance Criteria are shown
as they are written, with a gap where one was taken out, and no edit changes the number of a criterion that was there. A
new one gets the number after the one above it or, between two criteria, the next free number: a criterion added behind
2 of 4 is number 5. If you write a new one in front of the words of another one and then press Enter, the number stays
with the words that were there. When Backspace puts two lists together, a criterion of the lower one whose number the
upper one has too gets a new number. A Word file, a PDF and a page in Confluence have the same numbers. Other numbered
lists count from their first item.

### Task lists

In a tasks document each task line has a box that shows its state (Not started, In progress, Done, Queued). Clicking
the box, or Ctrl+Enter (Cmd+Enter on macOS) on the line, moves it on: Not started, In progress, Done, and back.

- To start a task where there is none yet (a new spec's empty `tasks.md`), type `- [ ]` and a space at the start of a
  new line, in Editing: the line becomes a task with the next free number (1 in an empty document), and what follows
  is its title.
- To write below the instruction or the block of code that ends a document, click below it, or press ArrowDown on its
  last line; Ctrl+Enter anywhere in it does the same, and so do Ctrl+End (Cmd+Down on macOS) anywhere in the document
  and Ctrl+Home (Cmd+Up) for one that starts it. A line that blinks shows where the next words go. In every other
  document the two keys go to its last and its first words (below the front matter, if it has some); with Shift they
  select up to there.
- Ctrl+Up and Ctrl+Down (Option+Up and Option+Down on macOS) go to the beginning and the end of the paragraph, heading
  or criterion, and pressed there to those of the one before or after; with Shift they select up to there. A comment or
  a sign such as **No test** in it does not stop them.
- Enter at the end of a task opens the next one with the next free id (after 2.1 comes 2.2); Tab makes it a sub-task
  of the task above (2.2 becomes 2.1.1) and Shift+Tab moves it back up a level. The `_Depends:_` lines of other tasks that
  name it get its new number, and it waits for its own parent no more.
- If two people press Enter at the same moment they can get the same id. The second one is marked "Duplicate id 2.3"
  with a **Use next free id** button that renumbers it. Nobody else's text changes.
- `_Requirements: 1.2_`-style lines under a task show as chips; Enter on a selected chip edits it. To add one, press
  Enter after the task and type it with its two `_`: the line then belongs to that task. `Requirements`, `Files`, `Verify`,
  `Depends`, `Mode` and `Branch` work so. A `- [ ]` or the number (`2.`) typed at the start of a task line is left out, as
  the line has both.

### Highlights

Select text and press Ctrl+Shift+H (Cmd+Shift+H on macOS) to highlight it, or type `==text==`; the same keys on
highlighted text remove the highlight. The Markdown holds it as `==text==` (as Obsidian and many Markdown tools write
it), so it comes back highlighted from an export, a version restore or a repository import, and other Markdown readers
show the text with its `==` marks. Only a run of exactly two `=` that touches the text counts: `a == b` and `x === y`
stay as written.

### Tables

Markdown tables (the GitHub kind) show as tables (EDT-4): the Measures of success table of a product doc, or any table
someone writes, imports or pastes at the top level of a document. A table inside a list or a quote stays a raw block.

- **Insert table** in the document's menu (Editing) adds a table of three columns, a header row and two rows, after
  the block the caret is in (or in place of an empty paragraph), with the caret in its first cell.
- **Keys in a cell.** Tab goes to the next cell, and in the last cell adds a row; Shift+Tab goes back. Enter goes to
  the cell below, and in the last row adds a row: a cell's Markdown is one line, so Enter never splits a cell, and
  Shift+Enter does nothing. Backspace at a cell's start and Delete at its end stay in the cell; with every cell
  selected (drag across them), either deletes the table. ArrowDown in the last row (or ArrowRight at the end of the
  last cell) of a table that ends the document puts the caret after it, where typing starts a paragraph; ArrowUp (or
  ArrowLeft) before a table that starts it does the same above. Ctrl+End and Ctrl+Home go there from anywhere.
- **Three clicks** in a cell select that cell, also below its text; what is typed next replaces it.
- **The table menu.** With the caret in a table, a **Table** button at its top-right corner (below the corner when
  there is no room above) opens the menu: Insert row above or below, Delete row, Insert column left or right, Delete
  column, Align left, centre or right (a tick shows the column's alignment; choosing it again takes it off), and
  Delete table. Alt+F10 opens it from the keyboard; the arrow keys, Home and End move in it, Enter runs an item, and
  Escape or Tab closes it and goes back to the cell. An item that would not apply is greyed out: a table keeps at
  least one row and one column (Delete table removes it). An inserted row or column takes the caret.
- **The first row is the header row**, and a column's alignment is its header cell's, as in the Markdown: a row
  inserted above the header becomes the header, deleting the header row makes the next row the header, and the
  columns keep their alignment either way.
- **Column widths** are dragged at a column's right edge. Everyone in the document sees the new width, and it is
  still there after a reload: it is kept with the document's live copy. Markdown has no column widths, so the
  Markdown, and anything made from it (an export, the repository's copy, a document imported or restored from
  Markdown), has even columns.
- **What the Markdown holds.** A table nobody changes is written back exactly as it was (its spacing, a row with a
  cell missing or one too many, the delimiter row as written), however much is edited around it. Once a cell of it
  changes, the table is written in one form: `| a | b |` with a space each side, every row as wide as the widest,
  `---`, `:---:` or `---:` for the alignment, and a typed `|` as `\|`. Lines that look like a table but do not make
  one (a header and a delimiter row with different numbers of cells, a row that starts another block) stay a raw
  block, as written.
- **A paste into a cell** is one line of the cell: pasted paragraphs and lines are joined with spaces, and bold,
  links and the like are kept. Cells copied from a table paste over the cells. A table copied from a web page or a
  spreadsheet and pasted outside a table becomes a table, its first row the header. One copied cell is its text, and one
  copied column is a paragraph for each cell, or the next items where you paste it in a list.
- **Suggesting.** Typing in a cell is a suggestion like any other ([suggestions.md](suggestions.md)), and a comment
  on a cell's text stays on it when rows or columns are added. The table menu and Insert table are not shown, Enter
  in a cell is refused, and widths cannot be dragged: those would change the table rather than suggest text.
- **Narrow screens.** A table wider than the page scrolls sideways in its own box, and the caret takes the box with
  it. Where the document is read-only (a Viewer, an approved document), the box is in the tab order, named "Table",
  and the arrow keys scroll it.
- **Together.** Two people can type in different cells at once, and a row one adds while the other types keeps
  both.

### Smart paste and paste without formatting

In Editing (EDT-5):

- **Markdown pasted as plain text** (from a text editor, a terminal or a raw file) becomes formatted text: headings,
  lists, task lines, quotes, fenced code, bold, italics, code, links, highlights and tables ([Tables](#tables)).
  Plain text without Markdown pastes as before: an address with its scheme, one that starts with `www.` and an email address
  become links, and the name of a file (`README.md`) stays text.
- **Code copied from a code editor** becomes a fenced code block, with its language when the editor names it (VS
  Code does; JetBrains IDEs copy a monospace block, which becomes a block without one). One line of code becomes inline
  code. Markdown copied from VS Code is pasted as Markdown, not as a code block.
- **Ctrl+Shift+V** (Cmd+Shift+V on macOS) pastes the clipboard as plain text: nothing is read as Markdown, code or
  formatting, and `## text` stays those characters. Where the browser does not paste on that key itself (Chrome on
  macOS), the editor reads the clipboard's text, and the browser may ask once to allow it.
- **Text copied from a web page or another document** keeps its formatting: headings, lists, tables, links, bold, italics, code.
  What the editor has no formatting for is written as text, so nothing changes its meaning: `m²`, `10⁶` and `H₂O` keep their
  raised and lowered digits (other raised text gets `^` before it, lowered text `_`), and an emoji drawn as a picture is its
  character. A block of code keeps its lines, and its language when the page names it. The boxes of a task list (GitHub, Google Docs, Confluence)
  stay ticked or open. Lists from Word are lists, one in the other as in Word.
- **A section pasted in a list** (a heading and what is under it) goes after the list, or between its items where you pasted
  it: a requirement pasted behind the last criterion of another is a requirement of its own. Items pasted in a list of their
  kind become its next items. Bullets pasted behind a numbered item become a list of that item.
- **What the page hides stays out**, and the editor says so: hidden rows and columns of a spreadsheet, hidden text and
  comments of Word, and what "Track Changes" has as deleted.
- **Joined cells** of a table are the first cell with its text and empty ones beside and under it, so each other cell stays in its
  column. Several points in one cell stay apart (`• one • two`), and the table's title is a paragraph above it.
- **Links that a mail program wrapped** (Safe Links of Outlook and Teams, the redirects of Google and Slack) lead to the page itself again.
- **Text from a PDF or a mail** has the line ends of its page. Lines that a page broke in the middle of a sentence are one paragraph
  again, and bullets that are characters (`•`, `▪`) are a list. Short lines, such as an address, stay lines.
- **Undo** takes back one paste as a whole. Ctrl+Z and Ctrl+Shift+Z (Cmd+Z and Cmd+Shift+Z on macOS) undo and redo what you wrote, and
  nothing of what others wrote. On a phone or a tablet **Undo** and **Redo** are in the document's menu (the three dots). Undo in the
  browser's own menu does the same; its Redo stays grey.
- **Pictures in pasted text** (at most 100 at once) go where they stood, when the program puts them on the clipboard. Word and most web
  pages put only their addresses there: the text is pasted without them, and the editor says so. Copy such a picture by itself. A
  spreadsheet or Word also puts a picture of the copied cells or text there: the cells or the text are pasted, never that picture.
- **What is cut or copied in the editor** pastes as it was: a task keeps its box, its number, its place in the list and its details, a
  block of code its language, and the text its pictures.
- **Tasks pasted in a plan** leave the requirements and details of a task with that task. Tasks copied from their text on join the text at the
  caret; tasks of a text in Markdown come behind the task you are in, or before it from the start of its text.
- **Lines that start with a box** (`☐`, `☑`, as Word and mails have them) are tasks.
- **Everything at once.** Ctrl+A in a document with front matter selects all of the text after it, so your own text, pasted over a
  template, takes the template's place and the front matter stays. A section selected from its heading on is replaced with its heading.
- In a code block, raw block or front matter a paste is always the code's text, in a table cell it is one line of the
  cell ([Tables](#tables)). A selection that only begins or ends in one of them, such as a whole template with a diagram at its
  end, takes a paste as any text does. In Suggesting a paste is suggested text ([suggestions.md](suggestions.md)), never new
  blocks.

**In another program** (Word, Outlook, Excel, a chat) what you copied looks as it does here: a criterion and a task keep their number, a task its
box, a table its lines and its alignment, marked words their colour. A link to a document or to code leads there, and one that leads nowhere is
its words. A picture of the document is a link to it, because other programs cannot fetch it without your sign-in. Where only plain text
fits, numbers, bullets and boxes stand before the lines (`- [x] 2. Merge`), a tab between the cells of a row, and `~~` around struck words. Text with
suggestions that wait is copied as it stands ([suggestions.md](suggestions.md)). The pages that you can only read, such as an older version, a
variant or a document of a frozen release, are copied in the same way.

**In a spreadsheet** each cell of a copied table says whether it is a text or a number, so `00123` keeps its zeros, `1-2` does not become a day,
a long number keeps its last digits, and what begins with `=` is shown and never worked out. `4.50` and `1,234.50` are numbers and look
the same. `1,200` is one where your language writes a thousand so, and a text elsewhere. `1.234,50` is a number in Excel and a text in
LibreOffice.

**In a field** (a comment, the parts of a work item, a bug, a test case, the brief of a theme, a template, a question to the agent) you
write Markdown, and what you paste is written as Markdown too: a link keeps its address, a list, a table and a block of code stay one, and
what the page hides stays out. Where each line stands for itself (what a work item is done when), each point of a list is a line. A
question to the agent gets no signs around bold and italic words. Text of a word processor or a spreadsheet is pasted as text; a
screenshot or copied files are attached where the field takes files. Ctrl+Shift+V and Undo do the same as in a document.

### The language of the text

The app is in English; what you write in it may be in another language. The text of a document says to the browser which language
it is in, and so do a comment, an answer of the agent and the text of a knowledge file. A screen reader then reads a German
document out in German, and a browser that goes by it checks the spelling in German.

It is found from the text itself, by the small words that sentences are made of (the eleven languages of
[search](search.md)), and again about a second after a change. A few words that do not show their language, and a table of
codes, stay in the language of the app.

### Lines of guidance

New feature, product and steering documents start with a line in italics under each heading that says what belongs there. Such a
line, a paragraph all in italics, counts as guidance: not as something the team wrote, nor as a rule of a feature. So the editor does not
give its italics to your text:

- What you type or paste as plain text over the whole line is plain (a triple click selects it), and so is what you type at its start.
- Enter at its end starts a plain paragraph.

To write in italics yourself, press Ctrl+I (Cmd+I on macOS) first.

### Mentions

Type `@` at the start of a line, or after a space or an opening bracket, to mention something of the project
(DOC-4); in Chinese, Japanese and Thai text no space is needed before it. A picker opens and searches as you type: documents (specs' documents, features, product, steering and system
design documents, skills), work items (by title, by key such as `NEX-41`, or by its number), knowledge files (the project's and the
organisation's), feedback items and themes, at most eight of each, grouped by kind. When more match, the picker says so
under the list: more of the name finds the others. Arrow keys move, Enter chooses,
Escape closes the picker and keeps the `@` as typed. An `@` inside a word (an email address such as
`ana@example.com`) or in code never opens it. **Mention** in the document's menu, under **Add to the text**, opens the same picker, and puts the
mention at the cursor. Of two documents of one name each has its short name below it, or its file where that is the same too.

Choosing a document offers its headings next: **Whole document**, then each heading in order (Backspace or **Back**
returns to the search). The `@` becomes an ordinary Markdown link, so the repository, GitHub and the desktop app read
it as one, and export and import keep it byte for byte:

| Mention of | Written as |
|---|---|
| A document | A relative link to its file, with its title (and its spec's) as text: `[Checkout: Design](design.md)` |
| A heading | The same link with the heading's slug: `[Session timeout](../../steering/rules.md#session-timeout)` |
| A work item, feedback item or theme | Its address in the web app with its key as text: `[NEX-41](https://<host>/o/<org>/specs/NEX/items/NEX-41)` |
| A knowledge file | Its address in the web app with its name as text: `[interviews.pdf](https://<host>/o/<org>/specs/NEX/knowledge?file=<id>)` |
| A component or data model (`#` and a letter, DOC-3) | Its page in the web app with `#` and its name as text: `[#BillingService](https://<host>/o/<org>/specs/NEX/design/components/BillingService)` |

In the editor a mention shows as a chip: the link's text, then what it names now, such as "Store the card token · In
progress" for a work item or the document's title for a document. For a document of a feature the title stands with the
feature's name before it, such as "Checkout: Design", so a feature that was renamed after the mention shows its new name
beside the old one in the text. Where the link's text says the same already, the chip is only an arrow. A chip leads to
the item's or document's page. A mention whose item or document is gone says **Not found**, and a heading link whose
heading was renamed or removed says **Heading not found** (the link is by the heading's slug); the document still lists
the link under **Linked from**. The chips are drawn beside the text and never change it.

Only items of the document's own organisation and project are mentions; a link to another organisation's or
project's item is an ordinary outside link. A work item, feedback item or theme lists the documents that mention it
under **Mentioned in** on its page, updated a few seconds after a document changes. A link to a document's file that
someone typed by hand is a mention too, and a link written by hand to an item's address is one as well.
A feature, a skill, a product or a steering document that gets another short name keeps the mentions of it. Components
and data models are mentioned with `#` instead of `@` ([design documents](design-documents.md#components-and-data-models)).

### Pasting and limits

A paste adds at most 256 KB, and a document holds at most 512 KB of Markdown; a larger paste is refused with "That
paste is too large…" and nothing changes. Pasted and dropped images are uploaded and shown where they were put
([attachments.md](attachments.md)); other pasted or dropped files are left out, and links with a scheme
other than `http`, `https` or `mailto` (`javascript:` for one) are removed; relative links stay. Markdown the editor cannot show as formatted text (raw HTML, unusual
blocks) is kept exactly as written, in a monospace box.

A comment (`<!-- … -->`) shows as "A note for whoever writes this. It is not part of the text." An empty plan has such a
comment on how its tasks are written, for whatever writes the file. The page says in its place **There is no task yet**, with **Write the
first task**; the comment itself shows only while it is selected (Ctrl+A), and nothing of it once a task is there.

### The status line

| It says | Meaning |
|---|---|
| Connecting… | Opening the connection |
| Saving… | Changes are on their way to the server |
| Saved | Everything typed is on the server |
| Offline. Your changes are kept on this device and sent when you are back. | No connection; typing goes on |
| Offline. What others write comes when you are back. | No connection, for somebody who only reads the page |
| Nothing can be saved at the moment. What you write is kept on this device and saved as soon as that works again. | The service answers and cannot store anything, for example while its database is being looked after; typing goes on |
| Nothing can be changed at the moment. You can still read everything. | The same, for somebody who only reads the page |
| Read only | The server lets this person read only (the reason is shown) |
| You were signed out. Sign in again to send your changes. | The session ended; **Sign in again** comes back to this document |
| You no longer have access | The person was removed from the project |
| This document reached its size limit (512 KB) | Adding text is refused until something is deleted. What was typed meanwhile stays in the browser; the next deletion sends it all again without a reload, and it is saved if the document does not grow |
| This document was changed by a newer version of the app. Reload to keep editing. | See below |
| This document cannot be opened. | The server cannot read the document's stored copy: see below |

If the editor cannot open a document at all, the page says "This document could not be opened." with a link that
downloads the document's Markdown. That is also what it says, without trying again, when the server cannot read the
document's stored copy (the connection closes with 4500); "Offline" is only for a connection that can come back.

**A newer version's content.** If someone on a newer version of the app adds something this version cannot show,
this version keeps it as it is for everyone, stops editing, and asks to reload. It never removes what it cannot show.

**The text comes, and the live connection does not.** While nothing can be changed, or where a network lets web pages through and no live
connection, a browser that had the document open before shows its own copy. Any other shows the text as it was saved last, to read, under
"This is the text as it was saved last. What others write comes when this page is connected again." The document opens by itself as soon as
it can, in the same place.

## Working offline

When the connection drops, people keep typing: the edits stay in the browser and go out when it is back, merged
with what others typed meanwhile, without losing either side. Until then the editor says "Offline. Your changes are
kept on this device and sent when you are back." The browser tries again after 1 second, then waits longer each time, up to 30 seconds.

Words that someone typed offline in a part that somebody else removed meanwhile (deleted it, made a list of it, or
restored an older version without it) have no place in the document any more. The editor then says "While you were
offline, somebody removed a part of this document that you were writing in, so your words there are not in it." with
**Copy my words**, which gives that part as it read for the person who typed. The words are kept in the page only.

Edits that waited offline for more than 14 days are not sent on their own: the editor asks whether to send them or
to discard them.

If the document turns read-only while someone has edits that were never saved (it was approved, their role was
lowered, or co-editing was turned off), the editor keeps what they had typed as text they can copy, and shows the saved document.
The banner says "Some of your changes could not be saved because this document changed or your role changed." with
**Copy my unsent text**.

If someone loses the document while they have edits that were never saved (the project was archived, they were
removed from it, or the spec was deleted, for example while they typed offline), the page stays on the document,
read-only, and says "You no longer have access to this document, so your last changes were not saved. Copy them
before you leave this page." with **Copy my unsent text** and **Dismiss**. The text is kept in the page only: the
offline copy is deleted as usual. After **Dismiss** the page reads the project again and says what the person can
see now (often "Page not found"). Without unsaved edits it does that at once.

Whoever is removed from an organisation and stays signed in for others keeps no copy of its documents on the device, also of those that
they never open again: the offline copies go with the next page that is loaded ([what the browser keeps](../cloud/security.md#what-the-browser-keeps)).

If the session ends while someone types (it expired, or was revoked), what they typed meanwhile stays in the offline
copy. When the editor is the first part of the page to find out, it says "You were signed out." with **Sign in again**
and keeps what they type. As soon as any other request of the page finds out too (the page reads its links, comments
and events again within a second of the connection coming back), the app signs the tab out like every other page and
goes to the sign-in page, which comes back to this document. So the editor's line may show only briefly, or not at
all. When the same person signs in again, the edits from the offline copy are sent. If a different person signs in on
that browser, the first person's offline copies are deleted first.

## When two people change the same thing

The text of a document is written together, letter by letter. Everything else, such as a release, a request, an open point or a
list of demands, is saved with a button, and somebody else may save it while your form is open. Nobody's words are written over
without a sign:

- **They changed something that you left alone.** It comes into your form by itself, and your change is saved beside it. Such
  forms are those of a [release](releases.md), a [request to another project](project-requests.md), an [urgent fix](urgent-fixes.md),
  a [list of demands](demands.md) and who can open it, a [program without its code](lost-programs.md) and its screens, and a
  [question about quality](quality-targets.md).
- **You both changed the same field.** The form keeps your words and says "This stands there now:" with theirs. **Save** then
  replaces theirs with yours. Take theirs over, and there is nothing to ask any more.
- **You decide about it**, for example refuse a request or withdraw an urgent fix. The dialog says what changed since you opened it.
- **They deleted it**, or took your access away. The page names it ("… was here when you opened it"), leads back to the project, and
  shows what you had typed on it, to copy. Whoever is taken out of the whole project reads only "Page not found", and their own words.
- **They gave or took somebody's access** while your list was open: a role chosen on an old page changes nothing. The list shows
  how it is now, and you choose again.

## What stays on the device

To keep offline edits through a closed tab or a crash, the browser keeps a copy of each document a person opens in
the browser's storage (IndexedDB, one database per person and document, named `nexgile-spec-<userId>-<documentId>`).
That copy holds the document's text, including edits not saved yet, on the person's device. It is deleted:

- when the person signs out, on any page, in this tab or another one; a session that merely ended (it
  expired or was revoked) keeps the copies, so that the same person's unsent edits are sent once they sign in again;
- when a different person signs in on that browser;
- when they lose access to the document, or it is deleted;
- when they discard old offline edits at the 14-day prompt;
- when they clear the site's data in the browser.

Some browsers do not keep the copy: their profile is broken, the disk is full, or a policy refuses it. The document opens all the same
(after 10 seconds at most, when the browser does not answer at all), and what is typed is sent as always. Offline, the status line then says
"Offline. This browser cannot keep your changes, so leave this page open until you are back.", and the browser asks before the page is
left with edits that were not sent.

What stood unsent in other fields of the page, such as a comment or an open point, waits in the tab for the same person when the
sign-in ends by itself: see [what a person sees](../cloud/sign-in.md#expiry).

People who use a shared or public computer should sign out when they are done. The privacy policy (OPS-14) covers
this copy.

## What the server keeps about editing

Besides the document itself (its updates, snapshots and versions, deleted with the document):

| Data | Where | Kept |
|---|---|---|
| Which person made each change | `spec_document_updates.actor_user_id`, `spec_doc_clients.user_id` | With the document |
| A one-time ticket to open the connection, bound to the person and session | `spec_collab_tickets` (`user_id`, `session_id`, the ticket's hash) | 1 day |
| Who is looking at the document and where their cursor is | In memory only, while they are connected | Never stored |

These rows belong in OPS-07's data inventory (`docs/privacy/data-inventory.md`) when it is written. Logs carry ids
only, never document text or tickets.

## Limits

A document holds at most 512 KB of Markdown; past that, edits that add text are refused until something is deleted.
Each server takes at most 100 connections to one document and 20 connections of one person; past that the
editor tries again later.
