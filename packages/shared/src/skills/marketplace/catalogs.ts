/**
 * Skills Marketplace catalogs (SKL-01, #178). Node-only.
 *
 * - Official: the Anthropic (`anthropics/skills`) and Vercel (`vercel-labs/agent-skills`)
 *   collections, read from GitHub: one commit and one tree request per collection
 *   (GitHub API, 60 requests an hour without a token), then each SKILL.md from
 *   raw.githubusercontent.com. A collection is kept for an hour in memory and on disk;
 *   search and paging over it happen here.
 * - Community: Smithery's skill registry (searched and paged by Smithery) and GitHub
 *   repositories with the `agent-skills` topic (GitHub search, 10 requests a minute
 *   without a token).
 *
 * The same skill from two sources shows once (by its GitHub location), and a Community
 * listing leaves out what the Official collections already hold. A source that fails
 * answers with the copy saved last time, if any, and says why (GitHub rate limit with
 * its reset time, no network, an error).
 *
 * Base URLs can be changed with NEXGILE_GITHUB_API_URL, NEXGILE_GITHUB_RAW_URL and
 * NEXGILE_SMITHERY_REGISTRY_URL (tests point them at a local server).
 */

import { networkProblemText } from '../../utils/network-refusal.ts';
import { matchesSearchQuery, normalizeSearchText, searchItems } from '../../search/text.ts';
import { withSearchTerms } from '../../search/term-pages.ts';
import { withBrowseFallback } from '../../search/browse-fallback.ts';
import { createHash } from 'crypto';
import { mkdirSync, readFileSync, renameSync, writeFileSync } from '../../utils/guarded-fs.ts';
import { join } from 'path';
import matter from '@nexgile/session-tools-core/front-matter';
import { CONFIG_DIR } from '../../config/paths.ts';
import { SMITHERY_REGISTRY_ID, hostOfUrl, liveRegistryUrl } from '../../catalog/live.ts';
import { SOURCE_NAMES } from './types.ts';
import type {
  MarketplaceSkill,
  SkillsCatalogSourceId,
  SkillsCatalogSourceStatus,
  SkillsCatalogTier,
  SkillsMarketplaceStatus,
  SkillsMarketplaceTab,
} from './types.ts';

export const GITHUB_API_URL_ENV = 'NEXGILE_GITHUB_API_URL';
export const GITHUB_RAW_URL_ENV = 'NEXGILE_GITHUB_RAW_URL';

export const SKILLS_PAGE_SIZE = 20;
const FETCH_TIMEOUT_MS = 12_000;
const MAX_RESPONSE_BYTES = 8 * 1024 * 1024;
/** Official collections change rarely; Community pages are searched live */
const COLLECTION_TTL_MS = 60 * 60_000;
const PAGE_TTL_MS = 5 * 60_000;
const MAX_FILTER_PAGES = 3;
const RAW_CONCURRENCY = 8;
/** At most this many SKILL.md files are read from one collection */
const MAX_COLLECTION_SKILLS = 200;
export const GITHUB_SKILLS_TOPIC = 'agent-skills';

export interface OfficialCollection {
  id: Extract<SkillsCatalogSourceId, 'anthropic' | 'vercel'>;
  name: string;
  owner: string;
  repo: string;
  /** Folder that holds one folder per skill */
  path: string;
}

export const OFFICIAL_COLLECTIONS: readonly OfficialCollection[] = [
  { id: 'anthropic', name: 'Anthropic', owner: 'anthropics', repo: 'skills', path: 'skills' },
  { id: 'vercel', name: 'Vercel', owner: 'vercel-labs', repo: 'agent-skills', path: 'skills' },
];


const TAB_SOURCES: Record<SkillsMarketplaceTab, SkillsCatalogSourceId[]> = {
  official: ['anthropic', 'vercel'],
  community: ['smithery', 'github'],
};

function tierOf(id: SkillsCatalogSourceId): SkillsCatalogTier {
  return id === 'anthropic' || id === 'vercel' ? 'official' : 'community';
}

export function githubApiUrl(): string {
  return (process.env[GITHUB_API_URL_ENV]?.trim() || 'https://api.github.com').replace(/\/+$/, '');
}

export function githubRawUrl(): string {
  return (process.env[GITHUB_RAW_URL_ENV]?.trim() || 'https://raw.githubusercontent.com').replace(/\/+$/, '');
}

// ============================================================
// Fetching
// ============================================================

/** Why a catalog request failed: `network` = no answer at all; `rate_limited` = GitHub's limit */
export class SkillsCatalogError extends Error {
  constructor(
    message: string,
    readonly kind: 'network' | 'http' | 'invalid' | 'rate_limited',
    readonly status?: number,
    /** ms since epoch */
    readonly resetAt?: number,
  ) {
    super(message);
    this.name = 'SkillsCatalogError';
  }
}

export interface FetchOptions {
  /** GitHub token from the credential store, sent to the GitHub API only */
  githubToken?: string | null;
}

/**
 * GitHub's rate-limit answer: 403/429 with no requests left (or a Retry-After). The reset time
 * in ms, 0 when the limit is spent but GitHub gave no time, null when it is no rate limit.
 */
export function rateLimitReset(status: number, headers: Headers, now = Date.now()): number | null {
  if (status !== 403 && status !== 429) return null;
  const remaining = headers.get('x-ratelimit-remaining');
  const reset = Number(headers.get('x-ratelimit-reset'));
  const retryAfter = Number(headers.get('retry-after'));
  if (remaining === '0' && Number.isFinite(reset) && reset > 0) return reset * 1000;
  if (Number.isFinite(retryAfter) && retryAfter > 0) return now + retryAfter * 1000;
  // Spent, but GitHub said nothing about when it resets: 0, so the app says "Try again later"
  // instead of a made-up time
  if (remaining === '0' || status === 429) return 0;
  return null;
}

async function fetchText(url: string, headers: Record<string, string> = {}): Promise<string> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), FETCH_TIMEOUT_MS);
  let response: Response;
  try {
    response = await fetch(url, { signal: controller.signal, headers });
  } catch (e) {
    clearTimeout(timer);
    const error = e as Error & { cause?: { code?: string; message?: string } };
    const problem = networkProblemText(error.message, url);
    if (problem) throw new SkillsCatalogError(problem, 'network');
    const detail = error.name === 'AbortError' ? 'no answer in time' : error.cause?.code ?? error.cause?.message ?? error.message;
    throw new SkillsCatalogError(`Could not reach ${new URL(url).host} (${detail})`, 'network');
  }
  try {
    if (!response.ok) {
      const reset = rateLimitReset(response.status, response.headers);
      if (reset !== null) throw new SkillsCatalogError(`${new URL(url).host} rate limit reached`, 'rate_limited', response.status, reset);
      // Only GitHub gets the token (`githubHeaders`), and only a wrong one is answered so for a public repository
      if (response.status === 401 && headers.Authorization) throw new SkillsCatalogError('GitHub does not accept the saved token', 'http', 401);
      throw new SkillsCatalogError(`${new URL(url).host} answered HTTP ${response.status}`, 'http', response.status);
    }
    const text = await response.text();
    if (text.length > MAX_RESPONSE_BYTES) throw new SkillsCatalogError('The catalog answer is too large', 'invalid');
    return text;
  } finally {
    clearTimeout(timer);
  }
}

async function fetchJson(url: string, headers: Record<string, string> = {}): Promise<unknown> {
  const text = await fetchText(url, { Accept: 'application/json', ...headers });
  try {
    return JSON.parse(text);
  } catch {
    throw new SkillsCatalogError('The catalog did not answer with JSON', 'invalid');
  }
}

function githubHeaders(options: FetchOptions): Record<string, string> {
  const token = options.githubToken?.trim();
  return {
    Accept: 'application/vnd.github+json',
    'X-GitHub-Api-Version': '2022-11-28',
    ...(token ? { Authorization: `Bearer ${token}` } : {}),
  };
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

/**
 * The same skill from two sources has the same key: `github.com/owner/repo/path`,
 * lower case, without `tree/<ref>`, a trailing SKILL.md or `.git`.
 */
export function skillLocationKey(location: string): string {
  let url: URL;
  try {
    url = new URL(location);
  } catch {
    return location.toLowerCase().replace(/\/+$/, '');
  }
  const parts = url.pathname.split('/').filter(Boolean);
  if (url.hostname.replace(/^www\./, '') === 'github.com' && parts.length >= 2) {
    const [owner, repo, kind, , ...rest] = parts;
    const path = (kind === 'tree' || kind === 'blob') ? rest : parts.slice(2);
    if (path[path.length - 1]?.toLowerCase() === 'skill.md') path.pop();
    return ['github.com', owner, repo!.replace(/\.git$/i, ''), ...path].join('/').toLowerCase();
  }
  return `${url.hostname}${url.pathname}`.toLowerCase().replace(/\/+$/, '');
}

/** `react-best-practices` → `React Best Practices` (when the source gives no display name) */
function titleFromName(name: string): string {
  return name.split(/[-_\s]+/).filter(Boolean).map(w => w[0]!.toUpperCase() + w.slice(1)).join(' ') || name;
}

function skillKey(sourceId: SkillsCatalogSourceId, id: string): string {
  return `${sourceId}/${id}`;
}

/** A SKILL.md from an official collection, or null when it has no usable front matter */
export function parseCollectionSkill(collection: OfficialCollection, path: string, ref: string, text: string): MarketplaceSkill | null {
  let data: Record<string, unknown>;
  try {
    data = matter(text).data as Record<string, unknown>;
  } catch {
    return null;
  }
  const folder = path.replace(/\/SKILL\.md$/, '');
  const folderName = folder.split('/').pop() ?? folder;
  const name = str(data.name) ?? folderName;
  const description = str(data.description);
  if (!description) return null;
  const metadata = record(data.metadata);
  const location = `https://github.com/${collection.owner}/${collection.repo}/tree/${ref}/${folder}`;
  return {
    key: skillKey(collection.id, folder),
    id: folder,
    sourceId: collection.id,
    sourceName: collection.name,
    tier: 'official',
    kind: 'skill',
    name,
    displayName: str(data.title) ?? titleFromName(folderName),
    description,
    author: str(metadata?.author) ?? collection.name,
    location,
    locationKey: skillLocationKey(location),
    ...(str(data.license) ? { license: str(data.license) } : {}),
  };
}

export function normalizeSmitherySkill(raw: unknown): MarketplaceSkill | null {
  const r = record(raw);
  if (!r) return null;
  const namespace = str(r.namespace);
  const slug = str(r.slug);
  const description = str(r.description);
  if (!namespace || !slug || !description) return null;
  if (r.listed === false) return null;
  const id = `${namespace}/${slug}`;
  const gitUrl = str(r.gitUrl);
  const location = gitUrl && /^https:\/\//i.test(gitUrl) ? gitUrl : `https://smithery.ai/skills/${id}`;
  const categories = Array.isArray(r.categories) ? r.categories.filter((c): c is string => typeof c === 'string') : [];
  const stars = typeof r.externalStars === 'number' ? r.externalStars : undefined;
  const displayName = str(r.displayName) ?? slug;
  return {
    key: skillKey('smithery', id),
    id,
    sourceId: 'smithery',
    sourceName: SOURCE_NAMES.smithery,
    tier: 'community',
    kind: 'skill',
    name: slug,
    // Smithery often repeats the slug (`smithery-ai-cli`): show it as words
    displayName: /^[a-z0-9_-]+$/.test(displayName) ? titleFromName(displayName) : displayName,
    description,
    author: namespace,
    location,
    locationKey: skillLocationKey(location),
    ...(stars !== undefined ? { stars } : {}),
    ...(r.verified === true ? { verified: true } : {}),
    ...(categories.length ? { categories } : {}),
  };
}

export function normalizeGithubRepository(raw: unknown): MarketplaceSkill | null {
  const r = record(raw);
  if (!r) return null;
  const fullName = str(r.full_name);
  const htmlUrl = str(r.html_url);
  if (!fullName || !htmlUrl || r.archived === true || r.private === true) return null;
  const repoName = fullName.split('/').pop() ?? fullName;
  const license = str(record(r.license)?.spdx_id);
  return {
    key: skillKey('github', fullName),
    id: fullName,
    sourceId: 'github',
    sourceName: SOURCE_NAMES.github,
    tier: 'community',
    kind: 'collection',
    name: repoName,
    displayName: titleFromName(repoName),
    description: str(r.description) ?? '',
    author: str(record(r.owner)?.login) ?? fullName.split('/')[0],
    location: htmlUrl,
    locationKey: skillLocationKey(htmlUrl),
    ...(typeof r.stargazers_count === 'number' ? { stars: r.stargazers_count } : {}),
    ...(license && license !== 'NOASSERTION' ? { license } : {}),
  };
}

// ============================================================
// Disk copies
// ============================================================

function cacheDir(configDir: string): string {
  return join(configDir, 'catalog', 'cache', 'skills');
}

function writeDisk(configDir: string, key: string, value: unknown): void {
  try {
    const dir = cacheDir(configDir);
    mkdirSync(dir, { recursive: true });
    const path = join(dir, `${key}.json`);
    const tmp = `${path}.${process.pid}.tmp`;
    writeFileSync(tmp, JSON.stringify({ fetchedAt: Date.now(), value }));
    renameSync(tmp, path);
  } catch {
    // The disk copy only helps when a source is down
  }
}

function readDisk<T>(configDir: string, key: string): { fetchedAt: number; value: T } | null {
  try {
    const raw = JSON.parse(readFileSync(join(cacheDir(configDir), `${key}.json`), 'utf-8')) as { fetchedAt: number; value: T };
    return raw && typeof raw.fetchedAt === 'number' && raw.value ? raw : null;
  } catch {
    return null;
  }
}

function hashKey(parts: unknown[]): string {
  return createHash('sha1').update(JSON.stringify(parts)).digest('hex');
}

interface Loaded<T> {
  value: T;
  error?: SkillsCatalogError;
  fromCache?: boolean;
  fetchedAt?: number;
}

const memory = new Map<string, { at: number; value: unknown }>();

/** Forget the copies kept in memory (Refresh) */
export function invalidateSkillsCatalogCache(): void {
  memory.clear();
}

async function cached<T>(
  key: string,
  ttl: number,
  options: { refresh?: boolean; configDir: string },
  fetcher: () => Promise<T>,
  empty: T,
): Promise<Loaded<T>> {
  const hit = memory.get(key);
  if (!options.refresh && hit && Date.now() - hit.at < ttl) return { value: hit.value as T, fetchedAt: hit.at };
  try {
    const value = await fetcher();
    const at = Date.now();
    memory.set(key, { at, value });
    writeDisk(options.configDir, key, value);
    return { value, fetchedAt: at };
  } catch (e) {
    const error = e instanceof SkillsCatalogError ? e : new SkillsCatalogError(e instanceof Error ? e.message : String(e), 'invalid');
    const disk = readDisk<T>(options.configDir, key);
    if (disk) return { value: disk.value, error, fromCache: true, fetchedAt: disk.fetchedAt };
    return { value: empty, error };
  }
}

// ============================================================
// Official collections
// ============================================================

async function mapLimit<T, R>(items: T[], limit: number, fn: (item: T) => Promise<R>): Promise<R[]> {
  const out: R[] = new Array(items.length);
  let next = 0;
  await Promise.all(Array.from({ length: Math.min(limit, items.length) }, async () => {
    while (next < items.length) {
      const i = next++;
      out[i] = await fn(items[i]!);
    }
  }));
  return out;
}

/** Every skill of an official collection, read from GitHub at the default branch's head */
export async function fetchOfficialCollection(collection: OfficialCollection, options: FetchOptions = {}): Promise<MarketplaceSkill[]> {
  const api = githubApiUrl();
  const repo = `${encodeURIComponent(collection.owner)}/${encodeURIComponent(collection.repo)}`;
  const commit = record(await fetchJson(`${api}/repos/${repo}/commits/HEAD`, githubHeaders(options)));
  const sha = str(commit?.sha);
  if (!sha) throw new SkillsCatalogError(`GitHub did not name the head commit of ${collection.owner}/${collection.repo}`, 'invalid');
  const tree = record(await fetchJson(`${api}/repos/${repo}/git/trees/${sha}?recursive=1`, githubHeaders(options)));
  if (!tree || !Array.isArray(tree.tree)) throw new SkillsCatalogError(`GitHub did not list the files of ${collection.owner}/${collection.repo}`, 'invalid');
  const prefix = `${collection.path.replace(/^\/+|\/+$/g, '')}/`;
  const paths = tree.tree
    .map(record)
    .filter((e): e is Record<string, unknown> => !!e && e.type === 'blob' && typeof e.path === 'string')
    .map(e => e.path as string)
    // skills/<name>/SKILL.md, or one level of grouping: skills/<group>/<name>/SKILL.md
    .filter(path => path.startsWith(prefix) && /\/SKILL\.md$/.test(path) && path.slice(prefix.length).split('/').length <= 3)
    .sort()
    .slice(0, MAX_COLLECTION_SKILLS);
  const raw = githubRawUrl();
  let failures = 0;
  let lastError: unknown = null;
  const skills = await mapLimit(paths, RAW_CONCURRENCY, async (path) => {
    try {
      const text = await fetchText(`${raw}/${repo}/${sha}/${path.split('/').map(encodeURIComponent).join('/')}`);
      return parseCollectionSkill(collection, path, 'HEAD', text);
    } catch (error) {
      failures++;
      lastError = error;
      return null;
    }
  });
  // No file could be read at all: the collection failed (a few missing files only drop those skills)
  if (paths.length > 0 && failures === paths.length) {
    throw lastError instanceof SkillsCatalogError ? lastError : new SkillsCatalogError('Could not read the skills', 'invalid');
  }
  return skills.filter((s): s is MarketplaceSkill => !!s).sort((a, b) => a.name.localeCompare(b.name));
}

async function loadCollection(collection: OfficialCollection, options: FetchOptions & { refresh?: boolean; configDir: string }): Promise<Loaded<MarketplaceSkill[]>> {
  const key = hashKey(['collection', collection.id, githubApiUrl(), githubRawUrl()]);
  return cached(key, COLLECTION_TTL_MS, options, () => fetchOfficialCollection(collection, options), []);
}

/** Official skills already known (memory or disk), without asking GitHub: Community leaves them out */
function knownOfficialKeys(configDir: string): Set<string> {
  const keys = new Set<string>();
  for (const collection of OFFICIAL_COLLECTIONS) {
    keys.add(`github.com/${collection.owner}/${collection.repo}`.toLowerCase());
    const key = hashKey(['collection', collection.id, githubApiUrl(), githubRawUrl()]);
    const value = (memory.get(key)?.value as MarketplaceSkill[] | undefined) ?? readDisk<MarketplaceSkill[]>(configDir, key)?.value;
    for (const skill of value ?? []) keys.add(skill.locationKey);
  }
  return keys;
}

// ============================================================
// Community sources
// ============================================================

interface SourcePage {
  skills: MarketplaceSkill[];
  searchError?: string;
  /** Cursor of the next page; null at the end */
  next: string | null;
}

async function fetchSmitheryPage(query: string, cursor: string | null): Promise<SourcePage> {
  return withBrowseFallback(query, cursor, (q, c) => withSearchTerms(q, c, fetchSmitheryListingPage, (pages, next) => ({ skills: dedupeByLocation(pages.flatMap(p => p.skills)), next })));
}

async function fetchSmitheryListingPage(query: string, cursor: string | null): Promise<SourcePage> {
  const page = cursor ? Math.max(1, Number.parseInt(cursor, 10) || 1) : 1;
  const params = new URLSearchParams({ page: String(page), pageSize: String(SKILLS_PAGE_SIZE) });
  if (query) params.set('q', query);
  const key = process.env.SMITHERY_API_KEY?.trim();
  const raw = record(await fetchJson(`${liveRegistryUrl(SMITHERY_REGISTRY_ID)}/skills?${params}`, key ? { Authorization: `Bearer ${key}` } : {}));
  if (!raw || !Array.isArray(raw.skills)) throw new SkillsCatalogError('The Smithery answer has no skill list', 'invalid');
  const skills = raw.skills.map(normalizeSmitherySkill).filter((s): s is MarketplaceSkill => !!s);
  const totalPages = typeof record(raw.pagination)?.totalPages === 'number' ? record(raw.pagination)!.totalPages as number : page;
  return { skills, next: page < totalPages && raw.skills.length > 0 ? String(page + 1) : null };
}

async function fetchGithubPage(query: string, cursor: string | null, options: FetchOptions): Promise<SourcePage> {
  const page = cursor ? Math.max(1, Number.parseInt(cursor, 10) || 1) : 1;
  const q = [query, `topic:${GITHUB_SKILLS_TOPIC}`].filter(Boolean).join(' ');
  const params = new URLSearchParams({ q, sort: 'stars', order: 'desc', per_page: String(SKILLS_PAGE_SIZE), page: String(page) });
  const raw = record(await fetchJson(`${githubApiUrl()}/search/repositories?${params}`, githubHeaders(options)));
  if (!raw || !Array.isArray(raw.items)) throw new SkillsCatalogError('The GitHub answer has no repository list', 'invalid');
  const skills = raw.items.map(normalizeGithubRepository).filter((s): s is MarketplaceSkill => !!s);
  const total = typeof raw.total_count === 'number' ? raw.total_count : 0;
  // GitHub search returns at most 1,000 results
  const more = raw.items.length > 0 && page * SKILLS_PAGE_SIZE < Math.min(total, 1000);
  return { skills, next: more ? String(page + 1) : null };
}

// ============================================================
// Search
// ============================================================

/** Cursor of a merged listing: each source's own cursor (null = done) */
type MergedCursor = Partial<Record<SkillsCatalogSourceId, string | null>>;

function decodeCursor(cursor: string | undefined): MergedCursor | null {
  if (!cursor) return null;
  try {
    const raw = JSON.parse(Buffer.from(cursor, 'base64url').toString('utf-8')) as Record<string, unknown>;
    const out: MergedCursor = {};
    for (const [key, value] of Object.entries(raw)) out[key as SkillsCatalogSourceId] = typeof value === 'string' ? value : null;
    return out;
  } catch {
    return null;
  }
}

function encodeCursor(cursor: MergedCursor): string | undefined {
  if (!Object.values(cursor).some(v => typeof v === 'string')) return undefined;
  return Buffer.from(JSON.stringify(cursor)).toString('base64url');
}

function matchesQuery(skill: MarketplaceSkill, query: string): boolean {
  return matchesSearchQuery(query, skill.name, skill.displayName, skill.description, skill.author);
}

function statusFor(id: SkillsCatalogSourceId, loaded: { error?: SkillsCatalogError; fromCache?: boolean; fetchedAt?: number }): SkillsCatalogSourceStatus {
  const base: SkillsCatalogSourceStatus = { id, name: SOURCE_NAMES[id], tier: tierOf(id), state: 'ok' };
  if (!loaded.error) return base;
  const host = hostOfUrl(id === 'smithery' ? liveRegistryUrl(SMITHERY_REGISTRY_ID) : githubApiUrl());
  return {
    ...base,
    state: loaded.error.kind === 'network' ? 'unreachable' : loaded.error.kind === 'rate_limited' ? 'rate_limited' : 'error',
    error: loaded.error.message,
    ...(host ? { host } : {}),
    ...(loaded.error.resetAt ? { resetAt: loaded.error.resetAt } : {}),
    ...(loaded.fromCache ? { fromCache: true } : {}),
    ...(loaded.fetchedAt ? { fetchedAt: loaded.fetchedAt } : {}),
  };
}

export function overallStatus(sources: SkillsCatalogSourceStatus[]): SkillsMarketplaceStatus {
  const failed = sources.filter(s => s.state !== 'ok');
  if (sources.length === 0 || failed.length === 0) return 'ok';
  if (failed.length < sources.length) return 'degraded';
  return failed.every(s => s.state === 'unreachable') ? 'offline' : 'unavailable';
}

export interface SkillsSearchOptions extends FetchOptions {
  tab: SkillsMarketplaceTab;
  query?: string;
  cursor?: string;
  refresh?: boolean;
  configDir?: string;
}

export interface SkillsSearchResult {
  skills: MarketplaceSkill[];
  sources: SkillsCatalogSourceStatus[];
  nextCursor?: string;
  status: SkillsMarketplaceStatus;
}

/** Keep the first of each location (and drop the ones in `exclude`) */
function dedupeByLocation(skills: MarketplaceSkill[], exclude: Set<string> = new Set()): MarketplaceSkill[] {
  const seen = new Set(exclude);
  const out: MarketplaceSkill[] = [];
  for (const skill of skills) {
    if (seen.has(skill.locationKey)) continue;
    seen.add(skill.locationKey);
    out.push(skill);
  }
  return out;
}

async function searchOfficial(options: SkillsSearchOptions, configDir: string, query: string): Promise<SkillsSearchResult> {
  const loaded = await Promise.all(OFFICIAL_COLLECTIONS.map(collection => loadCollection(collection, { ...options, configDir })));
  const sources = OFFICIAL_COLLECTIONS.map((collection, i) => statusFor(collection.id, loaded[i]!));
  const all = searchItems(dedupeByLocation(loaded.flatMap(l => l.value)), query, skill => [skill.displayName || skill.name, skill.name, skill.description, skill.author]);
  const offset = Math.max(0, Number.parseInt(decodeCursor(options.cursor)?.anthropic ?? '0', 10) || 0);
  const skills = all.slice(offset, offset + SKILLS_PAGE_SIZE);
  const nextOffset = offset + SKILLS_PAGE_SIZE;
  return {
    skills,
    sources,
    nextCursor: nextOffset < all.length ? encodeCursor({ anthropic: String(nextOffset) }) : undefined,
    status: overallStatus(sources),
  };
}

async function searchCommunity(options: SkillsSearchOptions, configDir: string, query: string): Promise<SkillsSearchResult> {
  const start = decodeCursor(options.cursor);
  const fetchers: Record<'smithery' | 'github', (cursor: string | null) => Promise<SourcePage>> = {
    smithery: cursor => fetchSmitheryPage(query, cursor),
    github: cursor => fetchGithubPage(query, cursor, options),
  };
  const ids = TAB_SOURCES.community as Array<'smithery' | 'github'>;
  const next: MergedCursor = {};
  const results = await Promise.all(ids.map(async (id) => {
    let cursor = start ? start[id] ?? null : '';
    if (cursor === null) {
      next[id] = null;
      return { id, skills: [] as MarketplaceSkill[], status: statusFor(id, {}) };
    }
    const skills: MarketplaceSkill[] = [];
    let status = statusFor(id, {});
    for (let i = 0; i < MAX_FILTER_PAGES; i++) {
      const key = hashKey(['word-search-v2', id, id === 'github' ? githubApiUrl() : liveRegistryUrl(SMITHERY_REGISTRY_ID), query.toLowerCase(), cursor]);
      const loaded = await cached<SourcePage>(key, PAGE_TTL_MS, { refresh: options.refresh, configDir }, () => fetchers[id](cursor || null), { skills: [], next: null });
      const error = loaded.error ?? (loaded.value.searchError ? new SkillsCatalogError(loaded.value.searchError, 'http') : undefined);
      if (error) status = statusFor(id, { ...loaded, error });
      skills.push(...loaded.value.skills.filter(skill => matchesQuery(skill, query)));
      cursor = loaded.error && !loaded.fromCache ? null : loaded.value.next;
      if (loaded.error || !cursor || skills.length > 0) break;
    }
    next[id] = cursor;
    return { id, skills, status };
  }));
  // Interleave the sources so both show near the top; leave out the Official collections' skills
  const merged: MarketplaceSkill[] = [];
  for (let i = 0; results.some(r => i < r.skills.length); i++) {
    for (const r of results) if (r.skills[i]) merged.push(r.skills[i]!);
  }
  const sources = results.map(r => r.status);
  return {
    skills: searchItems(dedupeByLocation(merged, knownOfficialKeys(configDir)), query, skill => [skill.displayName || skill.name, skill.name, skill.description, skill.author]),
    sources,
    nextCursor: encodeCursor(next),
    status: overallStatus(sources),
  };
}

/** One page of a Marketplace tab */
export async function searchSkillsMarketplace(options: SkillsSearchOptions): Promise<SkillsSearchResult> {
  const configDir = options.configDir ?? CONFIG_DIR;
  const query = normalizeSearchText(options.query ?? '');
  return options.tab === 'official'
    ? searchOfficial(options, configDir, query)
    : searchCommunity(options, configDir, query);
}

/** Mark the skills installed under the same name (`installed` lists the scopes) */
export function markInstalledSkills(
  skills: MarketplaceSkill[],
  installed: Array<{ slug: string; name: string; source: NonNullable<MarketplaceSkill['installed']>[number] }>,
): MarketplaceSkill[] {
  const byName = new Map<string, Set<NonNullable<MarketplaceSkill['installed']>[number]>>();
  for (const skill of installed) {
    for (const name of [skill.slug, skill.name]) {
      const key = name.trim().toLowerCase();
      if (!key) continue;
      if (!byName.has(key)) byName.set(key, new Set());
      byName.get(key)!.add(skill.source);
    }
  }
  return skills.map(skill => {
    if (skill.kind !== 'skill') return skill;
    const folder = skill.locationKey.split('/').pop() ?? '';
    const scopes = new Set([...(byName.get(skill.name.toLowerCase()) ?? []), ...(byName.get(folder) ?? [])]);
    return scopes.size ? { ...skill, installed: [...scopes] } : skill;
  });
}
