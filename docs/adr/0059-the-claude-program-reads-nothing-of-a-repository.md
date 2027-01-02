# 0059. The Claude program reads and starts nothing of a repository by itself

- Status: Accepted
- Date: 2027-01-01
- Decision: D59
- Decided by: dev39, in the last check of the epic LST (#2305), as the plan #2293 leaves such a choice to the developer; the owner can change it
- Decision record: https://github.com/Nexgile-Technologies-Pvt-Ltd/Nexgile_OpenCode/issues/2305

## Context

Chats with a Claude model run in the Claude program (`@anthropic-ai/claude-agent-sdk`, 0.3.358). Without `settingSources` it reads the settings of the person, and those of the folder it works in. We start it with `permissionMode: 'bypassPermissions'`, because our own hook asks for each tool (`packages/shared/src/agent/claude-agent/chat-turn.ts`). In that mode the program takes the folder as trusted.

So with the first message of a chat it started what a repository names: the helper for a key in `.claude/settings.json`, the servers of `.mcp.json`, plugins. It also sent `CLAUDE.md` of a folder that nobody trusted. None of this is a tool call, so no hook of ours, no trust of a folder (#15), no approval of a server (MCP-03) and no rule of an organisation was asked. In a workspace of the cloud the program runs outside the sandbox of an agent's commands, next to the files of the runner, so what it starts is outside too.

It also put the text of each file into a message that the message names with an `@`, without a question to our hook.

## Options

| Option | What it costs | What it gives | Risk |
|---|---|---|---|
| A. Keep the settings of the folder, and switch off one dangerous key after the other | Little | All that the program knows works as in the program alone | Each release of the program can bring a new key that starts something. We would learn of it afterwards |
| B. Read the settings of the folder only once it is trusted | Little | The same, in trusted folders | A command of an agent can write into a trusted folder, and what it writes there would start outside of the sandbox |
| C. The program reads nothing of a folder. The app reads what counts, and gives it to the program | A reader for `CLAUDE.md` and the rules, one for sub-agents and one for what is forbidden | One place that decides, with our trust and our limits. A new key does nothing until we add it | Keys we do not take over are missed |

## Recommendation

C: it is the only one that an update of the program, or a command of an agent, cannot open again.

## Decision

C, with these parts:

- `settingSources` is `['user']` on a person's computer, and `[]` in the cloud, where the home folder is the program's own (`packages/shared/src/agent/claude-agent/own-files.ts`).
- The instructions of a trusted folder go the way of our steering files (`packages/shared/src/steering/claude-md.ts`), to sub-agents through a hook.
- What a repository forbids (`permissions.deny`, `permissions.ask`) is passed on from every folder. What it allows is not.
- A file that a message names with an `@` stays a name. The agent opens it with its tools, which are asked.

## Consequences

- A repository that set `env`, `model` or a server for the program has to bring these over (`docs/desktop/bring-your-setup.md`).
- After a pause in which the program ended, a chat gets the instructions once more, as with `AGENTS.md`.
- A new way to start the program goes through `getDefaultOptions` (`packages/shared/src/agent/options.ts`), or it has the hole again.
- `packages/shared/src/agent/__tests__/claude-own-files.test.ts` holds it with the real program. An update of the SDK has to keep it green.

## Issues this unblocks

LST (the last check of every door).

## Until accepted

Nothing waits: the choice is made, and the code does it.

## How to revisit

When the program gets a setting that reads instructions without starting anything and without following links out of the folder.
