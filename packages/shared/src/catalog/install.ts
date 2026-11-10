/**
 * Installing catalog entries (#63) and listing the catalog with what a
 * workspace already has.
 *
 * - Plugin entries install through the plugin installer (Git or a local folder)
 *   and remember the entry, so updates and the "Installed" badge work.
 * - MCP server and API entries become workspace sources tagged with the entry
 *   (`catalog: "{registryId}/{entryId}"`). Each session then turns them on or
 *   off for itself (the per-task toggle in the composer).
 */

import { randomUUID } from 'crypto';
import { existsSync } from 'fs';
import { getPluginPath } from '../plugins/paths.ts';
import { readPluginState } from '../plugins/state.ts';
import { installPluginFromFolder, type InstallPluginOptions } from '../plugins/install.ts';
import { installPluginFromGit } from '../plugins/remote-install.ts';
import { installMarketplacePlugin } from '../marketplaces/install.ts';
import { generateSourceSlug, loadWorkspaceSources, saveSourceConfig, saveSourceGuide } from '../sources/storage.ts';
import type { FolderSourceConfig } from '../sources/types.ts';
import { validateIconValue } from '../utils/icon.ts';
import type { LoadedRegistry } from './registry.ts';
import type {
  ApiCatalogEntry,
  CatalogEntry,
  CatalogInstallResult,
  CatalogListing,
  CatalogListingEntry,
  McpCatalogEntry,
  PluginCatalogEntry,
} from './types.ts';

/** Value stored in a source's `catalog` field */
export function catalogKey(registryId: string, entryId: string): string {
  return `${registryId}/${entryId}`;
}

/** Workspace source config for an MCP or API catalog entry */
export function catalogEntryToSourceConfig(
  registryId: string,
  entry: McpCatalogEntry | ApiCatalogEntry,
  slug: string,
): FolderSourceConfig {
  const now = Date.now();
  const base: FolderSourceConfig = {
    id: `${slug}_${randomUUID().slice(0, 8)}`,
    name: entry.name,
    slug,
    enabled: true,
    provider: entry.kind === 'api' ? entry.provider ?? entry.id : entry.id,
    type: entry.kind,
    tagline: entry.description || undefined,
    catalog: catalogKey(registryId, entry.id),
    createdAt: now,
    updatedAt: now,
  };
  const icon = entry.icon ? validateIconValue(entry.icon, 'Catalog') : undefined;
  if (icon) base.icon = icon;

  if (entry.kind === 'api') {
    return { ...base, api: { ...entry.api } };
  }
  const m = entry.mcp;
  return {
    ...base,
    mcp: m.command
      ? {
          transport: 'stdio',
          command: m.command,
          ...(m.args ? { args: [...m.args] } : {}),
          ...(m.env ? { env: { ...m.env } } : {}),
        }
      : {
          transport: m.type === 'sse' ? 'sse' : 'http',
          url: m.url ?? '',
          authType: m.authType ?? 'none',
          ...(m.headers ? { headers: { ...m.headers } } : {}),
        },
  };
}

function guideFor(entry: McpCatalogEntry | ApiCatalogEntry): string {
  const lines = [`# ${entry.name}`, '', entry.description || ''];
  if (entry.setup) lines.push('', '## Setup', '', entry.setup);
  if (entry.homepage) lines.push('', `Documentation: ${entry.homepage}`);
  return lines.join('\n').trim() + '\n';
}

/** Workspace sources added from a catalog entry, keyed by `{registryId}/{entryId}` */
export function catalogSourceSlugs(workspaceRoot: string): Map<string, string> {
  const map = new Map<string, string>();
  for (const source of loadWorkspaceSources(workspaceRoot)) {
    if (source.config.catalog && !map.has(source.config.catalog)) map.set(source.config.catalog, source.config.slug);
  }
  return map;
}

/** Add an MCP server or API entry as a workspace source. Adding it twice returns the existing source. */
export function addCatalogConnector(
  workspaceRoot: string,
  registryId: string,
  entry: McpCatalogEntry | ApiCatalogEntry,
): CatalogInstallResult {
  const existing = catalogSourceSlugs(workspaceRoot).get(catalogKey(registryId, entry.id));
  if (existing) return { success: true, kind: entry.kind, sourceSlug: existing };
  const slug = generateSourceSlug(workspaceRoot, entry.id);
  const config = catalogEntryToSourceConfig(registryId, entry, slug);
  saveSourceConfig(workspaceRoot, config);
  saveSourceGuide(workspaceRoot, slug, { raw: guideFor(entry) });
  return { success: true, kind: entry.kind, sourceSlug: slug };
}

/** Install a plugin entry from its Git repository, local folder or marketplace (#64) */
export async function installCatalogPlugin(
  workspaceRoot: string,
  registryId: string,
  entry: PluginCatalogEntry,
  options: Pick<InstallPluginOptions, 'scan' | 'overwrite' | 'acceptScan' | 'policy'> & { configDir?: string } = {},
): Promise<CatalogInstallResult> {
  const { configDir, ...installOptions } = options;
  const catalog = { registryId, entryId: entry.id };
  const expectedName = entry.pluginName;
  const install = entry.install;
  const result = install.type === 'git'
    ? await installPluginFromGit(workspaceRoot, { url: install.url, ref: install.ref, path: install.path }, { ...installOptions, catalog, expectedName })
    : install.type === 'marketplace'
      ? await installMarketplacePlugin(workspaceRoot, install.marketplace, install.plugin, { ...installOptions, catalog, expectedName, configDir })
      : await installPluginFromFolder(workspaceRoot, install.path, { ...installOptions, catalog, expectedName });
  return {
    success: result.success,
    kind: 'plugin',
    pluginName: result.plugin?.name,
    error: result.error,
    issues: result.issues,
    scan: result.scan,
    needsReview: result.needsReview,
    blockedByPolicy: result.blockedByPolicy,
  };
}

/** Install any catalog entry */
export async function installCatalogEntry(
  workspaceRoot: string,
  registryId: string,
  entry: CatalogEntry,
  options: Pick<InstallPluginOptions, 'scan' | 'acceptScan' | 'policy'> & { configDir?: string } = {},
): Promise<CatalogInstallResult> {
  if (entry.kind === 'plugin') return installCatalogPlugin(workspaceRoot, registryId, entry, options);
  try {
    return addCatalogConnector(workspaceRoot, registryId, entry);
  } catch (e) {
    return { success: false, kind: entry.kind, error: e instanceof Error ? e.message : String(e) };
  }
}

/** The catalog with each entry's state in a workspace (installed, update available) */
export function buildCatalogListing(workspaceRoot: string, registries: LoadedRegistry[]): CatalogListing {
  const plugins = readPluginState(workspaceRoot).plugins;
  const sources = catalogSourceSlugs(workspaceRoot);
  const entries: CatalogListingEntry[] = [];
  for (const registry of registries) {
    for (const entry of registry.entries) {
      const item: CatalogListingEntry = {
        entry,
        registryId: registry.status.id,
        registryName: registry.status.name,
        installed: false,
      };
      if (entry.kind === 'plugin') {
        const byOrigin = Object.entries(plugins).find(([, r]) => r.catalog?.registryId === registry.status.id && r.catalog.entryId === entry.id);
        const name = byOrigin?.[0] ?? entry.pluginName ?? entry.id;
        const record = plugins[name];
        if (record && existsSync(getPluginPath(workspaceRoot, name))) {
          item.installed = true;
          item.installedAs = name;
          item.updateAvailable = record.update?.status === 'available';
        }
      } else {
        const slug = sources.get(catalogKey(registry.status.id, entry.id));
        if (slug) {
          item.installed = true;
          item.installedAs = slug;
        }
      }
      entries.push(item);
    }
  }
  return { entries, registries: registries.map(r => r.status) };
}
