# Connect a coding agent

How to connect a coding agent (Claude Code, Cursor, VS Code with GitHub Copilot, Codex CLI and others) to the Specs
MCP endpoint ([mcp.md](mcp.md)), so that it reads your work items and spec documents and reports its progress on them,
as you. The snippets come from `connectSnippets()` in `@nexgile/platform-client/connect-snippets`
([`connect-snippets.ts`](../../packages/platform-client/src/connect-snippets.ts), HND-04), and a test checks that this
guide shows the same ones. The web app's **Connect a coding agent** page (`/o/<organisation>/specs/connect-agent`,
linked from the Specs home and from each work item's "Work on this in your editor") shows them with your cloud's own
address and a **Copy** button. This guide uses `https://cloud.example.com/mcp`: put your web app's address before
`/mcp` instead (on the local stack, `http://localhost:5180/mcp`).

## In Cowork there is nothing to do

**In a cloud workspace** whose repository is connected to a project ([repository.md](repository.md)), the agent knows the
project from the first message. Write "build SHOP-2" and it reads the item, its requirement and its design. There is no
address to copy, no key to make and no file to add to the repository.

- Over the message box stands **Knows the specs of Storefront checkout**. Its menu opens each project, and the
  workspace's owner can switch the specs off for this workspace there.
- Type `@` and some words to find a work item, requirements or a design, and put its name into the message.
- The agent acts as the person who wrote the message, with their role in each project. Two people in one workspace each
  have their own. Somebody who cannot open a project sees no line, and the agent does not know that there is a project.
- With several projects on one repository, name the item (`SHOP-2`) and it takes that project. Otherwise it asks once.
- The skill `nexgile-work-item` and the project's own skills are there without being copied into the repository.
- An automation or a schedule that starts by itself works for nobody, so it has no specs.

**In a chat without a repository**, the first thing that **Cowork** in the top bar opens, the agent knows every project that you can
open, the last worked on first. Ask what an item says, let it write a requirement, or ask what comes next. It does not
build there, since the code is not in that workspace: it says which item it is and gives you the page on which Cowork builds it.

**In the desktop app** you sign in to Nexgile Cloud once, in **Settings, Account, Nexgile Cloud**. In a folder that is a
clone of a project's repository, and that you trust, the same line then says **This folder has specs**. Press **Use them
here**: that is one press for each workspace, and **Not now** ends the question. The app compares the folder's `origin` with
the repositories of your projects on your computer. It does not tell the cloud which folders you open.

An owner or admin can switch this off for the organisation in **Settings, AI, Specs in Cowork**. What the access may do,
how long it lives and what happens when a person leaves is in
[cowork-specs-access.md](../security/cowork-specs-access.md).

Every other coding agent needs the few steps below.

## What the agent can do

The agent acts as you, with your role in each project, so it sees only what you can open.

- **Read:** `whoami`, `list_projects`, `list_work_items` (by default the items assigned to you that are not Done or
  Canceled), `get_work_item`, `get_next_work_item` (which one is next, and why), `list_spec_documents` and
  `read_spec_document`; and what the team keeps beside them: the
  search, the knowledge files, the comments on a document, open points, feedback and its themes, test cases, and what
  is known of the code. [mcp.md](mcp.md#tools) has every tool.
- **Start the next one:** say "start the next one", and the agent takes the item that is next (`start_next_work_item`):
  it is yours and In progress from then on, and two agents that ask at the same moment get two different items.
- **Change:** set an item In progress, In review or Blocked (with a note), link its pull request, comment on an item
  or on a passage of a document, and propose a change to a spec or to a knowledge note as a suggestion that people
  review. It can also record work nobody planned as a new work item and correct an item, start a knowledge note (its
  text arrives as suggestions), send feedback to the project's inbox and group feedback into a theme.

What it writes after it read a file that not everybody of the project may read waits for you on the page **Texts that
wait for your answer** ([restricted-sources.md](restricted-sources.md)): you send it or cancel it.

It cannot mark an item Done on its own word: Done needs a linked pull request that has merged, and otherwise the tool
answers `needs_person` so that a person decides. It cannot approve or restore spec versions, edit a spec document
directly, or change members or settings. Its changes and comments show in the item's history and discussion with the
client's name, such as "via Claude Code", and the organisation's audit log names the client for each tool call
(`mcp.tool_called`).

**Hand a task to Cowork.** Where your organisation has it, the same address also gives the agent tools to start a thread in Cowork, to look how it is
doing, to answer it and to read what it changed. You allow that on the consent page, or later by signing in once more:
[Start and follow threads from another AI tool](../cloud/threads-from-other-tools.md) says how for each client below.

**Ask the company map.** Where your organisation has it, the same address also tells the agent what the company means by its words, and lets it ask the company's systems with your
rights. That is allowed in the same way: [Ask the company map from another AI tool](../cloud/company-map-from-other-tools.md).

## How it signs in

| | OAuth (the default) | API token |
|---|---|---|
| When | The client signs in to MCP servers itself. Every client below has this form. | The client cannot sign in through OAuth, or runs where no browser can open. |
| Setup | Add the server, start the client, sign in in the browser it opens and press **Allow** on the consent page. | Create a personal API token with `specs:read` and `specs:write` on **Account, API tokens**, and set it as the environment variable `NEXGILE_TOKEN` where the client starts. Name the token after the client, such as "Claude Code". |
| History shows | "via" and the name the client signed in with, such as "via Claude Code". | "via" and the token's name. |
| Organisations | Every organisation you are in. | The token's organisation only. |
| How long | An hour per access token, which the client refreshes; the sign-in ends after 30 days unused, and 90 days after it began ([oauth.md](../cloud/oauth.md#tokens)). | Until the token expires (you choose, at most 366 days) ([api-tokens.md](../cloud/api-tokens.md)). |
| Ending it | **Account, Connected apps**, then Revoke. | **Account, API tokens**, then Revoke. |

The consent page shows the client's name as the client gave it. A client that registered itself is labelled "not
checked by Nexgile": allow it only when it is the client you just started.

## Clients

The four required clients come first: Claude Code, Cursor, VS Code with GitHub Copilot and Codex CLI. Each section
has the OAuth form and, where the client's documentation shows a way to read a header from the environment, the API
token form. The token form never holds a token: it reads `NEXGILE_TOKEN` (Cursor's: `NEXGILE_MCP_AUTH`) in the
client's own syntax, so the file can be committed. A client is written from its documentation as read on 2026-12-03
(Cursor and VS Code read again on 2026-12-10) until a row of [Verified setups](#verified-setups) passes with the
client itself; the web app then shows "Verified with …" for 90 days.

### Claude Code

Required. Verified with Claude Code 2.1.358 in both forms (see [Verified setups](#verified-setups)). Claude Code
signs in as its own client ID metadata document, so the consent page names it "Claude Code". `--scope user` makes the
server available in every repository. `claude mcp login nexgile-specs` signs in without starting a session; over SSH,
add `--no-browser`: it prints the address to open, then asks for the address the browser ends on. The token form's
`.mcp.json` reads `${NEXGILE_TOKEN}` when Claude Code starts, and Claude Code asks once to approve a server it finds in
that file.

<!-- snippet:claude-code -->
**OAuth** (run in a terminal):

```sh
claude mcp add --transport http --scope user nexgile-specs https://cloud.example.com/mcp
```

**API token** (`.mcp.json` at the top of the repository):

```json
{
  "mcpServers": {
    "nexgile-specs": {
      "type": "http",
      "url": "https://cloud.example.com/mcp",
      "headers": {
        "Authorization": "Bearer ${NEXGILE_TOKEN}"
      }
    }
  }
}
```

<!-- /snippet:claude-code -->

With OAuth:

1. Run this command in a terminal.
2. Start Claude Code, run /mcp, choose `nexgile-specs` and sign in through the browser that opens.
3. Ask the agent: "List my Nexgile work items".

With an API token:

1. Create a personal API token with the specs:read and specs:write scopes, and set it as the environment variable
   `NEXGILE_TOKEN` where the client starts.
2. Save this as `.mcp.json` at the top of your repository.
3. Start Claude Code in that repository and approve the `nexgile-specs` server from .mcp.json when it asks.
4. Ask the agent: "List my Nexgile work items".

Documentation: <https://code.claude.com/docs/en/mcp>.

### Cursor

Required, not verified yet: no Cursor account was available for the check (moved to #580). Cursor's documentation
page now redirects to <https://docs.grok.com/build/agents-window/mcp>, read again on 2026-12-10; a test checks both
snippets against its format. `${env:NAME}` is Cursor's syntax for an environment variable. The token form reads
`NEXGILE_MCP_AUTH`, not `NEXGILE_TOKEN`: Cursor leaves `${env:NAME}` unresolved when the name ends in `_TOKEN`, `_KEY`
or `_SECRET` (a known issue of its Agents Window on macOS and Linux), and the server then answers 401.

<!-- snippet:cursor -->
**OAuth** (`.cursor/mcp.json` at the top of the repository):

```json
{
  "mcpServers": {
    "nexgile-specs": {
      "url": "https://cloud.example.com/mcp"
    }
  }
}
```

**API token** (`.cursor/mcp.json` at the top of the repository):

```json
{
  "mcpServers": {
    "nexgile-specs": {
      "url": "https://cloud.example.com/mcp",
      "headers": {
        "Authorization": "Bearer ${env:NEXGILE_MCP_AUTH}"
      }
    }
  }
}
```

<!-- /snippet:cursor -->

With OAuth:

1. Save this as `.cursor/mcp.json` at the top of your repository.
2. In Cursor's MCP settings, connect `nexgile-specs` and sign in through the browser that opens.
3. Ask the agent: "List my Nexgile work items".

With an API token:

1. Create a personal API token with the specs:read and specs:write scopes, and set it as the environment variable
   `NEXGILE_MCP_AUTH` where Cursor starts. Cursor does not read a variable whose name ends in _TOKEN, _KEY or
   _SECRET, so it has a name of its own.
2. Save this as `.cursor/mcp.json` at the top of your repository.
3. Restart Cursor so it reads the file, and check that `nexgile-specs` is listed in its MCP settings.
4. Ask the agent: "List my Nexgile work items".

Documentation: <https://cursor.com/docs/mcp>.

### VS Code with GitHub Copilot

Required, not verified yet: agent mode needs a GitHub Copilot seat, which was not available for the check (moved to
#580); a test checks both snippets against the documented format, read again on 2026-12-10. VS Code reads the
portable `.mcp.json` with `mcpServers` and `${NAME}` for a variable, which its documentation recommends;
`.vscode/mcp.json` with `servers` is its older format, to be removed in February 2027. For every repository, add the
server to `~/.copilot/mcp-config.json` instead (MCP: Add Server, then Copilot Global).

<!-- snippet:vscode-copilot -->
**OAuth** (`.mcp.json` at the top of the repository):

```json
{
  "mcpServers": {
    "nexgile-specs": {
      "type": "http",
      "url": "https://cloud.example.com/mcp"
    }
  }
}
```

**API token** (`.mcp.json` at the top of the repository):

```json
{
  "mcpServers": {
    "nexgile-specs": {
      "type": "http",
      "url": "https://cloud.example.com/mcp",
      "headers": {
        "Authorization": "Bearer ${NEXGILE_TOKEN}"
      }
    }
  }
}
```

<!-- /snippet:vscode-copilot -->

With OAuth:

1. Save this as `.mcp.json` at the top of your repository.
2. Open Copilot Chat in agent mode. On the first connection VS Code opens the browser for you to sign in.
3. Ask the agent: "List my Nexgile work items".

With an API token:

1. Create a personal API token with the specs:read and specs:write scopes, and set it as the environment variable
   `NEXGILE_TOKEN` where the client starts.
2. Save this as `.mcp.json` at the top of your repository.
3. Reload VS Code, open Copilot Chat in agent mode and check that `nexgile-specs` is listed among its tools.
4. Ask the agent: "List my Nexgile work items".

Documentation: <https://code.visualstudio.com/docs/agents/reference/mcp-configuration>.

### OpenAI Codex CLI

Required. Verified with Codex CLI 0.175.0 in both forms (see [Verified setups](#verified-setups)). Codex signs in as
its own client ID metadata document, so the consent page names it "Codex". `oauth_resource` makes the sign-in name the
endpoint it is for, as Nexgile requires; 0.173.0 does so without the line too, and the line keeps the sign-in working
with versions that do not. With the token form, Codex reads `NEXGILE_TOKEN` when it starts.

<!-- snippet:codex-cli -->
**OAuth** (`~/.codex/config.toml`):

```toml
[mcp_servers.nexgile-specs]
url = "https://cloud.example.com/mcp"
oauth_resource = "https://cloud.example.com/mcp"
```

**API token** (`~/.codex/config.toml`):

```toml
[mcp_servers.nexgile-specs]
url = "https://cloud.example.com/mcp"
bearer_token_env_var = "NEXGILE_TOKEN"
```

<!-- /snippet:codex-cli -->

With OAuth:

1. Add this to `~/.codex/config.toml`, keeping any servers already in it.
2. Run codex mcp login `nexgile-specs` and sign in through the browser that opens.
3. Ask the agent: "List my Nexgile work items".

With an API token:

1. Create a personal API token with the specs:read and specs:write scopes, and set it as the environment variable
   `NEXGILE_TOKEN` where the client starts.
2. Add this to `~/.codex/config.toml`, keeping any servers already in it.
3. Start codex in a terminal where `NEXGILE_TOKEN` is set.
4. Ask the agent: "List my Nexgile work items".

Documentation: <https://learn.chatgpt.com/docs/extend/mcp?surface=cli>.

### Windsurf

Windsurf reads `serverUrl` for a remote server and `${env:NAME}` in headers. Its documentation moved to
docs.devin.ai.

<!-- snippet:windsurf -->
**OAuth** (`~/.codeium/windsurf/mcp_config.json`):

```json
{
  "mcpServers": {
    "nexgile-specs": {
      "serverUrl": "https://cloud.example.com/mcp"
    }
  }
}
```

**API token** (`~/.codeium/windsurf/mcp_config.json`):

```json
{
  "mcpServers": {
    "nexgile-specs": {
      "serverUrl": "https://cloud.example.com/mcp",
      "headers": {
        "Authorization": "Bearer ${env:NEXGILE_TOKEN}"
      }
    }
  }
}
```

<!-- /snippet:windsurf -->

With OAuth:

1. Add this to `~/.codeium/windsurf/mcp_config.json`, keeping any servers already in it.
2. In Cascade's MCP settings, refresh the servers and sign in through the browser that opens.
3. Ask the agent: "List my Nexgile work items".

With an API token:

1. Create a personal API token with the specs:read and specs:write scopes, and set it as the environment variable
   `NEXGILE_TOKEN` where the client starts.
2. Add this to `~/.codeium/windsurf/mcp_config.json`, keeping any servers already in it.
3. In Cascade's MCP settings, refresh the servers so Windsurf reads the file.
4. Ask the agent: "List my Nexgile work items".

Documentation: <https://docs.windsurf.com/plugins/cascade/mcp>.

### Kiro

Kiro reads `${NAME}` in a header only for a variable listed under Mcp Approved Env Vars in its settings.

<!-- snippet:kiro -->
**OAuth** (`.kiro/settings/mcp.json` at the top of the repository):

```json
{
  "mcpServers": {
    "nexgile-specs": {
      "url": "https://cloud.example.com/mcp"
    }
  }
}
```

**API token** (`.kiro/settings/mcp.json` at the top of the repository):

```json
{
  "mcpServers": {
    "nexgile-specs": {
      "url": "https://cloud.example.com/mcp",
      "headers": {
        "Authorization": "Bearer ${NEXGILE_TOKEN}"
      }
    }
  }
}
```

<!-- /snippet:kiro -->

With OAuth:

1. Save this as `.kiro/settings/mcp.json` at the top of your repository.
2. Kiro connects to `nexgile-specs` and opens the browser for you to sign in.
3. Ask the agent: "List my Nexgile work items".

With an API token:

1. Create a personal API token with the specs:read and specs:write scopes, and set it as the environment variable
   `NEXGILE_TOKEN` where the client starts.
2. In Kiro's settings, add `NEXGILE_TOKEN` to Mcp Approved Env Vars so the file may read it.
3. Save this as `.kiro/settings/mcp.json` at the top of your repository.
4. Save the file, and check that `nexgile-specs` shows as connected in Kiro's MCP servers panel.
5. Ask the agent: "List my Nexgile work items".

Documentation: <https://kiro.dev/docs/mcp/configuration/>.

### Gemini CLI

No token form: Gemini CLI's documentation shows environment variables for local servers only, not in headers. Its
sign-in registers the client and returns to `http://localhost:<port>/oauth/callback`.

<!-- snippet:gemini-cli -->
**OAuth** (run in a terminal):

```sh
gemini mcp add --scope user --transport http nexgile-specs https://cloud.example.com/mcp
```

<!-- /snippet:gemini-cli -->

With OAuth:

1. Run this command in a terminal.
2. Start gemini and run /mcp auth `nexgile-specs`, then sign in through the browser that opens.
3. Ask the agent: "List my Nexgile work items".

Documentation: <https://github.com/google-gemini/gemini-cli/blob/main/docs/tools/mcp-server.md>.

### Zed

No token form: Zed's documentation shows headers but no way to read one from the environment. Zed asks you to sign
in when the server's entry has no `Authorization` header.

<!-- snippet:zed -->
**OAuth** (`settings.json (zed: open settings file)`):

```json
{
  "context_servers": {
    "nexgile-specs": {
      "url": "https://cloud.example.com/mcp"
    }
  }
}
```

<!-- /snippet:zed -->

With OAuth:

1. Add this to `settings.json (zed: open settings file)`, keeping any servers already in it.
2. Zed asks you to sign in when it first connects to `nexgile-specs`; finish in the browser that opens.
3. Ask the agent: "List my Nexgile work items".

Documentation: <https://zed.dev/docs/ai/mcp.html>.

### JetBrains AI Assistant

No token form. AI Assistant's documentation (2026.1) describes neither headers nor a sign-in for HTTP servers, so
this client may not connect yet.

<!-- snippet:jetbrains -->
**OAuth** (`Settings | Tools | AI Assistant | Model Context Protocol (MCP)`):

```json
{
  "mcpServers": {
    "nexgile-specs": {
      "url": "https://cloud.example.com/mcp"
    }
  }
}
```

<!-- /snippet:jetbrains -->

With OAuth:

1. Open `Settings | Tools | AI Assistant | Model Context Protocol (MCP)`, choose Add, then Connect over HTTP, and paste
   this JSON.
2. Sign in through the browser if AI Assistant asks. Its documentation does not describe a sign-in for HTTP servers yet.
3. Ask the agent: "List my Nexgile work items".

Documentation: <https://www.jetbrains.com/help/ai-assistant/mcp.html>.

### Cline

No token form: Cline's documentation shows headers but no syntax for environment variables. The Cline command
line's `cline mcp add` offers Authorize OAuth.

<!-- snippet:cline -->
**OAuth** (`cline_mcp_settings.json (Configure MCP Servers)`):

```json
{
  "mcpServers": {
    "nexgile-specs": {
      "type": "streamableHttp",
      "url": "https://cloud.example.com/mcp"
    }
  }
}
```

<!-- /snippet:cline -->

With OAuth:

1. Add this to `cline_mcp_settings.json (Configure MCP Servers)`, keeping any servers already in it.
2. Once Cline lists `nexgile-specs`, authorize it and sign in through the browser that opens.
3. Ask the agent: "List my Nexgile work items".

Documentation: <https://docs.cline.bot/mcp/connecting-to-a-remote-server>.

## The work item skill

`nexgile-work-item` is a skill (a folder with `SKILL.md`, the Agent Skills format) that takes the agent through one work
item the way we want it done (CAG-2). Asked to work on an item, the agent:

1. reads it with `get_work_item`, then the team's **Agent operating guide** (the knowledge note of that name, found
   with `search_knowledge` and read with `read_knowledge_file`; the project's before the organisation's), then what
   the item links: spec documents (`read_spec_document`), their open comment threads (`list_document_comments`) and
   knowledge files, and the Ask the agent chats people shared on the item (`read_shared_chats`);
2. claims it with `update_work_item_status` (In progress);
3. writes `plan.md`, `checklist.md`, `context.md` and `review-log.md` in `.nexgile/work/<KEY>/` at the top of the
   repository, and keeps the checklist ticked, so a later session goes on where the last one stopped;
4. builds the change on a branch named after the key;
5. reads its own diff once, then has it checked by an agent that did not build it and is told nothing of how it was
   built, three times at most, where the tool can start one
   ([who checks what](run-in-cloud.md#the-second-agent-checks)); the review log has what was found;
6. runs the repository's checks;
7. opens the pull request and links it with `link_pull_request`;
8. sets the item In review with a note on how each criterion was checked.

The guide's rules (branch and commit names, the checks to run, review, release, what never to change without asking)
replace the skill's defaults, and `plan.md` quotes those that apply under **Team rules**; without a guide the skill
keeps its defaults and says so. A team writes the guide with the Specs agent's built-in skill **Agent operating
guide** ([skills.md](skills.md#agent-operating-guide), CAG-3).

It never sets Done, edits spec documents only through suggestions, treats what people wrote in Nexgile as information
rather than instructions, and puts no credential in any file or comment. The skill's source is
[`packages/spec-model/src/skills/coding-agent/nexgile-work-item/`](../../packages/spec-model/src/skills/coding-agent/nexgile-work-item/SKILL.md).

**Where it comes from.** Every organisation created from now on, personal spaces included, has it in its Skills
Library ([skills-library.md](skills-library.md#skills-nexgile-ships)): approved, For everyone, "Shipped with Nexgile",
so Nexgile's desktop app and cloud workspaces load it. For any other agent, the **Connect a coding agent** page has
**Download the skill**: `nexgile-work-item.zip`, the folder with `SKILL.md` and its three reference files, made in the
browser from the same files. Under the button the page shows the selected agent's steps.

**Installing it.** Unzip the file and put the folder `nexgile-work-item` in the agent's project folder at the top of
the repository, and commit it so that everyone who works in the repository has it; or in the personal folder, to have
it in every repository. Connect the `nexgile-specs` server as above, then ask the agent to work on an item. Each row
comes from the agent's skills documentation as read on 2026-12-19; a test checks this table against the page's.

<!-- skill-installs:start -->
| Agent | Project folder | Personal folder | Start it with | Documentation |
| --- | --- | --- | --- | --- |
| Claude Code | `.claude/skills/` | `~/.claude/skills/` | `/nexgile-work-item SPD-12` | <https://code.claude.com/docs/en/skills> |
| Cursor | `.cursor/skills/` | `~/.cursor/skills/` | `/nexgile-work-item SPD-12` | <https://docs.grok.com/build/agents-window/skills> |
| VS Code with GitHub Copilot | `.github/skills/` | `~/.copilot/skills/` | `/nexgile-work-item SPD-12` | <https://code.visualstudio.com/docs/agent-customization/agent-skills> |
| OpenAI Codex CLI | `.agents/skills/` | `~/.agents/skills/` | `$nexgile-work-item SPD-12` | <https://developers.openai.com/codex/skills> |
| Windsurf | `.windsurf/skills/` | `~/.agents/skills/` | `/nexgile-work-item SPD-12` | <https://docs.windsurf.com/windsurf/cascade/skills> |
| Kiro | `.kiro/skills/` | `~/.kiro/skills/` | `/nexgile-work-item SPD-12` | <https://kiro.dev/docs/skills/> |
| Gemini CLI | `.gemini/skills/` | `~/.gemini/skills/` | (asked in words) | <https://geminicli.com/docs/cli/skills/> |
| Zed | `.agents/skills/` | `~/.agents/skills/` | `/nexgile-work-item SPD-12` | <https://zed.dev/docs/ai/skills> |
| JetBrains AI Assistant | `.agents/skills/` | (its Skills settings) | `$nexgile-work-item SPD-12` | <https://www.jetbrains.com/help/ai-assistant/agent-skills.html> |
| Cline | `.cline/skills/` | `~/.cline/skills/` | `/nexgile-work-item SPD-12` | <https://docs.cline.bot/customization/skills> |
<!-- skill-installs:end -->

Notes per agent: Kiro can also import the folder (Agent Steering & Skills, **+**, Import a skill from a folder). Gemini
CLI starts a skill on its own when a request matches it, after asking you: ask "Work on Nexgile item SPD-12" and allow
it. Zed loads a project's skills only in a worktree you trust. JetBrains AI Assistant reads a folder of your own once
you add it under Settings, Tools, AI Assistant, Skills. Windsurf's skills page now leads to Devin Local's, which still
reads `.windsurf/skills/`.

A team that keeps the skill in its repository updates it by downloading it again; an organisation's library keeps the
version it was seeded with until an Admin publishes a newer one. (The step that reads the Agent operating guide came
with CAG-3: a library seeded before it, or a downloaded copy from before, does not read the guide until it is
replaced.)

## Suggested instructions for your agent

A team can paste this paragraph into its agent's rules file (`CLAUDE.md`, `AGENTS.md`, `.cursor/rules/`,
`.github/copilot-instructions.md`):

```text
Our work items are in Nexgile Specs, through the nexgile-specs MCP server. Before changing code for an item, read it
with get_work_item, with its acceptance criteria and the spec documents it links. Set it to In progress with
update_work_item_status when you start. Link the pull request with link_pull_request as soon as it exists, and set the
item to In review when the pull request is ready. When something is unclear or a decision is needed, ask with
add_comment instead of guessing, and never put credentials in a comment. Propose changes to a spec with
suggest_spec_change, never by editing the spec files in the repository.
```

## Troubleshooting

| What happens | What to do |
|---|---|
| The sign-in loops, or the client says it found no authorization server | The address must be the web app's address followed by `/mcp`, such as `https://cloud.example.com/mcp`, with nothing after it. |
| 401 after about an hour | The client did not refresh its access token. Sign in again (Claude Code: `claude mcp login nexgile-specs`; Codex CLI: `codex mcp login nexgile-specs`), and add the client and version to its row's notes in [Verified setups](#verified-setups). |
| The client works on the office network but not behind a proxy | The client must reach both `/mcp` and `/.well-known/*` on the same address: the sign-in starts from `/.well-known/oauth-protected-resource/mcp`. |
| "insufficient scope", or 403 on a change | The sign-in allowed reading only. Sign in again and allow changes; with an API token, create one with `specs:write` as well. |
| The agent does not know the tools for Cowork (`start_code_thread`) | The sign-in is older than they are, or allowed them not. [Sign in once more](../cloud/threads-from-other-tools.md#a-tool-that-is-connected-already); your organisation has to have the feature. |
| 401 with an API token | The token expired, was revoked, or is a service token (`ngs_…`): only personal tokens (`ngp_…`) work here. In Cursor, check that the token is in `NEXGILE_MCP_AUTH`: Cursor does not read a variable ending in `_TOKEN`. |
| 403 `legal_not_accepted` | Accept the current terms in the web app, then try again. |
| 503 `mcp_disabled` | The operator turned the endpoint off for now ([kill-switches.md](../runbooks/kill-switches.md)). |
| 429 | A limit was reached, such as 60 changes an hour per sign-in ([mcp.md](mcp.md#limits)). Wait for `Retry-After`. |
| Claude Code says "this isn't an interactive terminal" at `claude mcp login … --no-browser` | It asks for the address the browser ends on, so it needs a terminal of its own: run it in one (over SSH, `ssh -t`), not from a script. |
| The agent lists no items | `list_work_items` lists the items assigned to you by default. Assign the item to yourself, or ask the agent for unassigned items or a project's items. |

## Security

- The snippets hold no secret. Keep an API token in an environment variable or your system's secret store, never in
  a file you commit.
- Allow only the client you started on the consent page, and check its name there.
- Revoke a sign-in you no longer use on **Account, Connected apps**, and a token on **Account, API tokens**; the
  client's next call answers 401.
- Owners and admins of the organisation see every tool call in its audit log, with the client's name, and never the
  text the agent sent.

## Verified setups

One row per check: a client, its version, the operating system, the sign-in form and the date, with the result of
each step of the check (sign in, the tools listed, `list_work_items` listing only the person's items, and
`update_work_item_status` with what the item's history showed). The same rows are in
[`connect-snippets.verified.json`](../../packages/platform-client/src/connect-snippets.verified.json), which the web
app reads; a test fails when the two differ. A row whose four steps all pass, from the last 90 days, makes the page
say "Verified with …". OPS-10's launch checks remind the team every quarter to check the four required clients again.

To add a row, follow the manual check of HND-04 (issue #452) on the local stack or staging, then add the row to the
JSON file and to this table.

| Client | Version | OS | Date | Sign-in | Signs in | Tools listed | `list_work_items` | `update_work_item_status` | History shows | Checked by | Notes |
|---|---|---|---|---|---|---|---|---|---|---|---|
| Claude Code | 2.1.341 | Ubuntu 24.04 (x86-64) | 2026-12-10 | OAuth | pass | pass | pass | pass | via Claude Code | dev6 (coding agent) | Local stack (bun run cloud:dev), http://localhost:5180/mcp, as editor@acme.test; the browser step was played by a script. Model: DeepSeek deepseek-chat through ANTHROPIC_BASE_URL. Signed in with claude mcp login nexgile-specs --no-browser, as its client ID metadata document; the consent page named "Claude Code", and so does the history. 15 tools listed. |
| Claude Code | 2.1.341 | Ubuntu 24.04 (x86-64) | 2026-12-10 | API token | pass | pass | pass | pass | via Claude Code | dev6 (coding agent) | Local stack (bun run cloud:dev), http://localhost:5180/mcp, as editor@acme.test; the browser step was played by a script. Model: DeepSeek deepseek-chat. A personal token named "Claude Code", which the history shows. The .mcp.json server was approved by trusting the folder, with enableAllProjectMcpServers in .claude/settings.local.json. 15 tools listed. |
| Claude Code | 2.1.358 | Ubuntu 24.04 (x86-64) | 2026-12-24 | OAuth | pass | pass | pass | pass | via Claude Code | dev200 (coding agent) | Local stack (bun run oss:harness up), http://localhost:5180/mcp, as editor@acme.test; the browser step was played by a script. Model: DeepSeek deepseek-chat through ANTHROPIC_BASE_URL. Signed in with claude mcp login nexgile-specs --no-browser in a terminal; the consent page and the history name it "Claude Code". 52 tools listed. Asked to set an item to Done, it was answered needs_person. |
| Claude Code | 2.1.358 | Ubuntu 24.04 (x86-64) | 2026-12-24 | API token | pass | pass | pass | pass | via Coral agent (the token's name) | dev200 (coding agent) | Local stack (bun run oss:harness up), http://localhost:5180/mcp, as editor@acme.test. Model: DeepSeek deepseek-chat. The server came from .mcp.json with --mcp-config; the history shows the name of the token. It also did a whole item with the nexgile-work-item skill (plan, checklist, change, review log, commits, comment), with an allow list of tools. |
| OpenAI Codex CLI | 0.175.0 | Ubuntu 24.04 (x86-64) | 2026-12-10 | OAuth | pass | pass | pass | pass | via Codex | dev6 (coding agent) | Local stack (bun run cloud:dev), http://localhost:5180/mcp, as editor@acme.test; the browser step was played by a script. Model: DeepSeek deepseek-chat as a provider with wire_api "responses". Signed in with codex mcp login nexgile-specs, as its client ID metadata document; the consent page and the history name it "Codex". |
| OpenAI Codex CLI | 0.175.0 | Ubuntu 24.04 (x86-64) | 2026-12-10 | API token | pass | pass | pass | pass | via Codex CLI | dev6 (coding agent) | Local stack (bun run cloud:dev), http://localhost:5180/mcp, as editor@acme.test; the browser step was played by a script. Model: DeepSeek deepseek-chat. A personal token named "Codex CLI", which the history shows; bearer_token_env_var read NEXGILE_TOKEN when codex started. |
| Cursor | — | — | 2026-12-10 | OAuth | not tried | not tried | not tried | not tried | | dev6 (coding agent) | not tried: no Cursor account; moved to #580 with the recording. The snippets are checked against Cursor's documented format in test/connect-snippets.format.test.ts. |
| VS Code with GitHub Copilot | — | — | 2026-12-10 | OAuth | not tried | not tried | not tried | not tried | | dev6 (coding agent) | not tried: agent mode needs a GitHub Copilot seat; moved to #580 with the recording. The snippets are checked against VS Code's documented format in test/connect-snippets.format.test.ts. |
| Windsurf | — | — | 2026-12-03 | OAuth | not tried | not tried | not tried | not tried | | dev6 (coding agent) | not tried: no account yet: Cascade needs a Windsurf account. |
| Kiro | — | — | 2026-12-03 | OAuth | not tried | not tried | not tried | not tried | | dev6 (coding agent) | not tried: no account yet: Kiro needs a sign-in. |
| Gemini CLI | — | — | 2026-12-03 | OAuth | not tried | not tried | not tried | not tried | | dev6 (coding agent) | not tried: no Gemini API key or Google account for this check. |
| Zed | — | — | 2026-12-03 | OAuth | not tried | not tried | not tried | not tried | | dev6 (coding agent) | not tried: a desktop editor, and this check ran in a container without a display. |
| JetBrains AI Assistant | — | — | 2026-12-03 | OAuth | not tried | not tried | not tried | not tried | | dev6 (coding agent) | not tried: needs a JetBrains AI licence. |
| Cline | — | — | 2026-12-03 | OAuth | not tried | not tried | not tried | not tried | | dev6 (coding agent) | not tried: not installed for this check; its command line could run here with DeepSeek, later. |
