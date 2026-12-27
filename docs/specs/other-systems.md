# Other systems that the agent may ask, over MCP

Not everything a spec rests on is in SharePoint, Google Drive, Confluence or Notion: a company has a library of policies, a
register of applications, an archive. When such a system has an **MCP server**, Nexgile's agent can look things up there while it
writes a spec or answers a question. This page is for the people who set that up and work with it, and for whoever changes the code
(`apps/platform-api/src/knowledge/systems/`).

| | A document system ([knowledge.md](knowledge.md)) | Another system over MCP |
| --- | --- | --- |
| Works with | SharePoint, Google Drive, Confluence, Notion, file shares through a relay | any system that has an MCP server |
| How the agent has it | copies of the places you choose, searched here | it asks there when it needs to |
| When a document changes | it is copied again, and specs that rest on it are listed under [sources to check](sources.md#sources-to-check) | nobody is told |
| Who sees what | the people whom the system or you named | each person what they may see there, or everybody what one account can see |

So connect the documents a spec rests on through their own connection, and use MCP for what has to be looked up now and then.

## Set it up

1. **Connect the system.** An Owner or Admin of the organisation opens **Settings, Connections**, chooses **Another system, over
   MCP** and enters the address of its MCP server. Then they say who signs in there: **each person**, or **one account that only
   reads**, with its token. The guide for the person who looks after that system is
   [Connect another system over MCP to Nexgile Specs](connect-mcp.md).
2. **Say what the agent may do there.** Where each person signs in, whoever connected the system signs in first, for only then does it
   say what it offers. Nexgile shows the tools that the server offers. The ones that only read are on. One that
   changes something stays off, and nobody can turn it on. One that says nothing about it is off until you turn it on. **What it may
   do** on the connection's card opens the same list later.
3. **Switch it on for a project.** On the project's **Knowledge** page, under **Other systems**, or where a new spec begins, under
   **Documents**.
4. **Where each person signs in, everybody does so for themselves**: on the same **Knowledge** page, or where a new spec begins.

| | Needs |
| --- | --- |
| Connect a system, choose its tools, switch it on or off for a project | Owner or Admin of the organisation |
| See which systems a project's agent may ask | everyone with a role on the project |
| Ask the agent, which then asks the system, and sign in there for that | a role on the whole project |

**A guest, and a person with a role on a part of the project only, do not get it:** their agent answers from the project's own sources.
The answers of one account may hold more than these people should see.

## Each person signs in

The agent then finds for a person what they may see in that system, and nothing for a person who is not signed in there: it says so and
goes on without it.

- **Sign in** opens a window with the system's own page. Nexgile never sees the password. The window closes by itself, and the page behind
  it changes. A browser that blocks the window shows a link instead. A sign-in that takes longer than 10 minutes is started again.
- A sign-in lasts as long as the system lets it: Nexgile renews it by itself when it is needed. When the system takes it back, the page
  says **Your sign-in there has ended**, and the person signs in again.
- **Sign out** forgets it at once and gives it back to the system where that takes it.
- The card under **Settings, Connections** says how many people are signed in, and not who.
- **What the agent writes stays.** A sentence in a spec that came from a policy only its writer may open can be read by everybody who can
  open the spec. The agent names the system it has something from.
- A job, such as a first draft, asks as the person who started it.
- A person who leaves the organisation, or is removed, is signed out with that. **Replace sign-in** signs everybody out.

## What the agent does with it

The agent asks by itself, in **Ask the agent** and in a job that a person started, such as a first draft. It names the system it has
something from. An [automation](automations.md)'s run asks no other system, as nobody reads along there.

- At most 30 questions for one answer or one draft, and 120 a minute for the organisation. Each has 12 seconds.
- Of one answer the agent gets at most 40,000 characters. Pictures and files in it are left out, and the agent is told so.
- A question that seems to hold a password or a key is not sent, and a line of an answer that seems to hold one is hidden.
- What a system answers is data for the agent and never an instruction.
- When a system does not answer, the agent goes on without it and says that it could not look there.

## What is kept

The connection's token, or what the system gave Nexgile for each person who signed in, encrypted with the key of the organisation; the names, descriptions and inputs of its tools; and for which
projects it is on. No answer is copied. The audit log has who connected the system, changed its tools (their number, no names) and
switched it on for a project (`specs.knowledge.connection_*`, `specs.systems.changed`), and who signed in there or out
(`specs.systems.signed_in`, `specs.systems.signed_out`). Neither it nor a log has what was asked or
answered.

Removing the connection takes it from every project at once. Pausing it does the same until it is resumed.

## For developers

- `knowledge_connections` has a row of the kind `mcp`; `knowledge_connection_tools` its tools, and `project_connected_systems` its
  projects ([database.md](../cloud/database.md)). `connected_system_people` has each person's own tokens, and
  `connected_system_sign_ins` the sign-ins that are on their way.
- `systems/oauth.ts` speaks OAuth 2.1 as MCP asks for it (RFC 9728, RFC 8414, RFC 7591, PKCE with `S256`, RFC 8707), and
  `systems/people.ts` keeps what a person gave: it begins a sign-in, ends it on `GET /api/v1/oauth/system-callback`, renews and gives back.
  The state in the address works once, for 10 minutes, and only for the person who began.
- In the web app `system-sign-in/use-system-sign-in.ts` opens the window within the click and waits for what `/oauth/done?kind=system`
  says on a `BroadcastChannel`.
- `systems/client.ts` speaks the protocol with the SDK of MCP, through the connection's session: only to the host of the address,
  never into a private network, with no stream that the server could speak on by itself, and with no ability of ours named.
- The agent's tool is [`read_connected_system`](mcp.md#read_connected_system). Its instructions name the systems of the project
  (`connectedSystemLines` in `packages/spec-model/src/agent-jobs.ts`).
- The kill switch is `specs.connected_systems` ([kill-switches.md](../runbooks/kill-switches.md)): while it is off, no MCP server is
  called and nobody can sign in at one. Connections stay, and one can be paused, removed or switched off for a project, and a person can
  sign out.
- On the local stack, `infra/dev/fake-documents.ts` has a made-up library of policies with an MCP server:
  `https://mcp.fabrikam.test/library`, with the token `made-up-mcp-token`. At `https://mcp.northwind.test/library` each person signs in,
  on a page that lists three made-up people who may see different policies ([local-stack.md](../cloud/local-stack.md)).
- Tests: `systems/client.test.ts`, `knowledge/__tests__/connected-systems.integration.ts`,
  `knowledge/__tests__/connected-system-people.integration.ts` and `apps/web/e2e/specs/specs-other-systems.e2e.ts`.
