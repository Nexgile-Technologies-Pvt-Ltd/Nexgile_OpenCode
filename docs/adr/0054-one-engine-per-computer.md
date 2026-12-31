# 0054. One engine for each computer: the terminal program and the desktop app share it

- Status: Accepted
- Date: 2026-12-31
- Decision: D54
- Decided by: dev209, in CLI-1, as the plan #2293 of the owner asks for chats that are "the same files as those of the desktop app" and leaves the way to whoever builds it; the owner can change it until the issue's criteria are signed off
- Decision record: https://github.com/Nexgile-Technologies-Pvt-Ltd/Nexgile_OpenCode/issues/2370

## Context

The desktop app and the program for the terminal (`apps/terminal`) read and write the same chats, keys and settings in `~/.nexgile-opencode`. The engine (`packages/server-core`) keeps a chat in memory while it is open and writes its file as a whole; a lock (`<config>/.server.lock`, `packages/server-core/src/bootstrap/headless-start.ts`) lets one process at a time do that. Before CLI-1 a second engine on the same folder refused to start. A person who has the app open and types `nexgile` in a terminal must not see that refusal, and a chat that both show must not be written twice.

## Options

| Option | What it costs | What it gives | Risk |
|---|---|---|---|
| A. One engine, and every program on the computer is its client | A file that says where the engine answers, and a way for the terminal's engine to make room for the app | One writer. Both windows show the same chat at the same moment, a task runs once, a sign-in is renewed once | A program of another version meets an engine that it does not know |
| B. Two engines on one folder, with locks for each chat | Changes in every place that writes a file, and a way to notice changes of the other | No program depends on the other | Lost messages and double work wherever one lock is forgotten |
| C. A folder of its own for the terminal | Nothing | Nothing to share | Not what is asked for: a chat begun here could not be opened there |

## Recommendation

A. The engine is a server already, and the app's window is its client over the same calls.

## Decision

A, on 2026-12-31. The process that holds the lock writes `<config>/.nexgile-engine/here.json` (0600, in a folder with 0700): its address on 127.0.0.1, a token that is made anew at each start, its kind (`desktop` or `terminal`), its version and the number of the protocol (`ENGINE_PROTOCOL`, `packages/server-core/src/bootstrap/engine-endpoint.ts`). `nexgile` reads it and connects. When nobody holds the lock it starts an engine of its own as a separate process, which ends 30 seconds after its last client went and no chat works. When the app starts, such an engine makes room (`take-place.ts`), and asks first when a chat works.

## Consequences

- A chat that the person leaves goes on in the engine, in both programs. `nexgile -p` is the exception: its work ends with it, as a script expects.
- Rules, approvals, limits, the sandbox and the record of what was done are those of the engine, so no program can leave one out.
- The token gives every right that the person has on this computer. It is as readable as the keys beside it, the file tools of the agent never open its folder (`packages/shared/src/agent/core/engine-folder-guard.ts`), and the sandbox hides the whole folder.
- The channels between a program and the engine only grow. A change that an older program could not take raises `ENGINE_PROTOCOL`, and the older one then says that it must be updated.
- Commands for the cloud (CLI-2) and other editors (CLI-3) use the same connection.

## Issues this unblocks

CLI-2 (#2371), CLI-3 (#2372), CLI-4 (#2373).

## Until accepted

Nothing waits: the choice is made.

## How to revisit

When two engines on one folder are wanted, for instance for two people on one account of a computer: write a new ADR that supersedes this one.
