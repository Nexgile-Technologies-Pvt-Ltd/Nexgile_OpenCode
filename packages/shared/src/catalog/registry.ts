/**
 * Catalog registries (#63, KR-120): the curated registry that ships with the
 * app, registries the user adds (an https URL, a file:// URL or a JSON file
 * path) and registries an organization manages. Remote registries are cached
 * on disk so the catalog still opens offline.
 */

import { existsSync, mkdirSync, readFileSync, renameSync, writeFileSync } from 'fs';
import { homedir } from 'os';
import { dirname, isAbsolute, join } from 'path';
import { fileURLToPath } from 'url';
import { CONFIG_DIR } from '../config/paths.ts';
import type { ApiSourceConfig } from '../sources/types.ts';
import { networkRefusalText, refusedByNetworkRules } from '../utils/network-refusal.ts';
import { BUILTIN_REGISTRY_ID, BUILTIN_REGISTRY_NAME, getBuiltinRegistry } from './builtin.ts';
import { ID_PATTERN, isRegistryConfig, readManagedCatalogSettings } from './managed.ts';
import { loadMarketplaceRegistries, marketplaceStateKey } from '../marketplaces/catalog.ts';
import {
  LIVE_REGISTRY_IDS,
  LIVE_REGISTRY_NAMES,
  enabledLiveRegistries,
  fetchLiveEntry,
  findRecentLiveEntry,
  isLiveRegistryId,
  isMcpEntryBlocked,
  liveRegistryUrl,
} from './live.ts';

export { MANAGED_CATALOG_ENV, MANAGED_CATALOG_FILE, readManagedCatalogSettings } from './managed.ts';
import type {
  CatalogEntry,
  CatalogEntryKind,
  CatalogRegistryConfig,
  CatalogRegistryDocument,
  CatalogRegistryStatus,
  CatalogSettings,
  CatalogSettingsView,
  LiveRegistryId,
  McpMarketplaceCategory,
} from './types.ts';

const FETCH_TIMEOUT_MS = 15_000;
const MAX_REGISTRY_BYTES = 5 * 1024 * 1024;
const MEMORY_TTL_MS = 5 * 60_000;

function catalogDir(configDir: string): string {
  return join(configDir, 'catalog');
}

function writeJsonAtomic(path: string, data: unknown): void {
  mkdirSync(dirname(path), { recursive: true });
  const tmp = `${path}.${process.pid}.tmp`;
  writeFileSync(tmp, JSON.stringify(data, null, 2));
  renameSync(tmp, path);
}

function readJson(path: string): unknown {
  return JSON.parse(readFileSync(path, 'utf-8'));
}

// ============================================================
// Parsing
// ============================================================

function str(value: unknown): string | undefined {
  return typeof value === 'string' && value.trim() ? value.trim() : undefined;
}

function strList(value: unknown): string[] | undefined {
  if (!Array.isArray(value)) return undefined;
  const list = value.filter((v): v is string => typeof v === 'string' && !!v.trim()).map(v => v.trim());
  return list.length > 0 ? list : undefined;
}

function strRecord(value: unknown): Record<string, string> | undefined {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return undefined;
  const entries = Object.entries(value as Record<string, unknown>).filter(([, v]) => typeof v === 'string');
  return entries.length > 0 ? Object.fromEntries(entries) as Record<string, string> : undefined;
}

const API_AUTH_TYPES = new Set(['bearer', 'header', 'query', 'basic', 'oauth', 'none']);
const MCP_AUTH_TYPES = new Set(['oauth', 'bearer', 'none']);
const MCP_CATEGORIES = new Set(['development', 'productivity', 'data', 'web', 'monitoring', 'design', 'reference', 'community']);

/** Validate one registry entry; returns null (with a reason) for an entry the app cannot use */
export function parseCatalogEntry(raw: unknown, impliedKind?: CatalogEntryKind): { entry: CatalogEntry | null; error?: string } {
  if (!raw || typeof raw !== 'object') return { entry: null, error: 'Entry is not an object' };
  const r = raw as Record<string, unknown>;
  const id = str(r.id);
  if (!id || !ID_PATTERN.test(id)) return { entry: null, error: `Invalid entry id "${String(r.id)}"` };
  const kind = (str(r.kind) ?? impliedKind) as CatalogEntryKind | undefined;
  const name = str(r.name) ?? id;
  const base = {
    id,
    name,
    description: str(r.description) ?? '',
    publisher: str(r.publisher),
    homepage: str(r.homepage),
    icon: str(r.icon),
    tags: strList(r.tags),
    version: str(r.version),
  };

  if (kind === 'plugin') {
    const install = r.install as Record<string, unknown> | undefined;
    const type = str(install?.type) ?? (str(install?.url) ? 'git' : str(install?.path) ? 'local' : undefined);
    if (type === 'git' && str(install?.url)) {
      return {
        entry: {
          ...base,
          kind,
          pluginName: str(r.pluginName),
          install: { type: 'git', url: str(install!.url)!, ref: str(install!.ref), path: str(install!.path) },
        },
      };
    }
    if (type === 'local' && str(install?.path)) {
      return { entry: { ...base, kind, pluginName: str(r.pluginName), install: { type: 'local', path: str(install!.path)! } } };
    }
    return { entry: null, error: `Plugin "${id}" has no install.url or install.path` };
  }

  if (kind === 'mcp') {
    const m = (r.mcp ?? r.server) as Record<string, unknown> | undefined;
    if (!m || typeof m !== 'object') return { entry: null, error: `MCP server "${id}" has no mcp block` };
    const command = str(m.command);
    const url = str(m.url);
    if (!command && !url) return { entry: null, error: `MCP server "${id}" needs a command or a url` };
    const type = str(m.type) ?? str(m.transport);
    const authType = str(m.authType);
    const categories = strList(r.categories)?.filter((c): c is McpMarketplaceCategory => MCP_CATEGORIES.has(c));
    return {
      entry: {
        ...base,
        kind,
        setup: str(r.setup),
        ...(r.verified === true ? { verified: true } : {}),
        ...(categories && categories.length > 0 ? { categories } : {}),
        mcp: command
          ? { type: 'stdio', command, args: strList(m.args), env: strRecord(m.env) }
          : {
              type: type === 'sse' ? 'sse' : 'http',
              url,
              headers: strRecord(m.headers),
              authType: authType && MCP_AUTH_TYPES.has(authType) ? authType as 'oauth' | 'bearer' | 'none' : 'none',
            },
      },
    };
  }

  if (kind === 'api') {
    const a = r.api as Record<string, unknown> | undefined;
    const baseUrl = str(a?.baseUrl);
    if (!a || !baseUrl || !/^https?:\/\//i.test(baseUrl)) return { entry: null, error: `API "${id}" needs an http(s) api.baseUrl` };
    const authType = str(a.authType) ?? 'none';
    if (!API_AUTH_TYPES.has(authType)) return { entry: null, error: `API "${id}" has an unknown authType "${authType}"` };
    return {
      entry: {
        ...base,
        kind,
        provider: str(r.provider),
        setup: str(r.setup),
        // Keep the other ApiSourceConfig fields (header names, test endpoint…) as given
        api: { ...(a as object), baseUrl, authType } as ApiSourceConfig,
      },
    };
  }

  return { entry: null, error: `Entry "${id}" has an unknown kind "${String(r.kind)}"` };
}

/** Parse a registry file. Bad entries are skipped and reported. */
export function parseRegistryDocument(raw: unknown): { document: CatalogRegistryDocument; errors: string[] } {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) {
    throw new Error('The registry is not a JSON object');
  }
  const r = raw as Record<string, unknown>;
  const errors: string[] = [];
  const entries: CatalogEntry[] = [];
  const seen = new Set<string>();
  const add = (list: unknown, kind?: CatalogEntryKind) => {
    if (!Array.isArray(list)) return;
    for (const item of list) {
      const { entry, error } = parseCatalogEntry(item, kind);
      if (!entry) {
        if (error) errors.push(error);
        continue;
      }
      if (seen.has(entry.id)) {
        errors.push(`Duplicate entry id "${entry.id}"`);
        continue;
      }
      seen.add(entry.id);
      entries.push(entry);
    }
  };
  add(r.entries);
  add(r.plugins, 'plugin');
  add(r.mcpServers, 'mcp');
  add(r.apis, 'api');
  if (!Array.isArray(r.entries) && !Array.isArray(r.plugins) && !Array.isArray(r.mcpServers) && !Array.isArray(r.apis)) {
    throw new Error('The registry has no entries');
  }
  return { document: { name: str(r.name), description: str(r.description), entries }, errors };
}

// ============================================================
// Settings
// ============================================================

const DEFAULT_SETTINGS: CatalogSettings = { registries: [], includeBuiltin: true };

function settingsPath(configDir: string): string {
  return join(catalogDir(configDir), 'settings.json');
}

export function readCatalogSettings(configDir: string = CONFIG_DIR): CatalogSettings {
  try {
    const raw = readJson(settingsPath(configDir)) as Partial<CatalogSettings>;
    const live = raw.liveRegistries && typeof raw.liveRegistries === 'object' ? raw.liveRegistries as Record<string, unknown> : null;
    const liveRegistries: Partial<Record<LiveRegistryId, boolean>> = {};
    for (const id of LIVE_REGISTRY_IDS) if (typeof live?.[id] === 'boolean') liveRegistries[id] = live[id] as boolean;
    return {
      includeBuiltin: raw.includeBuiltin !== false,
      registries: Array.isArray(raw.registries) ? raw.registries.filter(isRegistryConfig) : [],
      ...(Object.keys(liveRegistries).length > 0 ? { liveRegistries } : {}),
    };
  } catch {
    return { ...DEFAULT_SETTINGS, registries: [] };
  }
}

export function writeCatalogSettings(settings: CatalogSettings, configDir: string = CONFIG_DIR): void {
  writeJsonAtomic(settingsPath(configDir), settings);
  invalidateCatalogCache();
}

export function getCatalogSettingsView(configDir: string = CONFIG_DIR): CatalogSettingsView {
  const settings = readCatalogSettings(configDir);
  const managed = readManagedCatalogSettings(configDir);
  return {
    settings,
    managed,
    includeBuiltin: managed?.includeBuiltin ?? settings.includeBuiltin,
    allowCustomRegistries: managed?.allowCustomRegistries ?? true,
    includeLiveRegistries: managed?.includeLiveRegistries ?? true,
  };
}

/** Make a registry id from a name, unique among the given ids */
export function toRegistryId(name: string, taken: Iterable<string>): string {
  const used = new Set(taken);
  const base = name.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 40) || 'registry';
  const reserved = (value: string) => value === BUILTIN_REGISTRY_ID || isLiveRegistryId(value);
  let id = reserved(base) ? `${base}-2` : base;
  let n = 2;
  while (used.has(id) || reserved(id)) id = `${base}-${n++}`;
  return id;
}

/** Normalize what the user typed as a registry location */
export function normalizeRegistryUrl(input: string): string {
  const text = input.trim();
  if (/^https:\/\//i.test(text) || /^file:\/\//i.test(text)) return text;
  // Over plain http anybody on the way can change which plugins are offered; only a registry of this computer may use it
  if (/^http:\/\//i.test(text)) {
    if (/^http:\/\/(localhost|127(\.\d{1,3}){3}|\[::1\])([:/]|$)/i.test(text)) return text;
    throw new Error('Enter an address that begins with https://. Over http, somebody on the way could change what the registry offers');
  }
  if (text === '~' || text.startsWith('~/')) return join(homedir(), text.slice(1));
  if (isAbsolute(text)) return text;
  throw new Error('Enter an https:// URL, a file:// URL or the full path of a registry JSON file');
}

/** The same address, however its host and a slash at its end are written */
function sameLocation(a: string, b: string): boolean {
  const plain = (location: string) => {
    if (!/^(https?|file):\/\//i.test(location)) return location.replace(/[\\/]+$/, '');
    try {
      return new URL(location).href.replace(/\/+$/, '');
    } catch {
      return location;
    }
  };
  return plain(a) === plain(b);
}

/** Add a user registry; fails when an admin turned custom registries off */
export function addCatalogRegistry(name: string, url: string, configDir: string = CONFIG_DIR): CatalogRegistryConfig {
  const view = getCatalogSettingsView(configDir);
  if (!view.allowCustomRegistries) throw new Error('Your organization manages the catalog registries');
  const location = normalizeRegistryUrl(url);
  const known = [...view.settings.registries, ...(view.managed?.registries ?? [])].find(r => sameLocation(r.url, location));
  if (known) throw new Error(`This registry is in the list already, as "${known.name}"`);
  const displayName = name.trim() || location;
  const taken = [...view.settings.registries.map(r => r.id), ...(view.managed?.registries ?? []).map(r => r.id)];
  const registry: CatalogRegistryConfig = { id: toRegistryId(displayName, taken), name: displayName, url: location, enabled: true };
  writeCatalogSettings({ ...view.settings, registries: [...view.settings.registries, registry] }, configDir);
  return registry;
}

export function removeCatalogRegistry(id: string, configDir: string = CONFIG_DIR): boolean {
  const settings = readCatalogSettings(configDir);
  const registries = settings.registries.filter(r => r.id !== id);
  if (registries.length === settings.registries.length) return false;
  writeCatalogSettings({ ...settings, registries }, configDir);
  return true;
}

export function setCatalogRegistryEnabled(id: string, enabled: boolean, configDir: string = CONFIG_DIR): boolean {
  const settings = readCatalogSettings(configDir);
  if (id === BUILTIN_REGISTRY_ID) {
    writeCatalogSettings({ ...settings, includeBuiltin: enabled }, configDir);
    return true;
  }
  if (isLiveRegistryId(id)) {
    writeCatalogSettings({ ...settings, liveRegistries: { ...settings.liveRegistries, [id]: enabled } }, configDir);
    return true;
  }
  if (!settings.registries.some(r => r.id === id)) return false;
  writeCatalogSettings({ ...settings, registries: settings.registries.map(r => r.id === id ? { ...r, enabled } : r) }, configDir);
  return true;
}

// ============================================================
// Fetching
// ============================================================

function cachePath(configDir: string, id: string): string {
  return join(catalogDir(configDir), 'cache', `${id}.json`);
}

/** Read a registry from its location (network or file) */
export async function fetchRegistryDocument(url: string): Promise<unknown> {
  if (/^https?:\/\//i.test(url)) {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), FETCH_TIMEOUT_MS);
    try {
      const response = await fetch(url, { signal: controller.signal, headers: { Accept: 'application/json' } });
      if (!response.ok) throw new Error(`HTTP ${response.status}`);
      const text = await response.text();
      if (text.length > MAX_REGISTRY_BYTES) throw new Error('The registry is too large');
      return JSON.parse(text);
    } catch (e) {
      if ((e as Error).name === 'AbortError') throw new Error('The registry did not answer in time');
      if (refusedByNetworkRules((e as Error).message)) throw new Error(networkRefusalText(url));
      throw e;
    } finally {
      clearTimeout(timer);
    }
  }
  const path = /^file:\/\//i.test(url) ? fileURLToPath(url) : url;
  if (!existsSync(path)) throw new Error(`File not found: ${path}`);
  const text = readFileSync(path, 'utf-8');
  if (text.length > MAX_REGISTRY_BYTES) throw new Error('The registry is too large');
  return JSON.parse(text);
}

export interface LoadedRegistry {
  status: CatalogRegistryStatus;
  entries: CatalogEntry[];
}

async function loadRegistry(config: CatalogRegistryConfig, managed: boolean, configDir: string): Promise<LoadedRegistry> {
  const enabled = config.enabled !== false;
  const status: CatalogRegistryStatus = { id: config.id, name: config.name, url: config.url, builtin: false, managed, enabled, entryCount: 0 };
  if (!enabled) return { status, entries: [] };
  try {
    const { document, errors } = parseRegistryDocument(await fetchRegistryDocument(config.url));
    const fetchedAt = Date.now();
    try {
      writeJsonAtomic(cachePath(configDir, config.id), { fetchedAt, url: config.url, document });
    } catch {
      // The cache only helps offline
    }
    return {
      status: { ...status, entryCount: document.entries.length, fetchedAt, ...(errors.length > 0 ? { skipped: { count: errors.length, reasons: errors.slice(0, 3) } } : {}) },
      entries: document.entries,
    };
  } catch (e) {
    const error = e instanceof Error ? e.message : String(e);
    try {
      const cached = readJson(cachePath(configDir, config.id)) as { fetchedAt: number; url: string; document: unknown };
      if (cached.url === config.url) {
        const { document } = parseRegistryDocument(cached.document);
        return { status: { ...status, entryCount: document.entries.length, fetchedAt: cached.fetchedAt, fromCache: true, error }, entries: document.entries };
      }
    } catch {
      // No usable cache
    }
    return { status: { ...status, error }, entries: [] };
  }
}

let memory: { key: string; at: number; registries: LoadedRegistry[] } | null = null;

export function invalidateCatalogCache(): void {
  memory = null;
}

/**
 * All registries with their entries, in priority order: managed registries,
 * the user's registries, plugin marketplaces (#64), then the curated registry. Remote registries are
 * fetched at most every few minutes unless `refresh` is set.
 */
export async function loadCatalogRegistries(options: { refresh?: boolean; configDir?: string } = {}): Promise<LoadedRegistry[]> {
  const configDir = options.configDir ?? CONFIG_DIR;
  const view = getCatalogSettingsView(configDir);
  // Marketplace changes (add, refresh, remove) change their state file and so the key
  const cacheKey = () => JSON.stringify([configDir, view, marketplaceStateKey(configDir)]);
  if (!options.refresh && memory && memory.key === cacheKey() && Date.now() - memory.at < MEMORY_TTL_MS) return memory.registries;

  const managed = view.managed?.registries ?? [];
  const managedIds = new Set(managed.map(r => r.id));
  const user = view.allowCustomRegistries ? view.settings.registries.filter(r => !managedIds.has(r.id)) : [];
  const [loaded, marketplaces] = await Promise.all([
    Promise.all([
      ...managed.map(r => loadRegistry(r, true, configDir)),
      ...user.map(r => loadRegistry(r, false, configDir)),
    ]),
    // Plugin marketplaces from Git repositories (#64)
    loadMarketplaceRegistries({ configDir, refresh: options.refresh }),
  ]);
  loaded.push(...marketplaces);
  // Live MCP registries (MCP-01): searched page by page in the MCP marketplace, so no entries here
  if (view.includeLiveRegistries) {
    const enabledLive = new Set(enabledLiveRegistries(view));
    for (const id of LIVE_REGISTRY_IDS) {
      loaded.push({
        status: {
          id,
          name: LIVE_REGISTRY_NAMES[id],
          url: liveRegistryUrl(id),
          kind: 'live',
          builtin: false,
          managed: false,
          enabled: enabledLive.has(id),
          entryCount: 0,
        },
        entries: [],
      });
    }
  }
  const builtin = getBuiltinRegistry();
  loaded.push({
    status: {
      id: BUILTIN_REGISTRY_ID,
      name: BUILTIN_REGISTRY_NAME,
      builtin: true,
      managed: view.managed?.includeBuiltin !== undefined,
      enabled: view.includeBuiltin,
      entryCount: builtin.entries.length,
    },
    entries: view.includeBuiltin ? builtin.entries : [],
  });
  memory = { key: cacheKey(), at: Date.now(), registries: loaded };
  return loaded;
}

/**
 * Find an entry by registry and id. A live MCP registry's entry comes from a
 * recent search, else from the registry by `sourceName` (its name there).
 * Entries the organization hides are not found.
 */
export async function findCatalogEntry(
  registryId: string,
  entryId: string,
  configDir?: string,
  options: { sourceName?: string } = {},
): Promise<{ entry: CatalogEntry; registry: CatalogRegistryStatus } | null> {
  if (isLiveRegistryId(registryId)) {
    const view = getCatalogSettingsView(configDir ?? CONFIG_DIR);
    if (!enabledLiveRegistries(view).includes(registryId)) return null;
    let entry = findRecentLiveEntry(registryId, entryId);
    if (!entry && options.sourceName) {
      try {
        entry = await fetchLiveEntry(registryId, options.sourceName);
      } catch {
        entry = null;
      }
    }
    if (!entry || entry.id !== entryId || isMcpEntryBlocked(entry, view.managed?.blockedMcpServers ?? [])) return null;
    return {
      entry,
      registry: { id: registryId, name: LIVE_REGISTRY_NAMES[registryId], url: liveRegistryUrl(registryId), kind: 'live', builtin: false, managed: false, enabled: true, entryCount: 0 },
    };
  }
  const registries = await loadCatalogRegistries({ configDir });
  const registry = registries.find(r => r.status.id === registryId);
  const entry = registry?.entries.find(e => e.id === entryId);
  if (!registry || !entry) return null;
  if (entry.kind === 'mcp' && isMcpEntryBlocked(entry, getCatalogSettingsView(configDir ?? CONFIG_DIR).managed?.blockedMcpServers ?? [])) return null;
  return { entry, registry: registry.status };
}
