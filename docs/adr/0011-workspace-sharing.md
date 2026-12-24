# 0011. Workspace sharing: who may connect to a workspace runner

- Status: Accepted
- Date: 2026-12-03
- Decision: D11
- Decided by: Aryan (owner), delegated to dev209 on 2026-12-02
- Decision record: https://github.com/Nexgile-Technologies-Pvt-Ltd/Nexgile_OpenCode/issues/378#issuecomment-7362878164

## Context

A cloud workspace is one runner with one config folder: `CONFIG_DIR` is evaluated once when the module loads (`packages/shared/src/config/paths.ts:48`), so everyone connected to that runner shares its AI connections, sources, settings and chats (plan §3.5, "one config folder per process"). Who may connect therefore decides whose API keys and subscriptions pay for whose work, and who can read whose sessions.

The implementing issues already carry a role in every runner access token: PLT-09 mints it, PLT-08 issues it through the gateway and RUN-01 verifies it. Its claims are `sub` (person id), `org`, `ws` (workspace), `rid` (runner id), `role` (`owner`, `editor` or `viewer`), `name`, `jti` (replay check) and a 60-second `exp` (#367 conventions). RUN-10's channel table says, per RPC method, the lowest role that may call it (`minRole`), and the gateway refuses a call above the person's role with `FORBIDDEN_ROLE` (PLT-08). PLT-07 step 1 proposes the owner and collaborator rule below.

## Options

| Option | What it costs | What it gives | Risk |
|---|---|---|---|
| (a) One owner, who adds organisation members as `editor` or `viewer`; organisation admins can stop or delete a workspace but not open its sessions | An access list per workspace (PLT-07), a role in the token, RUN-10's per-method roles | Pairing and review on one workspace; the owner controls who uses their AI connections; admins can still stop cost and remove abandoned workspaces | Editors spend the owner's AI credits; a viewer still sees everything in the sessions |
| (b) Single-person workspaces only | Nothing beyond the owner check | Simplest; no shared credentials | No collaboration on a task; hand-off means a second workspace and a second clone |
| (c) Every organisation member may connect to every workspace of the organisation | Nothing beyond the organisation check | Easy sharing | Anyone in the organisation uses anyone's AI keys and reads every session; no privacy between members |

## Recommendation

Option (a), the default in the FND epic's "Decisions involved" table. Every connected person acts with the runner's one set of AI connections (plan §3.5), so the owner decides who joins:

| Role | May | May not |
|---|---|---|
| `owner` | Connect; start, steer and stop sessions and threads; change AI connections, sources, MCP servers, automations, hooks, permission defaults and workspace settings (RUN-10's owner-only methods, such as `LLM_Connection:save` and `threads:setSettings`); manage workspace secrets (`workspace.secret.manage`); add and remove members as `editor` or `viewer`; stop, start and delete the workspace | Nothing is withheld from the owner in the workspace |
| `editor` | Connect; everything the owner can do in sessions and threads, using the owner's AI connections (PLT-07); every method whose `minRole` is `editor` | Change AI connections, sources, settings or secrets; change the access list; delete the workspace |
| `viewer` | Connect read-only: the methods RUN-10 marks `minRole` `viewer` (by default names that start with `get`, `list`, `read`, `search`, `check`, `probe` or `is`); start a stopped workspace (PLT-07) | Send messages (`sessions:sendMessage` is refused with `FORBIDDEN_ROLE`), run tools, change anything; stop, edit or delete the workspace |
| Organisation admin | See the workspace in the organisation's list; stop or delete it (`workspace.manage`, PLT-07) | Connect or open its sessions, unless the owner adds them as a member; the gateway answers 403 |
| Other member of the organisation | Nothing until the owner adds them; a member whose organisation role is `viewer` can only be added as a workspace `viewer` (PLT-07) | See the workspace's sessions or connect |
| Member of another organisation | Nothing | Anything: every lookup is scoped to the organisation and fails closed (OPS-12) |

When an owner changes a member's role, the gateway closes that person's connection (code 4106) and the next token carries the new role (PLT-08).

## Decision

Accepted as recommended: option (a), with exactly the role table above.

## Consequences

- PLT-07 stores the access list; PLT-08 enforces RUN-10's `minRole` per call; RUN-01 refuses tokens without a valid `role`; notifications about a thread go to its owner, editors and viewers, never to an admin who cannot connect (PLT-12); the one that asks for an answer (`thread.needs_you`) goes to its owner and editors only, because a viewer cannot give one (#1117).
- RUN-10's table is the only per-channel list of roles; no other issue keeps its own.
- Per-person AI connections inside one runner are not possible with one config folder; if that is needed later, it needs a new decision and engine changes (plan §3.5).

## Issues this unblocks

PLT-07, PLT-08, PLT-09, RUN-01, RUN-10, RUN-14, WEB-04.

## Until accepted

One owner; added members are `editor` or `viewer`; organisation admins can stop or delete but not open sessions. Build the role table above, with RUN-10's table as the only list of what a `viewer` may call.

## How to revisit

Look at this again if customers need shared organisation AI connections (WEB-17), per-person connections inside one workspace, or admin access to sessions for compliance. A change gets a new ADR that supersedes this one.
