# E4. Checkpoints and review

Test scenarios for issues #33 to #35. See [README.md](README.md) for how to run them and what each result means.

## #33 [E4-1] Checkpoints per prompt with Restore, and Revert for the latest turn

**Audit result:** 🔧 Fixed. Branching from an earlier answer gave the new chat the whole conversation (later turns too) on every non-Claude connection: no Pi turn anchor was ever saved. Fixed; new e2e checks the branch starts at that answer and files are untouched.

**Acceptance criteria**

- A checkpoint is taken for each prompt, with a snapshot of the files touched by the built-in edit tools.
- "Restore" on a checkpoint returns the files and the conversation to that point (KR-107).
- "Revert" undoes the latest turn's file changes (KR-108).
- The existing rewind (session branching that leaves files alone, KR-109) keeps working.
- Every checklist row listed above (KR-107, KR-108) shows ✅ in an end-to-end test on macOS, Windows and Linux (report section 8, "Done when").
- Tests added for the new behaviour; `bun run typecheck:all` and the existing test suite pass.

**Scenarios and corner cases**

| ID | Scenario | Expected result | Test |
|---|---|---|---|
| 33.1 | Checkpoint per prompt; Restore returns files and conversation; Revert undoes the latest turn | Works | e2e checkpoints |
| 33.2 | Corner: Restore to a prompt before a file was created | File deleted; dialog lists it first | e2e checkpoints |
| 33.3 | Corner: "Branch From This Message" after checkpoints exist (KR-109) | New chat branch, files on disk untouched | FIXED this audit: NEW e2e checkpoints › branching from an earlier answer starts a new chat up to that point and leaves the files alone |
| 33.4 | Corner: files changed by shell commands, symlinks, files over the size cap | Not captured (by design: built-in edit tools only) and left alone on restore | unit checkpoints/store.test.ts |

**End-to-end tests (real app)**

- restores files and conversation to a prompt and reverts the latest turn (KR-107, KR-108) (`e2e/checkpoints.e2e.ts`)
- branching from an earlier answer starts a new chat up to that point and leaves the files alone (KR-109) (`e2e/checkpoints.e2e.ts`)

**Unit and integration tests**

- `packages/shared/src/checkpoints/__tests__/store.test.ts` (10 tests): starts an empty checkpoint per prompt and lists it; keeps the first snapshot of a file in a turn (the content before the turn); records files that did not exist and returns null for untouched files; skips files over the size cap and symlinks, and restore leaves them alone; reverts one turn (KR-108): rewrites edited files and deletes created ones; restores to the start of turn N across later turns, earliest snapshot winning (KR-107); serializes parallel captures into one manifest; refuses turn ids that could escape the checkpoints folder; resolves Claude and Pi path arguments against the working directory; captures into the active turn and ignores sessions without one
- `packages/server-core/src/sessions/checkpoints.test.ts` (5 tests): takes a checkpoint for every prompt, even one that edits nothing; reverts the latest turn and keeps the conversation (KR-108); restores files and conversation to before a prompt, cutting the backend context at the last reply (KR-107); seeds a fresh backend session when the remaining reply has no turn anchor; refuses to restore or revert while a turn is running
- `packages/app-ui/src/renderer/components/app-shell/__tests__/chat-display-branching.test.ts` (3 tests): defaults to opening in new panel when options are missing; respects explicit newPanel=false; respects explicit newPanel=true

## #34 [E4-2] Per-file and per-hunk Accept / Reject with inline chat on a hunk

**Audit result:** ✅ Pass (Linux)

**Acceptance criteria**

- The diff view supports Accept and Reject per file and per hunk (KR-36). Today the multi-file diff is read-only (`packages/ui/src/components/overlay/MultiDiffPreviewOverlay.tsx`).
- Accept All and Reject All apply to every change in the turn.
- Rejecting a hunk restores that part of the file on disk.
- The user can open an inline chat on a hunk to ask the agent about it.
- Every checklist row listed above (KR-36) shows ✅ in an end-to-end test on macOS, Windows and Linux (report section 8, "Done when").
- Tests added for the new behaviour; `bun run typecheck:all` and the existing test suite pass.

**Scenarios and corner cases**

| ID | Scenario | Expected result | Test |
|---|---|---|---|
| 34.1 | Accept / Reject per hunk, per file, all; ask about a hunk | Rejecting restores that part on disk | e2e review-changes |
| 34.2 | Corner: hunks next to each other; file edited after the turn | Line diff stays correct | unit line-diff / turn-review |
| 34.3 | Corner: the production build | The colours, the line numbers and the spacing of a diff are there; a build that leaves out the style sheet of `@pierre/diffs` fails the test | unit diff-styles.test.ts |

**End-to-end tests (real app)**

- KR-36: accept and reject agent edits per hunk, per file and for the whole turn; ask about a hunk (`e2e/review-changes.e2e.ts`)

**Unit and integration tests**

- `packages/shared/src/review/__tests__/line-diff.test.ts` (9 tests): keeps line terminators so joining is lossless; returns no hunks for identical text; finds separate change blocks as separate hunks; handles pure additions, pure deletions and a created file; treats a missing final newline as a change to the last line; round-trips: accepting every hunk gives the new text, rejecting every hunk gives the old text; round-trips on random edits; refuses to apply a hunk to text that no longer matches; rejecting one of two hunks keeps the other change
- `packages/shared/src/review/__tests__/turn-review.test.ts` (10 tests): resolves relative and absolute tool paths; captures content before the change, only once per tool call, and only for file tools; records that a file did not exist yet; shows the turn's changes per file, from the first baseline to the file on disk; rejecting a hunk restores that part of the file on disk and keeps the rest; accepting a hunk keeps the file and removes it from the pending changes, across reloads; rejecting a file the turn created deletes it; rejecting a modified file restores it; rejecting the only hunk of a created file deletes it; Accept All keeps every change and clears the review; Reject All restores every file; refuses a stale hunk and files outside the turn
- `packages/app-ui/src/renderer/hooks/__tests__/useTurnReview.test.ts` (2 tests): quotes the change as a diff with its location, then the question; names removed lines for a pure deletion and avoids breaking out of the fence

## #35 [E4-3] Supervised mode: pause after each turn that edits files

**Audit result:** ✅ Pass (Linux)

**Acceptance criteria**

- A Supervised mode stops after each turn that edits files, and the agent continues only after the user reviews (KR-35). Today Ask mode prompts for each tool call but has no per-turn review gate.
- The review uses the per-file and per-hunk Accept / Reject from E4-2.
- Every checklist row listed above (KR-35) shows ✅ in an end-to-end test on macOS, Windows and Linux (report section 8, "Done when").
- Tests added for the new behaviour; `bun run typecheck:all` and the existing test suite pass.

**Scenarios and corner cases**

| ID | Scenario | Expected result | Test |
|---|---|---|---|
| 35.1 | Supervised mode pauses after each step that edits files until reviewed | Agent waits for the review | e2e supervised-mode |
| 35.2 | Corner: a turn that edits nothing | No pause | unit supervised-review.test.ts |

**End-to-end tests (real app)**

- KR-35: Supervised mode pauses after each step that edits files until the user reviews (`e2e/supervised-mode.e2e.ts`)

**Unit and integration tests**

- `packages/shared/src/agent/core/__tests__/supervised-review.test.ts` (8 tests): asks for a review only in a later step, and only when Supervised mode is on; starts each run with nothing to review; continues without asking when Supervised mode is off; pauses the next step, then accepts what is left and continues; tells the agent which files the user changed when hunks were rejected; stops when the user stops; does not pause when the earlier step changed nothing; asks once for tool calls of the same step that arrive together
- `packages/shared/src/agent/__tests__/pi-agent-supervised-mode.test.ts` (3 tests): pauses the next step for a review of the files the last step edited; turns the waiting call away when the user stops; does not pause when Supervised mode is off
