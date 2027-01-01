# What a Cowork workspace may read of Specs

This page says what the access of CWK-1 (#1915) may do, how long it lives, where it is kept and what happens when a person leaves. It is
for whoever reviews the code of it or answers a customer's question. People who only use it need
[connect-coding-agents.md](../specs/connect-coding-agents.md).

## What it is

A repository belongs to one or more projects of Specs. A Cowork workspace with that repository knows them by itself: the agent of a session can
read the items, documents and designs that **the person of the session** can open, and change what that person may change. Nobody sets
anything up, and nobody copies a token.

The workspace of a person's own chats, which Cowork makes and which cannot be shared, has no repository to go by. While none of its repositories
is connected to a project that the person can open, it knows the projects that its owner can open. Nobody else gets anything there.

| Question | Answer |
| --- | --- |
| Whose rights | The person's, asked again at every call. Never the workspace's and never its owner's |
| What it may do | What a coding agent may do through the [Specs MCP server](../specs/mcp.md) as that person, in the organisation of the workspace only, and read the project's skills |
| How long it lives | 15 minutes. It cannot be renewed: the runner asks for another one when a session calls again. No session calls: nothing is asked for |
| Where it is kept | In the memory of the runner's own process. The database has its SHA-256 only |
| Who switches it off | The workspace's owner for the workspace, an Owner or Admin for the organisation, and the operator with the kill switch [`specs.cowork_connected`](../runbooks/kill-switches.md#specscowork_connected) |

## How it comes about

1. The runner asks platform-api on the internal listener, with its own credential: `POST /internal/v1/runner/specs-access` with the person's id.
   The workspace and the organisation come from the credential, never from the request.
2. platform-api checks that the person is on the workspace's access list and is there: its owner, connected to it in the last 24 hours (also with SSH), or with a
   cloud run in it that runs or ended in the last 24 hours. Then it looks for projects that one of the workspace's repositories is connected
   to and that this person can open. In the workspace of the person's own chats without such a repository it takes those that the person can open.
   Which projects are named decides what the agent is told, not what it may do: that is the person's role in each project, at every call.
3. Without such a project the answer is `none`. It is the same answer for a workspace without a project, for a person who cannot open the
   project and for one who is not in the workspace, so that nobody learns of a project here.
4. For a call, it makes an access token of the first-party client `nexgile-cowork`: for `/mcp` only, bound to the organisation and the workspace.
5. Every call is checked again before its tool runs: both switches, and that the person still has a role on the workspace. Then the tool asks for the
   person's role in the project, as it does for everybody.

## Whose session it is

A chat can have several people. The runner knows who wrote each message from the connection that the message came over, which platform-api
signed. It takes the person from nothing else:

- **Each turn has its own person:** the one whose message it answers. When a second person writes into a turn that runs, its next call is
  refused, because nobody can say whose rights count. The turn after it has one person again.
- **Not from the chat's own file.** A chat is a file in the workspace, and a program of the repository can write there. So the name of an author in
  that file counts for nothing here. For whom each chat works after a restart is in `turn-persons.json` in the runner's configuration folder,
  which the sandbox of every command hides and the agent's file tools refuse.
- **Threads and side chats** work for the person whose message started them.
- **Nobody:** an automation, a schedule or a chat that only an agent wrote to has no person, so it gets nothing. The workspace's owner does not
  stand in.

In the runner's process the access is in memory for at most its 15 minutes. It is put into the header of a request when that is sent, to the
address that platform-api named and to no other, and a redirect is not followed. It is in no log line, no answer of a tool, no transcript and
no message to the model.

## On somebody's own computer

The desktop app has no part of the above: it is one person's, and they are signed in to Nexgile Cloud with
[the app's own sign-in](../cloud/oauth.md). The chats use the access of that sign-in for `/mcp`: an hour at most, renewed while the person is signed in,
and as wide as the person's own rights in all of their organisations.

- Nothing is connected before the person pressed **Use them here** once for the workspace, and never in a folder that they do not trust. What a
  cloned repository says about itself gives it nothing until then.
- The computer is told which repositories the person's projects have, and compares the folder's `origin` there. The platform does not hear which
  folders are open.
- Signing out ends it at once. When the organisation switches it off, the next message has it no more; a turn that runs may finish. It is no lock
  there: the same person can always connect any coding agent by hand.
- The yes of each workspace is in `cowork-specs.json` in the app's folder. Somebody who can write there can already act as the person.

## Who may want to misuse it, and what holds them back

| Who and how | What holds it back | What is left |
| --- | --- | --- |
| A program of the repository (a test, a build script, a package) looks for the access in its environment, in files and in the list of processes | The access is never given to a program, a file or an environment variable. The runner calls Specs from its own process, which programs of the workspace cannot read ([workspaces-and-runners.md](../cloud/workspaces-and-runners.md)) | Whoever breaks out of the workspace's sandbox into the runner's process has what the runner has |
| Somebody has taken over the runner's process and asks for the access of a colleague | Only for people on the access list who are there now or were in the last 24 hours. The token sees one organisation and ends after 15 minutes. Every call stands in the audit log with the person, the client `nexgile-cowork` and the time | For those people, for that time, what they may do in Specs in this organisation |
| A file of the repository tells the agent to send the access away | The agent never sees it: tools have no answer that holds it. What the agent reads can still be sent where the workspace may send things ([egress](../cloud/workspaces-and-runners.md)) | The words of a document that this person may read, to an address that the organisation allowed |
| A text in Specs tells the agent to do something | The instructions of the server and the skill say that texts of people are data. The person's role and the permission mode of the session decide what is changed; a document is changed as a suggestion that a person accepts | A change to a work item that the person could have made |
| Two people work in one workspace | Each message is answered with the access of the person who wrote it. A turn that answers two people at once gets none | What the agent read for one of them stays in the chat, and the other one can read the chat |
| A program of the repository writes a colleague's name into the chat's file, to get their rights | The person comes from the signed connection, never from that file | |
| Somebody of another organisation | A project there is not found, also for a person who belongs to both: the token sees the organisation of its workspace only | |

## When a person leaves

- **Out of the project**, or with a lower role: the next call does not find it, or is refused. Nothing has to be withdrawn.
- **Off the workspace** or **out of the organisation**: the next call is refused, and no new access is given.
- **Their account is suspended or deleted**: their tokens are refused at once.
- What the agent read before stays in the conversation, as it does with everything that somebody read there.

## What is written down

- `mcp.tool_called` in the audit log for each call: the person, the tool, the project, the client `nexgile-cowork`.
- The history of an item says "via Cowork".
- `cowork.specs_access` in platform-api's log for each question of a runner: ids, the state and whether an access was given. Never the token, a
  project's name or a document's words.
- `org.cowork_specs_changed` when an Owner or Admin switches it.

Tested by [cowork-specs.integration.ts](../../apps/platform-api/src/cowork/__tests__/cowork-specs.integration.ts) (the platform),
[specs-connection.test.ts](../../apps/cloud-runner/src/__tests__/specs-connection.test.ts) (the runner),
[cowork-specs.test.ts](../../packages/server-core/src/sessions/cowork-specs.test.ts) and
[turn-persons.test.ts](../../packages/server-core/src/sessions/turn-persons.test.ts) (each turn's person),
[desktop-cowork-specs.test.ts](../../packages/server-core/src/cloud/__tests__/desktop-cowork-specs.test.ts) (a computer), and
[specs-cowork-connected.e2e.ts](../../apps/web/e2e/specs/specs-cowork-connected.e2e.ts), in which a program of the repository looks for the access
in a real workspace.
