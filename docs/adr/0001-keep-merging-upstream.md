# 0001. Keep merging upstream Craft Agents releases

- Status: Accepted
- Date: 2026-12-03
- Decision: D1
- Decided by: Aryan (owner), delegated to dev209 on 2026-12-02
- Decision record: https://github.com/Nexgile-Technologies-Pvt-Ltd/Nexgile_OpenCode/issues/378#issuecomment-7362878164

## Context

Nexgile Code is based on Craft Agents under the Apache License 2.0 (`NOTICE`), and `main` takes upstream releases as merge commits:

- `f206c9aa` (2026-11-11), "Merge Craft Agents v0.15.9 from upstream";
- `3a2c895b` (2026-11-20), "Merge craft-agents-oss v0.15.10 and v0.15.11 from upstream".

That is one merge about every 9 days, and the root `package.json` still carries the upstream version (`0.15.11`). There is no `upstream` remote in the repository, only `origin` (`git remote -v`), so each merge fetches upstream by URL.

Git follows whole-file renames across a merge, but not a file split across packages (plan §3.7). The folder move `cc05c931` (2026-11-28) renamed 1,136 files into `packages/app-ui` as pure renames (`git diff --name-status -M cc05c931^ cc05c931`), which keeps them mergeable. `main` is very active: 241 commits landed between 2026-11-20 and `cc05c931`.

The plan builds Cloud and Specs by adding folders (`apps/web`, `apps/platform-api`, `apps/cloud-runner`, `packages/db` and others) and keeps every existing package name and path (plan §5.1 and §10). That choice only pays off if we keep merging upstream.

## Options

| Option | What it costs | What it gives | Risk |
|---|---|---|---|
| Keep merging Craft Agents releases | A merge about every 9 days; package names and paths stay; folder moves happen as pure `git mv` commits right after a merge, with a rename map and a check script (FND-07) | Upstream fixes, provider updates and features at the cost of a merge; less code to own | Conflicts grow where Cloud and Specs touch shared files (`packages/shared`, `packages/server-core`, the locale file) |
| Stop merging and own the fork | Every fix, SDK upgrade and provider change is ours to find and build; a person watches upstream for security fixes | Freedom to rename and split packages (rename `apps/electron`, split `packages/shared`, plan §8 Phase 5) | We fall behind on fixes and provider changes; a later return to merging is very expensive |
| Cherry-pick selected upstream commits | A person reviews each upstream release and picks commits by hand | Control over what comes in | Picked commits depend on unpicked ones; the history stops matching upstream, so later picks conflict more |

## Recommendation

Keep merging upstream releases (plan §11, D1), for now. The recommended structure adds instead of moving, so the cost of a merge stays small, and the desktop app keeps receiving upstream fixes. Revisit before plan §8 Phase 5.

## Decision

Accepted as recommended: keep merging upstream Craft Agents releases as merge commits, adding instead of moving so a merge stays cheap. Look at it again before plan §8 Phase 5.

## Consequences

- Existing package names and paths stay (plan §10). New products live in new folders.
- Moves of whole folders (FND-04 `packages/protocol`, FND-05 `packages/agent-resources`, FND-06 `packages/spec-model`) happen one at a time, right after an upstream merge, with re-exports so old import paths keep working.
- FND-07 writes the merge guide, the rename map and `bun run upstream:check`, and does the catch-up merge of Craft Agents v0.16.x. Each merge freezes `main` for a short time (`MAIN FREEZE` on #367).
- The Phase 5 rename of `apps/electron` and any split of `packages/shared` wait until this decision is revisited.

## Issues this unblocks

- FND-04, FND-05, FND-06, FND-07.
- The optional Phase 5 rename of `apps/electron` (plan §8 Phase 5).

## Until accepted

Yes. Keep merging upstream Craft Agents releases, keep package names and paths, and move only whole folders, right after an upstream merge.

## How to revisit

Look at this again before plan §8 Phase 5, or when an upstream merge needs more than two working days of conflict resolution, or when upstream changes its licence. A changed decision gets a new ADR that supersedes this one (`Status: Superseded by NNNN`); this ADR is not rewritten after acceptance.
