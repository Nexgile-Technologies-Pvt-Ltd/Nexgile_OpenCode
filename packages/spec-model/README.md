# @nexgile/spec-model

**Product:** Specs (product 3), shared with the desktop app

Pure spec types and grammar (requirements, EARS, design, tasks.md).

Planned move: the pure files of `packages/shared/src/specs` (types, EARS, flows, grammar, `tasks-md.ts`) move here and
`@nexgile/shared/specs` re-exports them, so existing imports keep working. `storage.ts` and the other disk-bound files stay in
`packages/shared`. **The code has not moved yet**: until that issue is done, use `@nexgile/shared/specs`.

## Status

Scaffold only: this folder holds no working code yet. It exists so the repository has its target layout
(see [the platform restructure plan](../../docs/platform-restructure-plan.md), section 5). The work is tracked in the GitHub issues for this folder.
