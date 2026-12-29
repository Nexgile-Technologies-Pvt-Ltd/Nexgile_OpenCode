# Connect a coding agent to Specs

This page is for Nexgile Specs. It says how to connect a coding agent such as Claude Code, Cursor or Codex CLI to your
work items and spec documents through MCP, what the agent may do there, and what to do when it does not connect.

**Screens on this page:** the **Connect a coding agent** page of Specs, **Work on this in your editor** on a work item,
the consent page with **Allow**, and **API tokens** and **Connected apps** under your account.

## What the agent can do

The agent acts as you, with your role in each project, so it sees only what you can open.

- **Read:** your work items (by default those assigned to you that are not Done or Canceled), an item with its brief,
  acceptance criteria and linked documents, the spec documents, search, and the knowledge files you may read.
- **Change:** set an item In progress, In review or Blocked (with a note), link its pull request, comment, propose a
  change to a spec as a suggestion people review, and send feedback to the project's inbox.

It cannot mark an item Done on its own word: Done needs a linked pull request that has merged. It cannot approve a
phase, restore a spec version, edit a spec document directly, or change members or settings. Its changes show in the
item's history with the client's name, such as "via Claude Code", and the organisation's audit log records each call.

## Connect

1. Open Specs and select **Connect a coding agent** (also linked from **Work on this in your editor** on each work
   item). The page shows your cloud's own address and the setup for each agent, with **Copy** buttons.
2. Choose your agent and follow its steps. The server address is the web app's address followed by `/mcp`, such as
   `https://app.cloud.nexgile.com/mcp`.
3. Ask the agent: "List my Nexgile work items".

For Claude Code, run this in a terminal, then start Claude Code, run `/mcp`, choose `nexgile-specs` and sign in
through the browser that opens:

```sh
claude mcp add --transport http --scope user nexgile-specs https://app.cloud.nexgile.com/mcp
```

## How it signs in

| | OAuth (the default) | API token |
|---|---|---|
| When | The agent signs in by itself. | The agent cannot sign in through a browser, or runs where none can open. |
| Setup | Sign in in the browser the agent opens and press **Allow** on the consent page. | Create a personal API token with `specs:read` and `specs:write` under **API tokens**, and set it as the environment variable `NEXGILE_TOKEN` where the agent starts. The page's **Use an API token instead** shows the setup. |
| History shows | "via" and the agent's name, such as "via Claude Code". | "via" and the token's name. |
| Organisations | Every organisation you are in. | The token's organisation only. |
| Ending it | **Connected apps**, then Revoke. | **API tokens**, then Revoke. |

- The consent page asks "Allow" the agent "to use your Nexgile account?" with the name the agent gave. For an agent
  that registered itself it says "Nexgile has not checked who made it": allow it only when it is the agent you just
  started. **Allow read only** lets it read but not change anything.
- Keep an API token in an environment variable or your system's secret store, never in a file you commit. The setups
  on the page hold no secret, so their files can be committed.

## Rules for your agent

You can paste this paragraph into your agent's rules file (`CLAUDE.md`, `AGENTS.md`, `.cursor/rules/`):

```text
Our work items are in Nexgile Specs, through the nexgile-specs MCP server. Before changing code for an item, read it
with get_work_item, with its acceptance criteria and the spec documents it links. Set it to In progress with
update_work_item_status when you start. Link the pull request with link_pull_request as soon as it exists, and set the
item to In review when the pull request is ready. When something is unclear or a decision is needed, ask with
add_comment instead of guessing, and never put credentials in a comment. Propose changes to a spec with
suggest_spec_change, never by editing the spec files in the repository.
```

## The next one

Say "start the next one" and name the project: the agent takes the item that can start now and says why, such as "SHOP-3: SHOP-2 is done, and
it is the first of Saved baskets". It is the same item as behind the button **Build the next one** in the list of work items. When nothing can
start, the agent says what the others wait for. Two agents that ask at the same moment get two different items.

## The desktop app

The Nexgile desktop app connects to the same work items: open **Settings > Account**, sign in under **Nexgile Cloud**,
then open **Work items** in the sidebar and start an item (or its whole story) with **Start here** or **Start as a spec task**.

## Limits

An agent's sign-in may make 600 tool calls and 60 changes an hour, and one call may take 15 seconds. A comment holds
4,000 characters, a status note 2,000 and a suggested change 20,000.

## When something goes wrong

| What happens | What to do |
|---|---|
| The sign-in loops, or the agent says it found no authorization server | The address must be the web app's address followed by `/mcp`, with nothing after it. |
| 401 after about an hour | The agent did not refresh its sign-in. Sign in again (Claude Code: `claude mcp login nexgile-specs`). |
| It works on the office network but not behind a proxy | The agent must reach both `/mcp` and `/.well-known/*` on the same address. |
| "insufficient scope", or 403 on a change | The sign-in allowed reading only. Sign in again and allow changes; with an API token, create one with `specs:write` as well. |
| 401 with an API token | The token expired, was revoked, or is a service token (`ngs_…`): only personal tokens (`ngp_…`) work here. Make a new one under **API tokens**. |
| "this needs the role …" | Your role on the project does not allow the change. An owner or admin of the project can give you one of the roles that the answer names. |
| "The project was archived" | Nothing in it can be read or changed. An owner of the project, or an owner or admin of the organisation, can restore it from **Archived** on the Specs home for 30 days. |
| `repository_not_connected` | The pull request is in a repository that the project does not know. An owner or admin of the project connects it in the project's **Settings**, under **Repositories**; the pull request can be linked again after that. |
| 403 `legal_not_accepted` | Accept the current terms in the web app, then try again. |
| 503 `mcp_disabled` | Nexgile turned the endpoint off for now. Try again later. |
| 429 | A limit was reached. Wait a little and try again. |
| `needs_person` | Only a person can do this in the web app, such as marking an item Done without a merged pull request. |
| The agent lists no items | It lists the items assigned to you by default. Assign the item to yourself, or ask the agent for a project's items. |

If it keeps happening, use **Help > Report a problem** ([Get help](./cloud-help.md)) and say which agent and version you
use.
