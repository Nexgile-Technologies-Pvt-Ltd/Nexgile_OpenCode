# 0045. The machine of a thread is a hidden workspace on a copy of the volume

- Status: Accepted
- Date: 2026-12-30
- Decision: D45
- Decided by: dev24, in MCH-1, as the plan #2293 of the owner asks for a decision on the unit of a machine; the owner can change it until the issue's criteria are signed off
- Decision record: https://github.com/Nexgile-Technologies-Pvt-Ltd/Nexgile_OpenCode/issues/2326

## Context

A workspace is one container for all of its chats and threads. Threads that build and test at the same time share its processor, memory, ports and disk. MCH-1 gives a thread a machine of its own that starts with everything the workspace has. Two things have to be chosen: what such a machine is in the database, and how it gets the files.

One machine per workspace is written into many places (`apps/platform-api/src/modules/runners/store.ts` and what uses it): one active runner for each workspace, the credentials of a runner, the token that only one workspace's runner accepts, the volume, the network gateway, the idle stop, the line, the seconds for the invoice.

## Options

What the unit is:

| Option | What it costs | What it gives | Risk |
|---|---|---|---|
| A. Several runner instances for one workspace row, with a kind on the instance | Every place above learns to tell the instances apart | No second row for a thing that is no workspace | A place that is forgotten gives a thread the workspace's volume, its token or its gateway. The borders between threads would rest on code that was written for one runner |
| B. A row in `workspaces` of the kind `thread`, with a table beside it that names the workspace and the thread | Every list and quota of workspaces leaves the kind out, as it does for the workspaces of Specs' agents | Every border that keeps two workspaces apart keeps two threads apart, without new code | A list that is forgotten shows a thread as a workspace |

And how it gets the files:

| Option | What it costs | What it gives | Risk |
|---|---|---|---|
| C. A clone from the Git host and a new installation of the packages | Minutes for each thread | Nothing of the workspace can slip in | What was not pushed is missing, and so are databases, caches and programs |
| D. The snapshots that make backups | Nothing new | One code path | On Fly.io a snapshot that is made on request is not a copy that somebody can start from at once. On Docker it is an archive, slow to write and to read |
| E. A copy made for threads, one for all that start close together | A second capability of the providers, with its own contract tests | Each host does it in its fastest way: folders that share a copy (Docker), a fork of the volume (Fly.io), a snapshot of the storage class (Kubernetes) | A copy carries what a thread may not have, unless something removes it |

## Recommendation

B and E. With B, a mistake shows something harmless in a list; with A, a mistake opens a border. E is the only one in which `npm test` runs at once.

## Decision

Accepted on 2026-12-30.

- **A thread's machine is a row in `workspaces` of the kind `thread`.** `thread_machines` names its workspace, its thread and its end. Who may use it follows from the access to the workspace, at the moment of the question, and is not copied.
- **It is no workspace for people:** not in lists, not in `workspaces.max`, not in the settings. It counts as a running machine (`runners.running.max`), waits in the same line and is paid by the second like one.
- **`VolumeCopies` is a capability of its own** beside `VolumeSnapshots`, with a contract suite that all bindings pass ([Copies of a volume](../cloud/workspaces-and-runners.md#copies-of-a-volume-for-threads)).
- **A copy is one moment.** The runner stops the programs of the workspace while the copy ends, at most for some seconds, and the copy is thrown away when that took too long. Nothing guesses that a file was whole.
- **What a thread gets is a list of what is allowed**, not of what is forbidden: the checkouts, and the folders of programs and caches in the home folder. The runner of the thread removes the rest before anything else runs, writes the new identity of the volume last, and refuses an empty volume. So no thread starts with the chats or the credentials of the workspace, and none starts without its code.
- **A thread never falls back to the machine of its workspace.** Without a place, a copy or a runner that can hold still, it says why and waits.

## Consequences

- Every new query on `workspaces` has to say which kinds it means. `isAgentWorkspace` and a test over the kinds help.
- What a workspace gives its programs (secrets, rules, connections) is asked with the id of the workspace, not of the machine.
- On Docker the volume of a copy stays until the last thread on it is gone, because the threads share it. On Fly.io and Kubernetes it can go once they have started.
- Two threads that need the same database start with the same content and go apart from there.

## Issues this unblocks

MCH-2 (#2327), and the machines of other kinds in the epic MCH (#2297).

## Until accepted

Nothing waits: the choice is made.

## How to revisit

When one thread needs several machines, or when a workspace should run without a machine of its own and only its threads have one.
