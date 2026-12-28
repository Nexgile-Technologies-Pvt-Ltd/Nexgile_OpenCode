# 0031. A relay inside the company's network calls out, takes three orders and obeys its own file

- Status: Accepted
- Date: 2026-12-23
- Decision: D31
- Decided by: the owner in #850 (build it, off behind its switch); dev6 for the form it takes, in SRC-10
- Decision record: https://github.com/Nexgile-Technologies-Pvt-Ltd/Nexgile_OpenCode/issues/850

## Context

Many companies keep their rules in a Confluence Data Center, a SharePoint Server or a file share that only their own network reaches. A connection of ours goes over the internet (`apps/platform-api/src/knowledge/connectors/connection-reader.ts`) and refuses a private address, as it has to. So these companies would have to open a way in, or copy by hand.

A program of ours in their network could read there and send us the result. It is a program that somebody outside talks to, on a server inside, with an account that reads a lot. An administrator lets it in only when its limits are easy to see and do not depend on us.

## Options

| Option | What it costs | What it gives | Risk |
|---|---|---|---|
| A. The customer opens their firewall for our addresses | Nothing for us | The connectors that exist | Most companies refuse, and one mistake shows an old server to the internet |
| B. A tunnel (a VPN, or a general proxy that we call through) | A third product, or little code | Everything we have works at once | We could reach every server of the network, and nothing on their side says which |
| C. A relay that fetches fixed orders and holds them to a file of the customer's | A program to build, sign, version and support | Nothing listens, the account never leaves, and the customer's file decides | The program has to know each system itself |
| D. C, with new orders loaded from us | Less to install again | The same | We could change what it does, which is the trust that C avoids |

## Recommendation

C. It is the only one where an administrator can read, in one file of their own, all that we can ever reach.

## Decision

The relay is `apps/relay`, a program for Linux and Windows and a container image (2026-12-23).

- **It only calls out.** It asks `POST /api/v1/relay/work` over HTTPS and waits up to 25 seconds for an order. It opens no port, unless its file has the webhooks of a Git server ([ADR 0032](0032-git-through-the-relay.md)). `apps/relay/test/bundle.test.ts` fails when code that listens or starts another program gets into it, and `infra/tests/relay-image.test.ts` looks for a socket that listens in the running container.
- **Three orders, and no other**: list a source, send one original, say who may read some (`RelayOrder` in `packages/platform-client/src/schemas/relay.ts`). An order names a source by the relay's own word for it and never has an address, a path or a query. The relay refuses an item that is not in that source.
- **The customer's file decides** (`apps/relay/src/config.ts`): the sources, the accounts, and every host that may be called. Nothing that we send changes it. What the relay refuses by it is shown to the organisation.
- **A key instead of a password.** An Owner or Admin makes a code that works once and for 15 minutes. The relay makes an Ed25519 key, sends the public half with the code and signs each request with the other: method, path, time, a number used once and the digest of the body. We keep nothing that could sign for a relay (`apps/platform-api/src/relay/signatures.ts`).
- **What it signs in with stays there.** No order, answer, log line or error has it. Addresses of originals are sent only when the file says so (`links`).
- **It is a kind of connection.** A relay fills the same reader that the other connectors have (`knowledge/connectors/relay.ts`), so copying, withdrawing, readers and limits are the ones of SRC-5 and SRC-6. An order waits in `relay_orders`, encrypted, until the relay took and answered it.
- **The relay reads with our own code** where that exists: Confluence is read by `confluence-reader.ts`, which platform-api uses too.
- **Who may read a copy** comes from the source and from Active Directory over LDAP. A permission that the relay does not understand closes the file. The permissions of a Windows share itself are told only to its administrators, so the file has to state them (`shareReaders`).
- **Versions.** The relay says its version with each request. `versions.ts` serves the newest and the one before it for as long as nothing else comes, and an older one for 90 days more; the page names the day. A new kind of order goes only to relays that know it.
- **No update by itself.** A program that loads another one is what D would be. The page says that there is a newer version, and the customer's IT replaces it.

## Consequences

- SharePoint Server is read with Basic authentication over HTTPS. NTLM and Kerberos would need code that no maintained library for Bun has; a farm without Basic authentication needs a zone of its own for the relay.
- A listing of Confluence is kept in memory. A relay that was started again in the middle of one starts it over, and nothing is copied twice, because the versions are compared here.
- Each original goes through us twice: from the relay into object storage, then to the process that converts it. It is deleted there within a day, mostly within seconds.
- The service for Windows is a small C# file that the installer compiles on the server with the compiler that Windows has. So there is no second program of ours to sign, and the customer can read what runs.
- What a release and this service say to each other has to be understood from both sides until two newer ones are out, and 90 days more.
- Before the first customer uses it, somebody outside tests it (`docs/security/pentest-scope.md`, row 21; steps on #1104).

## Issues this unblocks

RPO-9 (#983): a company's own Git server through the relay, as a second kind of order ([ADR 0032](0032-git-through-the-relay.md)), and with the same order a Jira Data Center and a space of a Confluence that approved specs are published to.

## Until accepted

Nothing waits: the choice is made. `specs.knowledge_relay` is off until the steps on #1104 are done.

## How to revisit

The switch `specs.knowledge_relay` turns relays off for one organisation or for all, without a deployment. What was copied stays, and closes after 24 hours, because nobody can say any more who may read the originals.
