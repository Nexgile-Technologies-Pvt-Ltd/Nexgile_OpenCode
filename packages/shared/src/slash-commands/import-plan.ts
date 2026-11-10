/**
 * `/import` (MSH-09): copy another tool's rules, skills, commands, agents and MCP servers into
 * the project's `.nexgile` setup, with a plan per item.
 *
 * `planImport` only reads: it lists what each tool has in the project folder and where the copy
 * would go. `applyImportPlan` writes only the items the user ticked; a dry run never calls it.
 * The other tool's files are never changed.
 *
 * Targets: rules → `.nexgile/steering/` (steering files), skills → `.agents/skills/` (project
 * skills), commands → `.nexgile/commands/`, agents → `.nexgile/agents/`, MCP servers → the
 * workspace `mcp.json`.
 */

import { cpSync, existsSync, mkdirSync, readdirSync, readFileSync, statSync, writeFileSync } from 'fs';
import { basename, dirname, join, relative } from 'path';
import matter from 'gray-matter';
import { PROJECT_AGENT_SKILLS_DIR } from '../skills/storage.ts';
import { addServerToMcpConfig, normalizeServerEntry, readMcpConfig } from '../mcp-config/index.ts';
import { IMPORT_TOOLS, type ImportTool } from './editor-commands.ts';

export type ImportItemKind = 'rule' | 'skill' | 'command' | 'agent' | 'mcp';

/** What applying the item does. `same`: the copy already matches (nothing to do). */
export type ImportItemStatus = 'new' | 'overwrite' | 'same';

export interface ImportPlanItem {
  /** Stable within one plan: `<tool>:<kind>:<name>` */
  id: string;
  tool: ImportTool;
  kind: ImportItemKind;
  name: string;
  /** The other tool's file or folder (absolute) */
  source: string;
  /** Where the copy goes (absolute; for MCP servers, the mcp.json file) */
  target: string;
  status: ImportItemStatus;
  /** Ticked by default: new items */
  selected: boolean;
  /** Steering file text (rules) or the MCP server entry (JSON), written as is */
  content?: string;
}

export interface ImportPlan {
  projectRoot: string;
  tools: ImportTool[];
  items: ImportPlanItem[];
}

export interface ImportApplyResult {
  written: Array<{ id: string; target: string }>;
  errors: Array<{ id: string; error: string }>;
}

export interface ImportContext {
  projectRoot: string;
  /** The workspace mcp.json (MCP servers go there) */
  mcpConfigPath: string;
}

const NEXGILE = '.nexgile';

function safeName(name: string): string {
  return name.toLowerCase().replace(/\.(md|mdc|txt)$/i, '').replace(/[^a-z0-9._-]+/g, '-').replace(/^-+|-+$/g, '') || 'imported';
}

function listFiles(dir: string, extensions: readonly string[]): string[] {
  try {
    return readdirSync(dir)
      .filter(name => extensions.some(ext => name.toLowerCase().endsWith(ext)))
      .map(name => join(dir, name))
      .filter(path => { try { return statSync(path).isFile(); } catch { return false; } })
      .sort();
  } catch {
    return [];
  }
}

function listSkillDirs(dir: string): string[] {
  try {
    return readdirSync(dir)
      .map(name => join(dir, name))
      .filter(path => existsSync(join(path, 'SKILL.md')))
      .sort();
  } catch {
    return [];
  }
}

function read(path: string): string | null {
  try { return readFileSync(path, 'utf-8'); } catch { return null; }
}

/** A steering file for a rule: Cursor `globs` become fileMatch, `alwaysApply: false` manual. */
export function ruleToSteering(content: string, sourceLabel: string): string {
  let data: Record<string, unknown> = {};
  let body = content;
  try {
    const parsed = matter(content);
    data = parsed.data as Record<string, unknown>;
    body = parsed.content;
  } catch {
    // no front matter
  }
  const globs = typeof data.globs === 'string'
    ? data.globs.split(',').map(g => g.trim()).filter(Boolean)
    : Array.isArray(data.globs) ? data.globs.filter((g): g is string => typeof g === 'string')
      : typeof data.applyTo === 'string' ? data.applyTo.split(',').map(g => g.trim()).filter(Boolean) : [];
  const description = typeof data.description === 'string' ? data.description : undefined;
  const front: Record<string, unknown> = {};
  if (globs.length > 0 && data.alwaysApply !== true && !globs.includes('**')) {
    front.inclusion = 'fileMatch';
    front.fileMatchPattern = globs.length === 1 ? globs[0] : globs;
  } else if (data.alwaysApply === false && description) {
    front.inclusion = 'auto';
  } else {
    front.inclusion = 'always';
  }
  if (description) front.description = description;
  front.importedFrom = sourceLabel;
  return matter.stringify(body.trimStart(), front);
}

interface FoundItem {
  kind: ImportItemKind;
  name: string;
  source: string;
  /** For MCP: the server entry */
  mcpEntry?: unknown;
}

function mcpServersIn(path: string): FoundItem[] {
  const text = read(path);
  if (!text) return [];
  try {
    const raw = JSON.parse(text) as Record<string, unknown>;
    const servers = (raw.mcpServers ?? raw.servers) as Record<string, unknown> | undefined;
    if (!servers || typeof servers !== 'object') return [];
    return Object.entries(servers).map(([name, entry]) => ({ kind: 'mcp' as const, name, source: path, mcpEntry: entry }));
  } catch {
    return [];
  }
}

/** What one tool keeps in a project folder. */
export function discoverToolItems(tool: ImportTool, projectRoot: string): FoundItem[] {
  const at = (...parts: string[]) => join(projectRoot, ...parts);
  const files = (kind: ImportItemKind, dir: string, ext: readonly string[], strip?: RegExp): FoundItem[] =>
    listFiles(dir, ext).map(source => ({ kind, name: basename(source).replace(strip ?? /\.(md|mdc)$/i, ''), source }));
  const single = (kind: ImportItemKind, path: string, name: string): FoundItem[] => (existsSync(path) ? [{ kind, name, source: path }] : []);
  switch (tool) {
    case 'claude':
      return [
        ...single('rule', at('CLAUDE.md'), 'claude'),
        ...listSkillDirs(at('.claude', 'skills')).map(source => ({ kind: 'skill' as const, name: basename(source), source })),
        ...files('command', at('.claude', 'commands'), ['.md']),
        ...files('agent', at('.claude', 'agents'), ['.md']),
        ...mcpServersIn(at('.mcp.json')),
      ];
    case 'cursor':
      return [
        ...single('rule', at('.cursorrules'), 'cursorrules'),
        ...files('rule', at('.cursor', 'rules'), ['.mdc', '.md']),
        ...files('command', at('.cursor', 'commands'), ['.md']),
        ...mcpServersIn(at('.cursor', 'mcp.json')),
      ];
    case 'copilot':
      return [
        ...single('rule', at('.github', 'copilot-instructions.md'), 'copilot-instructions'),
        ...files('rule', at('.github', 'instructions'), ['.instructions.md'], /\.instructions\.md$/i),
        ...files('command', at('.github', 'prompts'), ['.prompt.md'], /\.prompt\.md$/i),
        ...files('agent', at('.github', 'agents'), ['.agent.md'], /\.agent\.md$/i),
        ...files('agent', at('.github', 'chatmodes'), ['.chatmode.md'], /\.chatmode\.md$/i),
        ...mcpServersIn(at('.vscode', 'mcp.json')),
      ];
    case 'roo':
      return [
        ...single('rule', at('.roorules'), 'roorules'),
        ...files('rule', at('.roo', 'rules'), ['.md', '.txt'], /\.(md|txt)$/i),
        ...files('command', at('.roo', 'commands'), ['.md']),
        ...mcpServersIn(at('.roo', 'mcp.json')),
      ];
    case 'kilo':
      return [
        ...files('rule', at('.kilocode', 'rules'), ['.md', '.txt'], /\.(md|txt)$/i),
        ...files('command', at('.kilocode', 'workflows'), ['.md']),
        ...mcpServersIn(at('.kilocode', 'mcp.json')),
      ];
    case 'windsurf':
      return [
        ...single('rule', at('.windsurfrules'), 'windsurfrules'),
        ...files('rule', at('.windsurf', 'rules'), ['.md']),
        ...files('command', at('.windsurf', 'workflows'), ['.md']),
      ];
  }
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

/** List what `/import` would copy. Reads only. `tools` empty = every tool. */
export function planImport(ctx: ImportContext, tools: readonly ImportTool[] = []): ImportPlan {
  const wanted = tools.length > 0 ? [...tools] : [...IMPORT_TOOLS];
  const items: ImportPlanItem[] = [];
  const existingMcp = readMcpConfig(ctx.mcpConfigPath);
  const seen = new Set<string>();
  for (const tool of wanted) {
    for (const found of discoverToolItems(tool, ctx.projectRoot)) {
      const name = found.kind === 'mcp' ? found.name : safeName(found.name);
      let target: string;
      let content: string | undefined;
      let status: ImportItemStatus;
      if (found.kind === 'mcp') {
        target = ctx.mcpConfigPath;
        const normalized = normalizeServerEntry(name, found.mcpEntry);
        if (!normalized.ok) continue;
        content = JSON.stringify(found.mcpEntry);
        const current = existingMcp.servers.find(s => s.name === name);
        status = !current ? 'new' : JSON.stringify(current.entry) === JSON.stringify(normalized.server.entry) ? 'same' : 'overwrite';
      } else if (found.kind === 'skill') {
        target = join(ctx.projectRoot, PROJECT_AGENT_SKILLS_DIR, name);
        status = !existsSync(target) ? 'new' : sameFolder(found.source, target) ? 'same' : 'overwrite';
      } else {
        const folder = found.kind === 'rule' ? 'steering' : found.kind === 'command' ? 'commands' : 'agents';
        const fileName = found.kind === 'rule' && tool !== 'claude' && !name.startsWith(tool) ? `${tool}-${name}.md` : `${name}.md`;
        target = join(ctx.projectRoot, NEXGILE, folder, fileName);
        const text = read(found.source) ?? '';
        content = found.kind === 'rule' ? ruleToSteering(text, relative(ctx.projectRoot, found.source)) : text;
        const current = read(target);
        status = current === null ? 'new' : current === content ? 'same' : 'overwrite';
      }
      const id = `${tool}:${found.kind}:${name}`;
      if (seen.has(id)) continue;
      seen.add(id);
      items.push({ id, tool, kind: found.kind, name, source: found.source, target, status, selected: status === 'new', ...(content !== undefined ? { content } : {}) });
    }
  }
  return { projectRoot: ctx.projectRoot, tools: wanted, items };
}

/** Write the ticked items of a plan. Items whose copy already matches are skipped. Never throws. */
export function applyImportPlan(plan: ImportPlan, selectedIds: readonly string[], ctx: ImportContext): ImportApplyResult {
  const result: ImportApplyResult = { written: [], errors: [] };
  const selected = new Set(selectedIds);
  for (const item of plan.items) {
    if (!selected.has(item.id) || item.status === 'same') continue;
    try {
      if (item.kind === 'mcp') {
        const normalized = normalizeServerEntry(item.name, JSON.parse(item.content ?? 'null'));
        if (!normalized.ok) throw new Error(normalized.error);
        addServerToMcpConfig(ctx.mcpConfigPath, normalized.server);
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
