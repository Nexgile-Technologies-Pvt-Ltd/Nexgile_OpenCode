# 0005. Real-time editing library for Specs

- Status: Accepted
- Date: 2026-12-03
- Decision: D5
- Decided by: Aryan (owner), delegated to dev209 on 2026-12-02
- Decision record: https://github.com/Nexgile-Technologies-Pvt-Ltd/Nexgile_OpenCode/issues/378#issuecomment-7362878164

## Context

Several people must edit one spec document at once, with cursors, tracked suggestions, comments anchored to text, versions and offline edits that merge (plan §7.3). The editor is TipTap 3, already a dependency: `package.json:158` has `"@tiptap/starter-kit": "^3.20.0"`, and `bun.lock` resolves `@tiptap/core` and `@tiptap/pm` 3.20.0.

No CRDT library is installed: `bun.lock` has no `yjs`, `y-prosemirror`, `@tiptap/y-tiptap`, `y-protocols`, `automerge` or `loro-crdt` (checked on `cc05c931`). The only collaboration code in the tree is `prosemirror-collab`, which `@tiptap/pm` pulls in (`bun.lock`).

TipTap's Yjs binding moved: `@tiptap/extension-collaboration` 2.11.5 and 3.0.0 peered on `y-prosemirror`; 3.35.1 (npm, 2026-11-28) peers on `@tiptap/y-tiptap` `^3.0.7`, TipTap's own fork of that binding. The release that matches the installed core, `@tiptap/extension-collaboration` 3.20.0, peers on `@tiptap/core` and `@tiptap/pm` `^3.20.0`, `yjs` `^13` and `@tiptap/y-tiptap` `^3.0.2`; 3.35.1 peers on `@tiptap/core` 3.35.1 exactly, so it cannot be added without upgrading TipTap.

SPC-15 measured that TipTap's own Markdown round trip loses spec content (an optional task and its `_Depends:` line dropped, `_Requirements:` rewritten, final newline lost), so the collaboration layer sits under a spec-aware schema and codec (`packages/spec-editor`, SPC-15).

## Options

| Option | What it costs | What it gives | Risk |
|---|---|---|---|
| Yjs with `@tiptap/y-tiptap`, behind a small adapter | Three MIT packages; a WebSocket sync service (SPC-02); binary updates and snapshots stored in PostgreSQL | TipTap's maintained binding, offline edits that merge, relative positions for comment anchors, awareness (cursors) through `y-protocols` | The binding lags TipTap releases; the browser and server schemas must match; documents grow with deleted content until compacted |
| Another CRDT (Automerge or Loro) | A ProseMirror binding we write and maintain; no TipTap support | Smaller documents (Loro) or richer history (Automerge) | We own the hardest part (the binding); fewer people know it |
| Server-ordered operational transform (`prosemirror-collab`) | A step server that orders and rebases every step; no offline editing | Already installed; simple central authority | Every edit needs the server; suggestions, anchors and cursors are ours to build; long offline edits are lost |

## Recommendation

Yjs with `@tiptap/y-tiptap`, behind the adapter `packages/spec-editor/src/collab/adapter.ts` (SPC-15 step 7), the only file that imports `yjs` and `@tiptap/y-tiptap`. Pin these exact versions (npm on 2026-11-28; SPC-15 reads them from here):

| Package | Version | Licence | Why this version |
|---|---|---|---|
| `yjs` | `13.6.33` | MIT | Newest release (published 2026-09-23); meets the binding's peer range `^13.6.13` |
| `y-protocols` | `1.0.7` | MIT | Newest release; sync and awareness messages for SPC-02; meets the binding's peer range `^1.0.1` |
| `@tiptap/y-tiptap` | `3.3.3` | MIT | Newest release (2026-12-18); SPC-15 step 1 asks for 3.2.0 or later, which SPC-03's `enableContentCheck` needs (SPC-03 uses the binding's own `onInvalidContent`, since 3.3.1, instead; see Consequences). 3.3.1 (pinned until 2026-12-21) put a person's caret back at its old offset whenever someone else's change edited the caret's own block, so two people typing at the same place got one word backwards; see Consequences |
| `@tiptap/extension-collaboration` | `3.20.0` | MIT | Same version as the installed `@tiptap/core` and `@tiptap/pm`; added by SPC-03 for the browser editor |
| `@tiptap/extension-collaboration-caret` | `3.20.0` | MIT | The TipTap 3 name of the remote carets (TipTap 2's `@tiptap/extension-collaboration-cursor`, last 2.26.2, peers on `y-prosemirror` and is not used); same version as the core; peers on `@tiptap/y-tiptap` `^3.0.2`; added by SPC-03 |
| `lib0` | `0.2.120` | MIT | Newest release; the binary encoding of the sync messages, added to `apps/platform-api` and `packages/spec-editor` by SPC-02 (already in `bun.lock` through `yjs`) |
| `y-indexeddb` | `9.0.12` | MIT | Newest release (2023-11-02); the browser's offline copy of a document, added to `packages/spec-editor` by SPC-02 |
| `fake-indexeddb` | `6.2.8` | Apache-2.0 | Newest release (2026-11-08); a development dependency of `packages/spec-editor` for the provider tests, and of `apps/platform-api` for the headless clients of SPC-02's load and soak scripts |

The ProseMirror peers of the binding (`prosemirror-model`, `prosemirror-state`, `prosemirror-view`) are already installed through `@tiptap/pm`. When TipTap itself is upgraded, upgrade `@tiptap/extension-collaboration` to the same version in the same commit and check its peer range for `@tiptap/y-tiptap`.

## Decision

Accepted as recommended: Yjs with `@tiptap/y-tiptap` behind `packages/spec-editor/src/collab/adapter.ts`, at the exact versions in the table above.

## Consequences

- `packages/spec-editor` (SPC-15) adds `yjs`, `y-protocols` and `@tiptap/y-tiptap` with the exact versions above; `bun.lock` changes only for them.
- One fragment name on both sides: SPC-15 exports `SPEC_COLLAB_FIELD = 'doc'`, passed to the converters (which default to `'prosemirror'`) and to `Collaboration.configure({ field })` (which defaults to `'default'`).
- The server and the browser build the schema from the same `specEditorExtensions(kind)`, and the server checks every incoming update against it (SPC-15 `validateUpdate`, SPC-02).
- Fallback: if a spec document kind cannot be made lossless with structured nodes, that kind switches to a Markdown source editor on `Y.Text` (byte exact by construction). SPC-15 records any such case in a new ADR before SPC-03 ships.
- SPC-02 (#415) speaks the `y-protocols` sync and awareness protocol directly on PLT-01's Bun WebSocket server (`registerWebSocketRoute`, D8), with `yjs`, `y-protocols` and `lib0` pinned as above in `apps/platform-api`, instead of `@hocuspocus/server`: the server must check every update against the schema before applying it, refuse updates from read connections, rewrite awareness identities and store updates in its own group commits, all of which sit inside the message handler either way, and one server framework (Bun's) stays enough. `packages/spec-editor/src/collab/provider.ts`, the browser side, is the second file of that package that imports `yjs` and `y-protocols` (with `y-indexeddb` and `lib0`), so another CRDT replaces two files there.
- Memory (SPC-02's load script): a live `Y.Doc` of a 512 KB spec document takes about ten times its encoded state (about 16 MiB for 1.7 MB, measured in a fresh process), so a room keeps one live document and what it has stored as encoded updates (`apps/platform-api/src/specs/collab/stored-state.ts`), building a second document only while it writes the Markdown copy. `y-indexeddb` merges a browser's offline copy only after a quiet second, which never comes while several people type; the provider merges it itself at most every 10 s.
- SPC-03 (#430) added `@tiptap/extension-collaboration` and `@tiptap/extension-collaboration-caret` 3.20.0 to `apps/web`, with `yjs` and `@tiptap/y-tiptap` at the versions above (`apps/web/package.json`). Three findings from building the page's editor (`apps/web/src/specs/editor/`):
  - Content the schema cannot hold: TipTap's `enableContentCheck` converts and checks the whole shared document before every Yjs transaction, and y-tiptap opens one on every editor update, remote caret moves included: about 30 ms each on a 200 KB document, which put typing with 20 moving carets at 193 ms p95 (SPC-03 AC8 asks for under 50 ms). The editor passes y-tiptap 3.3.1's own `ySyncOptions.onInvalidContent` instead, which keeps the content, pauses editing and writes, and checks only the nodes that changed (typing p95 25 ms). The remote carets are also redrawn at most every 50 ms, and the person's own caret is sent at most every 50 ms: y-tiptap writes it on every keystroke, so each key was two socket messages, and a fast typist or a held key passed SPC-02's 60 messages a second per connection and was cut off (4429) for about a second.
  - y-tiptap 3.3.1 puts the caret back after someone else's change by matching blocks by their text when the caret is at the start of a block (`findAbsolutePositionAfterStructuralChange`); with two identical empty blocks, such as two new empty tasks made by two people pressing Enter at once, it picks the first, and the person's next keys land in the other person's task. The editor puts the caret back in the person's own block from the binding's relative position (`caretInOwnBlock` in `extensions.ts`). Look at it again when y-tiptap changes that function.
  - Up to 3.3.1, y-tiptap also took any change of the text of the block the caret is in for a moved block (`isMisresolvedAfterStructuralChange`) and put the caret back at its old offset in that block. When two people typed at the same place, each keystroke of the other moved the person's caret back before their own last letter, so their word came out backwards ("ahpla"); a selection that someone else's deletion had shortened was put back at its old offsets and deleted the wrong text (COL-009 and COL-010 of the corner-case scenarios, 2026-12-21). 3.3.3 keeps the CRDT's own position for a block it can tell apart by its attributes, which the blocks read from Markdown are (their source attributes), and whose text the change only edited. `apps/web/src/specs/editor/__tests__/concurrent-typing.test.ts` types and deletes at the same place in a paragraph, a table cell, a list item and a task with the updates crossing; it fails on 3.3.1. `caretInOwnBlock` stays.
  - 3.3.3 keeps a caret inside an empty block as "the end of that block" (a Yjs position without an item, on its right side). The first letter someone else typed there moved the caret after it, and the person's next words went into the middle of the other's first word ("b" + "alpha " + "ravo"): two people who start in the same new line, as when one presses Enter on the empty list item the other made at the end of a document (NFR-012 of the corner-case scenarios, 2026-12-21). `patches/@tiptap%2Fy-tiptap@3.3.3.patch` (Bun's `patchedDependencies`, applied on every install) gives that position the left side, as every other caret has: the caret stays at the block's start and what others type there goes after it.
  - When two or three people type the first letters of an empty line at the same moment, each makes a Yjs text of their own in it, side by side; ProseMirror shows them as one text. 3.3.3 then lost or moved letters in three ways (NFR-012, the same day; in a test of three people typing and deleting there with the updates in random order, most of 300 runs went wrong): it matched the block's one ProseMirror text against the first Yjs text alone, so it wrote the whole line there and deleted the other text with what its owner had typed into it since; the owner of the second text moved it into the first (`mergeNextYText`) and their caret, left in the deleted text, jumped back in the line; and a caret at the start of the line was kept to the start of a text, which ended up after the other person's letters. The patch cuts the ProseMirror text where the Yjs texts meet, so that each keeps its own letters and gets only what changed in it (`alignPTextRuns`, in `updateYFragment`), no longer merges the texts, and keeps a caret at the start of a line to the line. Two texts in one block are read as one everywhere else (the Markdown on the server, positions, the remote carets).
  - `concurrent-typing.test.ts` holds these cases, the 300 random runs included; drop the patch when an upgrade fixes them upstream, or carry it to the new version.
  - `prosemirror-view` 1.44.3 is patched too (`patches/prosemirror-view@1.44.3.patch`, 2026-12-29; 1.46.0 is the same there). While a word of an input method is put together, or any word on a phone with Android, a caret of a colleague that moves in the same line made ProseMirror reuse what stands behind the word for what stands in front of it. That moved the word in the page, the browser ended it there, and it came out twice ("30ふん30分"). With the patch nothing behind the word is reused. `input-method.browser.test.ts` and `phone-keyboard.browser.test.ts` hold the cases; one is left: a colleague's caret that goes over the very word ends it in Chromium still. Drop the patch when an upgrade fixes it upstream, or carry it to the new version.
  - `yjs` 13.6.33 is patched too (`patches/yjs@13.6.33.patch`, 2027-01-01; it is the newest 13). Undo brings deleted items back in the order of their ids, and looks for the place of each between its old neighbours. Once a paragraph had been deleted and brought back, those could be missing still, or stand elsewhere, and words came back in another order: cut a word, delete its paragraph, Undo, cut another word, Undo, Undo, and "ghijkl" was "gijklh" (found in the editor by deleting stretches chosen by chance and taking them back: 11 of 40 documents were wrong after at most 30 turns). Of two people who did this beside each other, 31 of 1,500 pairs ended with two different documents, and in 8 pairs Undo ended in an error. With the patch a left neighbour that comes back too comes first, each item goes directly beside what its neighbour became, what somebody wrote is taken back letter by letter (an item can have been split, or be one with its neighbours, since), and nothing comes back into a parent that somebody else deleted for good. `packages/spec-editor/src/collab/__tests__/undo-order.test.ts` holds the cases, 600 ways of 40 steps and 400 pairs of people included. Drop the patch when an upgrade fixes them upstream, or carry it to the new version.
  - The page imports `yjs` and `@tiptap/y-tiptap` itself (the remote carets' positions for the announcements, and the caret fix above), so another CRDT replaces those files too.
- SPC-15 (#478, milestone 3) pinned `yjs` 13.6.33, `y-protocols` 1.0.7 and `@tiptap/y-tiptap` 3.3.1 (3.3.3 since 2026-12-21, as above). Every file of its corpus (all seven document kinds) comes back byte for byte through the CRDT (`packages/spec-editor/src/__tests__/adapter.test.ts`), so no kind needs the fallback and no fallback ADR is needed.

## Issues this unblocks

SPC-15, SPC-02, SPC-03, SPC-04.

## Until accepted

Yjs (works with TipTap 3), behind a small adapter. Use the exact versions pinned under Recommendation.

## How to revisit

Look at this again if `@tiptap/y-tiptap` stops getting releases for the TipTap major we use, if a spec document kind cannot be made lossless (the fallback above), or if document size or sync cost exceeds the budgets of SPC-02. A different library or version policy gets a new ADR that supersedes this one.
