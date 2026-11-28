# @nexgile/cloud-runner

**Product:** Cloud (product 2)

Agent host that runs inside each cloud workspace sandbox.

One runner per workspace. It boots `packages/server-core` with the headless platform (as `packages/server/src/index.ts` does),
accepts only tokens issued by `apps/platform-api`, clones the connected repository, uses `packages/browser-host` for the browser tools,
a cloud secret protector, a GitHub App token for Git, and reports health.

Nothing here is shipped in the desktop app (guarded by `scripts/__tests__/desktop-only-scope.test.ts`).

## Status

Scaffold only: this folder holds no working code yet. It exists so the repository has its target layout
(see [the platform restructure plan](../../docs/platform-restructure-plan.md), section 5). The work is tracked in the GitHub issues for this folder.
