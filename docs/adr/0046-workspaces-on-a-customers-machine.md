# 0046. Workspaces run on a machine of the customer, over one connection that it opens

- Status: Accepted
- Date: 2026-12-31
- Decision: D46
- Decided by: dev223, in MCH-9, as the plan #2293 of the owner asks for workspaces on a customer's own machines; the owner can change it until the issue's criteria are signed off
- Decision record: https://github.com/Nexgile-Technologies-Pvt-Ltd/Nexgile_OpenCode/issues/2334

## Context

A workspace runs in a runner: a container with its own disk. `RunnerProvider` (`apps/platform-api/src/modules/runners/provider.ts`) makes it, the reconciler leads it from state to state, the gateway carries what a browser says to it, and platform-api calls it (`modules/runners/call-runner.ts`). In all of this platform-api opens the connection, and the runner calls platform-api back over the internal network.

A machine in a company's network cannot be reached from outside, and the company opens no port. Its code may not leave the network. What works there has to be the same as in our cloud: the same checks of the runner's token, the same states, limits and audit log.

## Options

| Option | What it costs | What it gives | Risk |
|---|---|---|---|
| A. The program asks again and again for work, like the relay (ADR 0031) | Little in platform-api | Works through every proxy | A key press in a terminal waits for the next request; a stream of events needs a second way |
| B. A private network between the machine and us (WireGuard) | A key service, an address plan for all customers, UDP or a way around it | The code of today runs unchanged | A way into the company's network that is open in both directions, and that many companies forbid |
| C. One WebSocket that the program opens, with many streams in it; a provider like the others sends its calls through it | Our own small protocol, and a bridge for the parts that open connections themselves | Works where a browser works; one address, one port, seen by the company's proxy | A copy of platform-api that holds the connection can stop; the others need a way to it |

## Recommendation

C. It needs no port, no route and no program on the network but one HTTPS connection to one address.

## Decision

Accepted on 2026-12-31.

- **The program opens one WebSocket** to `/api/v1/machines/line`. Everything goes through it as streams (`apps/platform-api/src/modules/own-machines/wire/mux.ts`), each with a limit of what may be on its way, so a slow one does not hold up the others.
- **Pairing with a one-time key, then a key of the machine's own.** The private half never leaves the machine. For each connection the program signs a challenge of the server. What platform-api stores of it is the public half, which opens nothing.
- **A provider for one machine** fulfils the contract of the others, and one that knows the workspace chooses between it and our cloud. Nothing above the provider asks where a workspace runs, except to say it.
- **Requests of a runner to platform-api come through the same connection** and are answered in the process by the same routes, with the same checks. Only the routes that runners have are open there, and only for workspaces that lie on this machine.
- **One copy of platform-api holds the connection**, and says so in the machine's row. The others ask it, over the internal port, with a token that they sign (`peers.ts`).
- **A list on the machine only narrows** what the organisation's list allows, and is never read by platform-api.
- **The program is signed with a key that is not on our servers.** Without such a key it does not update itself.

## Consequences

- When the network of the company is away, the workspaces go on by themselves, and nobody can reach them. They say "away", not "failed".
- A machine that is gone for good takes the disks of its workspaces with it. We have no copy, which is the point of it.
- What a person sees in the browser passes through platform-api in memory: the chat, a file that is open, the terminal. The [guide](../cloud/own-machines.md) names what is kept.
- Whoever runs the machine can read everything on it. A workspace on it is as private as the machine.
- Every method that `RunnerProvider` gets later has to work over the connection too. The contract tests run against it.

## Issues this unblocks

MCH-10 (#2335), the page with pools and graphics cards, and MCH-11 (#2336), Windows and macOS.

## Until accepted

Nothing waits: the choice is made.

## How to revisit

When customers ask for a machine that never speaks to our cloud (CTL-10, #2390, is the installation for one customer), or when one connection for each machine turns out to be too narrow.
