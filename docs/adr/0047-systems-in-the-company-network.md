# 0047. Programs in a workspace reach the company's network one system at a time, through the relay

- Status: Accepted
- Date: 2026-12-30
- Decision: D47
- Decided by: dev18, in MCH-12, as the plan #2293 of the owner asks for this way into a network; the owner can change it until the issue's criteria are signed off
- Decision record: https://github.com/Nexgile-Technologies-Pvt-Ltd/Nexgile_OpenCode/issues/2337

## Context

A command in a cloud workspace can only call hosts on the internet that the organisation allows (`EGRESS_ALLOWED_HOSTS`, `docs/cloud/workspaces-and-runners.md`). A build that needs the company's own package server, a test that needs its API and a migration that needs its database fail there. The relay (`apps/relay`, ADR 0032) already runs in such networks, calls out over HTTPS alone, and answers requests to documents and Git servers that its own file names.

A program does not ask in requests that somebody can check one by one. It opens a connection, speaks TLS to a name, and may stay connected for hours. So three questions had to be answered: who may lead a connection where, who sees what goes through it, and where the password is.

## Options

| Option | What it costs | What it gives | Risk |
|---|---|---|---|
| A. A private network (VPN) between the workspace and the company | A program with network rights on both sides, a rule in the firewall, addresses that must not overlap | Every program works, whatever it speaks | The workspace is inside the network: what an agent runs there can try every address |
| B. The relay passes on connections to addresses that Nexgile names | Little | Every program works | Whoever takes over an account at Nexgile chooses the address |
| C. The relay passes on connections to systems that its own file names, one line for each connection | A line for each connection, and a certificate authority at the relay for `https` systems whose requests it reads | A connection leads to what the file names and nowhere else. The relay signs in, so no password is in a workspace | Programs with a list of trusted certificates of their own have to be told about the relay's |
| D. As C, and the relay never reads what goes through | As C without the authority | Programs see the certificate of the company | No rule for paths and methods, and the password has to be in the workspace |

## Recommendation

C. A and B open the network, and D puts the password where an agent can read it.

## Decision

Accepted on 2026-12-30.

- **The relay's file decides what there is, an administrator decides for whom.** Both have to say yes. A new system is open for nobody. When the file gives a system another address, name or port, it is closed until an administrator opened it again (`opened_as` in `packages/db/migrations/0608_private_network.sql`).
- **Nexgile never sends an address.** An order names the word of the file and the name that the program called (`tunnel` in `packages/platform-client/src/schemas/relay.ts`). The relay looks both up in its file.
- **Each connection has a line of its own**, a WebSocket that the relay opens to Nexgile, with a window for each direction (`packages/tunnel/src/index.ts`). A slow program slows down its own connection and no other. When the two ends come to two processes of the service, the relay tries again, and after three times what they say goes through the database, encrypted.
- **The relay answers for `https` systems with a certificate of its own authority**, made at the first start for the names of its file alone (`apps/relay/src/systems/authority.ts`). The key never leaves it. A workspace trusts the authority for commands, and the certificate itself says for which names it is good.
- **The relay signs in** when its file says so: a header for a web server, the password of a user for PostgreSQL. Other databases get what the program sends.
- **In the workspace, the program that runs the commands leads the connections there**, not the gateway in front of the workspace. It knows for which person a command runs, which the record needs, and it has a session with Nexgile already. The gateway keeps its one task: hosts on the internet.
- **The record says who, which system, how much and when.** It never says what: no path, no statement, no answer, neither at Nexgile nor in the relay's log.

## Consequences

- A program that brings its own list of certificates and reads none of the usual settings does not trust an `https` system. The [guide](../cloud/inner-systems.md) says which programs do.
- A connection that is open while the service is updated ends, and the program connects again. A database transaction starts anew.
- The relay reads the requests to `https` systems in its memory. It is a machine of the company, where the same requests are readable on the server itself.
- Systems that need another way to sign in, such as Kerberos or a certificate of the client, take what the program brings, over `tcp`.

## Issues this unblocks

MCH-12 (#2337), and MCH-13 (#2338) beside it on the same page.

## Until accepted

Nothing waits: the choice is made.

## How to revisit

When companies ask for protocols that need more than one port or a name that is not known beforehand.
