/**
 * Plugin marketplaces (#64, CW-29): Git repositories with a
 * `.claude-plugin/marketplace.json` that list plugins.
 *
 * - The user adds one from GitHub (`owner/repo`), any Git URL or a local
 *   folder. Git marketplaces are cloned to {config}/catalog/marketplaces/{id};
 *   a local folder with a marketplace.json is read in place.
 * - Curated marketplaces ship with the app and are one switch away.
 * - An organization adds marketplaces everyone gets (locked), forbids others
 *   and can stop users from adding their own (managed-catalog.json).
 * - Refreshing pulls the latest commit; removing deletes the local copy (the
 *   plugins installed from it stay).
 *
 * The user's marketplaces, the curated switches and the last sync of each
 * marketplace live in {config}/catalog/marketplaces.json.
 */

import { existsSync, mkdirSync, readFileSync, renameSync, statSync, writeFileSync } from 'fs';
import { homedir } from 'os';
import { basename, dirname, isAbsolute, join, resolve } from 'path';
import { randomUUID } from 'crypto';
import { CONFIG_DIR } from '../config/paths.ts';
import { ID_PATTERN, readManagedCatalogSettings } from '../catalog/managed.ts';
import type {
  MarketplaceConfig,
  MarketplaceOrigin,
  MarketplaceSource,
  MarketplaceStatus,
  MarketplacesView,
} from '../catalog/types.ts';
import { pluginRules } from '../plugins/rules.ts';
import { marketplaceAddressKey } from './address.ts';
import { COMMIT_PATTERN, describeGitUrl, folderInRepository, gitTransport, normalizeRepoSubpath, parseGitPluginUrl, removeGitClone, runGit } from '../plugins/git.ts';
import { readMarketplaceManifest, findMarketplaceManifest, type MarketplaceManifest, type MarketplacePlugin } from './manifest.ts';

/** Marketplaces that ship with the app, off until the user turns them on (no network use by default) */
export const CURATED_MARKETPLACES: ReadonlyArray<{ id: string; name: string; description: string; source: MarketplaceSource }> = [
  {
    id: 'claude-plugins-official',
    name: 'Claude Code plugins (Anthropic)',
    description: 'The official Claude Code plugin marketplace from Anthropic',
    source: { type: 'git', url: 'https://github.com/anthropics/claude-plugins-official.git' },
  },
];

/** A marketplace with its origin and policy applied */
export interface ResolvedMarketplace {
  id: string;
  /** Configured name; the manifest name is used when absent */
  name?: string;
  description?: string;
  source: MarketplaceSource;
  origin: MarketplaceOrigin;
  enabled: boolean;
  locked: boolean;
  blocked?: 'policy' | 'custom' | 'list';
}

interface SyncInfo {
  /** Source the local copy was made from: a different source means a fresh clone */
  key: string;
  commit?: string;
  updatedAt?: number;
  error?: string;
}

interface MarketplaceState {
  marketplaces: MarketplaceConfig[];
  /** Curated marketplaces the user turned on or off */
  curated: Record<string, boolean>;
  sync: Record<string, SyncInfo>;
}

// ============================================================
// Paths and state
// ============================================================

function statePath(configDir: string): string {
  return join(configDir, 'catalog', 'marketplaces.json');
}

function marketplacesDir(configDir: string): string {
  return join(configDir, 'catalog', 'marketplaces');
}

/** Folder holding a Git marketplace's local copy */
export function marketplaceCloneDir(id: string, configDir: string = CONFIG_DIR): string {
  return join(marketplacesDir(configDir), id);
}

function isSource(value: unknown): value is MarketplaceSource {
  const v = value as MarketplaceSource;
  if (!v || typeof v !== 'object') return false;
  if (v.type === 'git') return typeof v.url === 'string' && !!v.url;
  if (v.type === 'local') return typeof v.path === 'string' && isAbsolute(v.path);
  return false;
}

function readState(configDir: string): MarketplaceState {
  try {
    const raw = JSON.parse(readFileSync(statePath(configDir), 'utf-8')) as Partial<MarketplaceState>;
    return {
      marketplaces: Array.isArray(raw.marketplaces)
        ? raw.marketplaces.filter((m): m is MarketplaceConfig => !!m && typeof m.id === 'string' && ID_PATTERN.test(m.id) && isSource(m.source))
          .map(m => ({ ...m, name: typeof m.name === 'string' && m.name ? m.name : m.id, enabled: m.enabled !== false }))
        : [],
      curated: raw.curated && typeof raw.curated === 'object' ? { ...raw.curated } : {},
      sync: raw.sync && typeof raw.sync === 'object' ? { ...raw.sync } : {},
    };
  } catch {
    return { marketplaces: [], curated: {}, sync: {} };
  }
}

function writeState(state: MarketplaceState, configDir: string): void {
  const path = statePath(configDir);
  mkdirSync(dirname(path), { recursive: true });
  const tmp = `${path}.${process.pid}.tmp`;
  writeFileSync(tmp, JSON.stringify(state, null, 2));
  renameSync(tmp, path);
}

function updateState(configDir: string, change: (state: MarketplaceState) => void): void {
  const state = readState(configDir);
  change(state);
  writeState(state, configDir);
}

/** Changes whenever marketplaces are added, removed, switched or synced (catalog cache key) */
export function marketplaceStateKey(configDir: string = CONFIG_DIR): string {
  try {
    return readFileSync(statePath(configDir), 'utf-8');
  } catch {
    return '';
  }
}

// ============================================================
// Sources
// ============================================================

/**
 * Turn what the user typed into a marketplace source:
 * - `owner/repo` (GitHub), optionally `#branch`
 * - a GitHub page URL or any Git clone URL (`https://`, `ssh://`, `git@host:`, `file://`)
 * - a local folder with `.claude-plugin/marketplace.json` (read in place), or
 *   a local Git repository (cloned)
 */
export function parseMarketplaceInput(input: string, ref?: string): MarketplaceSource {
  let text = input.trim();
  if (!text) throw new Error('Enter a GitHub repository (owner/repo), a Git URL or a local folder');
  if (/^https?:\/\/.+\.json(\?.*)?$/i.test(text)) {
    throw new Error('Enter the Git repository of the marketplace, not a link to its marketplace.json');
  }
  const explicitRef = ref?.trim() || undefined;

  const shorthand = text.match(/^([\w.-]+)\/([\w.-]+?)(?:\.git)?(?:#(.+))?$/);
  if (shorthand && !text.startsWith('.') && !existsSync(text)) {
    const [, owner, repo, hashRef] = shorthand;
    const location = parseGitPluginUrl(`https://github.com/${owner}/${repo}`, { ref: explicitRef ?? hashRef });
    return { type: 'git', url: location.url, ...(location.ref ? { ref: location.ref } : {}) };
  }

  if (text === '~' || text.startsWith('~/')) text = join(homedir(), text.slice(1));
  if (isAbsolute(text) && existsSync(text)) {
    let folder = text;
    if (statSync(text).isFile()) {
      // The marketplace.json itself: use the folder that holds .claude-plugin/
      if (basename(text) !== 'marketplace.json') throw new Error('Choose the marketplace folder or its .claude-plugin/marketplace.json');
      folder = basename(dirname(text)) === '.claude-plugin' ? dirname(dirname(text)) : dirname(text);
    }
    if (findMarketplaceManifest(folder)) return { type: 'local', path: resolve(folder) };
    // Otherwise a local Git repository (a bare repository too): clone it
    const repository = /\.git[\\/]*$/i.test(text) || existsSync(join(text, '.git')) || existsSync(join(text, 'HEAD'));
    if (!repository) {
      throw new Error('This folder has no .claude-plugin/marketplace.json');
    }
  }

  let location;
  try {
    location = parseGitPluginUrl(text, { ref: explicitRef });
  } catch {
    throw new Error('Enter a GitHub repository (owner/repo), a Git URL or a local folder');
  }
  if (isAbsolute(location.url) && !existsSync(location.url)) throw new Error(`Folder not found: ${location.url}`);
  return {
    type: 'git',
    url: location.url,
    ...(location.ref ? { ref: location.ref } : {}),
    ...(location.path ? { path: location.path } : {}),
  };
}

/** Identity of a source, to spot duplicates and match the blocked list (refs ignored) */
export function marketplaceSourceKey(source: MarketplaceSource): string {
  if (source.type === 'local') return `path:${resolve(source.path)}`;
  let url = source.url.trim().replace(/\/+$/, '').replace(/\.git$/i, '');
  if (/^file:\/\//i.test(url)) url = url.replace(/^file:\/\//i, '');
  const github = url.match(/github\.com[/:]([^/]+)\/([^/]+)$/i);
  if (github) return `github.com/${github[1]}/${github[2]}`.toLowerCase();
  if (isAbsolute(url)) return `path:${resolve(url)}`;
  return url.replace(/^[a-z+]+:\/\//i, '').replace(/^[\w.-]+@/, '').replace(':', '/').toLowerCase()
    + (source.path ? `/${source.path}` : '');
}

/** `owner/repo`, the URL or the folder, for display */
export function describeMarketplaceSource(source: MarketplaceSource): string {
  if (source.type === 'local') return source.path;
  const label = describeGitUrl(source.url);
  return label + (source.path ? `/${source.path}` : '') + (source.ref ? `#${source.ref}` : '');
}

/** A marketplace id from its name: lowercase letters, digits and hyphens */
export function toMarketplaceId(name: string, taken: Iterable<string> = []): string {
  const used = new Set(taken);
  const base = name.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 48) || 'marketplace';
  let id = base;
  let n = 2;
  while (used.has(id)) id = `${base}-${n++}`;
  return id;
}

function idFromSource(source: MarketplaceSource): string {
  const name = source.type === 'local' ? basename(source.path) : basename(source.path ?? source.url.replace(/\/+$/, '')).replace(/\.git$/i, '');
  return toMarketplaceId(name);
}

// ============================================================
// Policy
// ============================================================

function matchesBlocked(marketplace: { id: string; source: MarketplaceSource }, blocked: string[]): boolean {
  const key = marketplaceSourceKey(marketplace.source);
  return blocked.some(rule => {
    if (rule === marketplace.id) return true;
    const owner = rule.match(/^([\w.-]+)\/\*$/);
    if (owner) return key.startsWith(`github.com/${owner[1]!.toLowerCase()}/`);
    try {
      return marketplaceSourceKey(parseMarketplaceInput(rule)) === key;
    } catch {
      return false;
    }
  });
}

const isSamePlace = (source: MarketplaceSource, address: string): boolean => {
  const [own, other] = [source.type === 'local' ? `path:${source.path}` : marketplaceAddressKey(source.url), marketplaceAddressKey(address)];
  return own === other || own.startsWith(`${other}/`);
};

/**
 * Every marketplace the app knows, in priority order (managed, curated, the
 * user's), with the organization's policy applied.
 */
export function resolveMarketplaces(configDir: string = CONFIG_DIR): { marketplaces: ResolvedMarketplace[]; allowCustom: boolean; managedPath?: string } {
  const state = readState(configDir);
  const managed = readManagedCatalogSettings(configDir);
  const blocked = managed?.blockedMarketplaces ?? [];
  // What the organisation of this workspace says about plugins (CTL-14): its list takes the place of all marketplaces
  const rules = pluginRules();
  const allowCustom = (managed?.allowCustomMarketplaces ?? true) && (!rules || rules.which === 'all');
  const list: ResolvedMarketplace[] = [];
  const ids = new Set<string>();
  const keys = new Set<string>();
  const add = (m: ResolvedMarketplace) => {
    const key = marketplaceSourceKey(m.source);
    if (ids.has(m.id) || keys.has(key)) return;
    ids.add(m.id);
    keys.add(key);
    if (rules && rules.which !== 'all') m.blocked = 'list';
    else if (rules?.forbiddenMarketplaces.some(one => isSamePlace(m.source, one))) m.blocked = 'policy';
    list.push(m);
  };

  for (const config of managed?.marketplaces ?? []) {
    let source: MarketplaceSource;
    try {
      source = parseMarketplaceInput(config.url, config.ref);
    } catch {
      continue;
    }
    const id = config.id && ID_PATTERN.test(config.id) ? config.id : toMarketplaceId(idFromSource(source), ids);
    add({ id, name: config.name, source, origin: 'managed', enabled: true, locked: true });
  }

  if (managed?.includeCuratedMarketplaces !== false) {
    for (const curated of CURATED_MARKETPLACES) {
      const m: ResolvedMarketplace = {
        id: curated.id,
        name: curated.name,
        description: curated.description,
        source: curated.source,
        origin: 'curated',
        enabled: state.curated[curated.id] === true,
        locked: false,
      };
      if (matchesBlocked(m, blocked)) m.blocked = 'policy';
      add(m);
    }
  }

  for (const config of state.marketplaces) {
    const m: ResolvedMarketplace = {
      id: config.id,
      name: config.name,
      source: config.source,
      origin: 'user',
      enabled: config.enabled,
      locked: false,
    };
    if (managed?.allowCustomMarketplaces === false) m.blocked = 'custom';
    else if (matchesBlocked(m, blocked)) m.blocked = 'policy';
    add(m);
  }

  const manages = !!managed && (managed.marketplaces !== undefined || managed.blockedMarketplaces !== undefined
    || managed.allowCustomMarketplaces !== undefined || managed.includeCuratedMarketplaces !== undefined);
  return { marketplaces: list, allowCustom, managedPath: manages ? managed!.path : undefined };
}

export function findMarketplace(id: string, configDir: string = CONFIG_DIR): ResolvedMarketplace | null {
  return resolveMarketplaces(configDir).marketplaces.find(m => m.id === id) ?? null;
}

/** A marketplace can be used: on and not forbidden */
export function isMarketplaceActive(m: ResolvedMarketplace): boolean {
  return m.enabled && !m.blocked;
}

/** The folder whose .claude-plugin/marketplace.json is read */
export function marketplaceRoot(m: Pick<ResolvedMarketplace, 'id' | 'source'>, configDir: string = CONFIG_DIR): string {
  if (m.source.type === 'local') return m.source.path;
  const dir = marketplaceCloneDir(m.id, configDir);
  const sub = normalizeRepoSubpath(m.source.path);
  return sub ? join(dir, sub) : dir;
}

function hasLocalCopy(m: ResolvedMarketplace, configDir: string): boolean {
  if (m.source.type === 'local') return existsSync(m.source.path);
  return existsSync(join(marketplaceCloneDir(m.id, configDir), '.git'));
}

// ============================================================
// Git
// ============================================================

async function cloneTo(source: Extract<MarketplaceSource, { type: 'git' }>, dir: string): Promise<string> {
  removeGitClone(dir);
  mkdirSync(dirname(dir), { recursive: true });
  const { config, shallow } = gitTransport(source.url);
  if (source.ref && COMMIT_PATTERN.test(source.ref)) {
    await runGit([...config, 'clone', '--quiet', '--no-checkout', '--', source.url, dir]);
    await runGit(['checkout', '--quiet', source.ref], dir);
  } else {
    const branch = source.ref ? ['--branch', source.ref] : [];
    await runGit([...config, 'clone', '--quiet', ...shallow, ...branch, '--', source.url, dir]);
  }
  return (await runGit(['rev-parse', 'HEAD'], dir)).trim();
}

/** Bring a clone to the latest commit of its branch (a pull without merges: the copy is never edited) */
async function pull(source: Extract<MarketplaceSource, { type: 'git' }>, dir: string): Promise<string> {
  if (source.ref && COMMIT_PATTERN.test(source.ref)) {
    await runGit(['checkout', '--quiet', '--force', source.ref], dir);
  } else {
    const { config, shallow } = gitTransport(source.url);
    await runGit([...config, 'fetch', '--quiet', ...shallow, 'origin', source.ref ?? 'HEAD'], dir);
    await runGit(['reset', '--quiet', '--hard', 'FETCH_HEAD'], dir);
  }
  return (await runGit(['rev-parse', 'HEAD'], dir)).trim();
}

function errorText(e: unknown): string {
  return e instanceof Error ? e.message : String(e);
}

const inflight = new Map<string, Promise<void>>();

/**
 * Make sure a marketplace has a local copy, and pull the latest commit when
 * `refresh` is set. Failures are recorded on the marketplace (the last good
 * copy stays usable) instead of thrown.
 */
export function syncMarketplace(m: ResolvedMarketplace, options: { refresh?: boolean; configDir?: string } = {}): Promise<void> {
  const configDir = options.configDir ?? CONFIG_DIR;
  const flightKey = `${configDir}\0${m.id}`;
  const running = inflight.get(flightKey);
  if (running) return running;
  const task = (async () => {
    const key = marketplaceSourceKey(m.source);
    const previous = readState(configDir).sync[m.id];
    let info: SyncInfo;
    if (m.source.type === 'local') {
      if (!options.refresh && previous?.key === key) return;
      const ok = existsSync(m.source.path);
      info = { key, updatedAt: Date.now(), ...(ok ? {} : { error: `Folder not found: ${m.source.path}` }) };
    } else {
      const dir = marketplaceCloneDir(m.id, configDir);
      const present = existsSync(join(dir, '.git')) && previous?.key === key;
      if (present && !options.refresh) return;
      // A failed download is retried by a refresh, not on every catalog load
      if (!present && !options.refresh && previous?.key === key && previous.error) return;
      try {
        const commit = present ? await pull(m.source, dir) : await cloneTo(m.source, dir);
        info = { key, commit, updatedAt: Date.now() };
      } catch (e) {
        if (!present) removeGitClone(dir);
        const action = present ? 'Could not refresh' : 'Could not download';
        info = { ...(present ? previous : {}), key, error: `${action} ${describeMarketplaceSource(m.source)}: ${errorText(e)}` };
      }
    }
    updateState(configDir, state => { state.sync[m.id] = info; });
  })().finally(() => inflight.delete(flightKey));
  inflight.set(flightKey, task);
  return task;
}

// ============================================================
// Reading
// ============================================================

/** Read a marketplace's manifest from its local copy; null with an error when it cannot be read */
export function readMarketplace(m: ResolvedMarketplace, configDir: string = CONFIG_DIR): { manifest: MarketplaceManifest | null; root: string; error?: string } {
  const root = marketplaceRoot(m, configDir);
  if (!hasLocalCopy(m, configDir)) return { manifest: null, root, error: undefined };
  try {
    if (m.source.type === 'git') folderInRepository(marketplaceCloneDir(m.id, configDir), normalizeRepoSubpath(m.source.path));
    return { manifest: readMarketplaceManifest(root), root };
  } catch (e) {
    return { manifest: null, root, error: errorText(e) };
  }
}

/**
 * The folder of a plugin that lies in a marketplace, or null. In one that was downloaded a link must not lead out of it: that would be a folder of this
 * computer. A folder that the person named is their own, and so is what they linked in it.
 */
export function marketplacePluginFolder(root: string, path: string, source: MarketplaceSource['type']): string | null {
  const folder = path ? join(root, path) : root;
  if (source === 'local') return existsSync(folder) && statSync(folder).isDirectory() ? folder : null;
  try {
    return folderInRepository(root, path || undefined);
  } catch {
    return null;
  }
}

/** Plugins of a manifest the app can install: a relative source needs its folder */
export function usableMarketplacePlugins(manifest: MarketplaceManifest, root: string, source: MarketplaceSource['type']): { plugins: MarketplacePlugin[]; warnings: string[] } {
  const plugins: MarketplacePlugin[] = [];
  const warnings = [...manifest.warnings];
  for (const plugin of manifest.plugins) {
    if (plugin.source.type === 'relative' && !marketplacePluginFolder(root, plugin.source.path, source)) {
      warnings.push(`"${plugin.name}": folder ${plugin.source.path || '.'} not found in the marketplace`);
      continue;
    }
    plugins.push(plugin);
  }
  return { plugins, warnings };
}

export function marketplaceStatus(m: ResolvedMarketplace, configDir: string = CONFIG_DIR): MarketplaceStatus {
  const sync = readState(configDir).sync[m.id];
  const synced = sync?.key === marketplaceSourceKey(m.source) ? sync : undefined;
  const { manifest, root, error } = readMarketplace(m, configDir);
  const usable = manifest ? usableMarketplacePlugins(manifest, root, m.source.type) : null;
  return {
    id: m.id,
    name: m.name ?? manifest?.name ?? m.id,
    description: m.description ?? manifest?.description,
    owner: manifest?.owner,
    source: m.source,
    label: describeMarketplaceSource(m.source),
    origin: m.origin,
    enabled: m.enabled,
    locked: m.locked,
    ...(m.blocked ? { blocked: m.blocked } : {}),
    cloned: hasLocalCopy(m, configDir),
    commit: synced?.commit,
    updatedAt: synced?.updatedAt,
    pluginCount: usable?.plugins.length ?? 0,
    error: synced?.error ?? error,
    warnings: usable?.warnings.length ? usable.warnings : undefined,
  };
}

export function listMarketplaces(configDir: string = CONFIG_DIR): MarketplacesView {
  const resolved = resolveMarketplaces(configDir);
  return {
    marketplaces: resolved.marketplaces.map(m => marketplaceStatus(m, configDir)),
    allowCustom: resolved.allowCustom,
    managedPath: resolved.managedPath,
  };
}

// ============================================================
// Changes
// ============================================================

function policyError(m: ResolvedMarketplace): Error {
  return new Error(m.blocked === 'list'
    ? 'Your organisation allows only the plugins on its own list'
    : m.blocked === 'custom'
    ? 'Your organisation does not allow adding marketplaces'
    : `Your organisation does not allow the marketplace ${describeMarketplaceSource(m.source)}`);
}

/**
 * Add a marketplace from what the user typed. Git marketplaces are cloned and
 * checked for a valid marketplace.json before they are saved.
 */
export async function addMarketplace(input: string, options: { ref?: string; configDir?: string } = {}): Promise<MarketplacesView> {
  const configDir = options.configDir ?? CONFIG_DIR;
  const source = parseMarketplaceInput(input, options.ref);
  const resolved = resolveMarketplaces(configDir);
  const key = marketplaceSourceKey(source);

  const existing = resolved.marketplaces.find(m => marketplaceSourceKey(m.source) === key);
  if (existing?.origin === 'curated' && !existing.blocked) {
    // Adding a curated marketplace turns it on
    return setMarketplaceEnabled(existing.id, true, configDir);
  }
  if (existing && !existing.blocked) throw new Error(`This marketplace is already added as "${marketplaceStatus(existing, configDir).name}"`);
  if (!resolved.allowCustom) throw new Error('Your organisation does not allow adding marketplaces');
  if (pluginRules()?.forbiddenMarketplaces.some(one => isSamePlace(source, one))) throw policyError({ id: '', source, origin: 'user', enabled: true, locked: false, blocked: 'policy' });
  const blockedRules = readManagedCatalogSettings(configDir)?.blockedMarketplaces ?? [];
  if (matchesBlocked({ id: '', source }, blockedRules)) throw policyError({ id: '', source, origin: 'user', enabled: true, locked: false, blocked: 'policy' });

  // Download (or read) and validate before saving anything
  let manifest: MarketplaceManifest;
  let staged: string | null = null;
  let commit: string | undefined;
  if (source.type === 'git') {
    staged = join(marketplacesDir(configDir), `.adding-${randomUUID().slice(0, 8)}`);
    try {
      commit = await cloneTo(source, staged);
    } catch (e) {
      removeGitClone(staged);
      throw new Error(`Could not download ${describeMarketplaceSource(source)}: ${errorText(e)}`);
    }
  }
  try {
    try {
      manifest = readMarketplaceManifest(source.type === 'git' ? folderInRepository(staged!, normalizeRepoSubpath(source.path)) : source.path);
    } catch (e) {
      throw new Error(`${describeMarketplaceSource(source)} is not a plugin marketplace: ${errorText(e)}`);
    }

    const taken = [...resolved.marketplaces.map(m => m.id), ...CURATED_MARKETPLACES.map(m => m.id)];
    const id = toMarketplaceId(manifest.name, taken);
    if (staged) {
      const dir = marketplaceCloneDir(id, configDir);
      removeGitClone(dir);
      renameSync(staged, dir);
      staged = null;
    }
    const config: MarketplaceConfig = { id, name: manifest.name, source, enabled: true, addedAt: Date.now() };
    updateState(configDir, state => {
      // A forbidden entry for the same source is replaced
      state.marketplaces = state.marketplaces.filter(m => marketplaceSourceKey(m.source) !== key);
      state.marketplaces.push(config);
      state.sync[id] = { key, commit, updatedAt: Date.now() };
    });
    return { ...listMarketplaces(configDir), changedId: id };
  } finally {
    // A folder left behind must not hide why the marketplace was refused
    try {
      if (staged) removeGitClone(staged);
    } catch {}
  }
}

/** Remove a marketplace the user added: its local copy goes, installed plugins stay */
export function removeMarketplace(id: string, configDir: string = CONFIG_DIR): MarketplacesView {
  const m = findMarketplace(id, configDir);
  if (!m) throw new Error(`Marketplace "${id}" not found`);
  if (m.locked) throw new Error('This marketplace is managed by your organisation and cannot be removed');
  if (m.origin === 'curated') {
    // Curated marketplaces cannot be removed, only turned off
    updateState(configDir, state => {
      state.curated[id] = false;
      delete state.sync[id];
    });
  } else {
    updateState(configDir, state => {
      state.marketplaces = state.marketplaces.filter(c => c.id !== id);
      delete state.sync[id];
    });
  }
  removeGitClone(marketplaceCloneDir(id, configDir));
  return { ...listMarketplaces(configDir), changedId: id };
}

/** Turn a marketplace on or off; turning it on downloads it when needed */
export async function setMarketplaceEnabled(id: string, enabled: boolean, configDir: string = CONFIG_DIR): Promise<MarketplacesView> {
  const m = findMarketplace(id, configDir);
  if (!m) throw new Error(`Marketplace "${id}" not found`);
  if (m.locked) throw new Error('This marketplace is managed by your organisation and cannot be turned off');
  if (enabled && m.blocked) throw policyError(m);
  updateState(configDir, state => {
    if (m.origin === 'curated') state.curated[id] = enabled;
    else state.marketplaces = state.marketplaces.map(c => c.id === id ? { ...c, enabled } : c);
  });
  // Turning on downloads it now (and retries a failed download)
  if (enabled && !hasLocalCopy(m, configDir)) await syncMarketplace({ ...m, enabled }, { configDir, refresh: true });
  return { ...listMarketplaces(configDir), changedId: id };
}

/** Pull the latest commit of one marketplace, or of every marketplace that is on */
export async function refreshMarketplaces(id?: string, configDir: string = CONFIG_DIR): Promise<MarketplacesView> {
  const all = resolveMarketplaces(configDir).marketplaces;
  const targets = id ? all.filter(m => m.id === id) : all.filter(isMarketplaceActive);
  if (id && targets.length === 0) throw new Error(`Marketplace "${id}" not found`);
  for (const m of targets) {
    if (m.blocked) throw policyError(m);
  }
  await Promise.all(targets.map(m => syncMarketplace(m, { refresh: true, configDir })));
  return { ...listMarketplaces(configDir), ...(id ? { changedId: id } : {}) };
}
