/**
 * Plugin install, register, enable, customize and uninstall.
 *
 * Every way a plugin arrives ends in installPluginFromFolder: a local folder
 * today; the catalog (#63), uploads and marketplaces (#64) download or unpack
 * into a temporary folder and call it with their own `source`. The security
 * scan (#66) runs on the staged copy before anything is moved into the
 * workspace: findings to review stop the install until the user accepts that
 * exact content (`acceptScan`). `options.scan` adds an extra scanner.
 */

import { existsSync, mkdirSync, realpathSync, renameSync, rmSync, statSync } from 'fs';
import { basename, join } from 'path';
import { invalidateSkillsCache } from '../skills/storage.ts';
import { cpSync } from '../utils/guarded-fs.ts';
import { mirrorFolder } from '../utils/mirror-folder.ts';
import { computePluginContentHash, readPluginContent, SKIPPED_PLUGIN_ENTRIES } from './content.ts';
import { readPluginManifest } from './manifest.ts';
import { getPluginPath, getWorkspacePluginsPath, isValidPluginName, PLUGIN_STAGING_DIR, toPluginName } from './paths.ts';
import { invalidatePluginsCache, loadInstalledPlugin, validatePluginDir } from './loader.ts';
import { findPluginFolder, listPluginFolders, type PluginFolder } from './roots.ts';
import { heldBackSentence, installRefusal, isCopyReady, listedPlugin, pluginRules, type ListedPlugin } from './rules.ts';
import { declaredPluginSources, removePluginSources, setPluginSourcesEnabled, syncPluginSources } from './sources.ts';
import { getPluginRecord, updatePluginRecord } from './state.ts';
import { linksOut } from '../security-scan/package-links.ts';
import { decideScan, scanPackage } from '../security-scan/scanner.ts';
import { readScanPolicy } from '../security-scan/policy.ts';
import type { ScanPolicy, SecurityScanReport } from '../security-scan/types.ts';
import type {
  LoadedPlugin,
  OrganizationPlugins,
  PluginCustomization,
  PluginCatalogOrigin,
  PluginCustomizationPatch,
  PluginInstallRecord,
  PluginInstallResult,
  PluginInstallSource,
  PluginIssue,
  PluginScanResult,
} from './types.ts';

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
  /** Content hash of a scan report the user reviewed and accepted ("Install anyway") (#66) */
  acceptScan?: string;
  /** Scan policy (default: the organization's managed policy) */
  policy?: ScanPolicy;
}

/**
 * Check a scan against the policy and what the user accepted. Returns the
 * result to give back when the install must stop, or null to go on.
 */
export function gateOnScan(
  scan: SecurityScanReport,
  options: Pick<InstallPluginOptions, 'acceptScan' | 'policy'>,
  issues: PluginIssue[],
): PluginInstallResult | null {
  const decision = decideScan(scan, options.policy ?? readScanPolicy());
  if (decision.blocked && !decision.overrideAllowed) {
    return {
      success: false,
      error: 'Blocked by your organisation\'s security policy: the security scan found critical issues',
      issues,
      scan,
      // The review still shows the findings, without "Install anyway"
      needsReview: true,
      blockedByPolicy: true,
    };
  }
  if (decision.requiresReview && options.acceptScan !== scan.contentHash) {
    return { success: false, error: 'Review the security scan findings before installing', issues, scan, needsReview: true };
  }
  return null;
}

function invalidateCaches(workspaceRoot: string): void {
  invalidatePluginsCache(workspaceRoot);
  invalidateSkillsCache();
}

/** Why a plugin or a skill is not copied: its links would give whoever reads it a file of this computer. */
export const linksOutSentence = (what: 'plugin' | 'skill', links: readonly string[]): string =>
  `This ${what} has links that lead out of its folder: ${links.join(', ')}. Nothing was installed. Ask who made it to put the files themselves there.`;

function failure(error: string, issues: PluginIssue[] = []): PluginInstallResult {
  return { success: false, error, issues };
}

/** Why the rules of an organisation (CTL-14) do not let these files be a plugin here. `source`: where they come from, or are said to. */
function refusalOf(workspaceRoot: string, name: string, path: string, source: PluginInstallSource): string | undefined {
  return installRefusal(workspaceRoot, { name, path, record: { enabled: true, installedAt: 0, updatedAt: 0, source } }, () => readPluginContent(path).hash);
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

  // The folder itself, also when a link leads to it: a link in its place would stay one, to files that nobody looked at
  const folder = realpathSync(folderPath);
  const leadingOut = linksOut(folder);
  if (leadingOut.length > 0) return failure(linksOutSentence('plugin', leadingOut));
  const { declaredName } = readPluginManifest(folder);
  const name = declaredName ?? toPluginName(basename(folderPath));
  if (!isValidPluginName(name)) {
    return failure(`Invalid plugin name "${name}": use lowercase letters, digits and hyphens`);
  }
  if (options.expectedName && options.expectedName !== name) {
    return failure(`Expected the plugin "${options.expectedName}" but found "${name}"`);
  }

  const source = options.source ?? { type: 'local', path: folderPath };
  const refusal = refusalOf(workspaceRoot, name, folderPath, source);
  if (refusal) return failure(refusal);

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
    cpSync(folder, staged, {
      recursive: true,
      // A link to a file beside it still leads there, and not to where it was copied from
      verbatimSymlinks: true,
      filter: (src) => !SKIPPED_PLUGIN_ENTRIES.has(basename(src)),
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
  const securityScan = scanPackage(staged, { kind: 'plugin', name });
  const stop = gateOnScan(securityScan, options, issues);
  if (stop) {
    cleanup();
    return stop;
  }
  if (options.scan) {
    const scan = await options.scan(staged);
    issues.push(...scan.findings);
    if (!scan.allowed) {
      cleanup();
      return failure('The plugin was blocked by the security scan', issues);
    }
  }

  const contentHash = computePluginContentHash(staged);
  if (existing) {
    // Changed in place: on Windows a folder something watches (Claude Code sync watches each plugin
    // folder) cannot be deleted and replaced while that handle is open (EPERM)
    mirrorFolder(staged, target);
    cleanup();
  } else {
    renameSync(staged, target);
  }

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
    source,
    version: manifest.version,
    contentHash,
    sourceSlugs: sync.sourceSlugs,
    customization: previous?.customization,
    catalog: options.catalog ?? previous?.catalog,
    scan: securityScan,
    scanAccepted: securityScan.verdict !== 'clean' ? true : undefined,
  }));

  invalidateCaches(workspaceRoot);
  const plugin = loadInstalledPlugin(workspaceRoot, name) ?? undefined;
  return { success: true, kind: 'plugin', plugin, issues, scan: securityScan };
}

/**
 * Register a plugin folder that already sits in {workspace}/plugins/{name}
 * (the agent's "create plugin" flow, or a manual copy): validate it, scan it,
 * create its sources and record it. Safe to call again after edits.
 *
 * When the scan has findings to review, the plugin is recorded but stays off
 * with `review: 'pending'` until the user approves it (approvePluginReview).
 */
export function registerPlugin(
  workspaceRoot: string,
  name: string,
  source: PluginInstallSource = { type: 'created' },
  options: { policy?: ScanPolicy } = {},
): PluginInstallResult {
  if (!isValidPluginName(name)) return failure(`Invalid plugin name "${name}"`);
  const pluginRoot = getPluginPath(workspaceRoot, name);
  if (!existsSync(pluginRoot)) return failure(`Plugin folder not found: ${pluginRoot}`);
  const leadingOut = linksOut(pluginRoot);
  if (leadingOut.length > 0) return failure(linksOutSentence('plugin', leadingOut));

  const validation = validatePluginDir(pluginRoot);
  if (!validation.valid) return failure('The plugin is not valid', validation.issues);

  const previous = getPluginRecord(workspaceRoot, name);
  const refusal = refusalOf(workspaceRoot, name, pluginRoot, previous?.source ?? source);
  if (refusal) return failure(refusal);
  const securityScan = scanPackage(pluginRoot, { kind: 'plugin', name });
  const alreadyAccepted = !!previous?.scanAccepted && previous.scan?.contentHash === securityScan.contentHash;
  const needsReview = securityScan.verdict !== 'clean' && !alreadyAccepted;
  const decision = decideScan(securityScan, options.policy ?? readScanPolicy());

  const { manifest } = readPluginManifest(pluginRoot);
  const enabled = needsReview ? false : previous?.review === 'pending' ? true : previous?.enabled ?? true;
  const sync = syncPluginSources(workspaceRoot, name, pluginRoot, manifest, previous?.sourceSlugs, enabled);
  setPluginSourcesEnabled(workspaceRoot, name, sync.sourceSlugs, enabled);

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
    scan: securityScan,
    scanAccepted: alreadyAccepted || undefined,
    review: needsReview ? 'pending' : undefined,
  }));

  invalidateCaches(workspaceRoot);
  return {
    success: true,
    kind: 'plugin',
    plugin: loadInstalledPlugin(workspaceRoot, name) ?? undefined,
    issues: [...validation.issues, ...sync.issues],
    scan: securityScan,
    needsReview,
    blockedByPolicy: needsReview && decision.blocked && !decision.overrideAllowed ? true : undefined,
  };
}

/**
 * Approve a plugin whose scan is waiting for review (agent-built plugins) and
 * turn it on. `contentHash` must match the reviewed report; the files are
 * scanned again so a change after the review needs a new review.
 */
export function approvePluginReview(
  workspaceRoot: string,
  name: string,
  contentHash: string,
  options: { policy?: ScanPolicy } = {},
): LoadedPlugin {
  const pluginRoot = getPluginPath(workspaceRoot, name);
  const record = getPluginRecord(workspaceRoot, name);
  if (!isValidPluginName(name) || !existsSync(pluginRoot) || !record) throw new Error(`Plugin "${name}" is not installed`);
  const heldBack = findPluginFolder(workspaceRoot, name)?.heldBack;
  if (heldBack) throw new Error(heldBackSentence(name, heldBack));
  const securityScan = scanPackage(pluginRoot, { kind: 'plugin', name });
  if (securityScan.contentHash !== contentHash) {
    updatePluginRecord(workspaceRoot, name, r => r ? { ...r, scan: securityScan, review: 'pending', enabled: false } : r);
    invalidateCaches(workspaceRoot);
    throw new Error('The plugin changed since the review. Review the new findings.');
  }
  const decision = decideScan(securityScan, options.policy ?? readScanPolicy());
  if (decision.blocked && !decision.overrideAllowed) {
    throw new Error("Your organisation's security policy does not allow plugins with critical findings");
  }
  updatePluginRecord(workspaceRoot, name, r => r ? { ...r, scan: securityScan, scanAccepted: true, review: undefined } : r);
  const plugin = setPluginEnabled(workspaceRoot, name, true);
  if (!plugin) throw new Error(`Plugin "${name}" is not installed`);
  return plugin;
}

/** Remove a plugin: its folder, the sources it created and its record */
export function uninstallPlugin(workspaceRoot: string, name: string): { removed: boolean; removedSources: string[] } {
  if (!isValidPluginName(name)) return { removed: false, removedSources: [] };
  mayChange(findPluginFolder(workspaceRoot, name));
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

/** What an organisation gives to everybody is nobody's here to change (CTL-14) */
function mayChange(plugin: PluginFolder | undefined): void {
  if (plugin?.listed?.isGiven) throw new Error(`${plugin.listed.organization} gives "${plugin.name}" to everybody: it cannot be changed here.`);
}

/**
 * Install a plugin from the list of the organisation (CTL-14): only that it is wanted here is written down. Its files stay the organisation's copy, which
 * the host keeps up to date, so a new version that an administrator takes over is used here too.
 */
export function installListedPlugin(workspaceRoot: string, name: string, options: Pick<InstallPluginOptions, 'overwrite'> = {}): PluginInstallResult {
  const found = isValidPluginName(name) ? listedPlugin(workspaceRoot, name) : null;
  if (!found) return failure(`"${name}" is not on the list of your organisation`);
  const { plugin: { id, standing, version }, organization } = found;
  const previous = findPluginFolder(workspaceRoot, name);
  if (standing === 'everybody' || previous?.record?.source.type === 'organization') return failure(`A plugin named "${name}" is already installed`);
  const own = getPluginPath(workspaceRoot, name);
  if (existsSync(own)) {
    if (!options.overwrite) return failure(`A plugin named "${name}" is already installed`);
    rmSync(own, { recursive: true, force: true });
  }
  const now = Date.now();
  updatePluginRecord(workspaceRoot, name, (before) => ({
    enabled: true, installedAt: now, updatedAt: now, source: { type: 'organization', id, organization }, ...(version && { version }), sourceSlugs: before?.sourceSlugs, customization: before?.customization,
  }));
  const { issues } = alignListedPlugins(workspaceRoot);
  invalidateCaches(workspaceRoot);
  return { success: true, kind: 'plugin', plugin: loadInstalledPlugin(workspaceRoot, name) ?? undefined, issues };
}

/** The same for a person who waits for it: the copy is fetched when it is not here yet. */
export async function installFromList(workspaceRoot: string, name: string, options: Pick<InstallPluginOptions, 'overwrite'> = {}): Promise<PluginInstallResult> {
  const found = isValidPluginName(name) ? listedPlugin(workspaceRoot, name) : null;
  if (found && !(await isCopyReady(found.plugin))) return failure(heldBackSentence(name, { why: 'missing', by: found.organization }));
  return installListedPlugin(workspaceRoot, name, options);
}

/** What an organisation lets this workspace use of plugins, and its list; null where nobody says anything (CTL-14) */
export function organizationPlugins(workspaceRoot: string): OrganizationPlugins | null {
  const rules = pluginRules(workspaceRoot);
  if (!rules) return null;
  const isInstalled = ({ name, standing }: ListedPlugin) => standing === 'everybody' || getPluginRecord(workspaceRoot, name)?.source.type === 'organization';
  return {
    organization: rules.organization,
    which: rules.which,
    ...(rules.unknown && { unknown: true as const }),
    plugins: rules.which === 'none' ? [] : rules.plugins.map((one) => ({ name: one.name, description: one.description, version: one.version, standing: one.standing, isInstalled: isInstalled(one) })),
  };
}

/**
 * Brings the sources of the plugins that an organisation gives out in line with the versions that it has now (CTL-14). The host calls it when its list or a
 * copy changed. `forSome`: plugins that are there for some chats only, by a set of rules: their sources have to lie here too.
 */
export function alignListedPlugins(workspaceRoot: string, forSome: readonly string[] = []): { changed: string[]; issues: PluginIssue[] } {
  const changed: string[] = [];
  const issues: PluginIssue[] = [];
  const noted = (name: string) => getPluginRecord(workspaceRoot, name);
  for (const name of forSome) {
    const found = listedPlugin(workspaceRoot, name);
    if (!found || noted(name)) continue;
    // Off, so that only the chats of that set have it
    const now = Date.now();
    updatePluginRecord(workspaceRoot, name, () => ({ enabled: false, installedAt: now, updatedAt: now, source: { type: 'organization', id: found.plugin.id, organization: found.organization } }));
  }
  for (const { name, path, heldBack, listed, record } of listPluginFolders(workspaceRoot)) {
    if (heldBack || (!listed && !record?.declaredSources)) continue;
    const { manifest } = readPluginManifest(path);
    const declared = declaredPluginSources(path, manifest);
    const before = noted(name);
    const isSame = JSON.stringify(Object.entries(declared).sort()) === JSON.stringify(Object.entries(before?.declaredSources ?? {}).sort());
    if (before && isSame && before.version === manifest.version) continue;
    // The sign-in of a source goes with it: a key must not go to an address that nobody gave it to
    const other = Object.fromEntries(Object.entries(before?.sourceSlugs ?? {}).filter(([key]) => before?.declaredSources?.[key] !== declared[key]));
    removePluginSources(workspaceRoot, name, other);
    const isOn = listed ? listed.isGiven || forSome.includes(name) || before?.enabled !== false : before?.enabled ?? true;
    const sync = syncPluginSources(workspaceRoot, name, path, manifest, before?.sourceSlugs, isOn);
    setPluginSourcesEnabled(workspaceRoot, name, sync.sourceSlugs, isOn);
    issues.push(...sync.issues);
    const now = Date.now();
    updatePluginRecord(workspaceRoot, name, () => ({
      ...(before ?? { enabled: true, installedAt: now, source: { type: 'organization', id: listed!.id, organization: listed!.organization } }),
      updatedAt: now,
      version: manifest.version,
      sourceSlugs: sync.sourceSlugs,
      ...(listed ? { declaredSources: declared } : { declaredSources: undefined }),
    }));
    changed.push(name);
  }
  if (changed.length > 0) invalidateCaches(workspaceRoot);
  return { changed, issues };
}

/** Turn a plugin on or off. Its sources follow; turning on recreates missing ones. */
export function setPluginEnabled(workspaceRoot: string, name: string, enabled: boolean): LoadedPlugin | null {
  if (!isValidPluginName(name)) return null;
  const folder = findPluginFolder(workspaceRoot, name);
  mayChange(folder);
  if (enabled && folder?.heldBack) throw new Error(heldBackSentence(name, folder.heldBack));
  const pluginRoot = folder?.path || getPluginPath(workspaceRoot, name);
  if (!folder || !existsSync(pluginRoot)) return null;
  let record = ensureRecord(workspaceRoot, name, getPluginRecord(workspaceRoot, name));
  if (enabled && record.review === 'pending') {
    throw new Error('Review the security scan findings of this plugin before turning it on');
  }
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
  if (!isValidPluginName(name)) return null;
  const folder = findPluginFolder(workspaceRoot, name);
  mayChange(folder);
  if (!folder?.path) return null;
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
