# @nexgile/spec-editor

**Product:** Specs (product 3). SPC-15 (#478).

The document model of collaborative specs: one editor schema for every spec document kind, and a
Markdown codec that writes back, byte for byte, every part of a document that an edit did not
touch. The co-editing service (SPC-02), the browser editor (SPC-03) and repository sync (SPC-13)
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
| `isSafeHref(href)`, `isSafeImageSrc(src)` | `links.ts` | The one rule for links and images: links open only for `http:`, `https:`, `mailto:` and relative references; images load only from `https:` and this project's attachments (SPC-17) |
| `readSpecTasks(doc)`; `setTaskState`, `setTaskMeta`, `insertTask`, `removeTask` | `tasks.ts` | The tasks of a document's task lists as both `tasks.md` readers read them, and the edits that change one task (SPC-10, SPC-13); see [Tasks](#tasks) |
| `N`, `NODE_ATTRS`, `MARK_ATTRS`, `SOURCE_ATTRS` | `nodes.ts` | Node and mark names and their attributes: one table the schema, the codec and the hashes read |

Document kinds: `requirements`, `bugfix`, `design`, `tasks`, `steering`, `product`, `system_design`.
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
| `rawBlock` | The text of what the schema does not model: HTML blocks and comments, tables, link reference and footnote definitions, indented code, lists or quotes nested deeper than 100 levels | verbatim |
| `frontMatter` | The YAML text of a steering or product document | `---` … `---` |
| `image` (inline) | `src`, `alt`, `title` | an exclamation mark, then `[alt](src "title")` |
| `link` mark | `href` (as written), `title` | `[text](href "title")` |
| `bold`, `italic` marks | `delim` (`**`/`__`, `_`/`*`) | as written; new ones `**` and `_` |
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

## Limits

- 512 KB (UTF-8 bytes) per document; one byte more throws `SpecDocTooLarge`, whose message holds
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
fail.
