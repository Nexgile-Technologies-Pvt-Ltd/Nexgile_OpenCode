# What a Cowork workspace may read of Specs

This page says what the access of CWK-1 (#1915) may do, how long it lives, where it is kept and what happens when a person leaves. It is
for whoever reviews the code of it or answers a customer's question. People who only use it need
[connect-coding-agents.md](../specs/connect-coding-agents.md).

## What it is

A repository belongs to one or more projects of Specs. A Cowork workspace with that repository knows them by itself: the agent of a session can
read the items, documents and designs that **the person of the session** can open, and change what that person may change. Nobody sets
anything up, and nobody copies a token.

| Question | Answer |
| --- | --- |
| Whose rights | The person's, asked again at every call. Never the workspace's and never its owner's |
| What it may do | What a coding agent may do through the [Specs MCP server](../specs/mcp.md) as that person, in the organisation of the workspace only, and read the project's skills |
| How long it lives | 15 minutes. It cannot be renewed: the runner asks for another one when a session calls again. No session calls: nothing is asked for |
| Where it is kept | In the memory of the runner's own process. The database has its SHA-256 only |
| Who switches it off | An Owner or Admin for the organisation, and the operator with the kill switch [`specs.cowork_connected`](../runbooks/kill-switches.md#specscowork_connected) |

## How it comes about

1. The runner asks platform-api on the internal listener, with its own credential: `POST /internal/v1/runner/specs-access` with the person's id.
   The workspace and the organisation come from the credential, never from the request.
2. platform-api checks that the person is on the workspace's access list and is there: its owner, connected to it in the last 24 hours, or with a
   cloud run in it that runs or ended in the last 24 hours. Then it looks for projects that one of the workspace's repositories is connected
   to and that this person can open.
3. Without such a project the answer is `none`. It is the same answer for a workspace without a project, for a person who cannot open the
   project and for one who is not in the workspace, so that nobody learns of a project here.
4. For a call, it makes an access token of the first-party client `nexgile-cowork`: for `/mcp` only, bound to the organisation and the workspace.
5. Every call is checked again before its tool runs: both switches, and that the person still has a role on the workspace. Then the tool asks for the
   person's role in the project, as it does for everybody.

## Who may want to misuse it, and what holds them back

| Who and how | What holds it back | What is left |
| --- | --- | --- |
| A program of the repository (a test, a build script, a package) looks for the access in its environment, in files and in the list of processes | The access is never given to a program, a file or an environment variable. The runner calls Specs from its own process, which programs of the workspace cannot read ([workspaces-and-runners.md](../cloud/workspaces-and-runners.md)) | Whoever breaks out of the workspace's sandbox into the runner's process has what the runner has |
| Somebody has taken over the runner's process and asks for the access of a colleague | Only for people on the access list who are there now or were in the last 24 hours. The token sees one organisation and ends after 15 minutes. Every call stands in the audit log with the person, the client `nexgile-cowork` and the time | For those people, for that time, what they may do in Specs in this organisation |
| A file of the repository tells the agent to send the access away | The agent never sees it: tools have no answer that holds it. What the agent reads can still be sent where the workspace may send things ([egress](../cloud/workspaces-and-runners.md)) | The words of a document that this person may read, to an address that the organisation allowed |
| A text in Specs tells the agent to do something | The instructions of the server and the skill say that texts of people are data. The person's role and the permission mode of the session decide what is changed; a document is changed as a suggestion that a person accepts | A change to a work item that the person could have made |
| Two people work in one workspace | Each message is answered with the access of the person who wrote it. A turn that answers two people at once gets none | |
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

Tested by [cowork-specs.integration.ts](../../apps/platform-api/src/cowork/__tests__/cowork-specs.integration.ts).
