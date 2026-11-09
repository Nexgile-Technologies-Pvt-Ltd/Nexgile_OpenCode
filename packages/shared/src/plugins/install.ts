/**
 * Plugin install, register, enable, customize and uninstall.
 *
 * Every way a plugin arrives ends in installPluginFromFolder: a local folder
 * today; the catalog (#63), uploads and marketplaces (#64) download or unpack
 * into a temporary folder and call it with their own `source`. A security
 * scanner (#66) plugs in through `options.scan`, which sees the staged copy
 * before anything is moved into the workspace.
 */

import { createHash } from 'crypto';
import { cpSync, existsSync, mkdirSync, readFileSync, readdirSync, renameSync, rmSync, statSync } from 'fs';
import { basename, join, relative } from 'path';
import { invalidateSkillsCache } from '../skills/storage.ts';
import { readPluginManifest } from './manifest.ts';
import { getPluginPath, getWorkspacePluginsPath, isValidPluginName, PLUGIN_STAGING_DIR, toPluginName } from './paths.ts';
import { invalidatePluginsCache, loadInstalledPlugin, validatePluginDir } from './loader.ts';
import { removePluginSources, setPluginSourcesEnabled, syncPluginSources } from './sources.ts';
import { getPluginRecord, updatePluginRecord } from './state.ts';
import type {
  LoadedPlugin,
  PluginCustomization,
  PluginCatalogOrigin,
  PluginCustomizationPatch,
  PluginInstallRecord,
  PluginInstallResult,
  PluginInstallSource,
  PluginIssue,
  PluginScanResult,
} from './types.ts';

/** Folders never copied from a plugin source */
const SKIPPED_ENTRIES = new Set(['.git', 'node_modules', '.DS_Store']);

export interface InstallPluginOptions {
  /** Where the plugin came from (default: the local folder) */
  source?: PluginInstallSource;
  /** Replace an installed plugin of the same name, keeping its customization and sources */
  overwrite?: boolean;
  /** Pre-install check of the staged copy; `allowed: false` stops the install (#66) */
  scan?: (stagedPath: string) => Promise<PluginScanResult> | PluginScanResult;
  /** The catalog entry this install comes from (#63) */
  catalog?: PluginCatalogOrigin;
  /** Required plugin name: the install fails when the folder holds another plugin (catalog entries, updates) */
  expectedName?: string;
}

function invalidateCaches(workspaceRoot: string): void {
  invalidatePluginsCache(workspaceRoot);
  invalidateSkillsCache();
}

/** Stable hash of a plugin's files (paths and contents), to spot local edits before an update */
export function computePluginContentHash(pluginRoot: string): string {
  const hash = createHash('sha256');
  const walk = (dir: string) => {
    let entries: string[];
    try {
      entries = readdirSync(dir).sort();
    } catch {
      return;
    }
    for (const entry of entries) {
      if (SKIPPED_ENTRIES.has(entry)) continue;
      const path = join(dir, entry);
      const stat = statSync(path);
      if (stat.isDirectory()) {
        walk(path);
      } else if (stat.isFile()) {
        hash.update(relative(pluginRoot, path).split('\\').join('/'));
        hash.update('\0');
        hash.update(readFileSync(path));
        hash.update('\0');
      }
    }
  };
  walk(pluginRoot);
  return hash.digest('hex');
}

function failure(error: string, issues: PluginIssue[] = []): PluginInstallResult {
  return { success: false, error, issues };
}

/**
 * Install a plugin from a folder: copy it into {workspace}/plugins/{name},
 * validate, scan, register it and create its sources.
 */
export async function installPluginFromFolder(
  workspaceRoot: string,
  folderPath: string,
  options: InstallPluginOptions = {},
): Promise<PluginInstallResult> {
  if (!existsSync(folderPath) || !statSync(folderPath).isDirectory()) {
    return failure(`Folder not found: ${folderPath}`);
  }

  const { declaredName } = readPluginManifest(folderPath);
  const name = declaredName ?? toPluginName(basename(folderPath));
  if (!isValidPluginName(name)) {
    return failure(`Invalid plugin name "${name}": use lowercase letters, digits and hyphens`);
  }
  if (options.expectedName && options.expectedName !== name) {
    return failure(`Expected the plugin "${options.expectedName}" but found "${name}"`);
  }

  const target = getPluginPath(workspaceRoot, name);
  const existing = existsSync(target);
  if (existing && !options.overwrite) {
    return failure(`A plugin named "${name}" is already installed`);
  }

  // Stage the copy under plugins/.staging/{name} so the folder name matches the plugin name
  const stagingRoot = join(getWorkspacePluginsPath(workspaceRoot), PLUGIN_STAGING_DIR);
  const staged = join(stagingRoot, name);
  rmSync(staged, { recursive: true, force: true });
  mkdirSync(stagingRoot, { recursive: true });
  try {
    cpSync(folderPath, staged, {
      recursive: true,
      filter: (src) => !SKIPPED_ENTRIES.has(basename(src)),
    });
  } catch (e) {
    rmSync(staged, { recursive: true, force: true });
    return failure(`Could not copy the plugin: ${e instanceof Error ? e.message : String(e)}`);
  }

  const cleanup = () => rmSync(staged, { recursive: true, force: true });

  const validation = validatePluginDir(staged);
  if (!validation.valid) {
    cleanup();
    return failure('The plugin is not valid', validation.issues);
  }

  const issues: PluginIssue[] = [...validation.issues];
  if (options.scan) {
    const scan = await options.scan(staged);
    issues.push(...scan.findings);
    if (!scan.allowed) {
      cleanup();
      return failure('The plugin was blocked by the security scan', issues);
    }
  }

  const contentHash = computePluginContentHash(staged);
  if (existing) rmSync(target, { recursive: true, force: true });
  renameSync(staged, target);

  const previous = getPluginRecord(workspaceRoot, name);
  const { manifest } = readPluginManifest(target);
  const enabled = previous?.enabled ?? true;
  const sync = syncPluginSources(workspaceRoot, name, target, manifest, previous?.sourceSlugs, enabled);
  issues.push(...sync.issues);

  const now = Date.now();
  updatePluginRecord(workspaceRoot, name, () => ({
    enabled,
    installedAt: previous?.installedAt ?? now,
    updatedAt: now,
    source: options.source ?? { type: 'local', path: folderPath },
    version: manifest.version,
    contentHash,
    sourceSlugs: sync.sourceSlugs,
    customization: previous?.customization,
    catalog: options.catalog ?? previous?.catalog,
  }));

  invalidateCaches(workspaceRoot);
  const plugin = loadInstalledPlugin(workspaceRoot, name) ?? undefined;
  return { success: true, plugin, issues };
}

/**
 * Register a plugin folder that already sits in {workspace}/plugins/{name}
 * (the agent's "create plugin" flow, or a manual copy): validate it, create its
 * sources and record it. Safe to call again after edits.
 */
export function registerPlugin(
  workspaceRoot: string,
  name: string,
  source: PluginInstallSource = { type: 'created' },
): PluginInstallResult {
  if (!isValidPluginName(name)) return failure(`Invalid plugin name "${name}"`);
  const pluginRoot = getPluginPath(workspaceRoot, name);
  if (!existsSync(pluginRoot)) return failure(`Plugin folder not found: ${pluginRoot}`);

  const validation = validatePluginDir(pluginRoot);
  if (!validation.valid) return failure('The plugin is not valid', validation.issues);

  const previous = getPluginRecord(workspaceRoot, name);
  const { manifest } = readPluginManifest(pluginRoot);
  const enabled = previous?.enabled ?? true;
  const sync = syncPluginSources(workspaceRoot, name, pluginRoot, manifest, previous?.sourceSlugs, enabled);

  const now = Date.now();
  updatePluginRecord(workspaceRoot, name, () => ({
    ...previous,
    enabled,
    installedAt: previous?.installedAt ?? now,
    updatedAt: now,
    source: previous?.source ?? source,
    version: manifest.version,
    contentHash: computePluginContentHash(pluginRoot),
    sourceSlugs: sync.sourceSlugs,
  }));

  invalidateCaches(workspaceRoot);
  return {
    success: true,
    plugin: loadInstalledPlugin(workspaceRoot, name) ?? undefined,
    issues: [...validation.issues, ...sync.issues],
  };
}

/** Remove a plugin: its folder, the sources it created and its record */
export function uninstallPlugin(workspaceRoot: string, name: string): { removed: boolean; removedSources: string[] } {
  if (!isValidPluginName(name)) return { removed: false, removedSources: [] };
  const record = getPluginRecord(workspaceRoot, name);
  const removedSources = removePluginSources(workspaceRoot, name, record?.sourceSlugs);
  const pluginRoot = getPluginPath(workspaceRoot, name);
  const existed = existsSync(pluginRoot);
  rmSync(pluginRoot, { recursive: true, force: true });
  updatePluginRecord(workspaceRoot, name, () => undefined);
  invalidateCaches(workspaceRoot);
  return { removed: existed || !!record, removedSources };
}

function ensureRecord(workspaceRoot: string, name: string, record: PluginInstallRecord | undefined): PluginInstallRecord {
  if (record) return record;
  const now = Date.now();
  return { enabled: true, installedAt: now, updatedAt: now, source: { type: 'created' } };
}

/** Turn a plugin on or off. Its sources follow; turning on recreates missing ones. */
export function setPluginEnabled(workspaceRoot: string, name: string, enabled: boolean): LoadedPlugin | null {
  const pluginRoot = getPluginPath(workspaceRoot, name);
  if (!isValidPluginName(name) || !existsSync(pluginRoot)) return null;
  let record = ensureRecord(workspaceRoot, name, getPluginRecord(workspaceRoot, name));
  if (enabled) {
    const { manifest } = readPluginManifest(pluginRoot);
    const sync = syncPluginSources(workspaceRoot, name, pluginRoot, manifest, record.sourceSlugs, true);
    record = { ...record, sourceSlugs: sync.sourceSlugs };
  }
  setPluginSourcesEnabled(workspaceRoot, name, record.sourceSlugs, enabled);
  updatePluginRecord(workspaceRoot, name, () => ({ ...record, enabled, updatedAt: Date.now() }));
  invalidateCaches(workspaceRoot);
  return loadInstalledPlugin(workspaceRoot, name);
}

function normalizeList(list: string[] | undefined): string[] | undefined {
  if (!list) return undefined;
  return Array.from(new Set(list.map(v => v.trim()).filter(Boolean)));
}

/** Change a plugin's customization (keywords, activation, parts turned off) */
export function updatePluginCustomization(
  workspaceRoot: string,
  name: string,
  patch: PluginCustomizationPatch,
): LoadedPlugin | null {
  const pluginRoot = getPluginPath(workspaceRoot, name);
  if (!isValidPluginName(name) || !existsSync(pluginRoot)) return null;
  const record = ensureRecord(workspaceRoot, name, getPluginRecord(workspaceRoot, name));
  const next: PluginCustomization = { ...record.customization };
  for (const key of Object.keys(patch) as (keyof PluginCustomization)[]) {
    const value = patch[key];
    if (value === null || value === undefined) {
      delete next[key];
    } else if (key === 'activation') {
      next.activation = value as PluginCustomization['activation'];
    } else {
      next[key] = normalizeList(value as string[]);
    }
  }
  const customization = Object.keys(next).length > 0 ? next : undefined;
  updatePluginRecord(workspaceRoot, name, () => ({ ...record, customization, updatedAt: Date.now() }));
  invalidateCaches(workspaceRoot);
  return loadInstalledPlugin(workspaceRoot, name);
}
