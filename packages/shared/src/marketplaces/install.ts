/**
 * Installing and updating plugins that live inside a marketplace repository
 * (#64): a relative `source` in marketplace.json. The folder is installed
 * through installPluginFromFolder, so validation and the security scan (#66)
 * apply as for any other install. Plugins from a separate Git repository
 * install through the Git installer instead (see catalog/install.ts).
 *
 * The plugin record remembers the marketplace, the entry and a hash of the
 * folder: after the marketplace is refreshed, a different hash is an update.
 */

import { cpSync, existsSync, mkdirSync, mkdtempSync, realpathSync, rmSync, writeFileSync } from 'fs';
import { tmpdir } from 'os';
import { basename, join } from 'path';
import { CONFIG_DIR } from '../config/paths.ts';
import { computePluginContentHash } from '../plugins/content.ts';
import { installPluginFromFolder, type InstallPluginOptions } from '../plugins/install.ts';
import { readPluginManifest } from '../plugins/manifest.ts';
import { PLUGIN_MANIFEST_FILES, PLUGIN_POWER_FILE } from '../plugins/paths.ts';
import type { PluginInstallResult, PluginInstallSource, PluginUpdateStatus } from '../plugins/types.ts';
import type { MarketplacePlugin } from './manifest.ts';
import { marketplacePluginName } from './catalog.ts';
import {
  describeMarketplaceSource,
  findMarketplace,
  marketplacePluginFolder,
  marketplaceStatus,
  readMarketplace,
  syncMarketplace,
  type ResolvedMarketplace,
} from './storage.ts';

type MarketplaceSourceRecord = Extract<PluginInstallSource, { type: 'marketplace' }>;

export type MarketplaceInstallOptions = Pick<InstallPluginOptions, 'scan' | 'catalog' | 'expectedName' | 'overwrite' | 'acceptScan' | 'policy'> & {
  configDir?: string;
};

interface LocatedPlugin {
  marketplace: ResolvedMarketplace;
  marketplaceName: string;
  commit?: string;
  plugin: MarketplacePlugin;
  folder: string;
}

/** Find a marketplace plugin's folder, or a readable reason why it cannot be used */
export function locateMarketplacePlugin(
  marketplaceId: string,
  pluginName: string,
  configDir: string = CONFIG_DIR,
  knownName?: string,
): { located: LocatedPlugin } | { error: string } {
  const marketplace = findMarketplace(marketplaceId, configDir);
  if (!marketplace) {
    return { error: `The marketplace "${knownName ?? marketplaceId}" was removed. The plugin stays installed; add the marketplace again to update it.` };
  }
  const status = marketplaceStatus(marketplace, configDir);
  if (marketplace.blocked) return { error: `Your organisation does not allow the marketplace "${status.name}"` };
  if (!marketplace.enabled) return { error: `The marketplace "${status.name}" is turned off. Turn it on to install or update its plugins.` };
  const { manifest, root, error } = readMarketplace(marketplace, configDir);
  if (!manifest) return { error: error ?? status.error ?? `The marketplace "${status.name}" has not been downloaded yet. Refresh it.` };
  const plugin = manifest.plugins.find(p => p.name === pluginName);
  if (!plugin) return { error: `"${pluginName}" is no longer listed in the marketplace "${status.name}"` };
  if (plugin.source.type !== 'relative') {
    return { error: `"${pluginName}" now comes from ${plugin.source.url}. Remove it and add it again from the Directory.` };
  }
  const folder = marketplacePluginFolder(root, plugin.source.path, marketplace.source.type);
  if (!folder) {
    return { error: `"${pluginName}": folder ${plugin.source.path || '.'} not found in the marketplace "${status.name}"` };
  }
  return { located: { marketplace, marketplaceName: status.name, commit: status.commit, plugin, folder } };
}

function hasManifestFile(folder: string): boolean {
  return [...PLUGIN_MANIFEST_FILES, PLUGIN_POWER_FILE].some(file => existsSync(join(folder, file)));
}

/** A plugin.json built from the marketplace entry, for entries whose folder has none (`strict: false`) */
export function manifestFromEntry(plugin: MarketplacePlugin, name: string): Record<string, unknown> {
  const raw = plugin.raw;
  const manifest: Record<string, unknown> = { name };
  if (plugin.description) manifest.description = plugin.description;
  if (plugin.version) manifest.version = plugin.version;
  if (plugin.author) manifest.author = { name: plugin.author };
  if (plugin.homepage) manifest.homepage = plugin.homepage;
  if (plugin.tags) manifest.keywords = plugin.tags;
  for (const key of ['commands', 'agents', 'skills', 'mcpServers', 'license'] as const) {
    if (raw[key] !== undefined) manifest[key] = raw[key];
  }
  return manifest;
}

/**
 * The folder to install: the plugin folder itself, or a temporary copy named
 * after the plugin (with a plugin.json from the entry when it has none).
 */
function prepareFolder(located: LocatedPlugin): { folder: string; cleanup: () => void } {
  const { folder, plugin } = located;
  const { declaredName } = readPluginManifest(folder);
  if (declaredName) return { folder, cleanup: () => {} };
  const name = marketplacePluginName(folder, plugin);
  const parent = mkdtempSync(join(tmpdir(), 'nexgile-marketplace-'));
  const staged = join(parent, name);
  const cleanup = () => rmSync(parent, { recursive: true, force: true });
  try {
    cpSync(realpathSync(folder), staged, { recursive: true, verbatimSymlinks: true, filter: src => basename(src) !== '.git' });
    if (!hasManifestFile(staged)) {
      mkdirSync(join(staged, '.claude-plugin'), { recursive: true });
      writeFileSync(join(staged, '.claude-plugin', 'plugin.json'), JSON.stringify(manifestFromEntry(plugin, name), null, 2));
    }
  } catch (e) {
    cleanup();
    throw e;
  }
  return { folder: staged, cleanup };
}

/** Install (or with `overwrite`, update) a plugin from a folder inside a marketplace */
export async function installMarketplacePlugin(
  workspaceRoot: string,
  marketplaceId: string,
  pluginName: string,
  options: MarketplaceInstallOptions = {},
): Promise<PluginInstallResult> {
  const { configDir, ...installOptions } = options;
  const found = locateMarketplacePlugin(marketplaceId, pluginName, configDir);
  if ('error' in found) return { success: false, error: found.error, issues: [] };
  const { located } = found;
  let prepared;
  try {
    prepared = prepareFolder(located);
  } catch (e) {
    return { success: false, error: `Could not read the plugin: ${e instanceof Error ? e.message : String(e)}`, issues: [] };
  }
  try {
    const source: MarketplaceSourceRecord = {
      type: 'marketplace',
      marketplace: located.marketplace.id,
      marketplaceName: located.marketplaceName,
      url: describeMarketplaceSource(located.marketplace.source),
      plugin: located.plugin.name,
      path: located.plugin.source.type === 'relative' ? located.plugin.source.path : undefined,
      sourceHash: computePluginContentHash(located.folder),
      ...(located.commit ? { commit: located.commit } : {}),
    };
    return await installPluginFromFolder(workspaceRoot, prepared.folder, { ...installOptions, source });
  } finally {
    prepared.cleanup();
  }
}

/**
 * Check a marketplace plugin for an update: refresh its marketplace (once per
 * check, through `refreshed`), then compare the folder with what was installed.
 */
export async function checkMarketplacePlugin(
  name: string,
  source: MarketplaceSourceRecord,
  options: { configDir?: string; refreshed?: Map<string, Promise<void>>; version?: string; contentHash?: string } = {},
): Promise<PluginUpdateStatus> {
  const configDir = options.configDir ?? CONFIG_DIR;
  const checkedAt = Date.now();
  const marketplace = findMarketplace(source.marketplace, configDir);
  if (marketplace && marketplace.enabled && !marketplace.blocked) {
    const refreshed = options.refreshed ?? new Map<string, Promise<void>>();
    let pending = refreshed.get(marketplace.id);
    if (!pending) {
      pending = syncMarketplace(marketplace, { refresh: true, configDir });
      refreshed.set(marketplace.id, pending);
    }
    await pending;
    const refreshError = marketplaceStatus(marketplace, configDir).error;
    if (refreshError) return { name, checkedAt, status: 'error', error: refreshError, current: options.version };
  }
  const found = locateMarketplacePlugin(source.marketplace, source.plugin ?? name, configDir, source.marketplaceName);
  if ('error' in found) return { name, checkedAt, status: 'error', error: found.error, current: options.version };
  const hash = computePluginContentHash(found.located.folder);
  const installed = source.sourceHash ?? options.contentHash;
  if (hash === installed) return { name, checkedAt, status: 'up-to-date', current: options.version, latest: options.version };
  return { name, checkedAt, status: 'available', current: options.version, latest: found.located.plugin.version ?? 'changed' };
}
