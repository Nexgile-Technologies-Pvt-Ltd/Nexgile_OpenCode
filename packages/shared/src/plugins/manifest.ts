/**
 * Plugin manifest and part discovery.
 *
 * Reads plugin.json (Claude Code or Kiro location), POWER.md, .mcp.json and the
 * skills/commands/agents folders. Nothing here touches the install state or the
 * workspace, so the skills loader can use it without an import cycle.
 */

import { existsSync, readdirSync, statSync } from '../utils/guarded-fs.ts';
import { basename, extname, isAbsolute, join, normalize, relative, sep } from 'path';
import matter from '@nexgile/session-tools-core/front-matter';
import { isClosedInCloud } from '../agent/core/cloud-path-guard.ts';
import { readInside } from '../utils/read-inside.ts';
import { readProjectText } from '../agent/core/project-files.ts';
import { isFileInPackage } from '../security-scan/package-links.ts';
import type {
  PluginActivationMode,
  PluginAuthor,
  PluginIssue,
  PluginManifest,
  PluginMcpServerEntry,
} from './types.ts';
import {
  PLUGIN_MANIFEST_FILES,
  PLUGIN_MCP_FILES,
  PLUGIN_POWER_FILE,
  isValidPluginName,
} from './paths.ts';

const ACTIVATION_MODES: readonly PluginActivationMode[] = ['keyword', 'always', 'manual'];

// ============================================================
// Small parsers
// ============================================================

function asString(value: unknown): string | undefined {
  return typeof value === 'string' && value.trim() ? value.trim() : undefined;
}

/** Accepts an array of strings or a comma-separated string */
export function asStringList(value: unknown): string[] | undefined {
  const raw = typeof value === 'string'
    ? value.split(',')
    : Array.isArray(value)
      ? value.filter((v): v is string => typeof v === 'string')
      : undefined;
  if (!raw) return undefined;
  const list = Array.from(new Set(raw.map(v => v.trim()).filter(Boolean)));
  return list.length > 0 ? list : undefined;
}

function asAuthor(value: unknown): PluginAuthor | undefined {
  if (typeof value === 'string' && value.trim()) return { name: value.trim() };
  if (value && typeof value === 'object') {
    const obj = value as Record<string, unknown>;
    const name = asString(obj.name);
    if (!name) return undefined;
    return { name, email: asString(obj.email), url: asString(obj.url) };
  }
  return undefined;
}

function asRepository(value: unknown): string | undefined {
  if (typeof value === 'string') return asString(value);
  if (value && typeof value === 'object') return asString((value as Record<string, unknown>).url);
  return undefined;
}

/** True when a manifest-relative path stays inside the plugin folder */
export function isInsidePlugin(pluginRoot: string, relPath: string): boolean {
  if (isAbsolute(relPath)) return false;
  const rel = relative(pluginRoot, normalize(join(pluginRoot, relPath)));
  return rel === '' || (!rel.startsWith('..') && !isAbsolute(rel) && rel.split(sep)[0] !== '..');
}

// ============================================================
// Manifest
// ============================================================

export interface ReadManifestResult {
  manifest: PluginManifest;
  /** Manifest file used, relative to the plugin root */
  manifestFile?: string;
  /** POWER.md body, when present */
  instructions?: string;
  /** Name the manifest (or POWER.md) declares, before falling back to the folder name */
  declaredName?: string;
  issues: PluginIssue[];
}

/**
 * Read a plugin's manifest. Falls back to POWER.md frontmatter, then to the
 * folder name, so a bare folder with skills/ still loads (with a warning).
 */
export function readPluginManifest(pluginRoot: string): ReadManifestResult {
  const issues: PluginIssue[] = [];
  const folderName = basename(pluginRoot);
  let raw: Record<string, unknown> = {};
  let manifestFile: string | undefined;

  for (const candidate of PLUGIN_MANIFEST_FILES) {
    const path = join(pluginRoot, candidate);
    if (!isFileInPackage(pluginRoot, candidate)) continue;
    manifestFile = candidate;
    try {
      const parsed = JSON.parse(readProjectText(path));
      if (parsed && typeof parsed === 'object' && !Array.isArray(parsed)) {
        raw = parsed as Record<string, unknown>;
      } else {
        issues.push({ severity: 'error', file: candidate, message: 'plugin.json must contain a JSON object' });
      }
    } catch (e) {
      issues.push({ severity: 'error', file: candidate, message: `Invalid JSON: ${e instanceof Error ? e.message : String(e)}` });
    }
    break;
  }

  // Kiro Powers: POWER.md frontmatter supplies name/description/keywords, its body is the instructions
  let instructions: string | undefined;
  const powerPath = join(pluginRoot, PLUGIN_POWER_FILE);
  const hasPower = isFileInPackage(pluginRoot, PLUGIN_POWER_FILE);
  if (hasPower) {
    try {
      const parsed = matter(readProjectText(powerPath));
      const fm = parsed.data as Record<string, unknown>;
      for (const key of ['name', 'displayName', 'description', 'keywords', 'version', 'author'] as const) {
        if (raw[key] === undefined && fm[key] !== undefined) raw[key] = fm[key];
      }
      instructions = parsed.content.trim() || undefined;
    } catch (e) {
      issues.push({ severity: 'warning', file: PLUGIN_POWER_FILE, message: `Could not parse frontmatter: ${e instanceof Error ? e.message : String(e)}` });
    }
  }

  if (!manifestFile && !hasPower) {
    issues.push({ severity: 'warning', file: PLUGIN_MANIFEST_FILES[0], message: 'No plugin.json found; using the folder name as the plugin name' });
  }

  const declaredName = asString(raw.name);
  let name = declaredName ?? folderName;
  if (!isValidPluginName(name)) {
    issues.push({ severity: 'error', file: manifestFile ?? PLUGIN_MANIFEST_FILES[0], message: `Invalid plugin name "${name}": use lowercase letters, digits and hyphens` });
  }
  if (name !== folderName) {
    issues.push({ severity: 'warning', file: manifestFile ?? PLUGIN_MANIFEST_FILES[0], message: `Plugin name "${name}" differs from its folder "${folderName}"; the folder name is used` });
    name = folderName;
  }

  const activationRaw = asString(raw.activation);
  let activation: PluginActivationMode | undefined;
  if (activationRaw) {
    if ((ACTIVATION_MODES as readonly string[]).includes(activationRaw)) {
      activation = activationRaw as PluginActivationMode;
    } else {
      issues.push({ severity: 'warning', file: manifestFile ?? PLUGIN_MANIFEST_FILES[0], message: `Unknown activation "${activationRaw}" (use keyword, always or manual)` });
    }
  }

  const pathList = (key: 'commands' | 'agents' | 'skills'): string[] | undefined => {
    const list = asStringList(raw[key]);
    if (!list) return undefined;
    const inside = list.filter(p => isInsidePlugin(pluginRoot, p));
    if (inside.length !== list.length) {
      issues.push({ severity: 'error', file: manifestFile ?? PLUGIN_MANIFEST_FILES[0], message: `"${key}" paths must stay inside the plugin folder` });
    }
    return inside.length > 0 ? inside : undefined;
  };

  let mcpServers: PluginManifest['mcpServers'];
  if (typeof raw.mcpServers === 'string') {
    if (isInsidePlugin(pluginRoot, raw.mcpServers)) {
      mcpServers = raw.mcpServers;
    } else {
      issues.push({ severity: 'error', file: manifestFile ?? PLUGIN_MANIFEST_FILES[0], message: '"mcpServers" path must stay inside the plugin folder' });
    }
  } else if (raw.mcpServers && typeof raw.mcpServers === 'object' && !Array.isArray(raw.mcpServers)) {
    mcpServers = raw.mcpServers as Record<string, PluginMcpServerEntry>;
  }

  // Hooks in Claude Code's shape (COW-01): inline, or path(s) to hooks files inside the plugin
  let hooks: PluginManifest['hooks'];
  if (raw.hooks !== undefined) {
    if (raw.hooks && typeof raw.hooks === 'object' && !Array.isArray(raw.hooks)) {
      hooks = raw.hooks as Record<string, unknown>;
    } else {
      const list = typeof raw.hooks === 'string' ? [raw.hooks] : asStringList(raw.hooks);
      if (!list) {
        issues.push({ severity: 'error', file: manifestFile ?? PLUGIN_MANIFEST_FILES[0], message: '"hooks" must be a hooks object or the path of a hooks file' });
      } else {
        const inside = list.filter(p => isInsidePlugin(pluginRoot, p));
        if (inside.length !== list.length) {
          issues.push({ severity: 'error', file: manifestFile ?? PLUGIN_MANIFEST_FILES[0], message: '"hooks" paths must stay inside the plugin folder' });
        }
        if (inside.length > 0) hooks = inside;
      }
    }
  }

  const manifest: PluginManifest = {
    name,
    displayName: asString(raw.displayName),
    version: asString(raw.version),
    description: asString(raw.description),
    author: asAuthor(raw.author),
    homepage: asString(raw.homepage),
    repository: asRepository(raw.repository),
    license: asString(raw.license),
    keywords: asStringList(raw.keywords),
    icon: asString(raw.icon),
    commands: pathList('commands'),
    agents: pathList('agents'),
    skills: pathList('skills'),
    mcpServers,
    ...(hooks !== undefined ? { hooks } : {}),
    activation,
  };

  return { manifest, manifestFile, instructions, declaredName, issues };
}

// ============================================================
// Part discovery
// ============================================================

function isDir(path: string): boolean {
  try {
    return statSync(path).isDirectory();
  } catch {
    return false;
  }
}

function isFile(path: string): boolean {
  try {
    return statSync(path).isFile();
  } catch {
    return false;
  }
}

/** Folders that hold skill folders: skills/ plus manifest extras */
export function getPluginSkillRoots(pluginRoot: string, manifest: Pick<PluginManifest, 'skills'>): string[] {
  const roots = [join(pluginRoot, 'skills'), ...(manifest.skills ?? []).map(p => join(pluginRoot, p))];
  return Array.from(new Set(roots.map(r => normalize(r)))).filter(isDir);
}

/** Markdown files under the default folder plus manifest extras (files or folders) */
function listMarkdownFiles(pluginRoot: string, defaultDir: string, extras: string[] | undefined): string[] {
  const files: string[] = [];
  const seen = new Set<string>();
  const add = (path: string) => {
    const n = normalize(path);
    if (!seen.has(n)) {
      seen.add(n);
      files.push(n);
    }
  };
  for (const entry of [defaultDir, ...(extras ?? [])]) {
    const path = join(pluginRoot, entry);
    if (isDir(path)) {
      let names: string[] = [];
      try {
        names = readdirSync(path).sort();
      } catch {
        names = [];
      }
      for (const name of names) {
        if (name.startsWith('.') || extname(name).toLowerCase() !== '.md') continue;
        const filePath = join(path, name);
        if (isFile(filePath)) add(filePath);
      }
    } else if (isFile(path) && extname(path).toLowerCase() === '.md') {
      add(path);
    }
  }
  return files;
}

export function listPluginCommandFiles(pluginRoot: string, manifest: Pick<PluginManifest, 'commands'>): string[] {
  return listMarkdownFiles(pluginRoot, 'commands', manifest.commands);
}

export function listPluginAgentFiles(pluginRoot: string, manifest: Pick<PluginManifest, 'agents'>): string[] {
  return listMarkdownFiles(pluginRoot, 'agents', manifest.agents);
}

/** A command or agent markdown file */
export interface PluginMarkdownFile {
  /** File name without .md */
  name: string;
  frontmatter: Record<string, unknown>;
  body: string;
}

/** `isOutside` for a file of a repository: one that is a link out of it is not read. Of any other, a link to what is closed in the cloud. */
export function readPluginMarkdownFile(path: string, isOutside: (place: string) => boolean = isClosedInCloud): PluginMarkdownFile | null {
  const text = readInside(path, isOutside, Infinity);
  if (text === null) return null;
  const name = basename(path, extname(path));
  try {
    const parsed = matter(text);
    return { name, frontmatter: (parsed.data ?? {}) as Record<string, unknown>, body: parsed.content.trim() };
  } catch {
    // Many published agents put unquoted text with ": " in their description, which strict
    // YAML rejects; Claude Code reads it line by line. Do the same.
    return parseLooseFrontmatter(text, name);
  }
}

/**
 * Lenient frontmatter: `key: value` lines, where the value runs to the end of
 * the line (block scalars `|` / `>` take the indented lines after them).
 */
export function parseLooseFrontmatter(text: string, name: string): PluginMarkdownFile | null {
  const match = text.match(/^---\r?\n([\s\S]*?)\r?\n---\r?\n?([\s\S]*)$/);
  if (!match) return null;
  const lines = match[1]!.split(/\r?\n/);
  const frontmatter: Record<string, unknown> = {};
  for (let i = 0; i < lines.length; i++) {
    const line = lines[i]!;
    const kv = line.match(/^([A-Za-z0-9_-]+):\s*(.*)$/);
    if (!kv) continue;
    const key = kv[1]!;
    let value = kv[2]!.trim();
    if (value === '|' || value === '>' || value === '|-' || value === '>-') {
      const block: string[] = [];
      while (i + 1 < lines.length && (/^\s+/.test(lines[i + 1]!) || lines[i + 1] === '')) {
        block.push(lines[++i]!.trim());
      }
      value = (value.startsWith('|') ? block.join('\n') : block.join(' ')).trim();
    } else if (/^(["']).*\1$/.test(value)) {
      value = value.slice(1, -1);
    }
    frontmatter[key] = value;
  }
  return { name, frontmatter, body: match[2]!.trim() };
}

// ============================================================
// MCP servers
// ============================================================

export interface ReadMcpServersResult {
  servers: Record<string, PluginMcpServerEntry>;
  /** File the servers came from, relative to the plugin root ('plugin.json' when inline) */
  file?: string;
  issues: PluginIssue[];
}

function normalizeMcpEntry(key: string, value: unknown, file: string, issues: PluginIssue[]): PluginMcpServerEntry | null {
  if (!value || typeof value !== 'object' || Array.isArray(value)) {
    issues.push({ severity: 'error', file, message: `MCP server "${key}" must be an object` });
    return null;
  }
  const v = value as Record<string, unknown>;
  const command = asString(v.command);
  const url = asString(v.url);
  const typeRaw = asString(v.type);
  const type = typeRaw === 'sse' ? 'sse' : typeRaw === 'stdio' ? 'stdio' : typeRaw === 'http' || typeRaw === 'streamable-http' ? 'http' : undefined;
  if (!command && !url) {
    issues.push({ severity: 'error', file, message: `MCP server "${key}" needs a "command" (local) or a "url" (remote)` });
    return null;
  }
  const record = (x: unknown): Record<string, string> | undefined => {
    if (!x || typeof x !== 'object' || Array.isArray(x)) return undefined;
    const out: Record<string, string> = {};
    for (const [k, val] of Object.entries(x as Record<string, unknown>)) {
      if (typeof val === 'string') out[k] = val;
    }
    return Object.keys(out).length > 0 ? out : undefined;
  };
  const authRaw = asString(v.authType);
  return {
    type: command ? 'stdio' : (type === 'stdio' ? 'http' : type ?? 'http'),
    command,
    args: Array.isArray(v.args) ? v.args.filter((a): a is string => typeof a === 'string') : undefined,
    env: record(v.env),
    url,
    headers: record(v.headers),
    authType: authRaw === 'oauth' || authRaw === 'bearer' || authRaw === 'none' ? authRaw : undefined,
  };
}

/** Read the plugin's MCP servers from manifest.mcpServers, .mcp.json or mcp.json */
export function readPluginMcpServers(pluginRoot: string, manifest: Pick<PluginManifest, 'mcpServers'>): ReadMcpServersResult {
  const issues: PluginIssue[] = [];
  let rawServers: Record<string, unknown> | undefined;
  let file: string | undefined;

  if (manifest.mcpServers && typeof manifest.mcpServers === 'object') {
    rawServers = manifest.mcpServers as Record<string, unknown>;
    file = 'plugin.json';
  } else {
    const candidates = typeof manifest.mcpServers === 'string' ? [manifest.mcpServers] : [...PLUGIN_MCP_FILES];
    for (const candidate of candidates) {
      const path = join(pluginRoot, candidate);
      if (!existsSync(path)) continue;
      file = candidate;
      try {
        const parsed = JSON.parse(readProjectText(path)) as Record<string, unknown>;
        // Claude Code wraps servers in "mcpServers"; Kiro and some tools use the bare map
        const servers = parsed && typeof parsed === 'object' && parsed.mcpServers && typeof parsed.mcpServers === 'object'
          ? parsed.mcpServers as Record<string, unknown>
          : parsed;
        rawServers = servers && typeof servers === 'object' && !Array.isArray(servers) ? servers : {};
      } catch (e) {
        issues.push({ severity: 'error', file: candidate, message: `Invalid JSON: ${e instanceof Error ? e.message : String(e)}` });
      }
      break;
    }
  }

  const servers: Record<string, PluginMcpServerEntry> = {};
  for (const [key, value] of Object.entries(rawServers ?? {})) {
    const entry = normalizeMcpEntry(key, value, file ?? '.mcp.json', issues);
    if (entry) servers[key] = entry;
  }
  return { servers, file, issues };
}

/** Folder names under sources/ that hold a config.json */
export function listPluginSourceFolders(pluginRoot: string): string[] {
  const dir = join(pluginRoot, 'sources');
  if (!isDir(dir)) return [];
  try {
    return readdirSync(dir)
      .filter(name => !name.startsWith('.') && isFile(join(dir, name, 'config.json')))
      .sort();
  } catch {
    return [];
  }
}
