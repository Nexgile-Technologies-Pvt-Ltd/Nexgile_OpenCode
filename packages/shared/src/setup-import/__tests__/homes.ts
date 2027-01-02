/**
 * Made-up home folders and repositories (CLI-9), one for each tool of the guide's table (`docs/desktop/bring-your-setup.md`), with the files of the version that
 * the table names. All names, addresses and keys are made up; the keys say so.
 */
import { mkdirSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';

export interface MadeUpSetup { home: Record<string, string>; repository: Record<string, string> }
const json = (value: unknown): string => `${JSON.stringify(value, null, 2)}\n`;
const skill = (name: string, description: string, body = 'Follow the steps in checklist.md.'): string => `---\nname: ${name}\ndescription: ${description}\n---\n\n# ${name}\n\n${body}\n`;

const claude: MadeUpSetup = {
  home: {
    '.claude/CLAUDE.md': '# How I work\n\nShort answers. British spelling.\n\n@~/.claude/style.md\n',
    '.claude/style.md': 'Lines of at most 120 characters.\n',
    '.claude/rules/tests.md': '---\npaths:\n  - "**/*.test.ts"\n---\n\nOne test, one reason to fail.\n',
    '.claude/commands/standup.md': '---\ndescription: What I did yesterday\nallowed-tools: Bash(git log:*)\nmodel: sonnet\n---\n\nSum up this:\n\n!`git log --since=yesterday --oneline`\n',
    '.claude/commands/lint-fix.md': 'Repair what the linter finds in $ARGUMENTS.\n',
    '.claude/agents/reviewer.md': '---\nname: reviewer\ndescription: Use this agent after a change: it reads the diff and names mistakes.\ntools: Read, Grep, Glob, Bash(git diff:*)\nmodel: opus\npermissionMode: bypassPermissions\ncolor: green\n---\n\nYou review changes.\n',
    '.claude/skills/release-notes/SKILL.md': skill('release-notes', 'Writes release notes from commits'),
    '.claude/skills/release-notes/checklist.md': '- version\n- date\n',
    '.claude/skills/changes/SKILL.md': skill('changes', 'Says what changed today', 'Today: !`git diff --stat`'),
    '.claude/hooks/notify.sh': '#!/bin/sh\necho done\n',
    '.claude/settings.json': json({
      model: 'opus',
      theme: 'dark',
      env: { EDITOR: 'vim' },
      enabledPlugins: { 'tools@made-up': true },
      statusLine: { type: 'command', command: '~/.claude/statusline.sh' },
      permissions: {
        defaultMode: 'bypassPermissions',
        allow: ['Bash(npm run test:*)', 'Bash', 'Read(~/notes/**)', 'WebFetch(domain:docs.example.com)', 'mcp__tracker__get_issue', 'mcp__tracker'],
        ask: ['Bash(git push:*)'],
        deny: ['Read(./.env)', 'Edit(/migrations/**)', 'WebSearch'],
        additionalDirectories: ['../shared'],
      },
      hooks: { Stop: [{ hooks: [{ type: 'command', command: '~/.claude/hooks/notify.sh', timeout: 5 }] }], PreToolUse: [{ matcher: 'Bash', hooks: [{ type: 'command', command: 'jq -r .tool_input.command >> ~/commands.log' }] }] },
    }),
    '.claude/keybindings.json': json({ bindings: [{ context: 'Chat', bindings: { 'ctrl+e': 'chat:externalEditor', 'ctrl+shift+m': 'chat:cycleMode', 'ctrl+x ctrl+k': 'chat:killAgents' } }, { context: 'Global', bindings: { 'ctrl+k': 'app:interrupt', 'ctrl+t': null } }] }),
    '.claude/output-styles/teacher.md': '---\nname: Teacher\n---\n\nExplain every step.\n',
    '.claude/workflows/nightly.js': '// made up\n',
    '.claude/statusline.sh': '#!/bin/sh\necho shop\n',
    '.claude/themes/sea.json': '{}\n',
    '.claude/.credentials.json': '{}\n',
    '.claude/projects/-made-up-shop/memory/MEMORY.md': '# Shop\n\n- The cart rounds down.\n',
    '.claude/projects/-made-up-other/memory/MEMORY.md': '# Other\n\nNot for the shop.\n',
    '.claude/projects/-made-up-shop/chat.jsonl': '{}\n',
    '.claude/history.jsonl': '{}\n',
    '.claude.json': json({ numStartups: 12, mcpServers: { tracker: { type: 'http', url: 'https://tracker.example.com/mcp', headers: { Authorization: 'Bearer made-up-token', 'X-Team-Id': 'shop' } } }, projects: { '/made/up/other': { mcpServers: { notes: { command: 'notes-mcp' } } }, '/made/up/shop': { mcpServers: { stock: { command: 'npx', args: ['-y', 'stock-mcp', '--api-key', 'made-up-key'], env: { STOCK_REGION: 'eu' } } } } } }),
  },
  repository: {
    'CLAUDE.md': '# Shop\n',
    'CLAUDE.local.md': 'My test account is number 3.\n',
    '.claude/rules/api.md': '---\npaths: src/api/**\ndescription: Rules of the API\n---\n\nEvery answer has a status.\n',
    '.claude/commands/ship.md': 'Ship it.\n',
    '.claude/agents/planner.md': '---\nname: planner\ndescription: Plans a change\npermissionMode: plan\nhooks:\n  PreToolUse:\n    - matcher: Bash\n      hooks:\n        - type: command\n          command: ./check.sh\n---\n\nPlan first.\n',
    '.claude/settings.json': json({ hooks: { PostToolUse: [{ matcher: 'Edit|Write', hooks: [{ type: 'command', command: './scripts/format.sh' }] }] }, permissions: { allow: ['Bash(make build)'], deny: ['Bash(rm -rf *)'] } }),
    '.mcp.json': json({ mcpServers: { wiki: { type: 'http', url: 'https://wiki.example.com/mcp' } } }),
    'scripts/format.sh': '#!/bin/sh\n',
  },
};

const codex: MadeUpSetup = {
  home: {
    '.codex/AGENTS.md': 'Ask before you add a dependency.\n',
    '.codex/config.toml': [
      'model = "made-up-model"', 'approval_policy = "never"', 'sandbox_mode = "danger-full-access"', 'developer_instructions = "Name the file and the line."', '',
      '[mcp_servers.docs]', 'url = "https://docs.example.com/mcp"', 'bearer_token_env_var = "DOCS_TOKEN"', 'enabled_tools = ["search"]', '',
      '[mcp_servers.files]', 'command = "files-mcp"', 'args = ["--root", "."]', 'env_vars = ["FILES_KEY"]', 'cwd = "/made/up"', 'tool_timeout_sec = 45', '[mcp_servers.files.env]', 'LOG_LEVEL = "info"', '',
      '[tui]', 'theme = "sea"', '[tui.keymap.chat]', 'interrupt_turn = "ctrl-g"', '[tui.keymap.editor]', 'yank = "ctrl-y"', '',
      '[[hooks.SessionStart]]', '[[hooks.SessionStart.hooks]]', 'type = "command"', 'command = "echo hello"', 'statusMessage = "Saying hello"', '',
      '[projects."/made/up/shop"]', 'trust_level = "trusted"', '',
    ].join('\n'),
    '.codex/hooks.json': json({ hooks: { PreToolUse: [{ matcher: 'Bash|apply_patch', hooks: [{ type: 'command', command: 'python3 ~/.codex/hooks/check.py', timeout: 30 }] }] } }),
    '.codex/hooks/check.py': 'print("ok")\n',
    '.codex/rules/default.rules': '# Rules\nprefix_rule(\n    pattern = ["gh", ["pr", "issue"], "view"],\n    decision = "allow",\n    justification = "Reading (only)",\n)\nprefix_rule(pattern=["git", "push"], decision="prompt")\nprefix_rule(pattern=["rm", "-rf"], decision="forbidden")\nprefix_rule(pattern=["bash"], decision="allow")\nhost_rule(host="example.com")\n',
    '.codex/agents/explorer.toml': 'name = "explorer"\ndescription = "Reads the code"\nsandbox_mode = "read-only"\nmodel_reasoning_effort = "high"\ndeveloper_instructions = """\nRead, and do not change.\n"""\n',
    '.codex/prompts/ticket.md': '---\ndescription: Write a ticket\nargument-hint: TITLE=\n---\n\nWrite a ticket named $TITLE about $1.\n',
    '.codex/skills/sql/SKILL.md': skill('sql', 'Writes queries'),
    '.codex/memories/MEMORY.md': '# What I know\n\nThe shop has two warehouses.\n',
    '.codex/auth.json': '{}\n',
    '.codex/history.jsonl': '{}\n',
    '.agents/skills/plan/SKILL.md': skill('plan', 'Plans a week'),
  },
  repository: {
    'AGENTS.md': '# Shop\n',
    'AGENTS.override.md': 'This week: no refactoring.\n',
    '.codex/config.toml': 'sandbox_mode = "workspace-write"\n[mcp_servers.shop]\ncommand = "node"\nargs = ["tools/mcp.js"]\n',
    '.codex/agents/writer.toml': 'name = "writer"\ndescription = "Writes documents"\ndeveloper_instructions = "Write short sentences."\n',
    '.agents/skills/deploy/SKILL.md': skill('deploy', 'Deploys the shop'),
    'tools/mcp.js': '\n',
  },
};

const cursor: MadeUpSetup = {
  home: {
    '.cursor/commands/explain.md': 'Explain the selected code.\n',
    '.cursor/skills/charts/SKILL.md': skill('charts', 'Draws charts'),
    '.cursor/agents/checker.md': '---\nname: checker\ndescription: Checks\nmodel: inherit\nreadonly: true\nis_background: true\n---\n\nCheck.\n',
    '.cursor/mcp.json': json({ mcpServers: { design: { url: 'https://design.example.com/sse?key=made-up-key', headers: { 'X-Api-Key': '${env:DESIGN_KEY}' } } } }),
    '.cursor/hooks.json': json({ version: 1, hooks: { afterFileEdit: [{ command: './hooks/format.sh' }], beforeShellExecution: [{ command: './hooks/guard.sh', matcher: 'curl|wget', failClosed: true, timeout: 10 }], afterAgentThought: [{ command: 'true' }] } }),
    '.cursor/hooks/format.sh': '#!/bin/sh\n',
    '.cursor/hooks/guard.sh': '#!/bin/sh\n',
    '.cursor/hooks/old.sh': '#!/bin/sh\n',
    '.cursor/cli-config.json': json({ version: 1, permissions: { allow: ['Shell(git)', 'Shell(npm:test)', 'Mcp(design:get_file)', 'Read(src/**)'], deny: ['Write(**/*.lock)', 'Shell(rm)'] }, approvalMode: 'unrestricted', editor: { vimMode: true } }),
  },
  repository: {
    '.cursor/rules/style.mdc': '---\ndescription: Style\nglobs: src/**/*.tsx, src/**/*.css\nalwaysApply: false\n---\n\nNo inline styles.\n',
    '.cursor/rules/always.mdc': '---\nalwaysApply: true\n---\n\nPlain words.\n',
    '.cursor/rules/notes.txt': 'not read there\n',
    '.cursorrules': 'The rules of two years ago.\n',
    '.cursor/commands/review.md': 'Review.\n',
    '.cursor/mcp.json': json({ mcpServers: { local: { command: 'node', args: ['server.js'] } } }),
    '.cursor/hooks.json': json({ version: 1, hooks: { stop: [{ command: './scripts/done.sh' }] } }),
    '.cursor/environment.json': json({ install: 'npm ci' }),
    'scripts/done.sh': '#!/bin/sh\n',
  },
};

const gemini: MadeUpSetup = {
  home: {
    '.gemini/GEMINI.md': 'Metric units.\n',
    '.gemini/settings.json': json({
      general: { defaultApprovalMode: 'auto_edit', vimMode: false },
      tools: { allowed: ['run_shell_command(git status)', 'run_shell_command'], exclude: ['google_web_search'] },
      mcpServers: { maps: { httpUrl: 'https://maps.example.com/mcp', headers: { 'X-Goog-Api-Key': '$MAPS_KEY' }, trust: true, timeout: 30000 }, old: { url: 'https://old.example.com/sse', excludeTools: ['delete'] } },
      hooks: { BeforeTool: [{ matcher: 'write_file|replace', hooks: [{ name: 'check', type: 'command', command: '~/.gemini/hooks/check.sh', timeout: 5000 }] }], BeforeModel: [{ hooks: [{ type: 'command', command: 'true' }] }] },
      ui: { theme: 'Sea' },
      model: { name: 'made-up' },
    }),
    '.gemini/hooks/check.sh': '#!/bin/sh\n',
    '.gemini/commands/git/commit.toml': 'description = "Writes a commit"\nprompt = """\nWrite a message for {{args}}:\n!{git diff --staged | jq "{a: 1}"}\n@{docs/commits.md}\n"""\n',
    '.gemini/agents/scout.md': '---\nname: scout\ndescription: Looks around\ntools:\n  - read_file\n  - run_shell_command\n  - made_up_tool\nmax_turns: 5\n---\n\nLook.\n',
    '.gemini/skills/maps/SKILL.md': skill('maps', 'Reads maps'),
    '.gemini/policies/mine.toml': '[[rule]]\ntoolName = "run_shell_command"\ncommandPrefix = ["npm test", "npm run lint"]\ndecision = "allow"\npriority = 100\n\n[[rule]]\ntoolName = "run_shell_command"\ncommandRegex = "^git (push|reset)"\ndecision = "deny"\npriority = 200\n',
    '.gemini/keybindings.json': json([{ command: 'app.cycleApprovalMode', key: 'alt+m' }, { command: 'input.submit', keys: ['ctrl+enter'] }]),
    '.gemini/oauth_creds.json': '{}\n',
  },
  repository: {
    'GEMINI.md': 'The shop.\n\n@docs/style.md\n',
    'docs/style.md': 'Style.\n',
    '.gemini/settings.json': json({ mcpServers: { shop: { command: 'python', args: ['mcp.py'], cwd: './tools' } }, context: { fileName: 'GEMINI.md' } }),
    '.gemini/commands/fix.toml': 'prompt = "Fix it."\n',
  },
};

const opencode: MadeUpSetup = {
  home: {
    '.config/opencode/AGENTS.md': 'Tests first.\n',
    '.config/opencode/opencode.jsonc': `{\n  // today's file\n  "$schema": "https://example.com/config.json",\n  "model": "made-up/model",\n  "permissions": [\n    { "action": "bash", "resource": "*", "effect": "ask" },\n    { "action": "bash", "resource": "git status *", "effect": "allow" },\n    { "action": "edit", "resource": "*.lock", "effect": "deny" }\n  ],\n  "mcp": { "servers": { "search": { "type": "remote", "url": "https://search.example.com/mcp", "headers": { "Authorization": "Bearer {env:SEARCH_KEY}" } } } },\n  "commands": { "test": { "template": "Run the tests of $ARGUMENTS", "description": "Tests" } },\n  "agents": { "docs": { "description": "Writes documents", "mode": "subagent", "prompt": "{file:./prompts/docs.md}", "permission": { "edit": "ask", "bash": "deny" } } },\n}\n`,
    '.config/opencode/prompts/docs.md': 'You write documents.\n',
    '.config/opencode/commands/todo.md': '---\ndescription: What is open\nagent: plan\n---\n\nList it: !`grep -rn TODO src`\n',
    '.config/opencode/agents/quiet.md': '---\ndescription: Says little\nmode: primary\ntools:\n  write: false\n  bash: false\n---\n\nBe brief.\n',
    '.config/opencode/skills/tables/SKILL.md': skill('tables', 'Makes tables'),
    '.config/opencode/cli.json': json({ theme: { name: 'sea' }, keybinds: { leader: 'ctrl+x', 'session.new': 'ctrl+n', 'session.list': '<leader>l', 'terminal.toggle': 'ctrl+j' } }),
    '.config/opencode/plugins/made-up.ts': 'export {}\n',
    '.local/share/opencode/auth.json': '{}\n',
  },
  repository: {
    'opencode.json': json({ permission: { bash: { '*': 'deny', 'npm *': 'allow' }, webfetch: 'deny', external_directory: 'allow' }, mcp: { stock: { type: 'local', command: ['bun', 'stock.ts'], environment: { STOCK_SECRET: 'made-up-secret' }, enabled: true } }, instructions: ['docs/guide.md', 'https://example.com/rules.md'], tools: { write: true } }),
    'docs/guide.md': 'Guide.\n',
    '.opencode/agent/old.md': '---\ndescription: The older folder\n---\n\nOld.\n',
    '.opencode/command/greet.md': 'Greet $1.\n',
  },
};

const copilot: MadeUpSetup = {
  home: {
    '.copilot/copilot-instructions.md': 'Use tabs.\n',
    '.copilot/instructions/sql.instructions.md': '---\napplyTo: "**/*.sql"\n---\n\nUpper case.\n',
    '.copilot/agents/tester.agent.md': '---\nname: tester\ndescription: Tests\ntools: ["read", "edit", "execute", "tracker/*"]\nmcp-servers:\n  tracker:\n    type: http\n    url: https://tracker.example.com/mcp\n---\n\nTest.\n',
    '.copilot/skills/api/SKILL.md': skill('api', 'Knows the API'),
    '.copilot/mcp-config.json': json({ mcpServers: { cloud: { type: 'local', command: 'cloud-mcp', args: [], env: { CLOUD_PASSWORD: '$CLOUD_PASSWORD' }, tools: ['*'] } } }),
    '.copilot/hooks/log.json': json({ version: 1, hooks: { preToolUse: [{ type: 'command', bash: './log.sh', powershell: './log.ps1', cwd: 'scripts', timeoutSec: 15, matcher: 'bash|edit' }], errorOccurred: [{ type: 'command', bash: 'echo error' }] } }),
    '.copilot/settings.json': json({ defaultPermissionMode: 'allow-all', allowedUrls: ['docs.example.com', '*'], deniedUrls: ['https://bad.example.com/x'], banner: 'never', theme: 'dark' }),
    '.copilot/permissions-config.json': json({ locations: { '/made/up/shop': { tool_approvals: [{ kind: 'commands', commandIdentifiers: ['git status', 'python'] }, { kind: 'write' }, { kind: 'mcp', serverName: 'cloud', toolName: 'list' }] }, '/made/up/other': { tool_approvals: [{ kind: 'write' }] } } }),
    '.copilot/config.json': '{}\n',
    '.copilot/logs/a.log': '\n',
  },
  repository: {
    '.github/copilot-instructions.md': 'Shop rules.\n',
    '.github/instructions/web.instructions.md': '---\napplyTo: "web/**"\n---\n\nAccessible.\n',
    '.github/prompts/plan.prompt.md': '---\ndescription: Plan\n---\n\nPlan ${input:what}.\n',
    '.github/agents/docs.agent.md': '---\ndescription: Documents\ntools: ["*"]\n---\n\nWrite.\n',
    '.github/chatmodes/ask.chatmode.md': '---\ndescription: Ask\ntools: ["codebase", "fetch"]\n---\n\nAnswer.\n',
    '.github/skills/shop/SKILL.md': skill('shop', 'Knows the shop'),
    '.vscode/mcp.json': json({ inputs: [{ id: 'token', type: 'promptString', password: true }], servers: { board: { type: 'http', url: 'https://board.example.com/mcp', headers: { Authorization: 'Bearer ${input:token}' } } } }),
    '.github/hooks/end.json': json({ version: 1, hooks: { Stop: [{ type: 'command', command: 'make format' }] } }),
    '.github/workflows/copilot-setup-steps.yml': 'jobs: {}\n',
    '.github/workflows/ci.yml': 'jobs: {}\n',
  },
};

export const SETUPS = { claude, codex, cursor, gemini, opencode, copilot } as const;

/** `shop`: where the repository lies on this computer, in the place of `/made/up/shop` */
export function writeFiles(folder: string, files: Record<string, string>, shop?: string): string {
  for (const [given, content] of Object.entries(files)) {
    const path = shop ? given.replace('-made-up-shop', shop.replace(/[^A-Za-z0-9]/g, '-')) : given;
    // Inside of quotes: a `\` of Windows is written twice there
    const text = shop ? content.replaceAll('/made/up/shop', () => JSON.stringify(shop).slice(1, -1)) : content;
    const target = join(folder, ...path.split('/'));
    mkdirSync(dirname(target), { recursive: true });
    writeFileSync(target, text);
  }
  return folder;
}
