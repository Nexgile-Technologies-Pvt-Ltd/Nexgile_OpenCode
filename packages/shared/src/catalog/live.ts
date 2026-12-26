/**
 * Live MCP registries (MCP-01, #166): the official MCP Registry
 * (registry.modelcontextprotocol.io) and Smithery (registry.smithery.ai).
 *
 * Unlike registry files, these are searched and paged on the server, so they
 * are not loaded whole: `searchMcpMarketplace` asks each one for a page,
 * normalizes the servers into MCP catalog entries and merges them with the
 * MCP servers of the curated and organization registries. Pages are kept in
 * memory for a few minutes and on disk, so a registry that stops answering
 * still shows what it returned last time.
 *
 * Base URLs can be changed with NEXGILE_MCP_REGISTRY_URL and
 * NEXGILE_SMITHERY_REGISTRY_URL (tests point them at a local server).
 * SMITHERY_API_KEY, when set, is sent to Smithery as a bearer token.
 */

import { matchesSearchQuery, normalizeSearchText, searchItems } from '../search/text.ts';
import { withSearchTerms } from '../search/term-pages.ts';
import { withBrowseFallback } from '../search/browse-fallback.ts';
import { networkRefusalText, refusedByNetworkRules } from '../utils/network-refusal.ts';
import { createHash } from 'crypto';
import { mkdirSync, readFileSync, readdirSync, renameSync, statSync, unlinkSync, writeFileSync } from 'fs';
import { join } from 'path';
import { CONFIG_DIR } from '../config/paths.ts';
import { getManagedSettings } from '../managed-settings/loader.ts';
import { isMcpServerAllowed, mcpServerEntryMatches } from '../managed-settings/match.ts';
import { ID_PATTERN } from './managed.ts';
import { categorizeMcpEntry, matchesMcpCategory } from './categories.ts';
import type {
  CatalogSettingsView,
  LiveRegistryId,
  McpCatalogEntry,
  McpEntryInput,
  McpMarketplaceCategory,
  McpMarketplaceSourceStatus,
  McpMarketplaceStatus,
} from './types.ts';

export const MCP_REGISTRY_ID = 'mcp-registry' as const;
export const SMITHERY_REGISTRY_ID = 'smithery' as const;
export const LIVE_REGISTRY_IDS: readonly LiveRegistryId[] = [MCP_REGISTRY_ID, SMITHERY_REGISTRY_ID];
export const LIVE_REGISTRY_NAMES: Record<LiveRegistryId, string> = {
  [MCP_REGISTRY_ID]: 'MCP Registry',
  [SMITHERY_REGISTRY_ID]: 'Smithery',
};

export const MCP_REGISTRY_URL_ENV = 'NEXGILE_MCP_REGISTRY_URL';
export const SMITHERY_REGISTRY_URL_ENV = 'NEXGILE_SMITHERY_REGISTRY_URL';
export const SMITHERY_API_KEY_ENV = 'SMITHERY_API_KEY';
const DEFAULT_URLS: Record<LiveRegistryId, string> = {
  [MCP_REGISTRY_ID]: 'https://registry.modelcontextprotocol.io',
  [SMITHERY_REGISTRY_ID]: 'https://registry.smithery.ai',
};
const URL_ENVS: Record<LiveRegistryId, string> = {
  [MCP_REGISTRY_ID]: MCP_REGISTRY_URL_ENV,
  [SMITHERY_REGISTRY_ID]: SMITHERY_REGISTRY_URL_ENV,
};

export const LIVE_PAGE_SIZE = 20;
const FETCH_TIMEOUT_MS = 12_000;
const MAX_RESPONSE_BYTES = 4 * 1024 * 1024;
const MEMORY_TTL_MS = 5 * 60_000;
const MAX_DISK_PAGES = 200;
/** Extra pages read when a category filter leaves a page empty */
const MAX_FILTER_PAGES = 3;

export function isLiveRegistryId(id: string): id is LiveRegistryId {
  return (LIVE_REGISTRY_IDS as readonly string[]).includes(id);
}

export function liveRegistryUrl(id: LiveRegistryId): string {
  const fromEnv = process.env[URL_ENVS[id]]?.trim();
  return (fromEnv || DEFAULT_URLS[id]).replace(/\/+$/, '');
}

/** The host name of an address, for a status that says where nothing answered; none for what is no address. */
export function hostOfUrl(url: string): string | undefined {
  return URL.canParse(url) ? new URL(url).hostname || undefined : undefined;
}

// ============================================================
// Fetching
// ============================================================

/** Why a registry request failed: `network` = no answer at all (offline, DNS, refused, timeout) */
export class LiveRegistryError extends Error {
  constructor(message: string, readonly kind: 'network' | 'http' | 'invalid', readonly status?: number) {
    super(message);
    this.name = 'LiveRegistryError';
  }
}

async function fetchJson(url: string, headers: Record<string, string> = {}): Promise<unknown> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), FETCH_TIMEOUT_MS);
  let response: Response;
  try {
    response = await fetch(url, { signal: controller.signal, headers: { Accept: 'application/json', ...headers } });
  } catch (e) {
    const error = e as Error & { cause?: { code?: string; message?: string } };
    if (refusedByNetworkRules(error.message)) throw new LiveRegistryError(networkRefusalText(url), 'network');
    const detail = error.name === 'AbortError' ? 'no answer in time' : error.cause?.code ?? error.cause?.message ?? error.message;
    throw new LiveRegistryError(`Could not reach ${new URL(url).host} (${detail})`, 'network');
  } finally {
    clearTimeout(timer);
  }
  if (!response.ok) throw new LiveRegistryError(`${new URL(url).host} answered HTTP ${response.status}`, 'http', response.status);
  const text = await response.text();
  if (text.length > MAX_RESPONSE_BYTES) throw new LiveRegistryError('The registry answer is too large', 'invalid');
  try {
    return JSON.parse(text);
  } catch {
    throw new LiveRegistryError('The registry did not answer with JSON', 'invalid');
  }
}

// ============================================================
// Normalization
// ============================================================

function str(value: unknown): string | undefined {
  return typeof value === 'string' && value.trim() ? value.trim() : undefined;
}

function record(value: unknown): Record<string, unknown> | undefined {
  return value && typeof value === 'object' && !Array.isArray(value) ? value as Record<string, unknown> : undefined;
}

function list(value: unknown): Record<string, unknown>[] {
  return Array.isArray(value) ? value.map(record).filter((v): v is Record<string, unknown> => !!v) : [];
}

function httpsUrl(value: unknown): string | undefined {
  const url = str(value);
  return url && /^https?:\/\//i.test(url) ? url : undefined;
}

/** A catalog id from a registry name: `io.github.acme/postgres-mcp` → `io-github-acme-postgres-mcp` */
export function liveEntryId(name: string): string {
  const base = name.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '');
  if (base.length <= 64 && ID_PATTERN.test(base)) return base;
  // Too long: keep the end (the server's own name) and a short hash of the whole name
  const hash = createHash('sha1').update(name).digest('hex').slice(0, 8);
  const tail = base.slice(-(64 - hash.length - 1)).replace(/^-+/, '');
  return `${tail}-${hash}`.replace(/^-+/, '') || hash;
}

/** `io.github.acme` → `acme`, `ai.waystation` → `waystation.ai` */
function publisherFromNamespace(namespace: string): string {
  const parts = namespace.split('.').filter(Boolean);
  if (parts[0] === 'io' && parts[1] === 'github' && parts[2]) return parts.slice(2).join('.');
  if (parts[0] === 'com' && parts[1] === 'github' && parts[2]) return parts.slice(2).join('.');
  return parts.reverse().join('.');
}

/** `postgres-mcp-hardened` → `Postgres Mcp Hardened` (only when the registry gives no title) */
function titleFromName(name: string): string {
  const last = name.split('/').pop() ?? name;
  return last.split(/[-_]+/).filter(Boolean).map(w => w[0]!.toUpperCase() + w.slice(1)).join(' ') || name;
}

function inputsFromEnv(value: unknown): McpEntryInput[] {
  return list(value).flatMap((v): McpEntryInput[] => {
    const name = str(v.name);
    if (!name || !/^[A-Za-z_][A-Za-z0-9_]*$/.test(name)) return [];
    return [{
      kind: 'env',
      name,
      description: str(v.description),
      isRequired: v.isRequired === true,
      isSecret: v.isSecret === true,
      default: str(v.default) ?? str(v.value),
    }];
  });
}

function inputsFromHeaders(value: unknown): McpEntryInput[] {
  return list(value).flatMap((v): McpEntryInput[] => {
    const name = str(v.name);
    if (!name) return [];
    return [{
      kind: 'header',
      name,
      description: str(v.description),
      isRequired: v.isRequired === true,
      isSecret: v.isSecret === true,
      default: str(v.value) ?? str(v.default),
    }];
  });
}

/** Positional and named arguments of a package (`runtimeArguments` / `packageArguments`) */
function packageArgs(value: unknown): string[] {
  const args: string[] = [];
  for (const arg of list(value)) {
    const type = str(arg.type);
    const val = str(arg.value) ?? str(arg.default);
    if (type === 'named') {
      const name = str(arg.name);
      if (!name) continue;
      if (val) args.push(name, val);
      else if (arg.isRequired !== true) continue;
      else args.push(name);
    } else if (val) {
      args.push(val);
    }
  }
  return args;
}

interface PackageChoice {
  mcp: McpCatalogEntry['mcp'];
  runtime: NonNullable<McpCatalogEntry['runtime']>;
  inputs: McpEntryInput[];
  packageRef: NonNullable<McpCatalogEntry['package']>;
}

/** How to run an official-registry package locally: npm (npx), PyPI (uvx) or OCI (docker) over stdio */
function packageChoice(pkg: Record<string, unknown>): PackageChoice | null {
  const registryType = str(pkg.registryType) ?? str(pkg.registry_type);
  const identifier = str(pkg.identifier) ?? str(pkg.name);
  const version = str(pkg.version);
  const transport = str(record(pkg.transport)?.type) ?? 'stdio';
  if (!registryType || !identifier || transport !== 'stdio') return null;
  const inputs = inputsFromEnv(pkg.environmentVariables ?? pkg.environment_variables);
  const runtimeArgs = packageArgs(pkg.runtimeArguments);
  const pkgArgs = packageArgs(pkg.packageArguments);
  const packageRef = { registryType, identifier, version };
  if (registryType === 'npm') {
    const spec = version ? `${identifier}@${version}` : identifier;
    return { runtime: 'node', inputs, packageRef, mcp: { type: 'stdio', command: 'npx', args: ['-y', ...runtimeArgs.filter(a => a !== '-y'), spec, ...pkgArgs] } };
  }
  if (registryType === 'pypi') {
    const spec = version ? `${identifier}==${version}` : identifier;
    return { runtime: 'python', inputs, packageRef, mcp: { type: 'stdio', command: 'uvx', args: [...runtimeArgs, spec, ...pkgArgs] } };
  }
  if (registryType === 'oci') {
    const image = version && !identifier.includes(':') && !identifier.includes('@') ? `${identifier}:${version}` : identifier;
    const envFlags = inputs.flatMap(i => ['-e', i.name]);
    return { runtime: 'docker', inputs, packageRef, mcp: { type: 'stdio', command: 'docker', args: ['run', '-i', '--rm', ...envFlags, ...runtimeArgs, image, ...pkgArgs] } };
  }
  return null;
}

/** One server from the official MCP Registry (`GET /v0/servers`); null for one the app cannot run */
export function normalizeOfficialServer(item: unknown): McpCatalogEntry | null {
  const wrapper = record(item);
  const server = record(wrapper?.server) ?? wrapper;
  if (!server) return null;
  const meta = record(record(wrapper?._meta)?.['io.modelcontextprotocol.registry/official']);
  const status = str(meta?.status) ?? str(server.status);
  if (status && status !== 'active') return null;
  if (meta?.isLatest === false) return null;
  const name = str(server.name);
  if (!name) return null;
  const description = str(server.description) ?? '';
  const repository = httpsUrl(record(server.repository)?.url);
  const homepage = httpsUrl(server.websiteUrl) ?? repository;
  const icon = list(server.icons).map(i => httpsUrl(i.src)).find(Boolean);
  const [namespace] = name.split('/');

  let choice: PackageChoice | null = null;
  for (const pkg of list(server.packages)) {
    const next = packageChoice(pkg);
    // npm, then PyPI, then Docker
    const rank = (c: PackageChoice | null) => c ? ['node', 'python', 'docker'].indexOf(c.runtime) : 99;
    if (next && rank(next) < rank(choice)) choice = next;
  }
  let mcp: McpCatalogEntry['mcp'] | undefined = choice?.mcp;
  let runtime: McpCatalogEntry['runtime'] = choice?.runtime;
  let inputs = choice?.inputs ?? [];
  if (!mcp) {
    const remotes = list(server.remotes);
    const remote = remotes.find(r => str(r.type) === 'streamable-http') ?? remotes.find(r => str(r.type) === 'sse');
    const url = httpsUrl(remote?.url);
    if (remote && url && !/\{[^}]+\}/.test(url)) {
      inputs = inputsFromHeaders(remote.headers);
      mcp = { type: str(remote.type) === 'sse' ? 'sse' : 'http', url, authType: 'none' };
      runtime = 'remote';
    }
  }
  if (!mcp) return null;

  const entry: McpCatalogEntry = {
    id: liveEntryId(name),
    kind: 'mcp',
    name: str(server.title) ?? titleFromName(name),
    description,
    publisher: namespace ? publisherFromNamespace(namespace) : undefined,
    homepage,
    repository,
    icon,
    version: str(server.version),
    sourceName: name,
    mcp,
    runtime,
    ...(inputs.length > 0 ? { inputs } : {}),
    ...(choice ? { package: choice.packageRef } : {}),
  };
  entry.categories = categorizeMcpEntry(entry, { community: true });
  return entry;
}

/** One server from Smithery's `GET /servers` list; null for one that is unlisted or inactive */
/** A homepage that is a source repository (GitHub, GitLab, Bitbucket) */
const SOURCE_HOST = /^https?:\/\/(www\.)?(github\.com|gitlab\.com|bitbucket\.org)\/[^/]+\/[^/]+/i;

export function normalizeSmitheryServer(item: unknown): McpCatalogEntry | null {
  const server = record(item);
  if (!server || server.unlisted === true || server.inactive === true) return null;
  const qualifiedName = str(server.qualifiedName);
  if (!qualifiedName) return null;
  const remote = server.remote !== false;
  const deploymentUrl = httpsUrl(server.deploymentUrl);
  const homepage = httpsUrl(server.homepage);
  // Its source repository, so a server the MCP Registry lists too shows once (MCP-01-04)
  const repository = httpsUrl(server.repository) ?? httpsUrl(record(server.repository)?.url)
    ?? (homepage && SOURCE_HOST.test(homepage) ? homepage : undefined);
  const entry: McpCatalogEntry = {
    id: liveEntryId(qualifiedName),
    kind: 'mcp',
    name: str(server.displayName) ?? titleFromName(qualifiedName),
    description: str(server.description) ?? '',
    publisher: str(server.owner) ?? str(server.namespace) ?? (qualifiedName.includes('/') ? qualifiedName.split('/')[0] : undefined),
    homepage: homepage ?? `https://smithery.ai/server/${qualifiedName}`,
    ...(repository ? { repository } : {}),
    icon: httpsUrl(server.iconUrl),
    sourceName: qualifiedName,
    verified: server.verified === true,
    useCount: typeof server.useCount === 'number' ? server.useCount : undefined,
    runtime: remote ? 'remote' : 'node',
    mcp: remote
      ? { type: 'http', url: deploymentUrl ?? `https://server.smithery.ai/${qualifiedName}/mcp`, authType: 'oauth' }
      : { type: 'stdio', command: 'npx', args: ['-y', '@smithery/cli@latest', 'run', qualifiedName] },
  };
  entry.categories = categorizeMcpEntry(entry, { community: !entry.verified });
  return entry;
}

/** What runs an MCP entry, from its command or URL (for entries whose registry does not say) */
export function inferMcpRuntime(mcp: McpCatalogEntry['mcp']): McpCatalogEntry['runtime'] {
  if (!mcp.command) return mcp.url ? 'remote' : undefined;
  const command = mcp.command.split(/[\\/]/).pop()!.replace(/\.(exe|cmd)$/i, '').toLowerCase();
  if (['npx', 'node', 'npm', 'bunx', 'bun', 'pnpm', 'yarn'].includes(command)) return 'node';
  if (['uvx', 'uv', 'python', 'python3', 'pipx'].includes(command)) return 'python';
  if (['docker', 'podman'].includes(command)) return 'docker';
  return undefined;
}

// ============================================================
// Pages and caching
// ============================================================

export interface LivePage {
  entries: McpCatalogEntry[];
  searchError?: string;
  /** Cursor of the next page; null at the end */
  next: string | null;
}

function mergeLivePages(pages: LivePage[], next: string | null): LivePage {
  return { entries: [...new Map(pages.flatMap(p => p.entries).map(e => [e.id, e])).values()], next };
}

/** The MCP Registry refuses a shorter search (HTTP 422: "search must contain at least 3 characters") */
const OFFICIAL_MIN_SEARCH_LENGTH = 3;

async function fetchOfficialPage(query: string, cursor: string | null): Promise<LivePage> {
  // Words the registry refuses ("ai", "db") are left out of its requests: one of them failed the whole
  // search. The results are still filtered by the whole query (searchLiveRegistries).
  const searchable = normalizeSearchText(query).split(' ').filter(word => word.length >= OFFICIAL_MIN_SEARCH_LENGTH).join(' ');
  return withSearchTerms(searchable, cursor, fetchOfficialListingPage, mergeLivePages);
}

async function fetchOfficialListingPage(query: string, cursor: string | null): Promise<LivePage> {
  const params = new URLSearchParams({ limit: String(LIVE_PAGE_SIZE), version: 'latest' });
  if (query) params.set('search', query);
  if (cursor) params.set('cursor', cursor);
  const raw = record(await fetchJson(`${liveRegistryUrl(MCP_REGISTRY_ID)}/v0/servers?${params}`));
  if (!raw || !Array.isArray(raw.servers)) throw new LiveRegistryError('The MCP Registry answer has no server list', 'invalid');
  const entries = raw.servers.map(normalizeOfficialServer).filter((e): e is McpCatalogEntry => !!e);
  return { entries, next: str(record(raw.metadata)?.nextCursor) ?? null };
}

async function fetchSmitheryPage(query: string, cursor: string | null): Promise<LivePage> {
  return withBrowseFallback(query, cursor, (q, c) => withSearchTerms(q, c, fetchSmitheryListingPage, mergeLivePages));
}

async function fetchSmitheryListingPage(query: string, cursor: string | null): Promise<LivePage> {
  const page = cursor ? Math.max(1, Number.parseInt(cursor, 10) || 1) : 1;
  const params = new URLSearchParams({ page: String(page), pageSize: String(LIVE_PAGE_SIZE) });
  if (query) params.set('q', query);
  const key = process.env[SMITHERY_API_KEY_ENV]?.trim();
  const raw = record(await fetchJson(`${liveRegistryUrl(SMITHERY_REGISTRY_ID)}/servers?${params}`, key ? { Authorization: `Bearer ${key}` } : {}));
  if (!raw || !Array.isArray(raw.servers)) throw new LiveRegistryError('The Smithery answer has no server list', 'invalid');
  const entries = raw.servers.map(normalizeSmitheryServer).filter((e): e is McpCatalogEntry => !!e);
  const pagination = record(raw.pagination);
  const totalPages = typeof pagination?.totalPages === 'number' ? pagination.totalPages : page;
  return { entries, next: page < totalPages && raw.servers.length > 0 ? String(page + 1) : null };
}

const FETCHERS: Record<LiveRegistryId, (query: string, cursor: string | null) => Promise<LivePage>> = {
  [MCP_REGISTRY_ID]: fetchOfficialPage,
  [SMITHERY_REGISTRY_ID]: fetchSmitheryPage,
};

const memory = new Map<string, { at: number; page: LivePage }>();
/** Entries listed recently, so Add finds them without asking the registry again */
const recentEntries = new Map<string, McpCatalogEntry>();

function pageKey(id: LiveRegistryId, query: string, cursor: string | null): string {
  return createHash('sha1').update(JSON.stringify(['word-search-v2', id, liveRegistryUrl(id), query.toLowerCase(), cursor])).digest('hex');
}

function diskDir(configDir: string): string {
  return join(configDir, 'catalog', 'cache', 'live');
}

function writeDiskPage(configDir: string, key: string, page: LivePage): void {
  try {
    const dir = diskDir(configDir);
    mkdirSync(dir, { recursive: true });
    const path = join(dir, `${key}.json`);
    const tmp = `${path}.${process.pid}.tmp`;
    writeFileSync(tmp, JSON.stringify({ fetchedAt: Date.now(), page }));
    renameSync(tmp, path);
    const files = readdirSync(dir).filter(f => f.endsWith('.json'));
    if (files.length > MAX_DISK_PAGES) {
      files
        .map(f => ({ f, at: statSync(join(dir, f)).mtimeMs }))
        .sort((a, b) => a.at - b.at)
        .slice(0, files.length - MAX_DISK_PAGES)
        .forEach(({ f }) => unlinkSync(join(dir, f)));
    }
  } catch {
    // The disk copy only helps when the registry is down
  }
}

function readDiskPage(configDir: string, key: string): { fetchedAt: number; page: LivePage } | null {
  try {
    const raw = JSON.parse(readFileSync(join(diskDir(configDir), `${key}.json`), 'utf-8')) as { fetchedAt: number; page: LivePage };
    return Array.isArray(raw.page?.entries) ? raw : null;
  } catch {
    return null;
  }
}

/** Forget the pages kept in memory (Refresh catalog) */
export function invalidateLiveRegistryCache(): void {
  memory.clear();
  recentEntries.clear();
}

interface LoadedPage {
  page: LivePage;
  error?: LiveRegistryError;
  fromCache?: boolean;
  fetchedAt?: number;
}

async function loadPage(id: LiveRegistryId, query: string, cursor: string | null, options: { refresh?: boolean; configDir: string }): Promise<LoadedPage> {
  const key = pageKey(id, query, cursor);
  const hit = memory.get(key);
  if (!options.refresh && hit && Date.now() - hit.at < MEMORY_TTL_MS) return { page: hit.page, fetchedAt: hit.at };
  try {
    const page = await FETCHERS[id](query, cursor);
    const at = Date.now();
    memory.set(key, { at, page });
    writeDiskPage(options.configDir, key, page);
    return { page, fetchedAt: at };
  } catch (e) {
    const error = e instanceof LiveRegistryError ? e : new LiveRegistryError(e instanceof Error ? e.message : String(e), 'invalid');
    const cached = readDiskPage(options.configDir, key);
    if (cached) return { page: cached.page, error, fromCache: true, fetchedAt: cached.fetchedAt };
    return { page: { entries: [], next: null }, error };
  }
}

// ============================================================
// Search
// ============================================================

/** Which live registries are on: the user's switches, unless the organization turned them all off */
export function enabledLiveRegistries(view: CatalogSettingsView): LiveRegistryId[] {
  if (!view.includeLiveRegistries) return [];
  return LIVE_REGISTRY_IDS.filter(id => view.settings.liveRegistries?.[id] !== false);
}

/** Whether the organization hides an MCP catalog entry (managed `allowedMcpServers`, managed catalog `blockedMcpServers`) */
export function isMcpEntryBlocked(entry: McpCatalogEntry, blocked: readonly string[] = [], allowed?: { allowedMcpServers?: string[] }): boolean {
  const identities = [entry.id, entry.name, entry.sourceName].filter((v): v is string => !!v).map(name => ({
    name,
    url: entry.mcp.url,
    command: entry.mcp.command,
    args: entry.mcp.args,
  }));
  if (blocked.some(pattern => identities.some(identity => mcpServerEntryMatches(pattern, identity)))) return true;
  const policy = allowed ?? getManagedSettings();
  if (policy.allowedMcpServers && !identities.some(identity => isMcpServerAllowed(policy, identity))) return true;
  return false;
}

/** Cursor of the merged list: each live registry's own cursor ('' = first page, null = done) */
type MergedCursor = Partial<Record<LiveRegistryId, string | null>>;

function decodeCursor(cursor: string | undefined): MergedCursor | null {
  if (!cursor) return null;
  try {
    const raw = JSON.parse(Buffer.from(cursor, 'base64url').toString('utf-8')) as Record<string, unknown>;
    const out: MergedCursor = {};
    for (const id of LIVE_REGISTRY_IDS) {
      const v = raw[id];
      out[id] = typeof v === 'string' ? v : null;
    }
    return out;
  } catch {
    return null;
  }
}

function encodeCursor(cursor: MergedCursor): string | undefined {
  if (!LIVE_REGISTRY_IDS.some(id => typeof cursor[id] === 'string')) return undefined;
  return Buffer.from(JSON.stringify(cursor)).toString('base64url');
}

export interface LiveSearchOptions {
  query?: string;
  category?: McpMarketplaceCategory;
  cursor?: string;
  refresh?: boolean;
  configDir?: string;
  view: CatalogSettingsView;
}

export interface LiveSearchResult {
  entries: Array<{ registryId: LiveRegistryId; entry: McpCatalogEntry }>;
  sources: McpMarketplaceSourceStatus[];
  nextCursor?: string;
  status: McpMarketplaceStatus;
}

function normalized(text: string | undefined): string {
  return (text ?? '').toLowerCase().replace(/^http:/, 'https:').replace(/\/\/www\./, '//').replace(/\/+$/, '').replace(/\.git$/, '');
}

/**
 * One page from every enabled live registry, merged: verified servers first
 * within each registry, then the registries' results interleaved so both show
 * near the top. `cursor` continues where the previous page stopped.
 */
export async function searchLiveRegistries(options: LiveSearchOptions): Promise<LiveSearchResult> {
  const configDir = options.configDir ?? CONFIG_DIR;
  const query = normalizeSearchText(options.query ?? '');
  const enabled = enabledLiveRegistries(options.view);
  const blocked = options.view.managed?.blockedMcpServers ?? [];
  const policy = getManagedSettings();
  const start = decodeCursor(options.cursor);
  const sources: McpMarketplaceSourceStatus[] = [];
  const perRegistry: Array<{ id: LiveRegistryId; entries: McpCatalogEntry[] }> = [];
  const next: MergedCursor = {};

  await Promise.all(enabled.map(async (id) => {
    let cursor: string | null = start ? start[id] ?? null : '';
    if (cursor === null) {
      next[id] = null;
      sources.push({ id, name: LIVE_REGISTRY_NAMES[id], kind: 'live', state: 'ok' });
      return;
    }
    const kept: McpCatalogEntry[] = [];
    let status: McpMarketplaceSourceStatus = { id, name: LIVE_REGISTRY_NAMES[id], kind: 'live', state: 'ok' };
    for (let i = 0; i < MAX_FILTER_PAGES; i++) {
      const loaded = await loadPage(id, query, cursor || null, { refresh: options.refresh, configDir });
      const error = loaded.error ?? (loaded.page.searchError ? new LiveRegistryError(loaded.page.searchError, 'http') : undefined);
      if (error) {
        status = {
          ...status,
          state: error.kind === 'network' ? 'unreachable' : 'error',
          error: error.message,
          ...(hostOfUrl(liveRegistryUrl(id)) ? { host: hostOfUrl(liveRegistryUrl(id)) } : {}),
          fromCache: loaded.fromCache,
          fetchedAt: loaded.fetchedAt,
        };
      }
      for (const entry of loaded.page.entries) {
        if (!matchesSearchQuery(query, entry.name, entry.id, entry.description, entry.publisher, entry.sourceName, ...(entry.tags ?? []))) continue;
        if (options.category && !matchesMcpCategory(entry, options.category)) continue;
        if (isMcpEntryBlocked(entry, blocked, policy)) continue;
        kept.push(entry);
        recentEntries.set(`${id}/${entry.id}`, entry);
      }
      cursor = loaded.page.next;
      // A failed page stops here; only an empty filtered page reads on
      if (loaded.error || !cursor || kept.length > 0) break;
    }
    next[id] = cursor || null;
    sources.push(status);
    perRegistry.push({ id, entries: kept });
  }));

  // Verified first (stable), then interleave the registries in a fixed order
  const ordered = LIVE_REGISTRY_IDS
    .map(id => perRegistry.find(r => r.id === id))
    .filter((r): r is { id: LiveRegistryId; entries: McpCatalogEntry[] } => !!r)
    .map(r => ({ id: r.id, entries: [...r.entries].sort((a, b) => Number(!!b.verified) - Number(!!a.verified)) }));
  const entries: LiveSearchResult['entries'] = [];
  const seen = new Set<string>();
  for (let i = 0; ordered.some(r => i < r.entries.length); i++) {
    for (const r of ordered) {
      const entry = r.entries[i];
      if (!entry) continue;
      // The same server listed by both registries (same repository) shows once
      const repo = normalized(entry.repository);
      if (repo && seen.has(repo)) continue;
      if (repo) seen.add(repo);
      entries.push({ registryId: r.id, entry });
    }
  }

  sources.sort((a, b) => LIVE_REGISTRY_IDS.indexOf(a.id as LiveRegistryId) - LIVE_REGISTRY_IDS.indexOf(b.id as LiveRegistryId));
  const failed = sources.filter(s => s.state === 'error' || s.state === 'unreachable');
  const status: McpMarketplaceStatus = sources.length === 0 || failed.length === 0
    ? 'ok'
    : failed.length < sources.length
      ? 'degraded'
      : failed.every(s => s.state === 'unreachable') ? 'offline' : 'unavailable';
  return { entries: searchItems(entries, query, ({ entry }) => [entry.name, entry.id, entry.description, entry.publisher, entry.sourceName, ...(entry.tags ?? [])]), sources, nextCursor: encodeCursor(next), status };
}

/** An entry a recent search listed */
export function findRecentLiveEntry(registryId: string, entryId: string): McpCatalogEntry | null {
  return recentEntries.get(`${registryId}/${entryId}`) ?? null;
}

/** Look an entry up in its registry by its registry name (after a restart, when no recent search listed it) */
export async function fetchLiveEntry(registryId: LiveRegistryId, sourceName: string): Promise<McpCatalogEntry | null> {
  if (registryId === MCP_REGISTRY_ID) {
    const raw = await fetchJson(`${liveRegistryUrl(MCP_REGISTRY_ID)}/v0/servers/${encodeURIComponent(sourceName)}/versions/latest`);
    return normalizeOfficialServer(raw);
  }
  const key = process.env[SMITHERY_API_KEY_ENV]?.trim();
  const raw = record(await fetchJson(`${liveRegistryUrl(SMITHERY_REGISTRY_ID)}/servers/${sourceName.split('/').map(encodeURIComponent).join('/')}`, key ? { Authorization: `Bearer ${key}` } : {}));
  if (!raw) return null;
  const http = list(raw.connections).find(c => str(c.type) === 'http');
  return normalizeSmitheryServer({ ...raw, deploymentUrl: str(http?.deploymentUrl) ?? str(raw.deploymentUrl) });
}
