/**
 * `/import [<tool>...|all] [--dry-run] [--user]` (MSH-09): copy another tool's rules, skills,
 * commands, agents and MCP servers into this app's setup, with a plan per item.
 *
 * The tools and the files read are the Coding Agent's (`config-compat/sources.ts`): Claude Code,
 * Cursor, Kiro, Windsurf / Devin, GitHub Copilot, Roo Code / Zoo Code, Cline, Kilo Code, Codex,
 * Gemini CLI, OpenCode and Junie, in that precedence order (when two give the same name, the
 * first wins). `--user` reads the user's own files in the home folder (`~/.claude`, `~/.cursor`,
 * …) instead of the project's, and writes to the global setup.
 *
 * `planImport` only reads: it lists what each tool has and where the copy would go.
 * `applyImportPlan` writes only the items the user ticked; a dry run never calls it. The other
 * tool's files are never changed.
 *
 * Targets (project / `--user`):
 * - rules → `.nexgile/steering/` / `~/.nexgile-opencode/steering/` (steering files; the tool's front
 *   matter becomes `inclusion`);
 * - skills → `.nexgile/skills/` / `~/.nexgile-opencode/skills/` (NAM-06);
 * - commands → `.nexgile/commands/` / the global commands folder;
 * - agents → `.nexgile/agents/` / `~/.nexgile-opencode/agents/` (Markdown or JSON, kept as is);
 * - MCP servers → `.nexgile/mcp.json` / the user mcp.json, written turned off (`"disabled": true`,
 *   as the Coding Agent writes them), so none runs until the user turns it on.
 *
 * Rules for one mode (Roo's and Kilo Code's `rules-<mode>`) have no equivalent here: they are
 * listed as not importable, with why.
 */

import { cpSync, existsSync, mkdirSync, readdirSync, readFileSync, statSync, writeFileSync } from 'fs';
import { homedir } from 'os';
import { basename, dirname, extname, join, relative, sep } from 'path';
import matter from 'gray-matter';
import { PROJECT_NEXGILE_SKILLS_DIR, globalNexgileSkillsDir } from '../skills/storage.ts';
import { getProjectMcpConfigPath, getUserMcpConfigPath, normalizeServerEntry, parseMcpConfig } from '../mcp-config/index.ts';
import { stripJsonComments } from '../keybindings/format.ts';
import { getGlobalAgentsDir, getGlobalSteeringDir } from '../nexgile-project/paths.ts';
import { globalCommandsDir } from './commands.ts';
import { IMPORT_TOOLS, IMPORT_TOOL_LABELS, type ImportTool } from './editor-commands.ts';

export type ImportItemKind = 'rule' | 'skill' | 'command' | 'agent' | 'mcp';

/**
 * What applying the item does. `same`: the copy already matches (nothing to do);
 * `unsupported`: nothing this app can use could be made from it (`note` says why).
 */
export type ImportItemStatus = 'new' | 'overwrite' | 'same' | 'unsupported';

export interface ImportPlanItem {
  /** Stable within one plan: `<tool>:<kind>:<name>` */
  id: string;
  tool: ImportTool;
  kind: ImportItemKind;
  name: string;
  /** The other tool's file or folder (absolute) */
  source: string;
  /** Where the copy goes (absolute; for MCP servers, the mcp.json file; '' when unsupported) */
  target: string;
  status: ImportItemStatus;
  /** Ticked by default: new items */
  selected: boolean;
  /** Steering file text (rules), the command or agent text, or the MCP server entry (JSON) */
  content?: string;
  /** What changes in the conversion, or why it cannot be imported (`editorCommands.import.notes.<key>`) */
  note?: ImportNote;
}

export type ImportNoteKey = 'mcpDisabled' | 'mcpInvalid' | 'mcpFileInvalid' | 'perMode';
export interface ImportNote { key: ImportNoteKey; params: Record<string, string> }

export interface ImportPlan {
  /** The folder whose files were read: the project, or the home folder with `--user` */
  projectRoot: string;
  user: boolean;
  tools: ImportTool[];
  items: ImportPlanItem[];
  /**
   * The project folder is not trusted: its steering, skills and commands never apply there, so
   * what is imported into it is not used until it is trusted (the card says so). Absent for `--user`.
   */
  untrusted?: boolean;
  /**
   * The chat has no project folder, so the app's workspace folder was read: the card says to
   * choose the project's folder (it used to say only "Nothing to import … in this folder").
   */
  noProjectFolder?: boolean;
}

export interface ImportApplyResult {
  written: Array<{ id: string; target: string }>;
  errors: Array<{ id: string; error: string }>;
}

/** Where each kind of copy goes */
export interface ImportTargets {
  steering: string;
  skills: string;
  commands: string;
  agents: string;
  mcpFile: string;
}

export interface ImportContext {
  /** The session's project folder */
  projectRoot: string;
  /** `--user`: read the home folder's files and write to the global setup */
  user?: boolean;
  /** The home folder (tests point it elsewhere) */
  homeDir?: string;
  /** Override where copies go (tests) */
  targets?: Partial<ImportTargets>;
}

/** Where copies go, by scope */
export function importTargets(ctx: ImportContext): ImportTargets {
  const defaults: ImportTargets = ctx.user
    ? { steering: getGlobalSteeringDir(), skills: globalNexgileSkillsDir(), commands: globalCommandsDir(), agents: getGlobalAgentsDir(), mcpFile: getUserMcpConfigPath() }
    : {
      steering: join(ctx.projectRoot, '.nexgile', 'steering'),
      skills: join(ctx.projectRoot, PROJECT_NEXGILE_SKILLS_DIR),
      commands: join(ctx.projectRoot, '.nexgile', 'commands'),
      agents: join(ctx.projectRoot, '.nexgile', 'agents'),
      mcpFile: getProjectMcpConfigPath(ctx.projectRoot),
    };
  return { ...defaults, ...ctx.targets };
}

// ---------------------------------------------------------------------------
// Where each tool keeps its files (the Coding Agent's tables)
// ---------------------------------------------------------------------------

type RuleDialect = 'none' | 'claude' | 'cursor' | 'kiro' | 'windsurf' | 'copilot' | 'nexgile';

interface RuleSource {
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
}

interface FolderSource { tool: ImportTool; path: string; recursive?: boolean; suffix?: string; extensions?: readonly string[] }
interface McpSource { tool: ImportTool; path: string; format?: 'opencode' }

interface SourceTable {
  rules: readonly RuleSource[];
  skills: readonly FolderSource[];
  commands: readonly FolderSource[];
  agents: readonly FolderSource[];
  mcp: readonly McpSource[];
}

const PROJECT_SOURCES: SourceTable = {
  rules: [
    { tool: 'claude', path: 'CLAUDE.md', kind: 'file', dialect: 'none' },
    { tool: 'claude', path: '.claude/CLAUDE.md', kind: 'file', dialect: 'none' },
    { tool: 'claude', path: 'CLAUDE.local.md', kind: 'file', dialect: 'none' },
    { tool: 'claude', path: '.claude/rules', kind: 'directory', dialect: 'claude', recursive: true, extension: '.md' },
    { tool: 'cursor', path: '.cursor/rules', kind: 'directory', dialect: 'cursor', recursive: true, extension: '.mdc' },
    { tool: 'cursor', path: '.cursorrules', kind: 'file', dialect: 'none' },
    { tool: 'kiro', path: '.kiro/steering', kind: 'directory', dialect: 'kiro', recursive: true, extension: '.md' },
    { tool: 'windsurf', path: '.devin/global_rules.md', kind: 'file', dialect: 'none' },
    { tool: 'windsurf', path: '.windsurf/global_rules.md', kind: 'file', dialect: 'none', unlessExists: '.devin/global_rules.md' },
    { tool: 'windsurf', path: '.devin/rules', kind: 'directory', dialect: 'windsurf', extension: '.md' },
    { tool: 'windsurf', path: '.windsurf/rules', kind: 'directory', dialect: 'windsurf', extension: '.md' },
    { tool: 'windsurf', path: '.windsurfrules', kind: 'file', dialect: 'none' },
    { tool: 'copilot', path: '.github/copilot-instructions.md', kind: 'file', dialect: 'none' },
    { tool: 'copilot', path: '.github/instructions', kind: 'directory', dialect: 'copilot', recursive: true, extension: '.instructions.md' },
    { tool: 'roo', path: '.roo/rules', kind: 'directory', dialect: 'nexgile', recursive: true, perMode: true },
    { tool: 'roo', path: '.roorules', kind: 'file', dialect: 'nexgile', unlessExists: '.roo/rules', perMode: true },
    { tool: 'cline', path: '.clinerules', kind: 'file', dialect: 'claude' },
    { tool: 'cline', path: '.clinerules', kind: 'directory', dialect: 'claude', extension: '.md' },
    { tool: 'kilo', path: '.kilocode/rules', kind: 'directory', dialect: 'nexgile', recursive: true, perMode: true },
    { tool: 'gemini', path: 'GEMINI.md', kind: 'file', dialect: 'none' },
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
    { tool: 'claude', path: '.claude/commands', recursive: true, suffix: '.md' },
    { tool: 'cursor', path: '.cursor/commands', suffix: '.md' },
    { tool: 'copilot', path: '.github/prompts', suffix: '.prompt.md' },
    { tool: 'roo', path: '.roo/commands', suffix: '.md' },
    { tool: 'cline', path: '.clinerules/workflows', suffix: '.md' },
    { tool: 'kilo', path: '.kilocode/workflows', suffix: '.md' },
    { tool: 'kilo', path: '.kilo/commands', suffix: '.md' },
    // OpenCode reads Windsurf's workflows as commands too
    { tool: 'windsurf', path: '.windsurf/workflows', suffix: '.md' },
  ],
  agents: [
    { tool: 'claude', path: '.claude/agents', extensions: ['.md'] },
    { tool: 'kiro', path: '.kiro/agents', recursive: true, extensions: ['.md', '.json'] },
    { tool: 'copilot', path: '.github/agents', suffix: '.agent.md' },
    { tool: 'copilot', path: '.github/chatmodes', suffix: '.chatmode.md' },
    { tool: 'kilo', path: '.kilo/agents', extensions: ['.md'] },
    { tool: 'kilo', path: '.kilo/agent', extensions: ['.md'] },
  ],
  mcp: [
    { tool: 'claude', path: '.mcp.json' },
    { tool: 'cursor', path: '.cursor/mcp.json' },
    { tool: 'kiro', path: '.kiro/settings/mcp.json' },
    { tool: 'copilot', path: '.vscode/mcp.json' },
    { tool: 'roo', path: '.roo/mcp.json' },
    { tool: 'kilo', path: '.kilocode/mcp.json' },
    { tool: 'kilo', path: '.kilo/kilo.json', format: 'opencode' },
    { tool: 'kilo', path: '.kilo/kilo.jsonc', format: 'opencode' },
  ],
};

/** `--user`: the user's own files, relative to the home folder */
const USER_SOURCES: SourceTable = {
  rules: [
    { tool: 'claude', path: '.claude/CLAUDE.md', kind: 'file', dialect: 'none' },
    { tool: 'claude', path: '.claude/rules', kind: 'directory', dialect: 'claude', recursive: true, extension: '.md' },
    { tool: 'kiro', path: '.kiro/steering', kind: 'directory', dialect: 'kiro', recursive: true, extension: '.md' },
    { tool: 'windsurf', path: '.codeium/windsurf/memories/global_rules.md', kind: 'file', dialect: 'none' },
    { tool: 'gemini', path: '.gemini/GEMINI.md', kind: 'file', dialect: 'none' },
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
  ],
  commands: [{ tool: 'claude', path: '.claude/commands', recursive: true, suffix: '.md' }],
  agents: [{ tool: 'claude', path: '.claude/agents', extensions: ['.md'] }],
  mcp: [
    { tool: 'claude', path: '.claude.json' },
    { tool: 'cursor', path: '.cursor/mcp.json' },
    { tool: 'kiro', path: '.kiro/settings/mcp.json' },
    { tool: 'windsurf', path: '.codeium/windsurf/mcp_config.json' },
  ],
};

// ---------------------------------------------------------------------------
// Reading
// ---------------------------------------------------------------------------

function read(path: string): string | null {
  try { return readFileSync(path, 'utf-8'); } catch { return null; }
}

function isFile(path: string): boolean {
  try { return statSync(path).isFile(); } catch { return false; }
}

function isDir(path: string): boolean {
  try { return statSync(path).isDirectory(); } catch { return false; }
}

/** Files in a folder (relative names with `/`), optionally in subfolders */
function walk(dir: string, recursive: boolean, prefix = ''): string[] {
  let entries: string[];
  try { entries = readdirSync(dir).sort(); } catch { return []; }
  const out: string[] = [];
  for (const name of entries) {
    if (name.startsWith('.')) continue;
    const full = join(dir, name);
    if (isFile(full)) out.push(prefix + name);
    else if (recursive && isDir(full)) out.push(...walk(full, true, `${prefix}${name}/`));
  }
  return out;
}

function safeName(name: string): string {
  return name.toLowerCase().replace(/\.(md|mdc|txt|json)$/i, '').replace(/[^a-z0-9._-]+/g, '-').replace(/^-+|-+$/g, '') || 'imported';
}

function asList(value: unknown): string[] {
  if (typeof value === 'string') return value.split(',').map(g => g.trim()).filter(Boolean);
  if (Array.isArray(value)) return value.filter((g): g is string => typeof g === 'string' && g.trim() !== '').map(g => g.trim());
  return [];
}

/**
 * A steering file for a rule. Each tool's front matter says when the rule applies, and becomes
 * `inclusion`: Claude Code / Cline `paths`, Cursor `globs` / `alwaysApply`, Copilot `applyTo`,
 * Windsurf `trigger` (`always_on`, `manual`, `model_decision`, `glob`); Kiro's steering is this
 * app's format already. A rule without any applies always.
 */
export function ruleToSteering(content: string, sourceLabel: string, dialect: RuleDialect = 'cursor'): string {
  let data: Record<string, unknown> = {};
  let body = content;
  try {
    const parsed = matter(content);
    data = parsed.data as Record<string, unknown>;
    body = parsed.content;
  } catch {
    // no front matter
  }
  const description = typeof data.description === 'string' && data.description.trim() ? data.description.trim() : undefined;
  const front: Record<string, unknown> = {};
  const fileMatch = (globs: string[]) => {
    front.inclusion = 'fileMatch';
    front.fileMatchPattern = globs.length === 1 ? globs[0] : globs;
  };
  if (dialect === 'kiro' && typeof data.inclusion === 'string') {
    Object.assign(front, data);
  } else if (dialect === 'windsurf' && typeof data.trigger === 'string') {
    const globs = asList(data.globs);
    if (data.trigger === 'glob' && globs.length > 0) fileMatch(globs);
    else if (data.trigger === 'model_decision' && description) front.inclusion = 'auto';
    else if (data.trigger === 'manual') front.inclusion = 'manual';
    else front.inclusion = 'always';
  } else {
    const globs = asList(data.paths).length > 0 ? asList(data.paths) : asList(data.globs).length > 0 ? asList(data.globs) : asList(data.applyTo);
    if (globs.length > 0 && data.alwaysApply !== true && !globs.includes('**') && !globs.includes('**/*')) fileMatch(globs);
    else if (data.alwaysApply === false && description) front.inclusion = 'auto';
    else if (data.alwaysApply === false) front.inclusion = 'manual';
    else front.inclusion = 'always';
  }
  if (description) front.description = description;
  front.importedFrom = sourceLabel;
  return matter.stringify(body.trimStart(), front);
}

interface FoundItem {
  tool: ImportTool;
  kind: ImportItemKind;
  name: string;
  source: string;
  dialect?: RuleDialect;
  /** For MCP: the server entry */
  mcpEntry?: unknown;
  /** Why it cannot be imported */
  unsupported?: ImportNote;
}

/** OpenCode's MCP config (`{ "mcp": { name: { type: "local", command: [...] } } }`) as mcp.json entries */
function convertOpenCodeMcp(raw: Record<string, unknown>): Record<string, unknown> {
  const servers = raw.mcp as Record<string, unknown> | undefined;
  const out: Record<string, unknown> = {};
  if (!servers || typeof servers !== 'object') return out;
  for (const [name, value] of Object.entries(servers)) {
    if (!value || typeof value !== 'object') continue;
    const entry = value as Record<string, unknown>;
    if (entry.type === 'remote' && typeof entry.url === 'string') {
      out[name] = { type: 'http', url: entry.url, ...(entry.headers ? { headers: entry.headers } : {}) };
    } else if (Array.isArray(entry.command) && typeof entry.command[0] === 'string') {
      const [command, ...args] = entry.command as string[];
      out[name] = { command, ...(args.length ? { args } : {}), ...(entry.environment ? { env: entry.environment } : {}) };
    }
  }
  return out;
}

function mcpServersIn(source: McpSource, path: string): FoundItem[] {
  const text = read(path);
  if (!text) return [];
  try {
    const raw = JSON.parse(stripJsonComments(text.replace(/^﻿/, ''))) as Record<string, unknown>;
    const servers = source.format === 'opencode' ? convertOpenCodeMcp(raw) : (raw.mcpServers ?? raw.servers) as Record<string, unknown> | undefined;
    if (!servers || typeof servers !== 'object') return [];
    return Object.entries(servers).map(([name, entry]) => ({ tool: source.tool, kind: 'mcp' as const, name, source: path, mcpEntry: entry }));
  } catch {
    return [];
  }
}

/** Per-mode rules next to a Roo / Kilo Code rules folder (`rules-<mode>/`, `.roorules-<mode>`) */
function perModeRules(source: RuleSource, root: string): FoundItem[] {
  const parent = dirname(join(root, source.path));
  const base = basename(source.path);
  let entries: string[];
  try { entries = readdirSync(parent).sort(); } catch { return []; }
  return entries
    .filter(name => name.startsWith(`${base}-`) && /^[a-zA-Z0-9-]+$/.test(name.slice(base.length + 1)))
    .map(name => ({
      tool: source.tool,
      kind: 'rule' as const,
      name: name.replace(/^\./, ''),
      source: join(parent, name),
      unsupported: { key: 'perMode' as const, params: { mode: name.slice(base.length + 1) } },
    }));
}

/** What one tool keeps in a folder (the project, or the home folder with `user`). */
export function discoverToolItems(tool: ImportTool, root: string, user = false): FoundItem[] {
  const table = user ? USER_SOURCES : PROJECT_SOURCES;
  const at = (path: string) => join(root, ...path.split('/'));
  const items: FoundItem[] = [];

  for (const source of table.rules.filter(s => s.tool === tool)) {
    if (source.unlessExists && existsSync(at(source.unlessExists))) continue;
    const full = at(source.path);
    if (source.kind === 'file') {
      // A file at the top keeps its name (CLAUDE.md → claude); a nested one is named by its path
      const name = source.path.replace(/\.(md|mdc|txt)$/i, '').split('/').map(part => part.replace(/^\./, '')).join('-');
      if (isFile(full)) items.push({ tool, kind: 'rule', name, source: full, dialect: source.dialect });
    } else if (isDir(full)) {
      for (const file of walk(full, source.recursive === true)) {
        if (source.extension && !file.toLowerCase().endsWith(source.extension)) continue;
        const stem = source.extension ? file.slice(0, -source.extension.length) : file.replace(/\.[^./]+$/, '');
        items.push({ tool, kind: 'rule', name: stem.split('/').join('-'), source: join(full, ...file.split('/')), dialect: source.dialect });
      }
    }
    if (source.perMode && !user) items.push(...perModeRules(source, root));
  }

  for (const source of table.skills.filter(s => s.tool === tool)) {
    const full = at(source.path);
    let names: string[];
    try { names = readdirSync(full).sort(); } catch { continue; }
    for (const name of names) {
      if (isFile(join(full, name, 'SKILL.md'))) items.push({ tool, kind: 'skill', name, source: join(full, name) });
    }
  }

  for (const source of table.commands.filter(s => s.tool === tool)) {
    const full = at(source.path);
    for (const file of walk(full, source.recursive === true)) {
      if (!file.toLowerCase().endsWith(source.suffix ?? '.md')) continue;
      // A subfolder joins the name with "." (frontend/component.md → frontend.component)
      const name = file.slice(0, -(source.suffix ?? '.md').length).split('/').join('.');
      items.push({ tool, kind: 'command', name, source: join(full, ...file.split('/')) });
    }
  }

  for (const source of table.agents.filter(s => s.tool === tool)) {
    const full = at(source.path);
    for (const file of walk(full, source.recursive === true)) {
      const lower = file.toLowerCase();
      if (source.suffix ? !lower.endsWith(source.suffix) : !(source.extensions ?? ['.md']).some(ext => lower.endsWith(ext))) continue;
      const name = (source.suffix ? file.slice(0, -source.suffix.length) : file.replace(/\.[^./]+$/, '')).split('/').join('-');
      items.push({ tool, kind: 'agent', name, source: join(full, ...file.split('/')) });
    }
  }

  for (const source of table.mcp.filter(s => s.tool === tool)) items.push(...mcpServersIn(source, at(source.path)));
  return items;
}

function sameFolder(a: string, b: string): boolean {
  const aFiles = existsSync(a) ? readdirSync(a).sort() : [];
  const bFiles = existsSync(b) ? readdirSync(b).sort() : [];
  if (aFiles.join('\n') !== bFiles.join('\n')) return false;
  return aFiles.every(name => {
    const pa = join(a, name);
    const pb = join(b, name);
    try {
      if (statSync(pa).isDirectory()) return statSync(pb).isDirectory() && sameFolder(pa, pb);
      return read(pa) === read(pb);
    } catch {
      return false;
    }
  });
}

/** An MCP server as it is written: as the tool declares it, turned off */
function importedMcpEntry(entry: unknown): Record<string, unknown> {
  const { disabled: _disabled, alwaysAllow: _alwaysAllow, ...rest } = (entry && typeof entry === 'object' ? entry : {}) as Record<string, unknown>;
  return { ...rest, disabled: true };
}

function rawServers(path: string): { ok: boolean; servers: Record<string, unknown> } {
  const text = read(path);
  if (text === null) return { ok: true, servers: {} };
  if (!parseMcpConfig(text).valid) return { ok: false, servers: {} };
  try {
    const raw = text.trim() ? JSON.parse(stripJsonComments(text.replace(/^﻿/, ''))) as Record<string, unknown> : {};
    return { ok: true, servers: { ...((raw.mcpServers as Record<string, unknown> | undefined) ?? {}) } };
  } catch {
    return { ok: false, servers: {} };
  }
}

/** List what `/import` would copy. Reads only. `tools` empty = every tool. */
export function planImport(ctx: ImportContext, tools: readonly ImportTool[] = []): ImportPlan {
  const user = ctx.user === true;
  const root = user ? (ctx.homeDir ?? homedir()) : ctx.projectRoot;
  const targets = importTargets(ctx);
  const wanted = IMPORT_TOOLS.filter(tool => tools.length === 0 || tools.includes(tool));
  const items: ImportPlanItem[] = [];
  const existingMcp = rawServers(targets.mcpFile);
  const seen = new Set<string>();
  /** Target paths already planned: a later tool giving the same name loses (precedence order) */
  const claimed = new Set<string>();
  const label = (path: string) => (user ? `~/${relative(root, path).split(sep).join('/')}` : relative(root, path).split(sep).join('/'));

  for (const tool of wanted) {
    for (const found of discoverToolItems(tool, root, user)) {
      const name = found.kind === 'mcp' ? found.name : safeName(found.name);
      const id = `${tool}:${found.kind}:${name}`;
      if (seen.has(id)) continue;
      seen.add(id);
      if (found.unsupported) {
        items.push({ id, tool, kind: found.kind, name, source: found.source, target: '', status: 'unsupported', selected: false, note: found.unsupported });
        continue;
      }
      let target: string;
      let content: string | undefined;
      let status: ImportItemStatus;
      let note: ImportNote | undefined;
      if (found.kind === 'mcp') {
        target = targets.mcpFile;
        const normalized = normalizeServerEntry(name, found.mcpEntry);
        if (!normalized.ok) {
          items.push({ id, tool, kind: 'mcp', name, source: found.source, target: '', status: 'unsupported', selected: false, note: { key: 'mcpInvalid', params: { name, issues: normalized.error } } });
          continue;
        }
        if (claimed.has(`mcp:${name}`)) continue;
        claimed.add(`mcp:${name}`);
        const entry = importedMcpEntry(found.mcpEntry);
        content = JSON.stringify(entry);
        note = { key: 'mcpDisabled', params: { name } };
        const current = existingMcp.servers[name];
        status = !existingMcp.ok ? 'unsupported' : current === undefined ? 'new' : JSON.stringify(current) === content ? 'same' : 'overwrite';
        if (!existingMcp.ok) note = { key: 'mcpFileInvalid', params: { path: target } };
      } else if (found.kind === 'skill') {
        target = join(targets.skills, name);
        if (claimed.has(target)) continue;
        claimed.add(target);
        status = !existsSync(target) ? 'new' : sameFolder(found.source, target) ? 'same' : 'overwrite';
      } else {
        const folder = found.kind === 'rule' ? targets.steering : found.kind === 'command' ? targets.commands : targets.agents;
        const ext = found.kind === 'agent' && extname(found.source).toLowerCase() === '.json' ? '.json' : '.md';
        const fileName = found.kind === 'rule' && !name.startsWith(tool) ? `${tool}-${name}.md` : `${name}${ext}`;
        target = join(folder, fileName);
        if (claimed.has(target)) continue;
        claimed.add(target);
        const text = read(found.source) ?? '';
        content = found.kind === 'rule' ? ruleToSteering(text, label(found.source), found.dialect) : text;
        const current = read(target);
        status = current === null ? 'new' : current === content ? 'same' : 'overwrite';
      }
      items.push({ id, tool, kind: found.kind, name, source: found.source, target, status, selected: status === 'new', ...(content !== undefined ? { content } : {}), ...(note ? { note } : {}) });
    }
  }
  return { projectRoot: root, user, tools: [...wanted], items };
}

/** Write the ticked items of a plan. Items whose copy already matches are skipped. Never throws. */
export function applyImportPlan(plan: ImportPlan, selectedIds: readonly string[], ctx: ImportContext): ImportApplyResult {
  const result: ImportApplyResult = { written: [], errors: [] };
  const selected = new Set(selectedIds);
  const targets = importTargets(ctx);
  for (const item of plan.items) {
    if (!selected.has(item.id) || item.status === 'same' || item.status === 'unsupported') continue;
    try {
      if (item.kind === 'mcp') {
        const current = rawServers(targets.mcpFile);
        if (!current.ok) throw new Error(`${targets.mcpFile} has errors; fix it before importing servers`);
        const text = read(targets.mcpFile);
        const raw = text?.trim() ? JSON.parse(stripJsonComments(text.replace(/^﻿/, ''))) as Record<string, unknown> : {};
        const servers = { ...current.servers, [item.name]: JSON.parse(item.content ?? '{}') };
        mkdirSync(dirname(targets.mcpFile), { recursive: true });
        writeFileSync(targets.mcpFile, `${JSON.stringify({ ...raw, mcpServers: servers }, null, 2)}\n`, 'utf-8');
      } else if (item.kind === 'skill') {
        mkdirSync(dirname(item.target), { recursive: true });
        cpSync(item.source, item.target, { recursive: true, force: true });
      } else {
        mkdirSync(dirname(item.target), { recursive: true });
        writeFileSync(item.target, item.content ?? read(item.source) ?? '');
      }
      result.written.push({ id: item.id, target: item.target });
    } catch (error) {
      result.errors.push({ id: item.id, error: error instanceof Error ? error.message : String(error) });
    }
  }
  return result;
}

/** A tool's name on screen */
export function importToolLabel(tool: ImportTool): string {
  return IMPORT_TOOL_LABELS[tool];
}
