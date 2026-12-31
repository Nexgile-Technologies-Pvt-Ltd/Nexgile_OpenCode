/**
 * Where each tool keeps its files: one table for `/import` (`slash-commands/import-plan.ts`) and for **Bring your setup** (CLI-9, `look.ts`), which reads more
 * kinds. Read in the documents of the tools on 31 December 2026; the guide `docs/desktop/bring-your-setup.md` has their addresses and the versions.
 * All paths have forward slashes: of the project, or of the home folder. Browser-safe: a page picks out the files of a folder with it.
 */
import type { ImportTool } from '../slash-commands/editor-commands.ts';
import type { SetupNoteKey } from './types.ts';

export type RuleDialect = 'none' | 'claude' | 'cursor' | 'kiro' | 'windsurf' | 'copilot' | 'nexgile';

export interface RuleSource {
  tool: ImportTool;
  path: string;
  kind: 'file' | 'directory';
  dialect: RuleDialect;
  recursive?: boolean;
  /** Only files ending so (default: any file in a directory) */
  extension?: string;
  /** Read only when this path does not exist */
  unlessExists?: string;
  /** `rules-<mode>` folders and `.roorules-<mode>` files next to it (not importable) */
  perMode?: boolean;
  /** The tool itself calls this format old */
  isOld?: boolean;
  /** Read by this app where it is */
  isHere?: boolean;
  /** Only its writer has it there: the tool keeps it out of the repository */
  isPrivate?: boolean;
}

/** `isConverted`: another format than ours, which only Bring your setup reads (`/import` copies files as they are). */
export interface FolderSource { tool: ImportTool; path: string; recursive?: boolean; suffix?: string; extensions?: readonly string[]; isConverted?: boolean; isOld?: boolean; isHere?: boolean }
export interface McpSource { tool: ImportTool; path: string; format?: 'opencode' | 'codex'; isHere?: boolean }

export interface SourceTable {
  rules: readonly RuleSource[];
  skills: readonly FolderSource[];
  commands: readonly FolderSource[];
  agents: readonly FolderSource[];
  mcp: readonly McpSource[];
}

export const PROJECT_SOURCES: SourceTable = {
  rules: [
    { tool: 'claude', path: 'CLAUDE.md', kind: 'file', dialect: 'none', isHere: true },
    { tool: 'claude', path: '.claude/CLAUDE.md', kind: 'file', dialect: 'none' },
    { tool: 'claude', path: 'CLAUDE.local.md', kind: 'file', dialect: 'none', isPrivate: true },
    { tool: 'claude', path: '.claude/rules', kind: 'directory', dialect: 'claude', recursive: true, extension: '.md' },
    { tool: 'cursor', path: '.cursor/rules', kind: 'directory', dialect: 'cursor', recursive: true, extension: '.mdc' },
    { tool: 'cursor', path: '.cursorrules', kind: 'file', dialect: 'none', isOld: true },
    { tool: 'kiro', path: '.kiro/steering', kind: 'directory', dialect: 'kiro', recursive: true, extension: '.md' },
    { tool: 'windsurf', path: '.devin/global_rules.md', kind: 'file', dialect: 'none' },
    { tool: 'windsurf', path: '.windsurf/global_rules.md', kind: 'file', dialect: 'none', unlessExists: '.devin/global_rules.md' },
    { tool: 'windsurf', path: '.devin/rules', kind: 'directory', dialect: 'windsurf', extension: '.md' },
    { tool: 'windsurf', path: '.windsurf/rules', kind: 'directory', dialect: 'windsurf', extension: '.md' },
    { tool: 'windsurf', path: '.windsurfrules', kind: 'file', dialect: 'none', isOld: true },
    { tool: 'copilot', path: '.github/copilot-instructions.md', kind: 'file', dialect: 'none' },
    { tool: 'copilot', path: '.github/instructions', kind: 'directory', dialect: 'copilot', recursive: true, extension: '.instructions.md' },
    { tool: 'roo', path: '.roo/rules', kind: 'directory', dialect: 'nexgile', recursive: true, perMode: true },
    { tool: 'roo', path: '.roorules', kind: 'file', dialect: 'nexgile', unlessExists: '.roo/rules', perMode: true, isOld: true },
    { tool: 'cline', path: '.clinerules', kind: 'file', dialect: 'claude', isOld: true },
    { tool: 'cline', path: '.clinerules', kind: 'directory', dialect: 'claude', extension: '.md' },
    { tool: 'kilo', path: '.kilocode/rules', kind: 'directory', dialect: 'nexgile', recursive: true, perMode: true },
    { tool: 'gemini', path: 'GEMINI.md', kind: 'file', dialect: 'none' },
    { tool: 'codex', path: 'AGENTS.override.md', kind: 'file', dialect: 'none' },
  ],
  skills: [
    { tool: 'claude', path: '.claude/skills' },
    { tool: 'cursor', path: '.cursor/skills' },
    { tool: 'kiro', path: '.kiro/skills' },
    { tool: 'windsurf', path: '.devin/skills' },
    { tool: 'windsurf', path: '.windsurf/skills' },
    { tool: 'copilot', path: '.github/skills' },
    { tool: 'roo', path: '.roo/skills' },
    { tool: 'cline', path: '.cline/skills' },
    { tool: 'cline', path: '.clinerules/skills' },
    { tool: 'kilo', path: '.kilo/skills' },
    { tool: 'kilo', path: '.kilocode/skills' },
    { tool: 'codex', path: '.codex/skills' },
    { tool: 'gemini', path: '.gemini/skills' },
    { tool: 'opencode', path: '.opencode/skills' },
    { tool: 'opencode', path: '.opencode/skill' },
    { tool: 'junie', path: '.junie/skills' },
  ],
  commands: [
    { tool: 'claude', path: '.claude/commands', recursive: true, suffix: '.md', isHere: true },
    { tool: 'cursor', path: '.cursor/commands', suffix: '.md', isHere: true },
    { tool: 'copilot', path: '.github/prompts', suffix: '.prompt.md', isHere: true },
    { tool: 'roo', path: '.roo/commands', suffix: '.md' },
    { tool: 'cline', path: '.clinerules/workflows', suffix: '.md' },
    { tool: 'kilo', path: '.kilocode/workflows', suffix: '.md' },
    { tool: 'kilo', path: '.kilo/commands', suffix: '.md' },
    // OpenCode reads Windsurf's workflows as commands too
    { tool: 'windsurf', path: '.windsurf/workflows', suffix: '.md' },
    { tool: 'opencode', path: '.opencode/commands', recursive: true, suffix: '.md' },
    { tool: 'opencode', path: '.opencode/command', recursive: true, suffix: '.md' },
    { tool: 'gemini', path: '.gemini/commands', recursive: true, suffix: '.toml', isConverted: true },
  ],
  agents: [
    { tool: 'claude', path: '.claude/agents', extensions: ['.md'] },
    { tool: 'kiro', path: '.kiro/agents', recursive: true, extensions: ['.md', '.json'] },
    { tool: 'copilot', path: '.github/agents', suffix: '.agent.md' },
    { tool: 'copilot', path: '.github/chatmodes', suffix: '.chatmode.md', isOld: true },
    { tool: 'kilo', path: '.kilo/agents', extensions: ['.md'] },
    { tool: 'kilo', path: '.kilo/agent', extensions: ['.md'] },
    { tool: 'cursor', path: '.cursor/agents', extensions: ['.md'] },
    { tool: 'codex', path: '.codex/agents', extensions: ['.toml'], isConverted: true },
    { tool: 'gemini', path: '.gemini/agents', extensions: ['.md'] },
    { tool: 'opencode', path: '.opencode/agents', recursive: true, extensions: ['.md'] },
    { tool: 'opencode', path: '.opencode/agent', recursive: true, extensions: ['.md'] },
  ],
  mcp: [
    { tool: 'claude', path: '.mcp.json', isHere: true },
    { tool: 'cursor', path: '.cursor/mcp.json', isHere: true },
    { tool: 'kiro', path: '.kiro/settings/mcp.json', isHere: true },
    { tool: 'copilot', path: '.vscode/mcp.json' },
    { tool: 'roo', path: '.roo/mcp.json' },
    { tool: 'kilo', path: '.kilocode/mcp.json' },
    { tool: 'kilo', path: '.kilo/kilo.json', format: 'opencode' },
    { tool: 'kilo', path: '.kilo/kilo.jsonc', format: 'opencode' },
    { tool: 'copilot', path: '.github/mcp.json' },
    { tool: 'codex', path: '.codex/config.toml', format: 'codex' },
    { tool: 'gemini', path: '.gemini/settings.json' },
    { tool: 'opencode', path: 'opencode.json', format: 'opencode' },
    { tool: 'opencode', path: 'opencode.jsonc', format: 'opencode' },
    { tool: 'opencode', path: '.opencode/opencode.json', format: 'opencode' },
    { tool: 'opencode', path: '.opencode/opencode.jsonc', format: 'opencode' },
  ],
};

/** `--user`: the user's own files, relative to the home folder */
export const USER_SOURCES: SourceTable = {
  rules: [
    { tool: 'claude', path: '.claude/CLAUDE.md', kind: 'file', dialect: 'none' },
    { tool: 'claude', path: '.claude/rules', kind: 'directory', dialect: 'claude', recursive: true, extension: '.md' },
    { tool: 'kiro', path: '.kiro/steering', kind: 'directory', dialect: 'kiro', recursive: true, extension: '.md' },
    { tool: 'windsurf', path: '.codeium/windsurf/memories/global_rules.md', kind: 'file', dialect: 'none' },
    { tool: 'gemini', path: '.gemini/GEMINI.md', kind: 'file', dialect: 'none' },
    { tool: 'copilot', path: '.copilot/copilot-instructions.md', kind: 'file', dialect: 'none' },
    { tool: 'copilot', path: '.copilot/instructions', kind: 'directory', dialect: 'copilot', recursive: true, extension: '.instructions.md' },
    { tool: 'codex', path: '.codex/AGENTS.md', kind: 'file', dialect: 'none', unlessExists: '.codex/AGENTS.override.md' },
    { tool: 'codex', path: '.codex/AGENTS.override.md', kind: 'file', dialect: 'none' },
    { tool: 'opencode', path: '.config/opencode/AGENTS.md', kind: 'file', dialect: 'none' },
  ],
  skills: [
    { tool: 'claude', path: '.claude/skills' },
    { tool: 'kiro', path: '.kiro/skills' },
    { tool: 'copilot', path: '.copilot/skills' },
    { tool: 'codex', path: '.codex/skills' },
    { tool: 'gemini', path: '.gemini/skills' },
    { tool: 'opencode', path: '.config/opencode/skills' },
    { tool: 'opencode', path: '.config/opencode/skill' },
    { tool: 'junie', path: '.junie/skills' },
    { tool: 'cursor', path: '.cursor/skills' },
  ],
  commands: [
    { tool: 'claude', path: '.claude/commands', recursive: true, suffix: '.md' },
    { tool: 'cursor', path: '.cursor/commands', suffix: '.md' },
    { tool: 'codex', path: '.codex/prompts', suffix: '.md', isOld: true },
    { tool: 'gemini', path: '.gemini/commands', recursive: true, suffix: '.toml', isConverted: true },
    { tool: 'opencode', path: '.config/opencode/commands', recursive: true, suffix: '.md' },
    { tool: 'opencode', path: '.config/opencode/command', recursive: true, suffix: '.md' },
  ],
  agents: [
    { tool: 'claude', path: '.claude/agents', extensions: ['.md'] },
    { tool: 'cursor', path: '.cursor/agents', extensions: ['.md'] },
    { tool: 'copilot', path: '.copilot/agents', suffix: '.agent.md' },
    { tool: 'codex', path: '.codex/agents', extensions: ['.toml'], isConverted: true },
    { tool: 'gemini', path: '.gemini/agents', extensions: ['.md'] },
    { tool: 'opencode', path: '.config/opencode/agents', recursive: true, extensions: ['.md'] },
    { tool: 'opencode', path: '.config/opencode/agent', recursive: true, extensions: ['.md'] },
  ],
  mcp: [
    { tool: 'claude', path: '.claude.json' },
    { tool: 'cursor', path: '.cursor/mcp.json' },
    { tool: 'kiro', path: '.kiro/settings/mcp.json' },
    { tool: 'windsurf', path: '.codeium/windsurf/mcp_config.json' },
    { tool: 'copilot', path: '.copilot/mcp-config.json' },
    { tool: 'codex', path: '.codex/config.toml', format: 'codex' },
    { tool: 'gemini', path: '.gemini/settings.json' },
    { tool: 'opencode', path: '.config/opencode/opencode.json', format: 'opencode' },
    { tool: 'opencode', path: '.config/opencode/opencode.jsonc', format: 'opencode' },
  ],
};

// ---------------------------------------------------------------------------
// What only Bring your setup reads
// ---------------------------------------------------------------------------

/** Files that this app reads in place in a repository, beside those marked `isHere` above */
export const READ_IN_PLACE = { rules: ['AGENTS.md'], skills: ['.agents/skills'] } as const;
/** The same in the home folder. A home folder that was sent is not this app's home: there they are taken over. */
export const READ_IN_PLACE_AT_HOME = { skills: ['.agents/skills'] } as const;

/** The folder of this app in a home folder (`config/paths.ts` has it for programs; this file is read in the browser too) */
export const OUR_FOLDER = '.nexgile-opencode';

/** How a settings file is read: `convert.ts` has a reader for each */
export type SettingsFormat = 'claude' | 'claudeState' | 'claudeKeys' | 'codex' | 'codexHooks' | 'codexRules' | 'cursorHooks' | 'cursorCli' | 'gemini' | 'geminiPolicies' | 'geminiKeys'
  | 'opencode' | 'opencodeKeys' | 'copilot' | 'copilotHooks' | 'copilotApprovals';
export interface SettingsSource {
  tool: ImportTool;
  path: string;
  format: SettingsFormat;
  /** A folder whose files end so */
  suffix?: string;
}

export const PROJECT_SETTINGS: readonly SettingsSource[] = [
  { tool: 'claude', path: '.claude/settings.json', format: 'claude' },
  { tool: 'claude', path: '.claude/settings.local.json', format: 'claude' },
  { tool: 'cursor', path: '.cursor/hooks.json', format: 'cursorHooks' },
  { tool: 'cursor', path: '.cursor/cli.json', format: 'cursorCli' },
  { tool: 'copilot', path: '.github/copilot/settings.json', format: 'copilot' },
  { tool: 'copilot', path: '.github/copilot/settings.local.json', format: 'copilot' },
  { tool: 'copilot', path: '.github/hooks', format: 'copilotHooks', suffix: '.json' },
  { tool: 'codex', path: '.codex/config.toml', format: 'codex' },
  { tool: 'codex', path: '.codex/hooks.json', format: 'codexHooks' },
  { tool: 'codex', path: '.codex/rules', format: 'codexRules', suffix: '.rules' },
  { tool: 'gemini', path: '.gemini/settings.json', format: 'gemini' },
  { tool: 'gemini', path: '.gemini/policies', format: 'geminiPolicies', suffix: '.toml' },
  { tool: 'opencode', path: 'opencode.json', format: 'opencode' },
  { tool: 'opencode', path: 'opencode.jsonc', format: 'opencode' },
  { tool: 'opencode', path: '.opencode/opencode.json', format: 'opencode' },
  { tool: 'opencode', path: '.opencode/opencode.jsonc', format: 'opencode' },
];

export const USER_SETTINGS: readonly SettingsSource[] = [
  { tool: 'claude', path: '.claude/settings.json', format: 'claude' },
  { tool: 'claude', path: '.claude.json', format: 'claudeState' },
  { tool: 'claude', path: '.claude/keybindings.json', format: 'claudeKeys' },
  { tool: 'cursor', path: '.cursor/hooks.json', format: 'cursorHooks' },
  { tool: 'cursor', path: '.cursor/cli-config.json', format: 'cursorCli' },
  { tool: 'copilot', path: '.copilot/settings.json', format: 'copilot' },
  { tool: 'copilot', path: '.copilot/hooks', format: 'copilotHooks', suffix: '.json' },
  { tool: 'copilot', path: '.copilot/permissions-config.json', format: 'copilotApprovals' },
  { tool: 'codex', path: '.codex/config.toml', format: 'codex' },
  { tool: 'codex', path: '.codex/hooks.json', format: 'codexHooks' },
  { tool: 'codex', path: '.codex/rules', format: 'codexRules', suffix: '.rules' },
  { tool: 'gemini', path: '.gemini/settings.json', format: 'gemini' },
  { tool: 'gemini', path: '.gemini/policies', format: 'geminiPolicies', suffix: '.toml' },
  { tool: 'gemini', path: '.gemini/keybindings.json', format: 'geminiKeys' },
  { tool: 'opencode', path: '.config/opencode/opencode.json', format: 'opencode' },
  { tool: 'opencode', path: '.config/opencode/opencode.jsonc', format: 'opencode' },
  { tool: 'opencode', path: '.config/opencode/config.json', format: 'opencode' },
  { tool: 'opencode', path: '.config/opencode/tui.json', format: 'opencodeKeys' },
  { tool: 'opencode', path: '.config/opencode/tui.jsonc', format: 'opencodeKeys' },
  { tool: 'opencode', path: '.config/opencode/cli.json', format: 'opencodeKeys' },
];

/** Notes that a tool wrote for itself, one Markdown file each. `{repository}`: the folder of the repository, as that tool writes it in a name. */
export const MEMORY_SOURCES: ReadonlyArray<{ tool: ImportTool; path: string }> = [
  { tool: 'claude', path: '.claude/projects/{repository}/memory' },
  { tool: 'claude', path: '.claude/agent-memory' },
  { tool: 'codex', path: '.codex/memories' },
];
/** The folder above `{repository}`: the memory of other repositories is named, not taken over */
export const MEMORY_OF_FOLDERS = { tool: 'claude', path: '.claude/projects', memory: 'memory' } as const;

/**
 * Setup that this app has nothing for, or has another place for: named with the reason. A name with `*` stands for any text.
 */
export const OTHER_PLACES: ReadonlyArray<{ tool: ImportTool; path: string; note: SetupNoteKey }> = [
  { tool: 'claude', path: '.claude/output-styles', note: 'nothingLike' },
  { tool: 'claude', path: '.claude/workflows', note: 'nothingLike' },
  { tool: 'claude', path: '.claude/themes', note: 'nothingLike' },
  { tool: 'claude', path: '.claude/loop.md', note: 'nothingLike' },
  { tool: 'claude', path: '.claude/plugins', note: 'pluginsPage' },
  { tool: 'claude', path: '.claude/.credentials.json', note: 'signIn' },
  { tool: 'cursor', path: '.cursor/environment.json', note: 'environment' },
  { tool: 'cursor', path: '.cursor/worktrees.json', note: 'nothingLike' },
  { tool: 'cursor', path: '.cursor/BUGBOT.md', note: 'nothingLike' },
  { tool: 'copilot', path: '.github/extensions', note: 'pluginsPage' },
  { tool: 'copilot', path: '.github/workflows/copilot-setup-steps.yml', note: 'environment' },
  { tool: 'copilot', path: '.copilot/config.json', note: 'signIn' },
  { tool: 'copilot', path: '.copilot/lsp-config.json', note: 'nothingLike' },
  { tool: 'copilot', path: '.copilot/providers.json', note: 'signIn' },
  { tool: 'copilot', path: '.copilot/mcp-oauth-config', note: 'signIn' },
  { tool: 'copilot', path: '.copilot/mcp-secrets', note: 'signIn' },
  { tool: 'copilot', path: '.github/allowed_models.txt', note: 'chooseModel' },
  { tool: 'copilot', path: '.copilot/extensions', note: 'pluginsPage' },
  { tool: 'copilot', path: '.copilot/installed-plugins', note: 'pluginsPage' },
  { tool: 'codex', path: '.codex/auth.json', note: 'signIn' },
  { tool: 'codex', path: '.codex/environments', note: 'environment' },
  { tool: 'codex', path: '.codex/themes', note: 'nothingLike' },
  { tool: 'codex', path: '.codex/plugins', note: 'pluginsPage' },
  { tool: 'codex', path: '.codex/automations', note: 'nothingLike' },
  { tool: 'gemini', path: '.gemini/extensions', note: 'pluginsPage' },
  { tool: 'gemini', path: '.gemini/themes', note: 'nothingLike' },
  { tool: 'gemini', path: '.gemini/oauth_creds.json', note: 'signIn' },
  { tool: 'gemini', path: '.gemini/.env', note: 'signIn' },
  { tool: 'gemini', path: '.gemini/system.md', note: 'nothingLike' },
  { tool: 'opencode', path: '.opencode/plugins', note: 'pluginsPage' },
  { tool: 'opencode', path: '.opencode/plugin', note: 'pluginsPage' },
  { tool: 'opencode', path: '.opencode/tools', note: 'nothingLike' },
  { tool: 'opencode', path: '.opencode/tool', note: 'nothingLike' },
  { tool: 'opencode', path: '.opencode/themes', note: 'nothingLike' },
  { tool: 'opencode', path: '.opencode/modes', note: 'nothingLike' },
  { tool: 'opencode', path: '.config/opencode/plugins', note: 'pluginsPage' },
  { tool: 'opencode', path: '.config/opencode/plugin', note: 'pluginsPage' },
  { tool: 'opencode', path: '.config/opencode/tools', note: 'nothingLike' },
  { tool: 'opencode', path: '.config/opencode/tool', note: 'nothingLike' },
  { tool: 'opencode', path: '.config/opencode/themes', note: 'nothingLike' },
  { tool: 'opencode', path: '.config/opencode/modes', note: 'nothingLike' },
  { tool: 'opencode', path: '.local/share/opencode/auth.json', note: 'signIn' },
];

/** The folders that belong to one tool alone. Whatever lies in them and is not in a table above is named, so nothing is passed over in silence. */
export const TOOL_FOLDERS: ReadonlyArray<{ tool: ImportTool; path: string }> = [
  { tool: 'claude', path: '.claude' },
  { tool: 'cursor', path: '.cursor' },
  { tool: 'kiro', path: '.kiro' },
  { tool: 'windsurf', path: '.windsurf' },
  { tool: 'windsurf', path: '.devin' },
  { tool: 'copilot', path: '.github/copilot' },
  { tool: 'copilot', path: '.copilot' },
  { tool: 'roo', path: '.roo' },
  { tool: 'cline', path: '.cline' },
  { tool: 'kilo', path: '.kilo' },
  { tool: 'kilo', path: '.kilocode' },
  { tool: 'codex', path: '.codex' },
  { tool: 'gemini', path: '.gemini' },
  { tool: 'opencode', path: '.opencode' },
  { tool: 'opencode', path: '.config/opencode' },
  { tool: 'junie', path: '.junie' },
];

/**
 * What a tool writes for itself in those folders, and no person set up: chats, caches, logs, what it downloaded. Not listed. Names in lower case; `*` stands
 * for any text.
 */
export const TOOL_DATA: readonly string[] = [
  '.ds_store', 'thumbs.db', 'desktop.ini', '.git', '.gitignore', '.gitkeep', 'node_modules', 'package.json', 'package-lock.json', 'bun.lock', 'bun.lockb', 'readme.md', 'license', '*.lock', '*.log', '*.bak', '*.tmp', '*.sqlite*',
  '*.db', '*.db-shm', '*.db-wal', 'cache', '*cache*', 'logs', 'log', 'tmp', 'temp', '.tmp', '.temp', 'backups', 'archives', 'archived_sessions', 'sessions', 'session-env', 'session-state', 'session-store', 'session_index.jsonl', 'history*',
  'state*', 'projects', 'todos', 'tasks', 'plans', 'teams', 'jobs', 'ide', 'debug', 'downloads', 'chrome', 'statsig', 'telemetry', 'usage-data', 'metrics', 'stats*', 'shell-snapshots', 'shell_snapshots', 'paste-cache', 'image-cache', 'file-history',
  'local', 'bin', 'pkg', 'packages', 'vendor_imports', 'internal_storage.json', 'installation_id', 'version*', 'last-*', '.last-*', '.update*', '.credentials.lock', '.codex-global-state.json*', 'policy-limits.json', 'remote-settings.json',
  'mcp-needs-auth-cache.json', 'google_accounts.json', 'user_id', 'antigravity*', 'trustedfolders.json', 'folder-trust.json', 'extension-integrity.json', 'extension_integrity.json', 'chats', 'ai-tracking', 'extensions.json', 'argv.json', 'snapshots', 'worktrees',
  'prompt_history.json', 'blocklist.json', 'skills-cursor', '*.jsonl', 'ab.sessions', 'models_cache.json', 'process_manager', 'computer-use', 'ambient-suggestions', 'mcp-oauth-tokens*', 'command-history-state.json', 'logs_*',
];

/** Where each tool's files are written down, and the version that was read. The guide shows this table. */
export const TOOL_DOCUMENTS: Readonly<Record<'claude' | 'codex' | 'cursor' | 'gemini' | 'opencode' | 'copilot', { version: string; pages: readonly string[] }>> = {
  claude: { version: '2.1.358', pages: ['https://code.claude.com/docs/en/claude-directory', 'https://code.claude.com/docs/en/settings-reference', 'https://code.claude.com/docs/en/permissions', 'https://code.claude.com/docs/en/hooks', 'https://code.claude.com/docs/en/keybindings'] },
  codex: { version: '0.180.0', pages: ['https://learn.chatgpt.com/docs/config-file/config-reference', 'https://learn.chatgpt.com/docs/agent-configuration/rules', 'https://learn.chatgpt.com/docs/hooks', 'https://learn.chatgpt.com/docs/build-skills'] },
  // Its documents moved to the product that took it over; the files are still the ones in `.cursor`
  cursor: { version: '2.0.31', pages: ['https://docs.grok.com/build/agents-window/rules', 'https://docs.grok.com/build/agents-window/hooks', 'https://docs.grok.com/build/agents-window/reference/permissions', 'https://docs.grok.com/build/settings/reference'] },
  gemini: { version: '0.74.1', pages: ['https://geminicli.com/docs/reference/configuration/', 'https://geminicli.com/docs/reference/policy-engine/', 'https://geminicli.com/docs/hooks/reference/'] },
  opencode: { version: '1.19.6', pages: ['https://opencode.ai/docs/config/', 'https://opencode.ai/docs/permissions/', 'https://opencode.ai/docs/cli/keybinds/'] },
  copilot: { version: '1.0.129', pages: ['https://docs.github.com/en/copilot/reference/copilot-cli-reference/cli-config-dir-reference', 'https://docs.github.com/en/copilot/reference/hooks-reference'] },
};
