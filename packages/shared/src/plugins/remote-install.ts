/**
 * Plugin installs from outside the workspace (#63, KR-122, CW-26): a Git
 * repository (GitHub URL, clone URL or local repository), an uploaded `.zip`
 * or `.plugin` file, plus update checks and updates from the recorded source.
 *
 * Each path ends in installPluginFromFolder, so validation, the security scan
 * hook (#66) and source creation stay in one place.
 */

import { existsSync, renameSync, statSync } from 'fs';
import { basename, dirname, extname, join } from 'path';
import { findPluginRoot, findSkillRoot, hasPluginManifest, isPluginArchiveName, unpackPluginArchive } from './archive.ts';
import { cloneGitPlugin, getRemoteCommit, parseGitPluginUrl, type GitPluginLocation } from './git.ts';
import { computePluginContentHash, installPluginFromFolder, type InstallPluginOptions } from './install.ts';
import { loadInstalledPlugin } from './loader.ts';
import { getPluginPath, isValidPluginName, toPluginName } from './paths.ts';
import { getPluginRecord, readPluginState, updatePluginRecord } from './state.ts';
import type { PluginInstallResult, PluginUpdateInfo, PluginUpdateStatus } from './types.ts';
import { installSkillFromFolder, isSkillFolder } from '../skills/install.ts';

type ExtraOptions = Pick<InstallPluginOptions, 'scan' | 'catalog' | 'expectedName' | 'overwrite' | 'acceptScan' | 'policy'>;

/** The plugin or standalone skill (#66) found in a folder */
interface PackageRoot {
  kind: 'plugin' | 'skill';
  root: string;
}

function findPackageRoot(dir: string): PackageRoot | null {
  const plugin = findPluginRoot(dir);
  if (plugin && hasPluginManifest(plugin)) return { kind: 'plugin', root: plugin };
  const skill = findSkillRoot(dir);
  if (skill) return { kind: 'skill', root: skill };
  return plugin ? { kind: 'plugin', root: plugin } : null;
}

function isStandaloneSkill(dir: string): boolean {
  return isSkillFolder(dir) && !hasPluginManifest(dir);
}

/** Install a standalone skill found in a package; catalog entries and updates expect a plugin */
function installSkill(workspaceRoot: string, folder: string, slug: string, options: ExtraOptions): PluginInstallResult {
  if (options.expectedName) return failure(`Expected the plugin "${options.expectedName}", found a skill`);
  return installSkillFromFolder(workspaceRoot, folder, {
    slug,
    overwrite: options.overwrite,
    acceptScan: options.acceptScan,
    policy: options.policy,
  });
}

/**
 * Install a local folder: a plugin, or a standalone skill when the folder has
 * a SKILL.md and no plugin manifest (#66).
 */
export async function installPackageFromFolder(
  workspaceRoot: string,
  folderPath: string,
  options: InstallPluginOptions = {},
): Promise<PluginInstallResult> {
  if (existsSync(folderPath) && isStandaloneSkill(folderPath)) {
    return installSkill(workspaceRoot, folderPath, basename(folderPath), options);
  }
  return installPluginFromFolder(workspaceRoot, folderPath, options);
}

function failure(error: string): PluginInstallResult {
  return { success: false, error, issues: [] };
}

function message(e: unknown): string {
  return e instanceof Error ? e.message : String(e);
}

/**
 * Install a plugin from a Git repository. `input` is what the user typed: a
 * GitHub page URL (`/tree/{ref}/{path}` picks a folder), a clone URL or a local
 * repository path.
 */
export async function installPluginFromGit(
  workspaceRoot: string,
  input: string | GitPluginLocation,
  options: ExtraOptions = {},
): Promise<PluginInstallResult> {
  let location: GitPluginLocation;
  try {
    location = typeof input === 'string' ? parseGitPluginUrl(input) : parseGitPluginUrl(input.url, input);
  } catch (e) {
    return failure(message(e));
  }

  let clone;
  try {
    clone = await cloneGitPlugin(location);
  } catch (e) {
    return failure(`Could not clone ${location.url}: ${message(e)}`);
  }
  try {
    const found = location.path
      ? { kind: isStandaloneSkill(clone.pluginDir) ? 'skill' as const : 'plugin' as const, root: clone.pluginDir }
      : findPackageRoot(clone.pluginDir);
    if (!found) {
      return failure('No single plugin or skill found in the repository. Add the folder to the URL (…/tree/{branch}/{folder}).');
    }
    const root = found.root;
    if (found.kind === 'skill') {
      const slug = root !== clone.dir ? basename(root) : basename(location.path ?? location.url).replace(/\.git$/i, '');
      return installSkill(workspaceRoot, root, slug, options);
    }
    // A plugin without a manifest is named after its folder: use the repository or folder name
    const folder = hasPluginManifest(root) || root !== clone.dir
      ? root
      : renameTo(root, toPluginName(basename(location.path ?? location.url).replace(/\.git$/i, '')));
    return await installPluginFromFolder(workspaceRoot, folder, {
      ...options,
      source: { type: 'git', url: location.url, ref: location.ref, path: location.path, commit: clone.commit },
    });
  } finally {
    clone.cleanup();
  }
}

/** Move a folder next to itself under a new name (so the plugin name follows) */
function renameTo(folder: string, name: string): string {
  if (!name || !isValidPluginName(name)) return folder;
  const target = join(dirname(folder), name);
  if (target === folder || existsSync(target)) return folder;
  renameSync(folder, target);
  return target;
}

/** Install an uploaded `.zip` / `.plugin` file */
export async function installPluginFromArchive(
  workspaceRoot: string,
  fileName: string,
  bytes: Uint8Array,
  options: ExtraOptions = {},
): Promise<PluginInstallResult> {
  const name = basename(fileName || '');
  if (!isPluginArchiveName(name)) return failure('Choose a .zip or .plugin file');
  let unpacked;
  try {
    unpacked = unpackPluginArchive(bytes);
  } catch (e) {
    return failure(message(e));
  }
  try {
    const found = findPackageRoot(unpacked.dir);
    if (!found) return failure('No plugin or skill found in the file: it needs a .claude-plugin/plugin.json, plugin.json or SKILL.md');
    const root = found.root;
    if (found.kind === 'skill') {
      return installSkill(workspaceRoot, root, root !== unpacked.dir ? basename(root) : basename(name, extname(name)), options);
    }
    const folder = hasPluginManifest(root) || root !== unpacked.dir
      ? root
      : renameTo(root, toPluginName(basename(name, extname(name))));
    return await installPluginFromFolder(workspaceRoot, folder, { ...options, source: { type: 'upload', fileName: name } });
  } finally {
    unpacked.cleanup();
  }
}

/** Check one installed plugin's source for changes since it was installed */
async function checkRecord(workspaceRoot: string, name: string): Promise<PluginUpdateStatus> {
  const record = getPluginRecord(workspaceRoot, name);
  const checkedAt = Date.now();
  if (!record) return { name, checkedAt, status: 'unknown' };
  const source = record.source;
  try {
    if (source.type === 'git') {
      const latest = await getRemoteCommit(source.url, source.ref);
      const current = source.commit;
      return {
        name,
        checkedAt,
        current,
        latest,
        status: current && latest.toLowerCase() === current.toLowerCase() ? 'up-to-date' : 'available',
      };
    }
    if (source.type === 'local') {
      if (!existsSync(source.path) || !statSync(source.path).isDirectory()) {
        return { name, checkedAt, status: 'error', error: `Folder not found: ${source.path}` };
      }
      const hash = computePluginContentHash(source.path);
      return {
        name,
        checkedAt,
        current: record.version,
        latest: hash === record.contentHash ? record.version : 'changed',
        status: hash === record.contentHash ? 'up-to-date' : 'available',
      };
    }
  } catch (e) {
    return { name, checkedAt, status: 'error', error: message(e) };
  }
  // Uploads and plugins built in the workspace have no source to compare with
  return { name, checkedAt, status: 'unknown', current: record.version };
}

/** Check installed plugins (all, or the given names) for updates and remember the result */
export async function checkPluginUpdates(workspaceRoot: string, names?: string[]): Promise<PluginUpdateStatus[]> {
  const state = readPluginState(workspaceRoot);
  const targets = (names ?? Object.keys(state.plugins)).filter(name => state.plugins[name]);
  const results = await Promise.all(targets.map(name => checkRecord(workspaceRoot, name)));
  for (const result of results) {
    const update: PluginUpdateInfo = { checkedAt: result.checkedAt, status: result.status, latest: result.latest, error: result.error };
    updatePluginRecord(workspaceRoot, result.name, record => record ? { ...record, update } : record);
  }
  return results;
}

/**
 * Reinstall a plugin from where it came from (Git or local folder). Keeps its
 * customization, on/off state and sources. Local edits to the installed copy
 * are replaced; the result warns when there were any.
 */
export async function updatePlugin(
  workspaceRoot: string,
  name: string,
  options: Pick<InstallPluginOptions, 'scan' | 'acceptScan' | 'policy'> = {},
): Promise<PluginInstallResult> {
  const record = getPluginRecord(workspaceRoot, name);
  if (!record) return failure(`Plugin "${name}" is not installed`);
  const edited = !!record.contentHash && existsSync(getPluginPath(workspaceRoot, name))
    && computePluginContentHash(getPluginPath(workspaceRoot, name)) !== record.contentHash;

  const source = record.source;
  let result: PluginInstallResult;
  if (source.type === 'git') {
    result = await installPluginFromGit(workspaceRoot, { url: source.url, ref: source.ref, path: source.path }, {
      ...options,
      overwrite: true,
      expectedName: name,
    });
  } else if (source.type === 'local') {
    result = await installPluginFromFolder(workspaceRoot, source.path, { ...options, overwrite: true, expectedName: name, source });
  } else {
    return failure('This plugin has no source to update from. Install the new version again.');
  }
  if (result.success && edited) {
    result.issues.push({ severity: 'warning', file: '.', message: 'Local edits to the installed plugin were replaced by the update' });
  }
  if (result.success) result.plugin = loadInstalledPlugin(workspaceRoot, name) ?? result.plugin;
  return result;
}
