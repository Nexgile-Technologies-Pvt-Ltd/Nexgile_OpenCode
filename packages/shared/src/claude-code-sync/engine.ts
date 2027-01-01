/**
 * One sync pass between a workspace and Claude Code: read both sides, plan
 * (plan.ts) and apply. Plugin imports go through installPluginFromFolder, so
 * validation and the install scan hook (#66) apply to synced plugins too.
 *
 * Security scan (#66): imported skills and plugins are scanned. Clean or
 * low-only items import as usual; others are held in `pendingReviews` until
 * the user installs that exact content anyway (or declines it). A later
 * change in Claude Code is scanned again.
 */

import { cpSync, existsSync, mkdirSync, readFileSync, readdirSync, rmSync, statSync, writeFileSync } from 'fs';
import { basename, join } from 'path';
import { invalidateSkillsCache } from '../skills/storage.ts';
import { mirrorFolder } from '../utils/mirror-folder.ts';
import { getWorkspaceSkillsPath } from '../workspaces/storage.ts';
import { gateOnScan, installPluginFromFolder, setPluginEnabled, uninstallPlugin, type InstallPluginOptions } from '../plugins/install.ts';
import { recordSkillScan } from '../skills/scans.ts';
import { decideScan, scanPackage } from '../security-scan/scanner.ts';
import { readScanPolicy } from '../security-scan/policy.ts';
import type { ScanPolicy, SecurityScanReport } from '../security-scan/types.ts';
import { invalidatePluginsCache } from '../plugins/loader.ts';
import { getPluginSkillRoots, readPluginManifest } from '../plugins/manifest.ts';
import { getPluginPath, isValidPluginName } from '../plugins/paths.ts';
import { listOwnPluginFolders } from '../plugins/roots.ts';
import { mcpEntryToSourceConfig } from '../plugins/sources.ts';
import { keepSignIn } from '../sources/server-sign-in.ts';
import {
  deleteSource,
  generateSourceSlug,
  getSourcePath,
  loadSourceConfig,
  saveSourceConfig,
  saveSourceGuide,
} from '../sources/storage.ts';
import { getWorkspaceSourcesPath } from '../workspaces/storage.ts';
import {
  SYNC_SKIPPED_ENTRIES,
  discoverClaudeMcpServers,
  discoverClaudePlugins,
  discoverClaudeSkills,
  hashJson,
  isClaudePluginDir,
  normalizeSkillMarkdown,
  snapshotFolder,
  type ClaudeMcpServerInfo,
  type ClaudePluginInfo,
} from './discovery.ts';
import {
  getClaudeConfigDir,
  getClaudeJsonFile,
  getClaudePluginsRoot,
  getClaudeProjectSkillsDir,
  getClaudeUserSkillsDir,
  getNexgileProjectSkillsDir,
  getSyncBackupsDir,
  getSyncStagingDir,
} from './paths.ts';
import { directionAllows, planSync, type SyncAction, type SyncEntry, type SyncSideSnapshot } from './plan.ts';
import { readSyncState, writeSyncState } from './state.ts';
import type {
  ClaudeCodeSyncError,
  ClaudeCodeSyncKind,
  ClaudeCodeSyncPendingReview,
  ClaudeCodeSyncRecord,
  ClaudeCodeSyncResolvedConflict,
  ClaudeCodeSyncRunCounts,
  ClaudeCodeSyncSettings,
  ClaudeCodeSyncSide,
  ClaudeCodeSyncStateFile,
  ClaudeCodeSyncStatus,
} from './types.ts';

/** How many automatic resolutions and backup folders are kept */
const MAX_RESOLVED = 20;
const MAX_BACKUPS = 30;

export interface ClaudeCodeSyncContext {
  workspaceRoot: string;
  /** Project folders whose skills sync (the workspace's project working directories) */
  projectDirs?: string[];
  /** Pre-install check for imported plugins (#66) */
  scan?: InstallPluginOptions['scan'];
  /** Scan policy (default: the organization's managed policy) */
  policy?: ScanPolicy;
}

/** What a pass changed in the workspace, so callers can refresh their lists */
export interface ClaudeCodeSyncChanges {
  skills: boolean;
  plugins: boolean;
  sources: boolean;
}

export interface ClaudeCodeSyncRunResult {
  counts: ClaudeCodeSyncRunCounts;
  changes: ClaudeCodeSyncChanges;
  errors: ClaudeCodeSyncError[];
  state: ClaudeCodeSyncStateFile;
}

// ============================================================
// Small file helpers
// ============================================================

function isDir(path: string): boolean {
  try {
    return statSync(path).isDirectory();
  } catch {
    return false;
  }
}

function listDirs(dir: string): string[] {
  try {
    return readdirSync(dir).filter(name => !name.startsWith('.') && isDir(join(dir, name))).sort();
  } catch {
    return [];
  }
}

/**
 * Make `dest` a copy of `src` (skipping VCS and dependency folders), in place: the service watches
 * each skill and plugin folder, and on Windows a watched folder deleted and copied again is refused
 * with EPERM while the watcher still holds the old one.
 */
function replaceDir(src: string, dest: string): void {
  mirrorFolder(src, dest, { skip: SYNC_SKIPPED_ENTRIES });
}

function message(e: unknown): string {
  return e instanceof Error ? e.message : String(e);
}

function snapshot(path: string | undefined): SyncSideSnapshot | undefined {
  if (!path) return undefined;
  const snap = snapshotFolder(path);
  return snap ? { path, ...snap } : undefined;
}

/** Fill in `name` / `description` that Claude Code allows to be missing */
function normalizeSkillFolder(skillDir: string): void {
  const file = join(skillDir, 'SKILL.md');
  if (!existsSync(file)) return;
  const next = normalizeSkillMarkdown(readFileSync(file, 'utf-8'), basename(skillDir));
  if (next !== null) writeFileSync(file, next);
}

// ============================================================
// Reading both sides
// ============================================================

function skillDirsWithSkillMd(dir: string): string[] {
  return listDirs(dir).filter(slug => existsSync(join(dir, slug, 'SKILL.md')) && !isClaudePluginDir(join(dir, slug)));
}

interface CollectedEntries {
  entries: SyncEntry[];
  plugins: Map<string, ClaudePluginInfo>;
  mcpServers: Map<string, ClaudeMcpServerInfo>;
  errors: ClaudeCodeSyncError[];
}

function skillEntries(
  kind: 'skill' | 'project-skill',
  keyPrefix: string,
  claudeDir: string,
  nexgileDir: string,
  records: Record<string, ClaudeCodeSyncRecord>,
  settings: ClaudeCodeSyncSettings,
): SyncEntry[] {
  const slugs = new Set<string>([
    ...discoverClaudeSkills(claudeDir).map(s => s.slug),
    ...skillDirsWithSkillMd(nexgileDir),
  ]);
  for (const record of Object.values(records)) {
    if (record.kind === kind && record.key.startsWith(keyPrefix)) slugs.add(record.key.slice(keyPrefix.length));
  }
  return Array.from(slugs).sort().map(slug => {
    const claudePath = join(claudeDir, slug);
    const nexgilePath = join(nexgileDir, slug);
    return {
      key: `${keyPrefix}${slug}`,
      kind,
      name: slug,
      claude: existsSync(join(claudePath, 'SKILL.md')) && !isClaudePluginDir(claudePath) ? snapshot(claudePath) : undefined,
      nexgile: existsSync(join(nexgilePath, 'SKILL.md')) ? snapshot(nexgilePath) : undefined,
      claudeTarget: claudePath,
      nexgileTarget: nexgilePath,
      canImport: directionAllows(settings.direction, 'import'),
      canExport: directionAllows(settings.direction, 'export'),
    };
  });
}

/** The workspace source an MCP item maps to (recorded, or an existing source of the same name) */
function findMcpSource(workspaceRoot: string, name: string, record: ClaudeCodeSyncRecord | undefined): string | undefined {
  if (record) {
    const slug = basename(record.nexgilePath);
    return loadSourceConfig(workspaceRoot, slug) ? slug : undefined;
  }
  try {
    for (const slug of readdirSync(getWorkspaceSourcesPath(workspaceRoot))) {
      const config = loadSourceConfig(workspaceRoot, slug);
      if (config?.type === 'mcp' && (config.claudeCode === name || config.name === name)) return slug;
    }
  } catch {
    // no sources folder yet
  }
  return undefined;
}

function mcpSnapshot(workspaceRoot: string, slug: string | undefined): SyncSideSnapshot | undefined {
  if (!slug) return undefined;
  const config = loadSourceConfig(workspaceRoot, slug);
  if (!config?.mcp) return undefined;
  return { path: getSourcePath(workspaceRoot, slug), hash: hashJson(comparableMcp(config.mcp as unknown as Record<string, unknown>)), mtimeMs: config.updatedAt ?? 0 };
}

/** The parts of a source's MCP config that come from Claude Code */
function comparableMcp(mcp: Record<string, unknown>): Record<string, unknown> {
  const { transport, command, args, env, url, headers } = mcp as Record<string, unknown>;
  return { transport, command, args, env, url, headers };
}

/** What the MCP config of a source built from this server looks like */
function mcpFromEntry(server: ClaudeMcpServerInfo): Record<string, unknown> {
  const config = mcpEntryToSourceConfig(server.name, server.entry, 'claude-code', '', 'x');
  return comparableMcp(config.mcp as unknown as Record<string, unknown>);
}

export function collectSyncEntries(ctx: ClaudeCodeSyncContext, state: ClaudeCodeSyncStateFile): CollectedEntries {
  const { workspaceRoot } = ctx;
  const { settings, records } = state;
  const errors: ClaudeCodeSyncError[] = [];
  const entries: SyncEntry[] = [];
  const canImport = directionAllows(settings.direction, 'import');
  const canExport = directionAllows(settings.direction, 'export');
  const claudeSkillsDir = getClaudeUserSkillsDir();

  // User skills
  entries.push(...skillEntries('skill', 'skill:', claudeSkillsDir, getWorkspaceSkillsPath(workspaceRoot), records, settings));

  // Plugins
  const plugins = new Map<string, ClaudePluginInfo>();
  for (const plugin of discoverClaudePlugins()) {
    if (!isValidPluginName(plugin.name)) {
      errors.push({ key: `plugin:${plugin.name}`, name: plugin.name, message: `Claude Code plugin "${plugin.id}" has a name Nexgile cannot use` });
      continue;
    }
    plugins.set(plugin.name, plugin);
  }
  const nexgilePlugins = new Map(listOwnPluginFolders(workspaceRoot).filter(folder => isValidPluginName(folder.name)).map(folder => [folder.name, folder.path]));
  const pluginNames = new Set<string>([...plugins.keys(), ...nexgilePlugins.keys()]);
  for (const record of Object.values(records)) {
    if (record.kind === 'plugin') pluginNames.add(record.name);
  }
  for (const name of Array.from(pluginNames).sort()) {
    const claude = plugins.get(name);
    entries.push({
      key: `plugin:${name}`,
      kind: 'plugin',
      name,
      claude: snapshot(claude?.path),
      nexgile: snapshot(nexgilePlugins.get(name)),
      claudeTarget: join(claudeSkillsDir, name),
      nexgileTarget: getPluginPath(workspaceRoot, name),
      canImport,
      canExport,
    });
  }

  // Project skills
  if (settings.includeProjectSkills) {
    for (const projectDir of Array.from(new Set(ctx.projectDirs ?? [])).filter(isDir)) {
      entries.push(...skillEntries(
        'project-skill',
        `project-skill:${projectDir}::`,
        getClaudeProjectSkillsDir(projectDir),
        getNexgileProjectSkillsDir(projectDir),
        records,
        settings,
      ));
    }
  }

  // MCP servers (import only)
  const mcpServers = new Map<string, ClaudeMcpServerInfo>();
  if (settings.includeMcpServers) {
    let claudeJsonMtime = 0;
    try {
      claudeJsonMtime = statSync(getClaudeJsonFile()).mtimeMs;
    } catch {
      // no ~/.claude.json
    }
    for (const server of discoverClaudeMcpServers()) mcpServers.set(server.name, server);
    const names = new Set<string>(mcpServers.keys());
    for (const record of Object.values(records)) {
      if (record.kind === 'mcp') names.add(record.name);
    }
    for (const name of Array.from(names).sort()) {
      const key = `mcp:${name}`;
      const server = mcpServers.get(name);
      const slug = findMcpSource(workspaceRoot, name, records[key]);
      entries.push({
        key,
        kind: 'mcp',
        name,
        claude: server ? { path: getClaudeJsonFile(), hash: hashJson(mcpFromEntry(server)), mtimeMs: claudeJsonMtime } : undefined,
        nexgile: mcpSnapshot(workspaceRoot, slug),
        claudeTarget: getClaudeJsonFile(),
        nexgileTarget: slug ? getSourcePath(workspaceRoot, slug) : '',
        canImport,
        canExport: false,
      });
    }
  }

  // Records of kinds that are turned off, and of project folders no longer listed, stay as they are
  return { entries, plugins, mcpServers, errors };
}

// ============================================================
// Applying actions
// ============================================================

class Backups {
  private batch: string | null = null;
  constructor(private readonly workspaceRoot: string) {}

  /** Copy a folder (or file) into this pass's backup folder; returns where it went */
  save(side: ClaudeCodeSyncSide, kind: ClaudeCodeSyncKind, name: string, path: string): string | undefined {
    if (!existsSync(path)) return undefined;
    if (!this.batch) {
      this.batch = join(getSyncBackupsDir(this.workspaceRoot), new Date().toISOString().replace(/[:.]/g, '-'));
    }
    const safeName = name.replace(/[^a-zA-Z0-9._-]+/g, '_');
    const target = join(this.batch, side, kind, safeName);
    mkdirSync(join(target, '..'), { recursive: true });
    cpSync(path, target, { recursive: true, filter: (from) => !SYNC_SKIPPED_ENTRIES.has(basename(from)) });
    return target;
  }

  /** Keep the newest backup folders only */
  prune(): void {
    const dir = getSyncBackupsDir(this.workspaceRoot);
    const batches = listDirs(dir);
    for (const old of batches.slice(0, Math.max(0, batches.length - MAX_BACKUPS))) {
      rmSync(join(dir, old), { recursive: true, force: true });
    }
  }
}

/** An import the security scan stopped: held for review, or content the user declined */
class ScanHold extends Error {
  constructor(readonly declined: boolean) {
    super(declined ? 'The user declined this content after a security review' : 'Waiting for a security review of its scan findings');
  }
}

interface ApplyContext {
  ctx: ClaudeCodeSyncContext;
  state: ClaudeCodeSyncStateFile;
  /** Items held for review in this pass, by key */
  pending: Map<string, ClaudeCodeSyncPendingReview>;
  plugins: Map<string, ClaudePluginInfo>;
  mcpServers: Map<string, ClaudeMcpServerInfo>;
  backups: Backups;
  changes: ClaudeCodeSyncChanges;
  counts: ClaudeCodeSyncRunCounts;
}

function markChanged(apply: ApplyContext, kind: ClaudeCodeSyncKind): void {
  if (kind === 'plugin') apply.changes.plugins = true;
  else if (kind === 'mcp') apply.changes.sources = true;
  else apply.changes.skills = true;
}

function saveRecord(
  apply: ApplyContext,
  entry: SyncEntry,
  origin: ClaudeCodeSyncSide,
  claudePath: string,
  nexgilePath: string,
  hashes: { claude?: string; nexgile?: string },
): void {
  apply.state.records[entry.key] = {
    key: entry.key,
    kind: entry.kind,
    name: entry.name,
    origin,
    claudePath,
    nexgilePath,
    claudeHash: hashes.claude,
    nexgileHash: hashes.nexgile,
    syncedAt: Date.now(),
  };
}

/** Ensure an exported plugin has the manifest Claude Code needs to load it from the skills folder */
function ensureClaudeManifest(pluginDir: string, sourceDir: string): void {
  const file = join(pluginDir, '.claude-plugin', 'plugin.json');
  if (existsSync(file)) return;
  const { manifest } = readPluginManifest(sourceDir);
  const out: Record<string, unknown> = { name: manifest.name };
  for (const key of ['version', 'description', 'author', 'homepage', 'repository', 'license', 'keywords'] as const) {
    if (manifest[key] !== undefined) out[key] = manifest[key];
  }
  mkdirSync(join(pluginDir, '.claude-plugin'), { recursive: true });
  writeFileSync(file, JSON.stringify(out, null, 2) + '\n');
}

/** The content hash the user accepted for an item ("Install anyway") */
function acceptedHash(apply: ApplyContext, key: string): string | undefined {
  const decision = apply.state.scanDecisions[key];
  return decision?.decision === 'accepted' ? decision.contentHash : undefined;
}

/** Stop an import whose scan needs a review: list it for the user, unless they declined this content */
function holdForReview(apply: ApplyContext, entry: SyncEntry, scan: SecurityScanReport, blockedByPolicy?: boolean): never {
  const decision = apply.state.scanDecisions[entry.key];
  if (decision?.decision === 'declined' && decision.contentHash === scan.contentHash) throw new ScanHold(true);
  const previous = apply.state.pendingReviews.find(p => p.key === entry.key && p.scan.contentHash === scan.contentHash);
  apply.pending.set(entry.key, {
    key: entry.key,
    kind: entry.kind,
    name: entry.name,
    claudePath: entry.claude?.path ?? entry.claudeTarget,
    scan,
    ...(blockedByPolicy ? { blockedByPolicy: true } : {}),
    detectedAt: previous?.detectedAt ?? Date.now(),
  });
  throw new ScanHold(false);
}

async function importEntry(apply: ApplyContext, entry: SyncEntry, backup: boolean): Promise<string | undefined> {
  const { workspaceRoot } = apply.ctx;
  const record = apply.state.records[entry.key];
  const origin = record?.origin ?? 'claude';
  let backupPath: string | undefined;

  if (entry.kind === 'mcp') {
    const server = apply.mcpServers.get(entry.name);
    if (!server) throw new Error('The MCP server is gone from Claude Code');
    let slug = entry.nexgile ? basename(entry.nexgile.path) : undefined;
    const existing = slug ? loadSourceConfig(workspaceRoot, slug) : null;
    if (existing && backup) backupPath = apply.backups.save('nexgile', 'mcp', entry.name, getSourcePath(workspaceRoot, existing.slug));
    if (!slug || !existing) slug = generateSourceSlug(workspaceRoot, server.name);
    const built = mcpEntryToSourceConfig(server.name, server.entry, 'claude-code', '', slug);
    saveSourceConfig(workspaceRoot, {
      ...(existing ?? {}),
      ...built,
      ...keepSignIn(workspaceRoot, existing ?? undefined, built),
      id: existing?.id ?? built.id,
      enabled: existing?.enabled ?? true,
      createdAt: existing?.createdAt ?? built.createdAt,
      plugin: undefined,
      provider: 'claude-code',
      claudeCode: server.name,
    });
    if (!existing) {
      saveSourceGuide(workspaceRoot, slug, { raw: `# ${server.name}\n\nMCP server synced from Claude Code (~/.claude.json).\n` });
    }
    const nexgile = mcpSnapshot(workspaceRoot, slug);
    saveRecord(apply, entry, origin, entry.claudeTarget, getSourcePath(workspaceRoot, slug), { claude: entry.claude?.hash, nexgile: nexgile?.hash });
    markChanged(apply, 'mcp');
    return backupPath;
  }

  if (!entry.claude) throw new Error('Nothing to import');
  const dest = entry.nexgile?.path ?? entry.nexgileTarget;

  if (entry.kind === 'plugin') {
    const plugin = apply.plugins.get(entry.name);
    if (!plugin) throw new Error('The plugin is gone from Claude Code');
    if (backup && existsSync(dest)) backupPath = apply.backups.save('nexgile', 'plugin', entry.name, dest);
    const isNew = !existsSync(dest);
    const staged = join(getSyncStagingDir(workspaceRoot), entry.name);
    try {
      replaceDir(plugin.path, staged);
      const { manifest } = readPluginManifest(staged);
      for (const skillsDir of getPluginSkillRoots(staged, manifest)) {
        for (const slug of listDirs(skillsDir)) normalizeSkillFolder(join(skillsDir, slug));
      }
      const result = await installPluginFromFolder(workspaceRoot, staged, {
        source: { type: 'claude-code', id: plugin.id, path: plugin.path },
        overwrite: true,
        expectedName: entry.name,
        scan: apply.ctx.scan,
        acceptScan: acceptedHash(apply, entry.key),
        policy: apply.ctx.policy,
      });
      if (!result.success && result.needsReview && result.scan) holdForReview(apply, entry, result.scan, result.blockedByPolicy);
      if (!result.success) {
        const details = result.issues.filter(i => i.severity === 'error').map(i => `${i.file}: ${i.message}`).join('; ');
        throw new Error(details ? `${result.error ?? 'Install failed'} (${details})` : result.error ?? 'Install failed');
      }
    } finally {
      rmSync(staged, { recursive: true, force: true });
    }
    if (isNew && !plugin.enabled) setPluginEnabled(workspaceRoot, entry.name, false);
    const target = getPluginPath(workspaceRoot, entry.name);
    saveRecord(apply, entry, origin, plugin.path, target, { claude: entry.claude.hash, nexgile: snapshotFolder(target)?.hash });
    markChanged(apply, 'plugin');
    return backupPath;
  }

  // Skills: scanned before anything is copied
  const scan = scanPackage(entry.claude.path, { kind: 'skill', name: entry.name });
  const stop = gateOnScan(scan, { acceptScan: acceptedHash(apply, entry.key), policy: apply.ctx.policy }, []);
  if (stop) holdForReview(apply, entry, scan, stop.blockedByPolicy);
  if (backup && existsSync(dest)) backupPath = apply.backups.save('nexgile', entry.kind, entry.name, dest);
  replaceDir(entry.claude.path, dest);
  normalizeSkillFolder(dest);
  if (entry.kind === 'skill') {
    recordSkillScan(workspaceRoot, entry.name, { scan, accepted: scan.verdict !== 'clean' || undefined, installedAt: Date.now() });
  }
  saveRecord(apply, entry, origin, entry.claude.path, dest, { claude: entry.claude.hash, nexgile: snapshotFolder(dest)?.hash });
  markChanged(apply, entry.kind);
  return backupPath;
}

function exportEntry(apply: ApplyContext, entry: SyncEntry, backup: boolean): string | undefined {
  if (!entry.nexgile) throw new Error('Nothing to export');
  if (entry.kind === 'mcp') throw new Error('MCP servers are imported only');
  const record = apply.state.records[entry.key];
  const origin = record?.origin ?? 'nexgile';
  const dest = entry.claude?.path ?? entry.claudeTarget;

  if (!entry.claude && existsSync(dest)) {
    // Something else of the same name already sits where the export would go
    throw new Error(`${dest} already exists in Claude Code and is not a ${entry.kind === 'plugin' ? 'plugin' : 'skill'} of this name`);
  }
  let backupPath: string | undefined;
  if (backup && existsSync(dest)) backupPath = apply.backups.save('claude', entry.kind, entry.name, dest);
  replaceDir(entry.nexgile.path, dest);
  if (entry.kind === 'plugin') ensureClaudeManifest(dest, entry.nexgile.path);
  saveRecord(apply, entry, origin, dest, entry.nexgile.path, { claude: snapshotFolder(dest)?.hash, nexgile: entry.nexgile.hash });
  return backupPath;
}

function deleteEntry(apply: ApplyContext, entry: SyncEntry, side: ClaudeCodeSyncSide): void {
  const { workspaceRoot } = apply.ctx;
  const present = side === 'claude' ? entry.claude : entry.nexgile;
  if (present) {
    apply.backups.save(side, entry.kind, entry.name, present.path);
    if (side === 'nexgile' && entry.kind === 'plugin') {
      uninstallPlugin(workspaceRoot, entry.name);
    } else if (side === 'nexgile' && entry.kind === 'mcp') {
      const slug = basename(present.path);
      if (loadSourceConfig(workspaceRoot, slug)?.claudeCode === entry.name) deleteSource(workspaceRoot, slug);
    } else {
      rmSync(present.path, { recursive: true, force: true });
    }
    if (side === 'nexgile') markChanged(apply, entry.kind);
  }
  delete apply.state.records[entry.key];
}

function rememberResolution(apply: ApplyContext, entry: SyncEntry, winner: ClaudeCodeSyncSide, backupPath?: string): void {
  const resolved: ClaudeCodeSyncResolvedConflict = { key: entry.key, kind: entry.kind, name: entry.name, winner, backupPath, resolvedAt: Date.now() };
  apply.state.resolved = [resolved, ...apply.state.resolved.filter(r => r.key !== entry.key)].slice(0, MAX_RESOLVED);
}

async function applyAction(apply: ApplyContext, action: SyncAction, entry: SyncEntry): Promise<void> {
  const record = apply.state.records[action.key];
  switch (action.type) {
    case 'import': {
      const backupPath = await importEntry(apply, entry, !!action.conflict || !record);
      if (action.conflict) rememberResolution(apply, entry, 'claude', backupPath);
      apply.counts.imported++;
      return;
    }
    case 'export': {
      const backupPath = exportEntry(apply, entry, !!action.conflict || !record);
      if (action.conflict) rememberResolution(apply, entry, 'nexgile', backupPath);
      apply.counts.exported++;
      return;
    }
    case 'adopt':
      saveRecord(apply, entry, action.origin, entry.claude?.path ?? entry.claudeTarget, entry.nexgile?.path ?? entry.nexgileTarget, {
        claude: entry.claude?.hash,
        nexgile: entry.nexgile?.hash,
      });
      return;
    case 'delete':
      deleteEntry(apply, entry, action.side);
      apply.counts.removed++;
      return;
    case 'mark-removed':
      if (record) apply.state.records[action.key] = { ...record, removedOn: action.side };
      return;
    case 'forget':
      delete apply.state.records[action.key];
      return;
    case 'conflict':
      return;
  }
}

// ============================================================
// Public API
// ============================================================

function finishCaches(workspaceRoot: string, changes: ClaudeCodeSyncChanges): void {
  if (changes.plugins) invalidatePluginsCache(workspaceRoot);
  if (changes.skills || changes.plugins) invalidateSkillsCache();
}

/** Run one sync pass (also when sync is off: "Sync now" runs it once) */
export async function runClaudeCodeSync(ctx: ClaudeCodeSyncContext): Promise<ClaudeCodeSyncRunResult> {
  const state = readSyncState(ctx.workspaceRoot);
  const collected = collectSyncEntries(ctx, state);
  const byKey = new Map(collected.entries.map(e => [e.key, e]));
  const actions = planSync(collected.entries, state.records);
  const apply: ApplyContext = {
    ctx,
    state,
    pending: new Map(),
    plugins: collected.plugins,
    mcpServers: collected.mcpServers,
    backups: new Backups(ctx.workspaceRoot),
    changes: { skills: false, plugins: false, sources: false },
    counts: { imported: 0, exported: 0, removed: 0 },
  };
  const errors: ClaudeCodeSyncError[] = [...collected.errors];
  const now = Date.now();
  const previousConflicts = new Map(state.conflicts.map(c => [c.key, c]));
  state.conflicts = [];

  for (const action of actions) {
    const entry = byKey.get(action.key)!;
    if (action.type === 'conflict') {
      state.conflicts.push({
        key: entry.key,
        kind: entry.kind,
        name: entry.name,
        claudePath: entry.claude?.path ?? entry.claudeTarget,
        nexgilePath: entry.nexgile?.path ?? entry.nexgileTarget,
        claudeModifiedAt: entry.claude?.mtimeMs ?? 0,
        nexgileModifiedAt: entry.nexgile?.mtimeMs ?? 0,
        detectedAt: previousConflicts.get(entry.key)?.detectedAt ?? now,
      });
      continue;
    }
    try {
      await applyAction(apply, action, entry);
    } catch (e) {
      if (e instanceof ScanHold) continue;
      errors.push({ key: entry.key, name: entry.name, message: message(e) });
    }
  }

  // Only items still waiting stay listed; decisions are kept for items that still exist
  state.pendingReviews = Array.from(apply.pending.values());
  for (const key of Object.keys(state.scanDecisions)) {
    if (!byKey.has(key)) delete state.scanDecisions[key];
  }

  apply.backups.prune();
  finishCaches(ctx.workspaceRoot, apply.changes);
  state.lastSyncAt = Date.now();
  state.lastRun = apply.counts;
  state.errors = errors;
  writeSyncState(ctx.workspaceRoot, state);
  return { counts: apply.counts, changes: apply.changes, errors, state };
}

/** Settle a conflict by keeping one side's copy (the other is backed up and replaced) */
export async function resolveClaudeCodeSyncConflict(
  ctx: ClaudeCodeSyncContext,
  key: string,
  keep: ClaudeCodeSyncSide,
): Promise<ClaudeCodeSyncRunResult> {
  const state = readSyncState(ctx.workspaceRoot);
  const collected = collectSyncEntries(ctx, state);
  const entry = collected.entries.find(e => e.key === key);
  const apply: ApplyContext = {
    ctx,
    state,
    pending: new Map(),
    plugins: collected.plugins,
    mcpServers: collected.mcpServers,
    backups: new Backups(ctx.workspaceRoot),
    changes: { skills: false, plugins: false, sources: false },
    counts: { imported: 0, exported: 0, removed: 0 },
  };
  const errors: ClaudeCodeSyncError[] = [];
  if (!entry) {
    errors.push({ key, message: 'This item is no longer on either side' });
  } else {
    try {
      if (keep === 'claude') {
        const backupPath = await importEntry(apply, entry, true);
        state.records[key] = { ...state.records[key]!, origin: 'claude' };
        rememberResolution(apply, entry, 'claude', backupPath);
        apply.counts.imported++;
      } else {
        const backupPath = exportEntry(apply, entry, true);
        state.records[key] = { ...state.records[key]!, origin: 'nexgile' };
        rememberResolution(apply, entry, 'nexgile', backupPath);
        apply.counts.exported++;
      }
    } catch (e) {
      errors.push({ key, name: entry.name, message: message(e) });
      const held = apply.pending.get(key);
      if (held) state.pendingReviews = [...state.pendingReviews.filter(p => p.key !== key), held];
    }
  }
  if (errors.length === 0) state.conflicts = state.conflicts.filter(c => c.key !== key);
  apply.backups.prune();
  finishCaches(ctx.workspaceRoot, apply.changes);
  state.errors = errors;
  writeSyncState(ctx.workspaceRoot, state);
  return { counts: apply.counts, changes: apply.changes, errors, state };
}

/**
 * Install anyway ('accept') or decline an item held for a security review
 * (#66), for the content the user saw (`contentHash`). Then runs a pass, which
 * imports an accepted item. A later change in Claude Code is scanned again.
 */
export async function reviewClaudeCodeSyncItem(
  ctx: ClaudeCodeSyncContext,
  key: string,
  decision: 'accept' | 'decline',
  contentHash: string,
): Promise<ClaudeCodeSyncRunResult> {
  const state = readSyncState(ctx.workspaceRoot);
  const pending = state.pendingReviews.find(p => p.key === key);
  if (!pending) throw new Error('This item is not waiting for a review');
  if (pending.scan.contentHash !== contentHash) throw new Error('The item changed since the review. Review it again.');
  if (decision === 'accept') {
    const verdict = decideScan(pending.scan, ctx.policy ?? readScanPolicy());
    if (verdict.blocked && !verdict.overrideAllowed) {
      throw new Error('Blocked by your organisation\'s security policy: the security scan found critical issues');
    }
  }
  state.scanDecisions[key] = { contentHash, decision: decision === 'accept' ? 'accepted' : 'declined', decidedAt: Date.now() };
  state.pendingReviews = state.pendingReviews.filter(p => p.key !== key);
  writeSyncState(ctx.workspaceRoot, state);
  return runClaudeCodeSync(ctx);
}

/** Status for the settings page */
export function buildClaudeCodeSyncStatus(
  workspaceRoot: string,
  runtime: { watching: boolean; running: boolean } = { watching: false, running: false },
  state: ClaudeCodeSyncStateFile = readSyncState(workspaceRoot),
): ClaudeCodeSyncStatus {
  const counts: Record<ClaudeCodeSyncKind, number> = { skill: 0, plugin: 0, 'project-skill': 0, mcp: 0 };
  for (const record of Object.values(state.records)) {
    if (!record.removedOn) counts[record.kind]++;
  }
  const claudeDir = getClaudeConfigDir();
  return {
    settings: state.settings,
    claudeDir,
    claudeDirFound: isDir(claudeDir),
    watching: runtime.watching,
    running: runtime.running,
    lastSyncAt: state.lastSyncAt,
    counts,
    lastRun: state.lastRun,
    errors: state.errors,
    conflicts: state.conflicts,
    resolved: state.resolved,
    pendingReviews: state.pendingReviews,
  };
}

/** A folder the service watches; `names` limits events to those entries (for parents of folders that may appear) */
export interface SyncWatchRoot {
  path: string;
  /** How many folder levels below `path` to watch too */
  depth: number;
  names?: string[];
}

/** Folders whose changes should trigger a pass */
export function getClaudeCodeSyncWatchRoots(ctx: ClaudeCodeSyncContext, settings: ClaudeCodeSyncSettings): SyncWatchRoot[] {
  const roots: SyncWatchRoot[] = [];
  const configDir = getClaudeConfigDir();
  roots.push({ path: configDir, depth: 0, names: ['skills', 'plugins', 'settings.json'] });
  roots.push({ path: getClaudeUserSkillsDir(), depth: 3 });
  roots.push({ path: getClaudePluginsRoot(), depth: 0, names: ['installed_plugins.json', 'synced'] });
  for (const plugin of discoverClaudePlugins()) {
    if (plugin.origin !== 'skills-dir') roots.push({ path: plugin.path, depth: 3 });
  }
  if (settings.includeMcpServers) {
    const claudeJson = getClaudeJsonFile();
    roots.push({ path: join(claudeJson, '..'), depth: 0, names: [basename(claudeJson)] });
  }
  roots.push({ path: getWorkspaceSkillsPath(ctx.workspaceRoot), depth: 3 });
  roots.push({ path: join(ctx.workspaceRoot, 'plugins'), depth: 3 });
  if (settings.includeProjectSkills) {
    for (const projectDir of ctx.projectDirs ?? []) {
      roots.push({ path: projectDir, depth: 0, names: ['.claude', '.agents'] });
      roots.push({ path: join(projectDir, '.claude'), depth: 0, names: ['skills'] });
      roots.push({ path: join(projectDir, '.agents'), depth: 0, names: ['skills'] });
      roots.push({ path: getClaudeProjectSkillsDir(projectDir), depth: 3 });
      roots.push({ path: getNexgileProjectSkillsDir(projectDir), depth: 3 });
    }
  }
  return roots;
}
