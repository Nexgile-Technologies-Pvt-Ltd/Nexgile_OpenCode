# 0003. One web app and one API for Cloud and Specs

- Status: Accepted
- Date: 2026-12-03
- Decision: D3
- Decided by: Aryan (owner), delegated to dev209 on 2026-12-02
- Decision record: https://github.com/Nexgile-Technologies-Pvt-Ltd/Nexgile_OpenCode/issues/378#issuecomment-7362878164

## Context

Cloud (connect a repository and run agent tasks in the browser) and Specs (collaborative spec writing and work items) need the same ground: sign-in, organisations and members, connected repositories through one GitHub App, audit, notifications and usage. The main link between them is "this work item becomes a cloud task" (plan §7.3, HND-02).

Both products start from scaffolds added by `cc05c931` (2026-11-28): `apps/web/src/index.ts` and `apps/platform-api/src/index.ts` are each `export {}` with a header comment, beside `apps/cloud-runner`, `packages/db` and `packages/platform-client`. The plan proposes one of each, with two areas in the web app and two modules in the API (plan §5.3).

The desktop app must never depend on these folders: `scripts/__tests__/desktop-only-scope.test.ts` keeps the desktop build free of them, and at lines 24 to 34 it asserts that `apps/webui`, `apps/viewer`, the two messaging packages, `packages/server-core/src/webui`, `Dockerfile.server` and three server build scripts do not exist. Commit `b238e06a` (2026-11-09) removed those paths when the app became desktop-only. Plan §8 Phase 1 proposed restoring `packages/server-core/src/webui` (cookie sign-in and one-port HTTP and WebSocket) for local development.

## Options

| Option | What it costs | What it gives | Risk |
|---|---|---|---|
| One `apps/web` with two areas and one `apps/platform-api` with two modules | One deploy unit each; module boundaries kept by code review and folder layout | One sign-in, one organisation model, one GitHub App, one gateway; the work-item-to-task link stays in one process | The two modules grow into each other; one service's outage takes both products down |
| Separate apps and services per product (two web apps, two APIs) | Two of every deployment, CI job and on-call rota; a shared identity and organisation service, or duplicated ones; a network API between the two for hand-off | Teams and releases fully independent | Duplicated sign-in and organisation logic; cross-service hand-off and permission checks become distributed |
| One web app, two APIs | Two services, one shared client | Separate scaling of the specs service | Same duplication as above on the server side, with few of the gains |

## Recommendation

One of each (plan §5.3): `apps/web` with an Agents area and a Specs area, and `apps/platform-api` with a cloud module and a specs module behind one route map (`/api/v1/...`, #367). They can be split later along those module lines if separate teams own them.

`packages/server-core/src/webui` is not restored, and plan §8 Phase 1's "restore `packages/server-core/src/webui`" is replaced: in development WEB-01 connects the web app straight to the headless server (`bun run server:dev`, root `package.json` line 28), and all new server code goes into `apps/platform-api` (PLT-01). No issue of the plan needs the old path, so the ban in `scripts/__tests__/desktop-only-scope.test.ts` stays as it is. An issue that later needs a banned path changes that test in its own commit and says why.

## Decision

Accepted as recommended: one web app (`apps/web`, Agents and Specs areas) and one API (`apps/platform-api`, cloud and specs modules behind one route map). `packages/server-core/src/webui` is not restored, and the ban in `desktop-only-scope.test.ts` stays.

## Consequences

- One deployment pipeline each for the web app and the API (OPS-03), one gateway to runners (PLT-08) and one specs module (SPC-01) in the same API.
- Route rules: public routes `/api/v1/...`, organisation routes `/api/v1/orgs/:orgId/...` (PLT-13), web pages under `/o/<orgSlug>/...` (WEB-01).
- The modules share the database (`packages/db`, PLT-02) and the typed client (`packages/platform-client`, PLT-13).
- The desktop app keeps no dependency on `apps/web`, `apps/platform-api`, `apps/cloud-runner` or `packages/db`.

## Issues this unblocks

PLT-01, WEB-01, SPC-01, SPC-16.

## Until accepted

Yes, one of each. Build one `apps/web` with an Agents area and a Specs area, and one `apps/platform-api` with a cloud module and a specs module; do not restore `packages/server-core/src/webui`.

## How to revisit

Look at this again when a separate team takes over one product, or when one module's load or release pace starts to hold back the other. A split follows the module lines and gets a new ADR that supersedes this one.
