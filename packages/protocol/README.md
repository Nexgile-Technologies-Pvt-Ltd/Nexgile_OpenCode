# @nexgile/protocol

The contract between every client of Nexgile Code (the desktop app's renderer, the web app, the CLI) and every host (the desktop app's main process, a cloud runner, the gateway in `apps/platform-api`): the RPC channel names (`RPC_CHANNELS`), the events (`SessionEvent` and the others) and the data shapes (`dto.ts`) that go over the wire.

It was the `protocol` folder of `packages/shared/src` until FND-04 (#425) moved the folder here whole. `@nexgile/shared/protocol` re-exports this package (`protocol-reexport.ts` in `packages/shared/src`), so existing imports keep working; new code may import either.

## Who may depend on it

Any package or app: it is browser-safe, so the renderer, the web app and the cloud services can load it without the agent engine.

## Rules

- **No Node built-ins** (`fs`, `path`, `os`, `child_process`, `crypto`, `net`, `http`, …, with or without `node:`). A host that needs one does that work itself.
- **`@nexgile/shared` only as types:** `import type` / `export type`, or `import('@nexgile/shared/…').Name` in a type. The build erases these, so nothing of the agent engine is loaded at run time.
- **Only exported `@nexgile/shared` paths:** take types from a path that `packages/shared/package.json` exports, so any project that type-checks this package resolves them without tsconfig `paths`.

Values come from this package's own files and from `@nexgile/core`. `src/__tests__/package-boundary.test.ts` checks the three rules on every source file.

## Upstream merges

Upstream Craft Agents still has these files in the `protocol` folder of `packages/shared/src`. The rename map in `docs/upstream-merges.md` lists the move, and merges run with `-X find-renames=20%` so upstream's edits land here even in files this repository changed a lot. Keep upstream's file names, and change these files only as much as a change needs.

## Commands

```bash
bun test ./packages/protocol
cd packages/protocol && bun run typecheck
bun run lint:protocol
```
