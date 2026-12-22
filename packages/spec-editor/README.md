# @nexgile/spec-editor

**Product:** Specs (product 3). SPC-15 (#478).

The document model of collaborative specs: one editor schema for every spec document kind, a
Markdown codec that writes back, byte for byte, every part of a document that an edit did not
touch, and the adapter to the CRDT document that people edit together (D5, Yjs). The co-editing service (SPC-02), the browser editor (SPC-03) and repository sync (SPC-13)
use it, so a spec written in the browser comes back to the repository in exactly the grammar the
desktop app, the Conductor and the Coding Agent's checkpoint read.

Browser-safe and Bun-safe: no React and no Node built-in (`src/__tests__/imports.test.ts` reads the
sources and builds the package for the browser).

## Entry points

| Name | File | What |
|---|---|---|
| `specEditorExtensions(kind)`, `specSchema(kind)` | `schema.ts` | The TipTap extensions of a document kind (the same list on the server and in the browser) and its ProseMirror schema |
| `parseSpecMarkdown(markdown, kind)` | `codec.ts` | Markdown to the editor's JSON, with `meta` (`eol`, `finalNewline`); throws `SpecDocTooLarge` over 512 KB (`SPECS_MAX_DOCUMENT_BYTES`, UTF-8 bytes) |
| `serializeSpecDoc(doc, meta?)` | `codec.ts` | The editor's JSON or a ProseMirror node back to Markdown; without `meta`, the line ending and final newline are read from the blocks (a document that went through the CRDT has no other record of them) |
| `roundTrip(markdown, kind)` | `codec.ts` | Parse and serialize |
| `splitSpecBlocks(markdown, kind?)` | `codec.ts` | The top-level blocks byte for byte, each with the text after it; joined they equal the input (SPC-06, SPC-14) |
| `blocksOfPastedMarkdown(markdown)` | `paste.ts` | Markdown pasted as plain text as the editor's blocks, without sources, front matter or unsafe links (EDT-5's smart paste) |
| `documentTree(doc)`, `acceptedTree(tree)`, `TreeBlock` | `document-tree.ts` | A document as a small tree of plain blocks and runs of text for a writer of files (SGN-3's Word files): one `TreeBlock` type for each kind of block, tasks and metadata lines read apart, open suggestions kept or left out, and the *places* comments are put at. `NODE_USE` says what becomes of every node of the schema: a new node without an entry fails the type check. `inlineByPlace`, `acceptedOffset` and `placeOfPosition` find an editor's position in it |
| `combineDocuments(input)`, `HeadingAnchors` | `combine.ts` | Several documents as one Markdown file: a title, a line, a table of contents linking each heading (github-slugger's anchors, unique in the file) and each document with its headings moved down; front matter left out (EDT-6's Download as one file) |
| `insertTable`, `TABLE_COMMANDS`, `setColumnAlign`, `columnAlignAt`, `specTableEditing()` | `table-editing.ts` (and `tables.ts`, the Markdown) | EDT-4's tables: the commands of the table menu, the keys in a cell and the editing plugins (the header rule, a paste into a cell); see [Tables](#tables) |
| `parseEmbedLine(text)`, `embedLine(attrs)`, `EMBED_MARKER` | `embeds.ts` | EDT-3's embed line `[label](href){embed}`: the embed a paragraph's text is, and the canonical line of one; see [Embeds](#embeds) |
| `isSafeHref(href)`, `isSafeImageSrc(src)` | `links.ts` | The one rule for links and images: links open only for `http:`, `https:`, `mailto:` and relative references; images load only from `https:` and this project's attachments (SPC-17) |
| `readSpecTasks(doc)`; `setTaskState`, `setTaskMeta`, `insertTask`, `removeTask` | `tasks.ts` | The tasks of a document's task lists as both `tasks.md` readers read them, and the edits that change one task (SPC-10, SPC-13); see [Tasks](#tasks) |
| `yjsAdapter`, `SPEC_COLLAB_FIELD`, `SpecAnchor` | `collab/adapter.ts` | A spec document as a Yjs document: Markdown in and out, server-side edits, comment anchors and the check of incoming updates (SPC-02 to SPC-05, SPC-10, SPC-13); see [Collaboration](#collaboration-the-d5-adapter) |
| `createCollabProvider(opts)`, `clearOfflineCopies(userId)` | `collab/provider.ts` | The browser side of live co-editing: a Yjs document on platform-api's collaboration socket, with reconnects, an offline copy in IndexedDB and a status for the editor (SPC-02, SPC-03); see [Connecting](#connecting-live-co-editing) |
| `subscribeProjectEvents(orgId, projectId, onEvent, opts)` | `collab/events.ts` | The project event stream: tells an open page that comments, suggestions, approvals, work items or documents of a project changed (SPC-02); see [Project events](#project-events) |
| `N`, `NODE_ATTRS`, `MARK_ATTRS`, `SOURCE_ATTRS` | `nodes.ts` | Node and mark names and their attributes: one table the schema, the codec and the hashes read |

Document kinds: `requirements`, `bugfix`, `design`, `tasks`, `steering`, `product`, `system_design`, `skill`,
`knowledge`, `feature` and `contract`.

An API contract (`contract`, DSI-1) is YAML or JSON, not Markdown. Its document is one `specSource` block that holds
the text as it is, with the suggestion marks and nothing else; line endings and a byte order mark are kept beside it,
so an unchanged file comes back byte for byte. `kindIsSource(kind)` says so, `MARKDOWN_DOCUMENT_KINDS` lists the
others, and `source-text.ts` holds its reader, its writer and `lineChanges`, the changed lines a restore or an import
applies. It may be 2 MB (`documentByteLimit`), the Markdown kinds at most 512 KB.
Only `steering` and `product` may start with front matter.

## Nodes and marks

StarterKit's nodes and marks keep their names (`paragraph`, `heading`, `bulletList`, `bold`,
`italic` …), so TipTap's commands work on them; they carry the attributes Markdown needs to come
back as written. The spec nodes:

| Node or mark | Holds | Markdown |
|---|---|---|
| `specTaskList` | The lines of a task region, flat, in order | A list holding a task line or a `_Key: value_` line |
| `specTaskItem` | `state` (`' '`, `'~'`, `'-'`, `'x'`, `'X'`), `optional`, `id` (as written, or null), `idDot`, `marker` (`-`, `*`, `+`, `1.`), `indent` (as written); the title as inline content | `- [ ]* 2.2 Title` |
| `specMetaLine` | `key`, `value` (as written), `bullet` (`-` or none), `indent` | `- _Requirements: 1.1, 2.3_` |
| `specListLine` | Any other line of a task region: `marker` (none for a detail line), `indent`; inline content | `  - Create the folders` |
| `specCodeBlock` | `fence` (as written), `info`, `indent`, `closed`; the code as text (Mermaid among them) | a fenced block |
| `specEmbed` (EDT-3) | `href`, `label`: a prototype (an HTML attachment) or a video of the document, an atom block at the top level | one line of its own, `[label](href){embed}` (`embeds.ts`): a link and a marker to any other reader |
| `specTable` (EDT-4) | A GFM table at the top level: `specTableRow`s of `specTableHeader` (the first row) and `specTableCell` cells, each with `align` (`left`, `center`, `right` or null) and inline content of one line; prosemirror-tables' `colspan` and `rowspan` are always 1, and `colwidth` (a dragged column width) is kept in the shared document but never in the Markdown | `\| a \| b \|`, `\| --- \| ---: \|`, a row per line; see [Tables](#tables) |
| `rawBlock` | The text of what the schema does not model: HTML blocks and comments, lines that look like a table but do not make one (and tables inside a list or quote), link reference and footnote definitions, indented code, lists or quotes nested deeper than 100 levels | verbatim |
| `frontMatter` | The YAML text of a steering or product document | `---` … `---` |
| `image` (inline) | `src`, `alt`, `title` | an exclamation mark, then `[alt](src "title")` |
| `link` mark | `href` (as written), `title` | `[text](href "title")` |
| `bold`, `italic` marks | `delim` (`**`/`__`, `_`/`*`) | as written; new ones `**` and `_` |
| `strike` mark | | `~~text~~` |
| `highlight` mark (EDT-5) | | `==text==`: like `~~`, a run of exactly two `=` that flanks the text; drawn as `<mark>`, Mod+Shift+H toggles it |
| `hardBreak` | `marker` (a backslash or two spaces) | as written |
| `bulletList`, `orderedList` | `marker`; `start`, `delimiter` (`.` or `)`); `tight` | as written |
| `listItem` | `number`: the number an ordered list's item was written with (null in a bullet list) | `3.` |
| `heading` | `level`, `setext` | `#` or an underline, as written |
| `suggestionInsert`, `suggestionDelete` marks | `suggestionId` | not written: the Markdown holds the text before the suggestion (SPC-04 decides what an export contains) |

A task region is read the way both `tasks.md` readers read tasks: indented lines and marker lines
continue it, blank lines and fences inside it are transparent, and a heading, an unindented fence
or unindented paragraph text ends it. A task line matches the grammar's `TASK_LINE` first (ids up
to three levels), then the Conductor's (`[~]`, `1.` markers, no id).

`rawBlock` and `frontMatter` are text, never HTML: SPC-03 draws them as monospace text, so imported
repository content cannot run script in the browser. A link whose href `isSafeHref` refuses is drawn
as a `<span>`, and an image whose source `isSafeImageSrc` refuses as its alt text; both are kept and
written back as they were.

## Embeds

EDT-3: a prototype or a video in a document is a `specEmbed` block, written as a line of its own:
`[Prototype: checkout](/api/v1/orgs/<org>/attachments/<id>){embed}`. A reader that knows nothing of embeds (the
desktop app, GitHub, the grammar) shows a link and the marker as text; an export to the repository rewrites the link
to the committed file, `[…](assets/<id>-checkout.html){embed}`, which the desktop app opens as a file, and an import
rewrites it back. The line is an embed only when it is a whole top-level paragraph of one line, the link's text is
plain (no emphasis, code span or image), the link has no title, its destination has no space, parenthesis, angle
bracket or backslash, nothing but `{embed}` follows the link's closing parenthesis, and the line is one link (not two
links to the same place). Every near miss stays a paragraph, as written. A new or edited embed is written as
`[label](href){embed}`, its label escaped only where it would read otherwise and kept on one line (spaces at its edges
dropped); a destination with a character it cannot hold is written percent-encoded. The codec keeps any destination;
the web app loads only this project's attachments (`apps/web/src/specs/editor/attachments/embed-view.ts`).
`embeds.test.ts` checks each case, 2,000 random labels and the block through the CRDT and a whole-block suggestion.

## Tables

EDT-4: a GFM table at the top level of a document is a `specTable` (`tables.ts` reads and writes it, `blocks.ts`
finds it). A table starts with a header row and a delimiter row of the same number of cells (`| --- | :---: |`, edge
pipes optional) and runs until a blank line or a line that starts another block; a line without a pipe right after
it is still a row, as GFM reads it. Body rows are padded with empty cells or cut to the header's width. When the
header and the delimiter differ in cells, or a row starts another block, the lines stay a `rawBlock`, as written.
A table inside a list or a quote stays raw too.

Like every block, a table keeps its source: unchanged, it is written back byte for byte (its spacing, short or long
rows, the delimiter as written). Once a cell changes it is written in one form (`tableLines`): a space of padding each
side, every row as wide as the widest, the delimiter from the header cells' alignment (`---`, `:---`, `:---:`,
`---:`), a `|` in a cell's text as `\|`, and a line break in a cell as a space (a GFM cell is one line).

In the editor (`table-editing.ts`): `insertTable` adds a three-column table; `TABLE_COMMANDS` are the menu's commands,
each a ProseMirror command that, asked without `dispatch`, says whether it applies (Delete row and Delete column
refuse the table's last row or column); `SpecTableKeys` are Tab, Shift+Tab, Enter (the next cell, or a new row) and
the arrow keys out of a table that starts or ends the document; `SpecTableBehaviour` runs prosemirror-tables'
editing, keeps the first row the header row with each column aligned as its header cell, and makes a paste into a cell
one line. The repairs run on the person's own changes only, never on changes from the shared document, so two editors
do not both repair one change. Column resizing and the table menu are the web app's
(`apps/web/src/specs/editor/extensions.ts`, `tables/TableMenu.tsx`). `tables.test.ts` checks the cases, irregular
tables byte for byte through the CRDT, comments and suggestions in cells, and two people editing one table.

## The lossless rule

Every top-level block, every item of a top-level list and every line of a task list carries four
attributes (`nodes.ts` `SOURCE_ATTRS`):

- `src`: the node's text as written, without the line ending of its last line;
- `srcHash`: the hash of the node's canonical form when `src` was taken (`fingerprint.ts`: type,
  attributes with defaults filled in, inline content as the Markdown holds it, a container's
  children by their hashes);
- `gap`: what followed the node up to the next node of its container (its line ending and blank
  lines), or for the last block the rest of the text;
- `srcNext`: the hash of the node that followed it then (`$end` for the last one).

The serializer writes `src` while the node still hashes to `srcHash`, and the canonical style
otherwise. There is no dirty flag: an edit that is undone writes the original text again, and a
node that arrives through the CRDT from another person follows the same rule. Between two top-level
blocks it writes the `gap` while it holds a blank line, while both neighbours are unchanged, or
while they are still the two that stood there (`srcNext` is the next block's `srcHash`) and their
text joined still reads as the same two blocks; a blank line otherwise. Between list items and task
lines it writes the `gap`. A new or edited last block
ends with a line ending when the document did.

Two edits write less than the canonical line. A task line whose only change is its state is its
`src` with that one character replaced, and a `_Key: value_` line whose only change is its value
is its `src` with the value replaced, whichever transaction made the change. An edited item of an
ordered list keeps the number it was written with (`listItem.number`, part of the hash, so a forged
number in a source fails the check), and a new item takes the number after the one before it:
deleting item 2 and editing item 3 still writes `3.`.

**Sources are checked, not trusted.** They arrive through the CRDT from other people, so a
collaborator could send a `src` that says something other than what the editor shows. A top-level
block written from sources must read back, on its own, as the block the editor holds
(`blocks.ts` `parseOneBlock`), and a gap must hold only spaces, tabs and line endings; a block that
fails is written in the canonical style. The Markdown therefore never holds text the editor does
not show. The sources the parser itself read are remembered (up to 2,000,000 characters, oldest
dropped first), so an unchanged document is not parsed twice; the tests check, for every corpus
file and 10,000 random strings, that each source read alone gives its block.

## Canonical style (new and edited text)

`-` bullets, `_` italics, `**` bold, task lines as `TASKS_PROMPT_GUIDE` writes them (`- [ ] N. Title`,
sub-tasks `- [ ] N.M Title`, optional `- [ ]* …`), meta lines `_Key: value_`, two-space indentation
for task children, numbered criteria `N. `, one blank line between blocks, EARS keywords as typed,
the document's own line ending. Text that would read as markup is escaped, and every inline write
is parsed back and checked before it is used. A task with an id and no title keeps the space after
the id (`- [ ] 5. `): the Conductor's reader takes an id only when whitespace follows it. A wrapped
line of a paragraph keeps its indentation: the grammar reads `   1.5 KB long` under a criterion as
the criterion's text, and `1.5 KB long` at the margin as criterion 1.5.

Known limits of the canonical style (the lossless path is not affected): a carriage return that is
not followed by a line feed and ends a line cannot be written (it would join the line ending); a
code span whose content holds backtick runs of both one and two characters, at the start of a line,
reads as a fence; tabs used as indentation inside list items are written as spaces.

## Tasks

`readSpecTasks(doc)` (the editor's JSON or a ProseMirror node) returns the tasks of the document's
task lists in document order: `id`, `writtenId`, `state`, `optional`, `title`, `parentId`,
`children`, `meta` (every `_Key: value_` line, key lower-cased, values in order), `requirements`,
`depends`, `details`, `itemKey` (the `_Item:_` value, SPC-10), `line` (1-based, in the Markdown the
document serializes to), `pos` (the task line node) and `end` (after the last line it owns).

- Ids are the ones the Conductor's `parseTasksMd` gives: the id as written, `t<line>` for a task
  without one, `<id>@<line>` for a later task whose id is taken. Every task can be named, and on a
  file the grammar reads without error the ids are the grammar's `parseTasks` ids
  (`grammar-parity.test.ts` checks both on every corpus file).
- Structure is the grammar's, read from the Markdown the document serializes to: a task's parent is
  the innermost task line it is indented under (a tab counts four columns); a meta or detail line
  belongs to the innermost task it is indented under, after sub-tasks too; a heading, or a block at
  the margin other than fenced code, ends every open task; fenced code is transparent.
- The grammar reads the boxes ` `, `x`, `X` and `-`; `[~]` (the Conductor's in progress) is a task
  for the Conductor only, so a task set to `~` leaves the grammar's plan. Both readers stay as they
  are: they are the reference.

The edits take a transaction and change only the lines they name:

| Function | Does | Returns |
|---|---|---|
| `setTaskState(tr, id, state)` | Sets the box (`' '`, `'~'`, `'-'`, `'x'`, `'X'`); `'x'` on `[X]` keeps the capital | false for an unknown id; throws for another character |
| `setTaskMeta(tr, id, key, value \| null)` | Replaces the value of the task's first line of that key (by any of its names, such as `Requirement` for `Requirements`, in any case), or adds `- _Key: value_` after the task's own lines and before its first sub-task; `null` removes every line of the key. The value is cleaned as the grammar cleans it (no line break, `_` or backtick) | false for an unknown id; throws for a key the grammar does not read |
| `insertTask(tr, { title, parentId?, afterId?, id?, state?, optional?, meta? })` | Writes a task line and its meta lines after `afterId`'s lines, else at the end of `parentId`'s, else at the end of the plan (a new task list at the end of a document without one). The id is `id` or the next free one at its level (none when its siblings have none); the marker and indentation are its siblings' | the new task's id, or null for an unknown parent or sibling, or a sibling under another parent |
| `removeTask(tr, id)` | Removes the task line and the lines it owns (meta and detail lines, sub-tasks); an emptied list goes too | false for an unknown id |

The Markdown they give equals what the grammar's `setTaskStateInText` and `setTaskMetaInText` give,
for every task of every corpus file (`tasks.test.ts`), and every other line stays byte for byte.

Ids name the tasks of the document as the transaction found it (`tr.before`), so a batch of edits in
one transaction can use the ids of one `readSpecTasks` call, even after an earlier edit moved lines.
An id that names no task still there names a task the transaction added, by its id now (the id
`insertTask` returned). A generated id names a line: a new task without an id is named by it only
while no edit moves its line and no task of the first read has that id.

`property.test.ts` runs 1,000 seeded edit scripts of one to eight edits on every tasks and
requirements sample of the corpus (insert text, split a block, tick, add, delete and indent a task,
edit a meta value) and checks that no task or criterion id disappears unless the script deleted it,
that both readers agree, and that the Markdown round-trips with every untouched block as written. It
takes about 70 seconds.

## Collaboration (the D5 adapter)

`src/collab/adapter.ts` is the only file that imports the CRDT packages, so another CRDT would
replace one file (`imports.test.ts` checks it). `yjs` 13.6.33, `y-protocols` 1.0.7 and
`@tiptap/y-tiptap` 3.3.1 are pinned exactly, as ADR 0005 records them. A spec document is a
`Y.Doc` with one `Y.XmlFragment` named `SPEC_COLLAB_FIELD` (`'doc'`). The browser binds it with
`Collaboration.configure({ field: SPEC_COLLAB_FIELD })` (SPC-03): y-tiptap's converters default to
`'prosemirror'` and Collaboration to `'default'`, so the name is passed on both sides. Every corpus
file comes back byte for byte through the CRDT, so no document kind needs ADR 0005's fallback to a
`Y.Text` source editor.

| `yjsAdapter.` | What |
|---|---|
| `createDoc()`, `fromMarkdown(md, kind)`, `toMarkdown(doc, kind)` | A new document; a document seeded from Markdown; its Markdown (SPC-02's materializer) |
| `encodeState(doc)`, `applyUpdate(doc, update, origin?)` | The whole state as one update; apply an update (call `validateUpdate` first: `applyUpdate` checks nothing) |
| `edit(doc, kind, change, origin)` | Runs `change` on a ProseMirror transaction of the document and writes the result back in one Yjs transaction with `origin`; the task edits run here on the server and on the editor's own transaction in the browser. A change that changes nothing sends no update |
| `applyMarkdown(doc, md, kind, origin)` | Changes the document to `md` (SPC-06 restore, SPC-13 import); `md` equal to the document sends no update |
| `anchorAt(doc, kind, from, to)`, `resolveAnchor(doc, kind, anchor)`, `findQuote(doc, kind, quote)` | Comment and suggestion anchors (SPC-04, SPC-05) |
| `validateUpdate(update, kind, roomDoc?)` | The check of an incoming update before it is applied (SPC-02) |

**Reading never deletes.** `toMarkdown` and `findQuote` read the fragment as JSON and check it
against the kind's schema; content that does not fit throws `SpecSerializeError`, which names the
node and holds no document text. `edit`, `applyMarkdown` and the anchor functions check the same way
before they read through y-tiptap, whose reader would delete such content from the shared document
(it may still join two adjacent texts its own client wrote, which keeps every character).

**What stays in place.** `edit` writes with y-tiptap's `updateYFragment`, which keeps every child
the transaction did not change and sets changed attributes in place: `setTaskState` sends one
attribute value. `applyMarkdown` first keeps every child equal to one the document has (the common
start and end, then in order), merges a changed child into the one of its type at that place (a task
list with one changed line, a list with one changed item, at every depth), and writes the rest.
Unchanged blocks keep their Yjs items, so cursors and anchors in them survive. A line that moves
into another block (a heading put in the middle of a task list) is written as new text: Yjs never
moves an item.

**Anchors.** `anchorAt` stores the two ends as `Y.relativePositionToJSON` and a quote of the range:
`exact` (at most 4,000 characters), `prefix` and `suffix` (64 each), with a line ending between
blocks and for a line break, and U+FFFC for an image. Text typed at either end stays outside the
range. `resolveAnchor` tries the positions first; a range whose text is all gone has collapsed and
goes to the quote. The quote resolves when `prefix + exact + suffix` occurs once; when the context
changed, the only occurrence of an `exact` of 16 or more characters resolves it, and a shorter one
resolves at the occurrence that keeps the most of its context, when that is at least 8 characters
and more than any other copy keeps. Splitting the block just before the quoted words writes them as
new Yjs text, so after that the quote decides: SPC-05 stores a fresh `anchorAt` of the range
`resolveAnchor` returns. `findQuote` counts the occurrences of `prefix + exact + suffix`
(overlapping ones too) and gives the range of the only one.

### Update validation

`validateUpdate(update, kind, roomDoc?)` decodes the update with `Y.decodeUpdate` and checks every
struct, so its cost grows with the update, not the document (0.01 ms for a 1 KB update on a 512 KB
document, `validate-update.test.ts`). It refuses:

| Reason | What |
|---|---|
| `decode_failed` | Anything that is not a Uint8Array, an empty array, a cut update, or bytes after the update's delete set (Yjs would ignore them; Yjs never writes them) |
| `wrong_field` | A write to another root than `doc` (`prosemirror`, `default`, a map or text), or an attribute on the root |
| `unknown_node` | An element whose node the kind's schema lacks (`script`, `frontMatter` outside steering and product, `doc`, `text`); a node or text where its parent may not hold it (a paragraph in a task list, text at the top); content y-tiptap never writes (a map, an embed, a plain value in a list), named by its Yjs class |
| `unknown_mark` | Formatting with a mark the schema lacks (`onclick`) or the node's text may not carry (bold in a code block), or whose value is not an object |
| `unknown_attribute` | An attribute the element's node does not declare (`onload` on a paragraph), a value that is a Yjs type, or a mark attribute the mark does not declare |

The name in a refusal is what the update wrote, cut to 64 characters. Yjs leaves out the parent of
an item that has a neighbour, and the neighbour gives it: one in the update is read there, one in
`roomDoc` (the room's document before the update) is read there. Without `roomDoc`, such an item is
checked by its content only, and an attribute of an existing element against the attributes any
node declares. The order and number of children (front matter after a block, a list item without
its first paragraph) cannot be read from an update: reading the document refuses them
(`toMarkdown` throws `SpecSerializeError`), as each browser's `enableContentCheck` does.

## Connecting (live co-editing)

`createCollabProvider({ documentId, doc, getTicket, kind, offline, onStatus, onDocReplaced })`
connects a `Y.Doc` to `GET /api/v1/orgs/:orgId/collab` of platform-api (SPC-02). Every connection
asks `getTicket()` for a new single-use ticket (`POST …/documents/:documentId/collab-ticket`), and
reconnects back off from 1 s to 30 s with jitter (`backoffDelay`). The socket speaks the
`y-protocols` sync and awareness messages, framed as `SPECS_COLLAB_MESSAGE` of
`@nexgile/platform-client` says; `provider.awareness` holds the cursors (the server sets each
person's `user`).

| Status | When | What the provider does |
|---|---|---|
| `connecting`, `connected` | A ticket is asked for, then the socket is open | Sends its state vector |
| `synced` | The server's copy arrived and the connection may write | Sends each local edit at once (every change of the document but the server's and the offline copy's, whatever its transaction origin) |
| `read-only` | The ticket or the server says `read-only` | Sends nothing; the editor turns read-only and says why from `readOnlyReason()` |
| `offline` | The socket closed or the ticket request failed | Keeps edits in the document and in IndexedDB; `pendingUpdates()` counts them ("Not saved yet") |
| `signed-out` | The ticket request answered 401 | Keeps the offline copy; once the same person signs in, the next attempt sends it |
| `denied` | Close 4403 or 4404, or the ticket request answered 403 or 404 | Deletes the document's offline copy; no reconnect |
| `too-large` | Close 4413 | No reconnect |
| `offline-stale` | The oldest unsent edit is older than the ticket's `offlineMaxDays` (14) | Waits for `sendStale()` or `discardStale()` |

`readOnlyReason()` is why the server holds the connection read-only, `null` while it may write:
`role` (the person may only read), `locked` (the document is approved), `rights_changed`, or
`feature_disabled` (OPS-16's kill switch `specs.coediting` is off; the editor shows
`web.flags.disabled`, "This feature is turned off for now."). A reason this version does not know
reads as `role`. When the switch is on again, the same connection goes back to `synced`.

Rights lost with edits unsent (`read-only` while `pendingUpdates() > 0`, or close 4409 after the
document was approved or after an edit that was sent before the `read-only` message arrived): `unsentText()` keeps the Markdown of the local document as the person last
saw it, the provider drops its local state and offline copy, starts again from the server's copy
on a new `Y.Doc` (`doc()`, `onDocReplaced`) and stops resending. The offline copy is the IndexedDB
database `nexgile-spec-<userId>-<documentId>` (`y-indexeddb`, which stores a record per update and merges them a
second after the last one; while edits keep coming the provider merges them itself once there are 500, at most every
10 s, `OFFLINE_MERGE_EVERY_MS`); `clearOfflineCopies(userId)` deletes
a person's copies on sign-out (SPC-03). `createSocket` lets a headless client (the load and soak
scripts, tests) pass a WebSocket that sends a cookie and an `Origin`. `collab/provider.ts` is the
second file of this package that imports the CRDT packages (`imports.test.ts`).

## Project events

`subscribeProjectEvents(orgId, projectId, onEvent, { baseUrl?, lastEventId?, onStatus? })` opens
`GET /api/v1/orgs/:orgId/spec-projects/:projectId/events` of platform-api with `EventSource` and the
session cookie, and calls `onEvent` with each `{ id, type, verb, objectType, objectId, documentId?,
at }` (`document.changed`, `comment.changed`, `suggestion.changed`, `approval.changed`,
`work_item.changed`, …): ids and types only, so a page reloads what it shows. The browser reconnects
by itself with `Last-Event-ID`; after an error answer (signed out, 429, a restart) a new
`EventSource` follows with backoff from 1 s to 30 s and `?lastEventId=` of the last event seen, so
nothing is missed. An event that does not read as one is ignored. `close()` ends it (status
`closed`).

The subscribers of one project on a page share one `EventSource`: it opens with the first one's
options and closes with the last, a later subscriber hears its status at once and gets the events
from then on, and one that throws does not keep an event from the others. A subscriber with its own
`lastEventId` keeps a stream of its own. Chrome allows six open HTTP/1.1 connections per host; a
spec page used to subscribe four times, and with the notifications stream and an agent chat's
answer the chat's Cancel request waited behind them and was never sent (SAG-09).
`sharedProjectStreams(EventSource)` counts the shared streams (tests).

## Limits

- 512 KB (UTF-8 bytes) per document, 2 MB for an API contract (`documentByteLimit`); one byte more throws `SpecDocTooLarge`, whose message holds
  sizes only.
- Lists and quotes nested deeper than 100 levels (`MAX_NESTING`) are one `rawBlock`: no recursion
  past that depth.
- Every regular expression runs on one line, with no quantifier inside a quantifier that could
  match the same text two ways, so time grows linearly with the input
  (`src/__tests__/hostile.test.ts` prints the timings of the hostile inputs).
- Serialization fails only for a node the schema does not have: `SpecSerializeError` names the
  node type and never holds document text. SPC-02 and SPC-13 refuse to store or export a document
  whose serialization fails.

The codec is its own Markdown reader and writer; it does not use `@tiptap/markdown`, whose output is
the measured loss SPC-15 starts from (it drops task lines, rewrites `_Requirements:_` and the final
newline).

## Corpus

`src/__fixtures__/corpus/` holds one folder per sample: every spec sample of the repository's tests,
every template's output, the steering drafts and hand-written edge cases. `SOURCES.md` lists where
each came from. `src/__tests__/codec.test.ts` checks that each file round-trips byte for byte,
through the editor schema too, and that its canonical text reads back as the same blocks.

To add a case: make a folder named after its source (for a test, `<test file>-test-<constant or
l<line>>`; for a hand-written case, `edge-<what it tests>`), put the document in it under its kind's
file name (`requirements.md`, `bugfix.md`, `design.md`, `tasks.md`, `steering.md`, `product.md`,
`system-design.md`), add a row to `SOURCES.md`, run `bun run packages/spec-editor/scripts/corpus-checksums.ts`
and `bun test packages/spec-editor`. `SHA256SUMS` records each file's bytes, so a file changed by
mistake fails the test; the corpus files are never converted on checkout (`.gitattributes` in the
folder).

## Commands

```bash
bun test packages/spec-editor
cd packages/spec-editor && bun run typecheck
bun run packages/spec-editor/scripts/roundtrip.ts <file.md> [kind]   # prints identical, or the lines that differ
```

Random tests take their seed from `SPEC_EDITOR_SEED` (a fixed one by default) and print it when they
fail. `perf.test.ts` prints the timings and memory of a 512 KB and a 100 KB document.
