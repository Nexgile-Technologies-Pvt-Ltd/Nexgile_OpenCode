/**
 * Editor commands (MSH-09): `/btw`, `/context`, `/memory`, `/goal`, `/batch`, `/import`, `/spec`
 * and `/migrate-to-skills`.
 *
 * They are caught in the composer before the message is sent (before the session's queue,
 * approvals and the agent), so they never reach the model as a prompt. Each one opens a pane or
 * a card, or runs an app feature:
 *
 * - `/btw <question>`: a side question in a pane beside the chat (MSH-19);
 * - `/context`: a card with the context usage by category;
 * - `/memory [<name> | edit <name> | forget <name> | open | help]`: the memory card;
 * - `/goal <condition> | clear`: a completion condition a separate model checks at each
 *   completion; setting one is sent as a message, so the agent starts on it at once (Claude Code's
 *   /goal); `/goal` alone shows its status;
 * - `/batch <description>`: plans independent tasks, each run in its own worktree and published
 *   as a draft PR once the plan is approved;
 * - `/import [<tool>...|all] [--dry-run] [--user]`, `/migrate-to-skills [--dry-run]
 *   [--include-glob] [--remove-originals]`: a per-item plan; only the ticked items are written;
 * - `/spec new|run|start|analyze|sync|view|trace <name>`: the spec features.
 *
 * Their names are reserved: a skill, plugin command or command file with one of these names
 * never replaces them (see `isReservedSlashCommandName`).
 *
 * Pure data and parsing: safe to import in the renderer.
 */

import { PROMPT_COMMAND_IDS } from './prompt-commands.ts';
import { isGoalClearWord } from './goal.ts';

export const EDITOR_COMMAND_IDS = ['btw', 'context', 'memory', 'goal', 'batch', 'import', 'spec', 'migrate-to-skills'] as const;
export type EditorCommandId = typeof EDITOR_COMMAND_IDS[number];

export interface EditorSlashCommand {
  id: EditorCommandId;
  /** English description for the `/` menu (the renderer shows `slash.editor.<id>.description`). */
  description: string;
  /** Argument hint shown after the name, empty when the command takes none. */
  argumentHint: string;
}

/**
 * The other tools `/import` reads, in the Coding Agent's precedence order (`CONFIG_ECOSYSTEMS`):
 * when two give the same name, the one listed first wins.
 */
export const IMPORT_TOOLS = ['claude', 'cursor', 'kiro', 'windsurf', 'copilot', 'roo', 'cline', 'kilo', 'codex', 'gemini', 'opencode', 'junie'] as const;
export type ImportTool = typeof IMPORT_TOOLS[number];

/** What each tool is called on screen (product names: not translated). */
export const IMPORT_TOOL_LABELS: Readonly<Record<ImportTool, string>> = {
  claude: 'Claude Code',
  cursor: 'Cursor',
  kiro: 'Kiro',
  windsurf: 'Windsurf / Devin',
  copilot: 'GitHub Copilot',
  roo: 'Roo Code / Zoo Code',
  cline: 'Cline',
  kilo: 'Kilo Code',
  codex: 'Codex',
  gemini: 'Gemini CLI',
  opencode: 'OpenCode',
  junie: 'Junie',
};

/** How `/import` is written, every tool named (the `/` menu hint) */
export const IMPORT_COMMAND_ARGUMENTS = `[${[...IMPORT_TOOLS, 'all'].join('|')}] [--dry-run] [--user]`;

/** The editor commands in `/` menu order, with the Coding Agent's descriptions and argument hints. */
export const EDITOR_SLASH_COMMANDS: readonly EditorSlashCommand[] = [
  { id: 'btw', description: 'Ask a side question without interrupting the task', argumentHint: '<question>' },
  { id: 'context', description: 'Show what is filling the context window', argumentHint: '' },
  { id: 'memory', description: 'Show, edit or forget what Nexgile remembers', argumentHint: '[<name> | edit <name> | forget <name> | open | help]' },
  { id: 'goal', description: 'Keep working until a condition is met, checked by a separate model [condition | clear]', argumentHint: '<condition> | clear' },
  { id: 'batch', description: 'Plan a large change as parallel tasks, each in its own worktree with a draft PR', argumentHint: '<description of the change>' },
  { id: 'import', description: "Copy another tool's rules, skills, commands, agents and MCP servers (Claude Code, Cursor, GitHub Copilot and others) into .nexgile", argumentHint: IMPORT_COMMAND_ARGUMENTS },
  { id: 'spec', description: 'Write or run a spec in .nexgile/specs [new | run | start | analyze | sync | view | trace]', argumentHint: 'new|run|start|analyze|sync|view|trace <name>' },
  { id: 'migrate-to-skills', description: 'Turn rules the model picks by description, rules you run by name and commands into skills', argumentHint: '[--dry-run] [--include-glob] [--remove-originals]' },
];

/**
 * Built-in command names besides the editor commands that a command file, skill or plugin command
 * cannot shadow: `/compact` and the OpenCode-only `/workflow-run` and sub-agent commands.
 */
export const BUILTIN_SLASH_COMMAND_NAMES: readonly string[] = ['compact', 'schedule', 'workflow-run', 'context-gatherer', 'general-task-execution'];

/** Every reserved `/` name (lower case): editor commands, prompt commands (MSH-08) and the rest. */
export const RESERVED_SLASH_COMMAND_NAMES: ReadonlySet<string> = new Set([...EDITOR_COMMAND_IDS, ...PROMPT_COMMAND_IDS, ...BUILTIN_SLASH_COMMAND_NAMES]);

/** Whether `/name` is a built-in or editor command that nothing else may replace. */
export function isReservedSlashCommandName(name: string): boolean {
  return RESERVED_SLASH_COMMAND_NAMES.has(name.trim().replace(/^\//, '').toLowerCase());
}

/**
 * Whether a steering file of this name is left out: editor and prompt commands always win over it
 * (a steering file may still take a sub-agent command's name, E8-6).
 */
export function isCommandNameSteeringCannotTake(name: string): boolean {
  const key = name.trim().replace(/^\//, '').toLowerCase();
  return (EDITOR_COMMAND_IDS as readonly string[]).includes(key) || (PROMPT_COMMAND_IDS as readonly string[]).includes(key);
}

export function getEditorSlashCommand(id: string): EditorSlashCommand | undefined {
  return EDITOR_SLASH_COMMANDS.find(command => command.id === id);
}

// ---------------------------------------------------------------------------
// Parsing
// ---------------------------------------------------------------------------

export const MEMORY_SUBCOMMANDS = ['edit', 'forget', 'open', 'help'] as const;
export const SPEC_SUBCOMMANDS = ['new', 'run', 'start', 'analyze', 'sync', 'view', 'trace'] as const;
export type SpecSubcommand = typeof SPEC_SUBCOMMANDS[number];

/** `/spec new <name> <variant>`: the flow to write it with (the Coding Agent's words) */
export const SPEC_NEW_VARIANTS = ['quick', 'bugfix', 'design-first', 'requirements-first'] as const;
export type SpecNewVariant = typeof SPEC_NEW_VARIANTS[number];

/** `/spec view <name> <file>`: one of the spec's documents */
export const SPEC_VIEW_FILES = ['requirements', 'bugfix', 'design', 'tasks'] as const;
export type SpecViewFile = typeof SPEC_VIEW_FILES[number];

/** How each sub-command is typed (the Coding Agent's usage lines; `start` without a task continues the spec's workflow). */
export const SPEC_COMMAND_USAGE: Record<SpecSubcommand, string> = {
  new: '/spec new <name> [quick|bugfix|design-first|requirements-first] [what it is about]',
  run: '/spec run <name> [--optional]',
  start: '/spec start <name> [<task-id>]',
  analyze: '/spec analyze <name>',
  sync: '/spec sync <name>',
  view: '/spec view <name> [requirements|bugfix|design|tasks]',
  trace: '/spec trace <name>',
};

/** Other spellings of the sub-commands, as the Coding Agent takes them */
const SPEC_SUBCOMMAND_ALIASES: Record<string, SpecSubcommand> = {
  analyse: 'analyze',
  analyze_requirements: 'analyze',
  'analyze-requirements': 'analyze',
  traceability: 'trace',
};

/** A task ID as tasks.md numbers them: `2`, `2.1`, `2.1.3` */
const SPEC_TASK_ID = /^\d+(?:\.\d+)*$/;

export type EditorCommand =
  /** `/btw` alone opens the pane with its history */
  | { id: 'btw'; question: string }
  | { id: 'context' }
  /** `/memory` lists everything; `/memory <name>` shows the entries matching `name` */
  | { id: 'memory'; action: 'show'; name: string }
  | { id: 'memory'; action: 'edit' | 'forget'; name: string }
  | { id: 'memory'; action: 'open' | 'help' }
  | { id: 'goal'; action: 'status' }
  | { id: 'goal'; action: 'clear' }
  | { id: 'goal'; action: 'set'; condition: string }
  | { id: 'batch'; description: string }
  /** `tools` in `IMPORT_TOOLS` order, every tool when none (or `all`) is named; `user`: the home folder's files into the global setup */
  | { id: 'import'; dryRun: boolean; user: boolean; tools: ImportTool[]; unknown: string[] }
  /** `includeGlob`: rules for matching files become skills with those `paths` too */
  | { id: 'migrate-to-skills'; dryRun: boolean; includeGlob: boolean; removeOriginals: boolean; unknown: string[] }
  /**
   * `subcommand` null: `/spec` alone or an unknown sub-command (the card lists them). `name` may be
   * several words (matched to a spec folder by slug); what follows it per sub-command:
   * `new` [variant] [description], `run` [--optional], `start` [task-id], `view` [file].
   */
  | {
    id: 'spec';
    subcommand: SpecSubcommand | null;
    name: string;
    raw: string;
    variant?: SpecNewVariant;
    description?: string;
    includeOptional?: boolean;
    taskId?: string;
    file?: SpecViewFile;
  };

/** Split arguments on spaces, keeping "quoted text" together. */
export function splitCommandArgs(args: string): string[] {
  const parts: string[] = [];
  const pattern = /"([^"]*)"|'([^']*)'|(\S+)/g;
  let match: RegExpExecArray | null;
  while ((match = pattern.exec(args)) !== null) parts.push(match[1] ?? match[2] ?? match[3] ?? '');
  return parts;
}

/**
 * Parse an editor command typed in the composer. Null when the text is not one (another `/`
 * command, or a message that only mentions one later in the text).
 */
export function parseEditorCommand(text: string): EditorCommand | null {
  const match = /^\/([a-z][\w-]*)(?:\s+([\s\S]*))?$/i.exec(text.trim());
  if (!match) return null;
  const id = match[1]!.toLowerCase();
  const args = (match[2] ?? '').trim();
  if (!(EDITOR_COMMAND_IDS as readonly string[]).includes(id)) return null;
  switch (id as EditorCommandId) {
    case 'btw':
      return { id: 'btw', question: args };
    case 'context':
      return { id: 'context' };
    case 'memory': {
      const [first = '', ...rest] = splitCommandArgs(args);
      const sub = first.toLowerCase();
      const name = rest.join(' ').trim();
      if (sub === 'open' || sub === 'help') return { id: 'memory', action: sub };
      if ((sub === 'edit' || sub === 'forget') && name) return { id: 'memory', action: sub, name };
      return { id: 'memory', action: 'show', name: args };
    }
    case 'goal': {
      if (!args) return { id: 'goal', action: 'status' };
      // clear, or one of Claude Code's aliases (stop, off, reset, none, cancel)
      if (isGoalClearWord(args)) return { id: 'goal', action: 'clear' };
      return { id: 'goal', action: 'set', condition: args };
    }
    case 'batch':
      return { id: 'batch', description: args };
    case 'import': {
      const named = new Set<ImportTool>();
      const unknown: string[] = [];
      let dryRun = false;
      let user = false;
      for (const part of splitCommandArgs(args)) {
        const value = part.toLowerCase();
        if (value === '--dry-run') dryRun = true;
        else if (value === '--user') user = true;
        else if (value === 'all') IMPORT_TOOLS.forEach(tool => named.add(tool));
        else if ((IMPORT_TOOLS as readonly string[]).includes(value)) named.add(value as ImportTool);
        else unknown.push(part);
      }
      // In the order the tools are listed, whatever order they were typed in
      const tools = named.size > 0 ? IMPORT_TOOLS.filter(tool => named.has(tool)) : [...IMPORT_TOOLS];
      return { id: 'import', dryRun, user, tools, unknown };
    }
    case 'migrate-to-skills': {
      const parts = splitCommandArgs(args);
      const unknown: string[] = [];
      let dryRun = false;
      let removeOriginals = false;
      let includeGlob = false;
      for (const part of parts) {
        const value = part.toLowerCase();
        if (value === '--dry-run') dryRun = true;
        else if (value === '--remove-originals') removeOriginals = true;
        else if (value === '--include-glob') includeGlob = true;
        else unknown.push(part);
      }
      return { id: 'migrate-to-skills', dryRun, includeGlob, removeOriginals, unknown };
    }
    case 'spec':
      return parseSpecCommand(args);
  }
}

/**
 * `/spec <sub-command> <name> …`. The arguments after the name are the Coding Agent's
 * (`new <name> [variant] [what it is about]`, `run <name> [--optional]`, `start <name> <task-id>`,
 * `view <name> [file]`); they used to be read as part of the name ("No spec named
 * \"todo-list --optional\""). A name can still be several words.
 */
function parseSpecCommand(args: string): Extract<EditorCommand, { id: 'spec' }> {
  const words = args.trim().split(/\s+/).filter(Boolean);
  const sub = (words[0] ?? '').toLowerCase();
  const subcommand = (SPEC_SUBCOMMANDS as readonly string[]).includes(sub) ? sub as SpecSubcommand : SPEC_SUBCOMMAND_ALIASES[sub] ?? null;
  if (!subcommand) return { id: 'spec', subcommand: null, name: '', raw: args };
  const rest = words.slice(1);
  const base = { id: 'spec' as const, subcommand, raw: args };
  switch (subcommand) {
    case 'new': {
      // The name is one word; a variant may follow it, and then what the spec is about
      const [name = '', ...more] = rest;
      const variant = SPEC_NEW_VARIANTS.find(value => value === more[0]?.toLowerCase());
      const description = (variant ? more.slice(1) : more).join(' ').trim();
      return { ...base, name, ...(variant ? { variant } : {}), ...(description ? { description } : {}) };
    }
    case 'run': {
      const includeOptional = rest.some(word => word.toLowerCase() === '--optional');
      const name = rest.filter(word => word.toLowerCase() !== '--optional').join(' ');
      return { ...base, name, ...(includeOptional ? { includeOptional } : {}) };
    }
    case 'start': {
      const last = rest.at(-1)?.replace(/\.$/, '');
      if (rest.length > 1 && last && SPEC_TASK_ID.test(last)) return { ...base, name: rest.slice(0, -1).join(' '), taskId: last };
      return { ...base, name: rest.join(' ') };
    }
    case 'view': {
      const last = rest.at(-1)?.toLowerCase().replace(/\.md$/, '');
      const file = rest.length > 1 ? SPEC_VIEW_FILES.find(value => value === last) : undefined;
      return { ...base, name: (file ? rest.slice(0, -1) : rest).join(' '), ...(file ? { file } : {}) };
    }
    default:
      return { ...base, name: rest.join(' ') };
  }
}

// ---------------------------------------------------------------------------
// Matching
// ---------------------------------------------------------------------------

/** The spec whose folder name matches `name` best (exact, then case-insensitive, then prefix). */
export function matchSpecName(name: string, specNames: readonly string[]): string | null {
  const wanted = name.trim();
  if (!wanted) return null;
  const exact = specNames.find(spec => spec === wanted);
  if (exact) return exact;
  const lower = wanted.toLowerCase();
  const folded = specNames.find(spec => spec.toLowerCase() === lower);
  if (folded) return folded;
  const slug = lower.replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '');
  const slugged = specNames.find(spec => spec.toLowerCase() === slug);
  if (slugged) return slugged;
  const prefixed = specNames.filter(spec => spec.toLowerCase().startsWith(lower));
  return prefixed.length === 1 ? prefixed[0]! : null;
}
