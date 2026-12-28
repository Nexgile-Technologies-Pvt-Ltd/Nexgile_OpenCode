# 0032. Git goes through the relay request by request, and the relay's file says which repositories

- Status: Accepted
- Date: 2026-12-23
- Decision: D32
- Decided by: the owner in #850 (after SRC-10, with the same limits); dev6 for the form it takes, in RPO-9
- Decision record: https://github.com/Nexgile-Technologies-Pvt-Ltd/Nexgile_OpenCode/issues/983

## Context

A company whose GitLab, Bitbucket Data Center or plain Git server is reachable only inside its own network cannot use workspaces, code links or exports: platform-api and the runners call Git servers over the internet and refuse a private address. ADR 0031 built a relay for documents (`apps/relay`). It takes three fixed orders and only reads.

Git is another kind of traffic. A clone can have gigabytes, somebody waits for it, a push changes something and must not happen twice, and the program that asks is Git itself in a workspace, together with a dozen calls of a REST API.

## Options

| Option | What it costs | What it gives | Risk |
|---|---|---|---|
| A. A tunnel through the relay: the runner opens a TCP connection to the server | Little code | Everything works, SSH too | The runner needs the credential, and the relay cannot see which repository or which request goes through |
| B. The relay mirrors the repositories to a server of ours | A second Git server with all their code | Clones are fast | All their code lies with us for good, and a push has to be merged |
| C. The relay passes on single HTTP requests that it reads and allows, and adds the credential itself | A list of requests to keep, and a way for long answers | The credential never leaves, and the customer's file decides for each repository | A new call of ours has to be added to the list, and relays have to be updated for it |

## Recommendation

C. It keeps what made the relay acceptable: an administrator reads in one file what can be reached, and nothing that we send changes it.

## Decision

- **A second kind of order**: `git_repositories` (which there are) and `git` (one request). An order names a server by the relay's own word for it and a path below its address, never a host (`packages/platform-client/src/schemas/relay.ts`).
- **One list of requests for both sides** (`apps/platform-api/src/relay/git-requests.ts`): the three requests of Git over HTTPS, and the calls of the REST APIs that workspaces and Specs make, each below one repository. The path is made again from what was read, so that the server cannot understand another one. Everything else is refused by the relay, also when we ask.
- **The relay's file decides for each repository**: whether it is reached, and whether it may be pushed to. `group/*` stands for a whole group. The server's credential may reach more; that does not count.
- **The credential is added by the relay** and is searched for in what comes back. An answer that repeats it is not passed on.
- **A workspace gets an address of ours instead of the server's.** `/api/v1/git-relay/<connection>` stands for the server and is the `origin` of a checkout. The server's own address, in a submodule or typed by a person, is led there by Git's `insteadOf`. Every link that a person opens has the server's own address. The token for it is the workspace's own, opens only the repositories of that workspace, and is of no use at the Git server. The runner needed no new part for it.
- **Reading is asked again, writing is not.** An order that got lost is given to the relay again while its answer has not begun. A push, a comment or a new branch goes once; when it gets lost, whoever asked hears that it was cut.
- **Long answers are a stream.** They come in parts of 2 MB, at most four ahead of the reader, from the relay's request straight into the answer for the workspace. A part that arrives at another process lies in `relay_parts` (unlogged, encrypted) for milliseconds. A slow reader slows the relay down, and so the Git server. A long push lies in object storage until the relay fetched it.
- **A cut is an error, never an end.** Git gets a broken connection or a message of its own protocol, and the text says what happened and that a new try helps.
- **Webhooks**: a Git server can call the relay inside the network, when its file says where to listen. That is the only port it ever opens. The relay checks the secret and passes on branch, commits and merge request, without names of people and texts of commits (`git-events.ts`).
- **A Jira Data Center is asked the same way** (relay 1.2.0, 2026-12-28): the same order `git`, held to a list of its own (`apps/platform-api/src/relay/jira-requests.ts`) and to the projects of the relay's file, with `write` for each where tickets may be changed. The relay asks Jira whose project a ticket or a number is before it answers, and tells of projects only the listed ones and of a person only the name. The connection (`knowledge_connections`) has the relay and its word for the Jira in its `config` and no token; the clients of the Jira, copying, sending and the pages work as they are, over `apps/platform-api/src/relay/tracker.ts`.
- **A space to publish to as well** (relay 1.3.0, 2026-12-28): `publish` in the relay's file names one space of a Confluence Data Center and a token that may add pages there. The order is `git` again, held to `apps/platform-api/src/relay/confluence-requests.ts`: make a page, change its title and text, attach a picture, and look at these pages. The relay asks Confluence which space a page is in before it changes it, or puts one below it. Nothing can delete a page. A space is not a connection of its own but a row of `publish_targets` with the relay and its word for the space in `config` and no credential. Which sources of the relay read the same space, the relay says itself (`sources`), because we do not know the address of a document source: so our own pages are not copied back.
- **A connection like the others.** `git_token_credentials` has the relay and its word for the server instead of a token. So GitLab's and Bitbucket's clients, exports, links, coverage and the settings page work with it as they are: only the fetch below them goes another way (`viaRelay` in `modules/git/relay-connection.ts`).

## Consequences

- The address of the Git server and the names of its repositories are known to us, unlike those of document sources: links need them. The same holds for a Jira and its projects, and for a space to publish to.
- A Jira's own webhook does not go through the relay: we ask every few minutes what changed, and a webhook goes from the Jira to us when the company lets it out.
- SSH and Git LFS do not go through. A server other than GitLab and Bitbucket has no webhooks and no merge requests.
- A new call of a REST API needs a new version of the relay at the customer. A test calls each request that our clients make, so a missing one is found here and not there.
- A relay runs once. Two programs with one key take each other's orders for lost. Two relays are two connections.
- The measured speed of a clone through the relay is in [the guide](../cloud/git-relay.md#how-fast-it-is).
- Before the first customer uses it, somebody outside tests it (`docs/security/pentest-scope.md`, row 21; steps on #1104).

## Issues this unblocks

The line of #973 about Bitbucket Data Center in a closed network.

## Until accepted

Nothing waits: the choice is made. `cloud.git_relay` is off until the steps on #1104 are done.

## How to revisit

The switch `cloud.git_relay` turns Git off for one organisation or for all, without a deployment, and `specs.knowledge_relay` turns off relays with all that goes through them, a Jira and publishing too. Connections stay in the list and say so. Nothing has to be cleaned up: no code is kept here.
