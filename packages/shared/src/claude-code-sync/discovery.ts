/**
 * Discovery of Claude Code content on this machine: user and project skills,
 * installed plugins and user MCP servers. Every reader tolerates missing or
 * broken files (Claude Code may not be installed at all).
 */

import { createHash } from 'crypto';
import { existsSync, readFileSync, readdirSync, statSync } from 'fs';
import { basename, join } from 'path';
import matter from '@nexgile/session-tools-core/front-matter';
import type { PluginMcpServerEntry } from '../plugins/types.ts';
import {
  getClaudeConfigDir,
  getClaudeInstalledPluginsFile,
  getClaudeJsonFile,
  getClaudePluginsRoot,
  getClaudeUserSettingsFile,
  getClaudeUserSkillsDir,
} from './paths.ts';

/** Entries never hashed or copied */
export const SYNC_SKIPPED_ENTRIES = new Set(['.git', 'node_modules', '.DS_Store', '.orphaned_at']);

/** Content hash and newest modification time of a folder (or a single file) */
export interface FolderSnapshot {
  hash: string;
  mtimeMs: number;
}

/** Hash a folder's file paths and contents; null when it does not exist */
export function snapshotFolder(path: string): FolderSnapshot | null {
  let rootStat;
  try {
    rootStat = statSync(path);
  } catch {
    return null;
  }
  const hash = createHash('sha256');
  if (rootStat.isFile()) {
    hash.update(readFileSync(path));
    return { hash: hash.digest('hex'), mtimeMs: rootStat.mtimeMs };
  }
  let mtimeMs = 0;
  const walk = (dir: string, rel: string) => {
    let entries: string[];
    try {
      entries = readdirSync(dir).sort();
    } catch {
      return;
    }
    for (const entry of entries) {
      if (SYNC_SKIPPED_ENTRIES.has(entry)) continue;
      const full = join(dir, entry);
      let stat;
      try {
        stat = statSync(full);
      } catch {
        continue;
      }
      const relPath = rel ? `${rel}/${entry}` : entry;
      if (stat.isDirectory()) {
        walk(full, relPath);
      } else if (stat.isFile()) {
        mtimeMs = Math.max(mtimeMs, stat.mtimeMs);
        hash.update(relPath);
        hash.update('\0');
        try {
          hash.update(readFileSync(full));
        } catch {
          // unreadable file: its path still counts
        }
        hash.update('\0');
      }
    }
  };
  walk(path, '');
  return { hash: hash.digest('hex'), mtimeMs };
}

/** Hash a JSON value (MCP server entries) */
export function hashJson(value: unknown): string {
  return createHash('sha256').update(JSON.stringify(value ?? null)).digest('hex');
}

function readJson(path: string): unknown {
  try {
    return JSON.parse(readFileSync(path, 'utf-8'));
  } catch {
    return undefined;
  }
}

function isDir(path: string): boolean {
  try {
    return statSync(path).isDirectory();
  } catch {
    return false;
  }
}

function listDirs(dir: string): string[] {
  try {
    return readdirSync(dir, { withFileTypes: true })
      .filter(e => (e.isDirectory() || e.isSymbolicLink()) && !e.name.startsWith('.') && isDir(join(dir, e.name)))
      .map(e => e.name)
      .sort();
  } catch {
    return [];
  }
}

/** A plugin folder in Claude Code's layout (the manifest is required there for skills-dir plugins) */
export function isClaudePluginDir(dir: string): boolean {
  return existsSync(join(dir, '.claude-plugin', 'plugin.json'));
}

function readManifestName(dir: string): string | undefined {
  const raw = readJson(join(dir, '.claude-plugin', 'plugin.json')) ?? readJson(join(dir, 'plugin.json'));
  if (raw && typeof raw === 'object' && typeof (raw as { name?: unknown }).name === 'string') {
    const name = ((raw as { name: string }).name).trim();
    return name || undefined;
  }
  return undefined;
}

// ============================================================
// Skills
// ============================================================

export interface ClaudeSkillInfo {
  slug: string;
  /** Absolute path to the skill folder */
  path: string;
  /** Frontmatter name (Claude Code falls back to the folder name) */
  name: string;
  description?: string;
}

/** Skill folders (with SKILL.md) in a Claude Code skills folder; plugin folders are left out */
export function discoverClaudeSkills(skillsDir: string): ClaudeSkillInfo[] {
  const skills: ClaudeSkillInfo[] = [];
  for (const slug of listDirs(skillsDir)) {
    const path = join(skillsDir, slug);
    if (isClaudePluginDir(path)) continue;
    const file = join(path, 'SKILL.md');
    if (!existsSync(file)) continue;
    let name = slug;
    let description: string | undefined;
    try {
      const fm = matter(readFileSync(file, 'utf-8')).data as Record<string, unknown>;
      if (typeof fm.name === 'string' && fm.name.trim()) name = fm.name.trim();
      if (typeof fm.description === 'string' && fm.description.trim()) description = fm.description.trim();
    } catch {
      // Unparseable frontmatter: still a skill folder; the import fills in what is missing
    }
    skills.push({ slug, path, name, description });
  }
  return skills;
}

/**
 * Make a Claude Code SKILL.md loadable by Nexgile, which requires `name` and
 * `description` in the frontmatter. Claude Code defaults the name to the folder
 * and the description to the first paragraph. Returns the new text, or null
 * when nothing needs to change.
 */
export function normalizeSkillMarkdown(content: string, slug: string): string | null {
  let data: Record<string, unknown> = {};
  let body = content;
  try {
    const parsed = matter(content);
    data = { ...(parsed.data as Record<string, unknown>) };
    body = parsed.content;
  } catch {
    // Broken frontmatter: rebuild it from the body
    body = content.replace(/^---[\s\S]*?\n---\s*\n?/, '');
  }
  const hasName = typeof data.name === 'string' && data.name.trim().length > 0;
  const hasDescription = typeof data.description === 'string' && data.description.trim().length > 0;
  if (hasName && hasDescription) return null;
  if (!hasName) data.name = slug;
  if (!hasDescription) {
    const paragraph = body
      .split(/\n\s*\n/)
      .map(p => p.replace(/^#+\s*/gm, '').replace(/\s+/g, ' ').trim())
      .find(p => p.length > 0);
    data.description = (paragraph ?? `Skill ${slug}`).slice(0, 200);
  }
  return matter.stringify(body, data);
}

// ============================================================
// Plugins
// ============================================================

export interface ClaudeInstalledPluginEntry {
  /** `{name}@{marketplace}` */
  id: string;
  /** Entry name (before the @) */
  entryName: string;
  marketplace: string;
  installPath: string;
  version?: string;
  scope?: string;
  projectPath?: string;
}

/**
 * Read installed_plugins.json. Version 1 maps each id to one record; version 2
 * maps each id to a list of installs (one per scope).
 */
export function readClaudeInstalledPlugins(file = getClaudeInstalledPluginsFile()): ClaudeInstalledPluginEntry[] {
  const raw = readJson(file);
  if (!raw || typeof raw !== 'object') return [];
  const plugins = (raw as { plugins?: unknown }).plugins;
  if (!plugins || typeof plugins !== 'object') return [];
  const entries: ClaudeInstalledPluginEntry[] = [];
  for (const [id, value] of Object.entries(plugins as Record<string, unknown>)) {
    const at = id.lastIndexOf('@');
    const entryName = at > 0 ? id.slice(0, at) : id;
    const marketplace = at > 0 ? id.slice(at + 1) : '';
    const installs = Array.isArray(value) ? value : [value];
    for (const install of installs) {
      if (!install || typeof install !== 'object') continue;
      const rec = install as Record<string, unknown>;
      if (typeof rec.installPath !== 'string' || !rec.installPath) continue;
      entries.push({
        id,
        entryName,
        marketplace,
        installPath: rec.installPath,
        version: typeof rec.version === 'string' ? rec.version : undefined,
        scope: typeof rec.scope === 'string' ? rec.scope : undefined,
        projectPath: typeof rec.projectPath === 'string' ? rec.projectPath : undefined,
      });
    }
  }
  return entries;
}

/** enabledPlugins from Claude Code's user settings */
export function readClaudeEnabledPlugins(file = getClaudeUserSettingsFile()): Record<string, boolean> {
  const raw = readJson(file);
  const enabled = raw && typeof raw === 'object' ? (raw as { enabledPlugins?: unknown }).enabledPlugins : undefined;
  if (!enabled || typeof enabled !== 'object') return {};
  const out: Record<string, boolean> = {};
  for (const [id, value] of Object.entries(enabled as Record<string, unknown>)) {
    if (typeof value === 'boolean') out[id] = value;
  }
  return out;
}

export type ClaudePluginOrigin = 'marketplace' | 'skills-dir' | 'synced';

export interface ClaudePluginInfo {
  /** Plugin id as Claude Code shows it: `{name}@{marketplace|skills-dir|synced}` */
  id: string;
  /** Manifest name, else the entry name: the Nexgile plugin name */
  name: string;
  /** Absolute path Claude Code loads the plugin from */
  path: string;
  origin: ClaudePluginOrigin;
  marketplace?: string;
  version?: string;
  /** false when Claude Code's settings turn it off */
  enabled: boolean;
}

/** Plugin folders under plugins/synced (claude.ai), found up to three levels down */
function findSyncedPluginDirs(root: string, depth = 3): string[] {
  if (depth < 0 || !isDir(root)) return [];
  if (isClaudePluginDir(root)) return [root];
  return listDirs(root).flatMap(name => findSyncedPluginDirs(join(root, name), depth - 1));
}

/**
 * Plugins Claude Code loads for the user: marketplace installs (user scope),
 * skills-directory plugins (~/.claude/skills/{name}/.claude-plugin) and
 * plugins synced from claude.ai. One entry per plugin name, in Claude Code's
 * precedence (marketplace, then skills-dir, then synced).
 */
export function discoverClaudePlugins(): ClaudePluginInfo[] {
  const enabled = readClaudeEnabledPlugins();
  const byName = new Map<string, ClaudePluginInfo>();
  const add = (info: ClaudePluginInfo) => {
    if (!byName.has(info.name)) byName.set(info.name, info);
  };

  for (const entry of readClaudeInstalledPlugins()) {
    if (entry.scope && entry.scope !== 'user') continue;
    if (!isDir(entry.installPath)) continue;
    add({
      id: entry.id,
      name: readManifestName(entry.installPath) ?? entry.entryName,
      path: entry.installPath,
      origin: 'marketplace',
      marketplace: entry.marketplace || undefined,
      version: entry.version,
      enabled: enabled[entry.id] !== false,
    });
  }

  const skillsDir = getClaudeUserSkillsDir();
  for (const folder of listDirs(skillsDir)) {
    const path = join(skillsDir, folder);
    if (!isClaudePluginDir(path)) continue;
    const name = readManifestName(path) ?? folder;
    add({ id: `${name}@skills-dir`, name, path, origin: 'skills-dir', enabled: enabled[`${name}@skills-dir`] !== false });
  }

  for (const path of findSyncedPluginDirs(join(getClaudePluginsRoot(), 'synced'))) {
    const name = readManifestName(path) ?? basename(path);
    add({ id: `${name}@synced`, name, path, origin: 'synced', enabled: enabled[`${name}@synced`] !== false });
  }

  return Array.from(byName.values()).sort((a, b) => a.name.localeCompare(b.name));
}

// ============================================================
// MCP servers
// ============================================================

export interface ClaudeMcpServerInfo {
  name: string;
  entry: PluginMcpServerEntry;
}

/** User-scope MCP servers from ~/.claude.json (`mcpServers`) */
export function discoverClaudeMcpServers(file = getClaudeJsonFile()): ClaudeMcpServerInfo[] {
  const raw = readJson(file);
  const servers = raw && typeof raw === 'object' ? (raw as { mcpServers?: unknown }).mcpServers : undefined;
  if (!servers || typeof servers !== 'object') return [];
  const out: ClaudeMcpServerInfo[] = [];
  for (const [name, value] of Object.entries(servers as Record<string, unknown>)) {
    if (!value || typeof value !== 'object') continue;
    const v = value as Record<string, unknown>;
    const type = v.type === 'sse' || v.type === 'http' || v.type === 'stdio' ? v.type : undefined;
    const strings = (x: unknown) => Array.isArray(x) ? x.filter((s): s is string => typeof s === 'string') : undefined;
    const record = (x: unknown) => x && typeof x === 'object'
      ? Object.fromEntries(Object.entries(x as Record<string, unknown>).filter(([, s]) => typeof s === 'string')) as Record<string, string>
      : undefined;
    const entry: PluginMcpServerEntry = {
      ...(type ? { type } : {}),
      ...(typeof v.command === 'string' ? { command: v.command } : {}),
      ...(strings(v.args) ? { args: strings(v.args) } : {}),
      ...(record(v.env) ? { env: record(v.env) } : {}),
      ...(typeof v.url === 'string' ? { url: v.url } : {}),
      ...(record(v.headers) ? { headers: record(v.headers) } : {}),
    };
    if (!entry.command && !entry.url) continue;
    out.push({ name, entry });
  }
  return out.sort((a, b) => a.name.localeCompare(b.name));
}

// ============================================================
// Summary
// ============================================================

export interface ClaudeCodeDiscovery {
  configDir: string;
  found: boolean;
  skills: ClaudeSkillInfo[];
  plugins: ClaudePluginInfo[];
  mcpServers: ClaudeMcpServerInfo[];
}

/** Everything Claude Code has for the user, plus the skills of the given project folders */
export function discoverClaudeCode(): ClaudeCodeDiscovery {
  const configDir = getClaudeConfigDir();
  return {
    configDir,
    found: isDir(configDir),
    skills: discoverClaudeSkills(getClaudeUserSkillsDir()),
    plugins: discoverClaudePlugins(),
    mcpServers: discoverClaudeMcpServers(),
  };
}
