# Each person signs in to a source with their own account

A [source](sources.md) of a workspace has one sign-in, and everybody who works there uses it. For some services that is wrong: the agent of Mia
then reads tickets that Mia may not read, and the record of the service shows one account for all. This page says how each person signs in with
their own account, what the agent does then, and what somebody has to set up (CTL-7, #2387).

Nexgile has this behind the switch `cloud.personal_sign_ins` and turns it on for one organisation after the other
([kill switches](../runbooks/kill-switches.md#cloudpersonal_sign_ins)). It was tried with made-up services. Which real ones were tried stands in
[#2294](https://github.com/Nexgile-Technologies-Pvt-Ltd/Nexgile_OpenCode/issues/2294).

## Three ways, one for each source

An Owner or Admin of the organisation opens the page of the source in a workspace where they work, and chooses under **Whose sign-in**:

| The choice | What the agent uses |
| --- | --- |
| **One for all** (as ever) | The sign-in of the workspace, for everybody who works there |
| **Each their own** | The sign-in of the person whose message it answers. Nobody uses the one of somebody else, and the one of the workspace is deleted |
| **Own first, else to read** | The person's own where there is one. Without one the sign-in of the workspace, but only to read; to write, the person signs in |

- **The choice is for the address of the source.** It holds in each workspace of the organisation that has a source at this address, also in those that
  are made later. A source at another address is another source. A workspace that runs hears of a new choice within half a minute,
  and at once when an agent is about to ask for a sign-in. A card that asks for the sign-in for everybody is then taken back, and the person gets one for their own.
  A workspace that has run since before Nexgile had this keeps its one sign-in until it stops and starts again.
- **Work that nobody waits for** is a separate choice, off at first: a [scheduled task](scheduled-tasks.md), a [task that something outside
  starts](start-a-task.md), a run in the cloud. When it is on, such work uses the sign-in of the person who owns it: who started the run, or else the owner
  of the workspace. When it is off, it has the sign-in for all where there is one, to read, and otherwise none.
- **What can have it**: remote MCP servers that people sign in to, APIs with a sign-in page or with a key, and sources of Google, Microsoft and Slack.
- **What cannot**: a source without a sign-in, a program or a folder in the workspace, an MCP server of the older kind (SSE), a source with a key or a variable
  (`${NAME}`) in its address, and a source at an address that only the company's own network reaches. These keep the one sign-in of the workspace.

Going back to **One for all** ends everybody's own sign-in there. The workspace has to be signed in again.

## Signing in, once for all workspaces

1. Open **Account**, **Connected apps**. **Sources with your own account** lists each source of your workspaces where you sign in yourself.
2. Press **Sign in**. A window opens with the page of the service. Say yes there. For a source with a key, type your key instead.
3. The window closes, and the list says since when you are signed in, with which account, and when it was used last.

You do it once. Every workspace of the organisation that has the source uses it for you, and for nobody else. **Sign out** ends it here and, where the
service offers that, there too.

When you ask an agent for something and have not signed in yet, a card in the chat says **Sign in to … to go on**. The thread waits until you did, and then goes
on by itself, for you. You can press **Go on without** instead: then the agent works without the source. Others in the chat see for whom it waits.

- It waits for seven days. After that, press **Sign in** on the card again, or write a message.
- Work that was begun without the source, such as a thread from Slack, a ticket or a script, has it from then on, unless the project switched it off.
- A workspace that went to sleep goes on when somebody opens it again. A thread of a paused project goes on after **Resume**.
- A button on a page that the agent made uses the account of whoever pressed it.

## Whose sign-in is used

| What happens | Whose |
| --- | --- |
| Mia writes a message | Mia's |
| Eddie writes in a chat that Mia began | Eddie's |
| Mia and Eddie write while the agent works, and it reads both messages at once | Nobody's. The agent says so, and one of them asks again |
| Victor may only read in the workspace | He writes no messages, so nothing is called for him |
| A scheduled task starts at night | As chosen for work that nobody waits for |
| Mia leaves the workspace while the agent works for her | Nobody's, from the next call on |
| Mia leaves the organisation | Nobody's. All her sign-ins end here at once and at the services that offer it |

A person never gets more rights than they have: the service sees their account and decides.

## For the Owner or Admin

The page of the source shows how many people are signed in, and who. **Sign out** beside a name ends the sign-in of one person, and **Sign out everybody** all of
them. They see at the next message that they have to sign in again. The [audit log](audit-log.md) says who chose what, and who signed in and out, never with
which account.

Most MCP servers let Nexgile register itself. When a service does not, its page in **Whose sign-in** asks for a **client**: an application that somebody of
your IT makes there, with this address to come back to:

```
https://<the address of Nexgile>/api/v1/oauth/source-callback
```

The secret of the client goes in and is never shown again. Another client ends all sign-ins at the source, because they belong to the one that asked for them.

**If your service lets itself be called from some addresses only**, add those of Nexgile: these calls come from the platform, not from the workspace.
The hosts that a workspace may reach play no part in them. What an administrator chose here is the permission.

## When something does not work

| What you see | Why | What to do |
| --- | --- | --- |
| "Sign in again" | The service does not take the sign-in any more: it was ended there, or it was not used for too long | Sign in again. Nothing else is lost |
| The card comes back in every chat | The service gives sign-ins that end after some hours and cannot be renewed | Ask whoever runs the service for a sign-in that can be renewed (`offline_access`) |
| "This source does not say where people sign in" | An API that has no page to sign in that Nexgile can find | Write the pages into the settings of the source: `oauth` with `authorizationUrl` and `tokenUrl` |
| "… lets no program register itself" | The service wants to know Nexgile first | Enter a client, as above |
| The agent works with the wrong account | You have two accounts there, and the page took the one that your browser was signed in with | Sign out, choose the other account at the service, and sign in again |

## What is kept

A person's tokens and keys are on the platform, encrypted with the organisation's key. They are never in a workspace: the platform makes the calls itself
([why](../adr/0049-calls-with-a-persons-sign-in.md)). [What is kept, who can use it and what could go wrong](../security/person-source-sign-ins.md) says
more for whoever checks it.

## On a developer's machine

`bun run cloud:dev` starts a made-up ticket desk where each person sees their own tickets (`infra/dev/fake-oauth-mcp/tickets.ts`). With `SOURCES_FAKE_URL` in
`infra/.env.local`, the platform calls it without HTTPS at the port of the made-up services, and nothing else on the machine:

| What | Address from a workspace |
| --- | --- |
| The MCP server | `http://host.docker.internal:4130/tickets/mcp` |
| The same as an API | `http://host.docker.internal:4130/tickets/api/` |
| Who did what there | `http://127.0.0.1:4130/tickets/record` |

Its page to sign in asks who you are: Mia, Eddie, Olivia, Mia with a second account, or a robot for the sign-in for all. `POST /tickets/make` makes it forget a
sign-in, be slow or be away. Turn the switch on with
`bun run admin flags set cloud.personal_sign_ins --enabled true --allow-org acme-dev --reason "by hand" --operator owner@acme.test`.
