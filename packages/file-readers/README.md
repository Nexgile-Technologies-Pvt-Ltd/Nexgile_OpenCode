# File readers

Reads Word, Excel, PowerPoint, PDF, email, drawing, web page, transcript and text files as Markdown, with notes about what is
not in the text or is marked there (`src/notes.ts`). Specs reads its Knowledge files with it, and the agent Runtime the files of a
case, of a knowledge base and of a package.

- **Bytes in, text out.** No network, no database, no setting of a program. A file is somebody else's: whoever uses a reader calls it
  in a child process with limits of time and memory (`apps/platform-api/src/knowledge/converter-process.ts`,
  `packages/agent-runtime/src/documents/child.ts`).
- **Old Office files** need LibreOffice on the machine (`src/old-office.ts`, [ADR 0024](../../docs/adr/0024-old-office-files.md)).
- **It imports no other package of this repository but `@nexgile/sheet-cells`**, because the Runtime runs alone in a customer's network
  (`scripts/ci/agent-packages-scope.ts`).
- **Tests:** `bun test ./packages/file-readers`. `src/testing` makes the files that they read, and `src/__tests__/fixtures` has files
  that other programs wrote.
- **After a change of what a reader gives:** `STORE_TEXTS=1 bun test ./packages/file-readers/src/__tests__/same-text.test.ts`, and look at
  what else is different. Then make `READING` in `packages/agent-runtime/src/store/search.ts` one more, so that a knowledge base can say that
  its documents were read by an older version ([knowledge bases](../../docs/agents/knowledge-bases.md)). `reading.test.ts` there says when
  it was forgotten.

What each reader keeps, marks and leaves out is described in [platform-api's README](../../apps/platform-api/README.md), section Knowledge.
