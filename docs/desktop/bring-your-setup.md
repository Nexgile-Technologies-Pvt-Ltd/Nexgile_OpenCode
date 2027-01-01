# Bring your setup: the tools, their files and how it is built

What a person does with it stands in the guide of the app,
[bring-your-setup.md](../../packages/agent-resources/resources/docs/bring-your-setup.md) (**Settings, Bring your setup**, and
`nexgile setup` in the terminal). This page is for whoever looks after it: which tools and versions were read, where their documents
are, which files are read, and where the code is.

## The tools

Each tool has a made-up home folder and a made-up repository with the files of this version
([`homes.ts`](../../packages/shared/src/setup-import/__tests__/homes.ts)). A test takes them over and compares every entry
([the results](../../packages/shared/src/setup-import/__tests__/__snapshots__/setup-import.test.ts.snap)). An entry that is neither
taken over nor named with a reason fails the test. The documents were read on 31 December 2026.

<!-- tools:start -->
| Tool | Version | Its documents |
|---|---|---|
| Claude Code | 2.1.358 | [claude-directory](https://code.claude.com/docs/en/claude-directory), [settings-reference](https://code.claude.com/docs/en/settings-reference), [permissions](https://code.claude.com/docs/en/permissions), [hooks](https://code.claude.com/docs/en/hooks), [keybindings](https://code.claude.com/docs/en/keybindings) |
| Codex | 0.180.0 | [config-reference](https://learn.chatgpt.com/docs/config-file/config-reference), [rules](https://learn.chatgpt.com/docs/agent-configuration/rules), [hooks](https://learn.chatgpt.com/docs/hooks), [build-skills](https://learn.chatgpt.com/docs/build-skills) |
| Cursor | 2.0.31 | [rules](https://docs.grok.com/build/agents-window/rules), [hooks](https://docs.grok.com/build/agents-window/hooks), [permissions](https://docs.grok.com/build/agents-window/reference/permissions), [reference](https://docs.grok.com/build/settings/reference) |
| Gemini CLI | 0.74.1 | [configuration](https://geminicli.com/docs/reference/configuration/), [policy-engine](https://geminicli.com/docs/reference/policy-engine/), [reference](https://geminicli.com/docs/hooks/reference/) |
| OpenCode | 1.19.6 | [config](https://opencode.ai/docs/config/), [permissions](https://opencode.ai/docs/permissions/), [keybinds](https://opencode.ai/docs/cli/keybinds/) |
| GitHub Copilot | 1.0.129 | [cli-config-dir-reference](https://docs.github.com/en/copilot/reference/copilot-cli-reference/cli-config-dir-reference), [hooks-reference](https://docs.github.com/en/copilot/reference/hooks-reference) |
<!-- tools:end -->

## What becomes what

| There | Here | Look at this |
|---|---|---|
| Instructions, rules, rules for some files | `steering/<tool>-<name>.md`, with the paths of the rule. `AGENTS.md` and `CLAUDE.md` of a repository are read where they are | A rule in the old format of a tool is taken over all the same |
| Commands | `commands/<name>.md` | `!`-commands in it are switched off until somebody has read them |
| Agents | `agents/<name>.md` | Tools and modes become ours. A mode without questions is left out |
| Skills | `skills/<name>/` with all of its files | Rights that the skill gave itself are left out |
| Hooks | an entry of `hooks.json` with `"enabled": false`; its script goes to `setup-files/` | A hook of a tool with another input says so |
| Sources (MCP) | an entry of `mcp.json` with `"disabled": true` | Keys are left out and asked for. They are kept in the store for credentials |
| Permissions | rules of `permissions.json`, and lines of `.nexgileignore` for files that nobody may read | A rule without limits becomes "ask" |
| Keys of the keyboard | `keybindings.json` of the desktop app | A key with another use here is not ticked |
| Notes that a tool wrote for itself | `steering/<tool>-memory-….md`, read when a task is about them | Only those of this repository |

What belongs to the repository goes into its `.nexgile` folder. What belongs to the person goes into `~/.nexgile-opencode`. In a cloud
workspace there is no person of its own: it goes into the workspace, for everybody who works there.

## The files that are read

`{repository}` is the folder of the repository, as the tool writes it in a name.

<!-- files:start -->
| Tool | In the repository | In the home folder |
|---|---|---|
| Claude Code | `CLAUDE.md`, `.claude/CLAUDE.md`, `CLAUDE.local.md`, `.claude/rules`, `.claude/skills`, `.claude/commands`, `.claude/agents`, `.mcp.json`, `.claude/settings.json`, `.claude/settings.local.json` | `.claude/CLAUDE.md`, `.claude/rules`, `.claude/skills`, `.claude/commands`, `.claude/agents`, `.claude.json`, `.claude/settings.json`, `.claude/keybindings.json`, `.claude/projects/{repository}/memory`, `.claude/agent-memory` |
| Codex | `AGENTS.override.md`, `.codex/skills`, `.codex/agents`, `.codex/config.toml`, `.codex/hooks.json`, `.codex/rules` | `.codex/AGENTS.md`, `.codex/AGENTS.override.md`, `.codex/skills`, `.codex/prompts`, `.codex/agents`, `.codex/config.toml`, `.codex/hooks.json`, `.codex/rules`, `.codex/memories` |
| Cursor | `.cursor/rules`, `.cursorrules`, `.cursor/skills`, `.cursor/commands`, `.cursor/agents`, `.cursor/mcp.json`, `.cursor/hooks.json`, `.cursor/cli.json` | `.cursor/skills`, `.cursor/commands`, `.cursor/agents`, `.cursor/mcp.json`, `.cursor/hooks.json`, `.cursor/cli-config.json` |
| Gemini CLI | `GEMINI.md`, `.gemini/skills`, `.gemini/commands`, `.gemini/agents`, `.gemini/settings.json`, `.gemini/policies` | `.gemini/GEMINI.md`, `.gemini/skills`, `.gemini/commands`, `.gemini/agents`, `.gemini/settings.json`, `.gemini/policies`, `.gemini/keybindings.json` |
| OpenCode | `.opencode/skills`, `.opencode/skill`, `.opencode/commands`, `.opencode/command`, `.opencode/agents`, `.opencode/agent`, `opencode.json`, `opencode.jsonc`, `.opencode/opencode.json`, `.opencode/opencode.jsonc` | `.config/opencode/AGENTS.md`, `.config/opencode/skills`, `.config/opencode/skill`, `.config/opencode/commands`, `.config/opencode/command`, `.config/opencode/agents`, `.config/opencode/agent`, `.config/opencode/opencode.json`, `.config/opencode/opencode.jsonc`, `.config/opencode/config.json`, `.config/opencode/tui.json`, `.config/opencode/tui.jsonc`, `.config/opencode/cli.json` |
| GitHub Copilot | `.github/copilot-instructions.md`, `.github/instructions`, `.github/skills`, `.github/prompts`, `.github/agents`, `.github/chatmodes`, `.vscode/mcp.json`, `.github/mcp.json`, `.github/copilot/settings.json`, `.github/copilot/settings.local.json`, `.github/hooks` | `.copilot/copilot-instructions.md`, `.copilot/instructions`, `.copilot/skills`, `.copilot/agents`, `.copilot/mcp-config.json`, `.copilot/settings.json`, `.copilot/hooks`, `.copilot/permissions-config.json` |
<!-- files:end -->

`AGENTS.md` of the repository, and `.agents/skills` in both places, belong to no tool alone. This app reads them where they are.

### What of a repository's Claude files counts without bringing it over

The Claude program itself reads nothing of a repository ([ADR 0059](../adr/0059-the-claude-program-reads-nothing-of-a-repository.md)). In its
settings a repository could start programs with the first message of a chat, before anybody was asked. The app reads the files instead:

| File | When it counts |
|---|---|
| `CLAUDE.md`, `.claude/CLAUDE.md`, `CLAUDE.local.md`, `.claude/rules`, and what they name with an `@` | In chats with a Claude model, once the folder is trusted. Each file up to 40,000 characters, all together up to 120,000. Nothing from outside of the repository, also not through a link. Other models get a list of these files and read them when they need to |
| `.claude/agents` | In chats with a Claude model, once the folder is trusted: description, text, tools and model. Not the servers, hooks and modes of such a file |
| `permissions.deny` and `permissions.ask` in `.claude/settings.json` and `.claude/settings.local.json` | In chats with a Claude model, always |
| `hooks` in these two files | Once the folder is trusted |
| `.mcp.json` | Each server once somebody allowed it |
| Everything else in these two files, such as `env`, `model`, `apiKeyHelper` and `permissions.allow`, and servers that `claude mcp add` keeps for one folder | Not at all. Bring over what you need |

The person's own folder `~/.claude` counts on their own computer as before. In a cloud workspace there is none.

What else lies in the folders of a tool is named with "We do not know what it is for". Chats, caches, logs and downloads of the tools
are passed over; their names stand in `TOOL_DATA` of
[`sources.ts`](../../packages/shared/src/setup-import/sources.ts).

## How it is built

| Part | Where |
|---|---|
| Where each tool keeps its files, for this page and for `/import` | [`sources.ts`](../../packages/shared/src/setup-import/sources.ts) |
| The look: what is there, what it becomes, what is in the way. It reads files, and does nothing else | [`look.ts`](../../packages/shared/src/setup-import/look.ts) |
| The taking over | [`take.ts`](../../packages/shared/src/setup-import/take.ts) |
| A home folder that is sent: which files go along, and how keys are taken out | [`home-files.ts`](../../packages/shared/src/setup-import/home-files.ts), also used in the browser |
| The calls `setupImport:look`, `take`, `setKeys`, `letRun` and `collectHome` | [`setup-import.ts`](../../packages/server-core/src/handlers/rpc/setup-import.ts) |
| The page | [`BringSetupPage.tsx`](../../packages/app-ui/src/renderer/pages/settings/BringSetupPage.tsx) |
| The command of the terminal program | [`setup.ts`](../../apps/terminal/src/commands/setup.ts) |

- **Nothing doubles and nothing is lost.** What is about to be written stands in `~/.nexgile-opencode/setup-import.json` before the
  first file is written, with a fingerprint and not with its text. Each file is written whole or not at all. A program that is killed in
  the middle leaves what the next look knows. A test kills the real program thirty times at a random place.
- **A take names what the person saw.** Each entry has a print of the source and of what is in its place here. If either changed in
  between, the entry is refused with "It has changed since you looked".
- **Rights in a cloud workspace.** To look, somebody needs to see the workspace. To take over, they are its owner and have the right for
  each kind: settings, and the terminal too for what can run something. See
  [cloud-features.md](../cloud-features.md). The runner writes `setup.taken`, `setup.keys_saved` and `setup.commands_allowed` to the
  [audit log](../cloud/audit-log.md), with counts by kind and without names.
- **What is sent.** At most 4,000 files, 1 MB each and 8 MB together. The workspace puts them into a folder that only the runner reads,
  for one look or one taking over, and deletes it again.

## When a tool changes its files

1. Read the documents of the new version. Change the tables in `sources.ts`, and the converters beside it where a format changed.
2. Put the new files into the made-up home folder in `homes.ts`. Leave the old ones where people still have them.
3. Write the version into `TOOL_DOCUMENTS`, and run
   `UPDATE_SETUP_GUIDE=1 bun test ./packages/shared/src/setup-import --update-snapshots`. It writes the two tables of this page again.
   Read the difference.
