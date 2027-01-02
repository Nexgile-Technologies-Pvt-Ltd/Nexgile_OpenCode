/**
 * Plugin sources: turns the MCP servers and sources a plugin bundles into
 * ordinary workspace sources (tagged with `plugin`), so they get the normal
 * source machinery: credentials, OAuth, the Sources UI and per-session enabling.
 *
 * A source the plugin already created is never overwritten, so the user's
 * edits to it (auth, URL, permissions) are kept across re-syncs and updates.
 */

import { cpSync, existsSync, readFileSync, rmSync } from 'fs';
import { join } from 'path';
import { createHash, randomUUID } from 'crypto';
import type { FolderSourceConfig } from '../sources/types.ts';
import {
  getSourcePath,
  loadSourceConfig,
  saveSourceConfig,
  saveSourceGuide,
  sourceExists,
  deleteSource,
} from '../sources/storage.ts';
import { readPluginContent } from './content.ts';
import { listPluginSourceFolders, readPluginMcpServers } from './manifest.ts';
import { expandPluginRoot } from './paths.ts';
import type { PluginIssue, PluginManifest, PluginMcpServerEntry } from './types.ts';

/** Key of an .mcp.json server inside a plugin */
export function mcpSourceKey(serverName: string): string {
  return `mcp:${serverName}`;
}

/** Key of a sources/{folder} source inside a plugin */
export function folderSourceKey(folder: string): string {
  return `sources:${folder}`;
}

function slugify(text: string): string {
  return text.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 50) || 'source';
}

/** Pick a free workspace slug: the plain name, then `{plugin}-{name}`, then a counter */
function chooseSourceSlug(workspaceRoot: string, pluginName: string, key: string, taken: Set<string>): string {
  const base = slugify(key.slice(key.indexOf(':') + 1));
  const candidates = [base, slugify(`${pluginName}-${base}`)];
  for (const candidate of candidates) {
    if (!taken.has(candidate) && !sourceExists(workspaceRoot, candidate)) return candidate;
  }
  let counter = 2;
  while (taken.has(`${candidates[1]}-${counter}`) || sourceExists(workspaceRoot, `${candidates[1]}-${counter}`)) counter++;
  return `${candidates[1]}-${counter}`;
}

/** Build a workspace source config for one .mcp.json server */
export function mcpEntryToSourceConfig(
  serverName: string,
  entry: PluginMcpServerEntry,
  pluginName: string,
  pluginRoot: string,
  slug: string,
): FolderSourceConfig {
  const now = Date.now();
  const expand = (v: string) => expandPluginRoot(v, pluginRoot);
  const expandRecord = (r?: Record<string, string>) =>
    r ? Object.fromEntries(Object.entries(r).map(([k, v]) => [k, expand(v)])) : undefined;

  const mcp: FolderSourceConfig['mcp'] = entry.command
    ? {
        transport: 'stdio',
        command: expand(entry.command),
        ...(entry.args ? { args: entry.args.map(expand) } : {}),
        ...(entry.env ? { env: expandRecord(entry.env) } : {}),
      }
    : {
        transport: entry.type === 'sse' ? 'sse' : 'http',
        url: expand(entry.url ?? ''),
        // Not said: the server tells, with a 401 that names where to sign in (sources/server-sign-in.ts)
        ...(entry.authType ? { authType: entry.authType } : {}),
        ...(entry.headers ? { headers: expandRecord(entry.headers) } : {}),
      };

  return {
    id: `${slug}_${randomUUID().slice(0, 8)}`,
    name: serverName,
    slug,
    enabled: true,
    provider: pluginName,
    type: 'mcp',
    mcp,
    plugin: pluginName,
    createdAt: now,
    updatedAt: now,
  };
}

export interface SyncPluginSourcesResult {
  /** Plugin source key → workspace slug, for every source that exists after the sync */
  sourceSlugs: Record<string, string>;
  /** Slugs created by this sync */
  created: string[];
  /** Slugs removed because the plugin no longer declares them */
  removed: string[];
  issues: PluginIssue[];
}

/**
 * Create the workspace sources a plugin declares and drop the ones it no longer declares.
 * @param previous - the plugin's earlier key → slug map (from its install record)
 */
export function syncPluginSources(
  workspaceRoot: string,
  pluginName: string,
  pluginRoot: string,
  manifest: Pick<PluginManifest, 'mcpServers'>,
  previous: Record<string, string> = {},
  enabled = true,
): SyncPluginSourcesResult {
  const issues: PluginIssue[] = [];
  const sourceSlugs: Record<string, string> = {};
  const created: string[] = [];
  const removed: string[] = [];
  const taken = new Set<string>();

  const ownedBy = (slug: string): boolean => loadSourceConfig(workspaceRoot, slug)?.plugin === pluginName;

  const keep = (key: string): string | null => {
    const slug = previous[key];
    if (slug && sourceExists(workspaceRoot, slug) && ownedBy(slug)) {
      sourceSlugs[key] = slug;
      taken.add(slug);
      return slug;
    }
    return null;
  };

  // .mcp.json servers
  const mcp = readPluginMcpServers(pluginRoot, manifest);
  issues.push(...mcp.issues);
  for (const [serverName, entry] of Object.entries(mcp.servers)) {
    const key = mcpSourceKey(serverName);
    if (keep(key)) continue;
    const slug = chooseSourceSlug(workspaceRoot, pluginName, key, taken);
    try {
      const config = mcpEntryToSourceConfig(serverName, entry, pluginName, pluginRoot, slug);
      config.enabled = enabled;
      saveSourceConfig(workspaceRoot, config);
      saveSourceGuide(workspaceRoot, slug, {
        raw: `# ${serverName}\n\nMCP server bundled with the "${pluginName}" plugin.\n`,
      });
      sourceSlugs[key] = slug;
      taken.add(slug);
      created.push(slug);
    } catch (e) {
      issues.push({ severity: 'error', file: mcp.file ?? '.mcp.json', message: `MCP server "${serverName}": ${e instanceof Error ? e.message : String(e)}` });
    }
  }

  // sources/{folder}/config.json (Nexgile format: MCP, API or local)
  for (const folder of listPluginSourceFolders(pluginRoot)) {
    const key = folderSourceKey(folder);
    if (keep(key)) continue;
    const file = `sources/${folder}/config.json`;
    let config: FolderSourceConfig;
    try {
      config = JSON.parse(readFileSync(join(pluginRoot, 'sources', folder, 'config.json'), 'utf-8')) as FolderSourceConfig;
    } catch (e) {
      issues.push({ severity: 'error', file, message: `Invalid JSON: ${e instanceof Error ? e.message : String(e)}` });
      continue;
    }
    const slug = chooseSourceSlug(workspaceRoot, pluginName, key, taken);
    const now = Date.now();
    const target = getSourcePath(workspaceRoot, slug);
    try {
      cpSync(join(pluginRoot, 'sources', folder), target, { recursive: true, verbatimSymlinks: true });
      saveSourceConfig(workspaceRoot, {
        ...config,
        id: `${slug}_${randomUUID().slice(0, 8)}`,
        slug,
        name: config.name || folder,
        provider: config.provider || pluginName,
        enabled,
        plugin: pluginName,
        isAuthenticated: undefined,
        connectionStatus: undefined,
        connectionError: undefined,
        createdAt: now,
        updatedAt: now,
      });
      sourceSlugs[key] = slug;
      taken.add(slug);
      created.push(slug);
    } catch (e) {
      if (existsSync(target)) rmSync(target, { recursive: true, force: true });
      issues.push({ severity: 'error', file, message: e instanceof Error ? e.message : String(e) });
    }
  }

  // Sources the plugin no longer declares
  for (const [key, slug] of Object.entries(previous)) {
    if (sourceSlugs[key] === slug) continue;
    if (sourceExists(workspaceRoot, slug) && ownedBy(slug)) {
      deleteSource(workspaceRoot, slug);
      removed.push(slug);
    }
  }

  return { sourceSlugs, created, removed, issues };
}

/** What a plugin's files say of each of its sources, as a hash by key: another one is another source (CTL-14) */
export function declaredPluginSources(pluginRoot: string, manifest: Pick<PluginManifest, 'mcpServers'>): Record<string, string> {
  const declared: Record<string, string> = {};
  // Where a source names the plugin's folder, it is another one with each version
  const note = (key: string, text: string) => { declared[key] = createHash('sha256').update(text).update(/PLUGIN_ROOT/.test(text) ? pluginRoot : '').digest('hex'); };
  for (const [serverName, entry] of Object.entries(readPluginMcpServers(pluginRoot, manifest).servers)) note(mcpSourceKey(serverName), JSON.stringify(entry));
  for (const folder of listPluginSourceFolders(pluginRoot)) note(folderSourceKey(folder), [...readPluginContent(join(pluginRoot, 'sources', folder)).files].join('\n'));
  return declared;
}

/** Turn a plugin's sources on or off (a disabled plugin's sources are not usable) */
export function setPluginSourcesEnabled(
  workspaceRoot: string,
  pluginName: string,
  sourceSlugs: Record<string, string> | undefined,
  enabled: boolean,
): void {
  for (const slug of Object.values(sourceSlugs ?? {})) {
    const config = loadSourceConfig(workspaceRoot, slug);
    if (!config || config.plugin !== pluginName || config.enabled === enabled) continue;
    saveSourceConfig(workspaceRoot, { ...config, enabled });
  }
}

/** Delete the workspace sources a plugin created */
export function removePluginSources(
  workspaceRoot: string,
  pluginName: string,
  sourceSlugs: Record<string, string> | undefined,
): string[] {
  const removed: string[] = [];
  for (const slug of Object.values(sourceSlugs ?? {})) {
    const config = loadSourceConfig(workspaceRoot, slug);
    if (config?.plugin !== pluginName) continue;
    deleteSource(workspaceRoot, slug);
    removed.push(slug);
  }
  return removed;
}
