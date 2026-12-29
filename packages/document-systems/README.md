# Document systems

Reads SharePoint, Google Drive, Confluence and Notion: what there is to choose, what is in a chosen place, what changed since the last
time, the files, and who may read each. Specs keeps copies of such documents in Knowledge, its relay reads a Confluence in a company's
own network, and a knowledge base of the agent Runtime holds them for agents (KBS-8, #2001).

- **It only reads.** No file here changes something in a document system.
- **It signs in nowhere and calls nothing by itself.** Each product gives a `SystemSession` (`src/session.ts`): who signs in, which hosts
  may be called and how a call leaves is the product's. `connectionReader` (`src/calls.ts`) turns the answers of one into what a reader
  needs, and says which errors are worth another try.
- **It keeps nothing.** The marker where a listing goes on is a text that the product keeps. Confluence and Notion have no list that
  says in which folder a page is, so their readers build a tree in a place that the product gives them (`NodeStore`, `AskedNodeStore` in
  `src/source-tree.ts`): a table in Specs and in the Runtime, the memory of the relay.
- **One reader per system** (`src/sharepoint.ts`, `src/google-drive.ts`, `src/confluence-reader.ts`, `src/notion.ts`), each with the reasons for how it
  reads at its top. The first two and Notion also list the places that a person chooses one of (`PlacesOfSystem`, `src/places.ts`).
- **Who may read a file** (`src/readers.ts`, `src/reader-rules.ts`, [ADR 0026](../../docs/adr/0026-who-may-read-a-copied-file.md)): the people
  and groups that the system names, by layers that all have to let somebody in. What cannot be read closes the file, it never opens it.
- **Every answer is somebody else's text.** Types are checked here; the product cleans what it keeps. Nothing here logs, and no error
  holds a title, an address or an answer's text.
- **It imports no other package of this repository but `@nexgile/file-readers`**, because the Runtime runs alone in a customer's network
  (`scripts/ci/agent-packages-scope.ts`) and a customer runs the relay (`apps/relay/test/bundle.test.ts` lists each file that goes in).
- **Tests** are with the products, against the made-up systems in `infra/dev/fake-documents.ts`: `apps/platform-api/src/knowledge/connectors`,
  `apps/platform-api/src/knowledge/__tests__`, `apps/relay/test` and `packages/agent-runtime/src/knowledge-sources`.
