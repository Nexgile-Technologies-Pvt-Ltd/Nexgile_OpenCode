/**
 * GitHub client for previewing and installing marketplace skills (SKL-02/03). Node-only.
 *
 * Ported from the Coding Agent's `services/skills/marketplace/github.ts` (f23a485):
 * one skill folder is pinned to a commit, listed through the contents API (one
 * request per directory) and downloaded from raw.githubusercontent.com, every file
 * checked against the git blob sha GitHub listed. Failures map onto three codes
 * the marketplace turns into its error messages: `network`, `rate_limited` (with
 * the reset time) and `not_found`.
 *
 * Base URLs follow NEXGILE_GITHUB_API_URL / NEXGILE_GITHUB_RAW_URL like the catalog
 * (tests point them at a local server). The optional token goes to the API only.
 */

import { createHash } from 'crypto';
import { networkRefusalText, refusedByNetworkRules } from '../../utils/network-refusal.ts';
import { githubApiUrl, githubRawUrl, rateLimitReset } from './catalogs.ts';

const REQUEST_TIMEOUT_MS = 15_000;
const NAME_PATTERN = /^[A-Za-z0-9._-]+$/;
/** A commit sha (real GitHub: 40 hex characters) */
const COMMIT_SHA_PATTERN = /^[A-Za-z0-9._-]{1,64}$/;

export interface GitHubLocation {
  owner: string;
  repo: string;
  /** Folder inside the repository, forward slashes, no leading/trailing slash ("" for the repo root) */
  path: string;
  /** Branch, tag or commit. Absent means the default branch. */
  ref?: string;
}

/** `token_refused`: GitHub answers 401, for a public repository too, when the saved token is wrong or has ended */
export type GitHubErrorCode = 'network' | 'rate_limited' | 'not_found' | 'token_refused';

export class GitHubError extends Error {
  constructor(
    readonly code: GitHubErrorCode,
    message: string,
    /** ISO time the rate limit resets, for `rate_limited` */
    readonly resetAt?: string,
  ) {
    super(message);
    this.name = 'GitHubError';
  }
}

export interface GitHubRequestOptions {
  /** Sent to the GitHub API only, never to raw.githubusercontent.com */
  token?: string | null;
  signal?: AbortSignal;
}

/**
 * Parse a GitHub URL that points at a skill folder:
 *   https://github.com/<owner>/<repo>
 *   https://github.com/<owner>/<repo>/tree/<ref>/<path...>
 *   https://github.com/<owner>/<repo>/blob/<ref>/<path...>/SKILL.md
 *
 * Other hosts, `http:`, ports, credentials, empty, `.` or `..` segments (raw or
 * percent-encoded) are refused. The raw string is inspected rather than going
 * through `new URL()`, which would normalise `..` away instead of refusing it.
 */
export function parseGitHubUrl(url: string): GitHubLocation | undefined {
  if (typeof url !== 'string') return undefined;
  const trimmed = url.trim();
  const prefix = /^https:\/\/(?:www\.)?github\.com\//i.exec(trimmed);
  if (!prefix) return undefined;
  const rest = trimmed.slice(prefix[0].length).split(/[?#]/, 1)[0]!.replace(/\/+$/, '');
  if (!rest) return undefined;

  const segments: string[] = [];
  for (const [index, raw] of rest.split('/').entries()) {
    let segment: string;
    try {
      segment = decodeURIComponent(raw);
    } catch {
      return undefined;
    }
    // The ref may hold an encoded slash (`feature%2Fx`, as githubTreeUrl writes a branch named feature/x)
    const parts = index === 3 ? segment.split('/') : [segment];
    if (parts.some(part => !part || part === '.' || part === '..' || /[\\/\0]/.test(part))) return undefined;
    segments.push(segment);
  }

  const owner = segments[0];
  const repo = segments[1]?.replace(/\.git$/i, '');
  if (!owner || !repo || !NAME_PATTERN.test(owner) || !NAME_PATTERN.test(repo) || repo === '.' || repo === '..') return undefined;
  if (segments.length === 2) return { owner, repo, path: '' };

  const kind = segments[2];
  const ref = segments[3];
  if ((kind !== 'tree' && kind !== 'blob') || !ref) return undefined;
  const pathSegments = segments.slice(4);
  if (kind === 'blob' && pathSegments[pathSegments.length - 1] === 'SKILL.md') pathSegments.pop();
  return { owner, repo, path: pathSegments.join('/'), ref };
}

function normalizePath(path: string): string {
  return path.replace(/\\/g, '/').replace(/^\/+|\/+$/g, '');
}

/** Encode each path segment, keeping the separators */
function encodePath(path: string): string {
  return normalizePath(path).split('/').filter(Boolean).map(encodeURIComponent).join('/');
}

/** Install key of a skill folder: `github:<owner>/<repo>/<path>`, lower case owner and repo */
export function toCatalogId(owner: string, repo: string, path: string): string {
  return `github:${owner.toLowerCase()}/${repo.toLowerCase()}/${normalizePath(path)}`;
}

/** Browser link to a skill folder: the repository page, or `/tree/<ref or HEAD>/<path>` */
export function githubTreeUrl(loc: GitHubLocation): string {
  const base = `https://github.com/${loc.owner}/${loc.repo}`;
  const path = encodePath(loc.path);
  if (!path && !loc.ref) return base;
  const tree = `${base}/tree/${encodeURIComponent(loc.ref ?? 'HEAD')}`;
  return path ? `${tree}/${path}` : tree;
}

function withTimeout(signal: AbortSignal | undefined): AbortSignal {
  const timeout = AbortSignal.timeout(REQUEST_TIMEOUT_MS);
  return signal ? AbortSignal.any([signal, timeout]) : timeout;
}

/** GET a URL; every failure becomes a `GitHubError`. Returns only 2xx responses. */
async function request(url: string, accept: string, opts: GitHubRequestOptions & { api: boolean }): Promise<Response> {
  const headers: Record<string, string> = { Accept: accept, 'User-Agent': 'nexgile-code' };
  if (opts.api) {
    headers['X-GitHub-Api-Version'] = '2022-11-28';
    const token = opts.token?.trim();
    if (token) headers.Authorization = `Bearer ${token}`;
  }
  let response: Response;
  try {
    response = await fetch(url, { headers, signal: withTimeout(opts.signal) });
  } catch (error) {
    if (opts.signal?.aborted) throw error;
    if (error instanceof Error && refusedByNetworkRules(error.message)) throw new GitHubError('network', networkRefusalText(url));
    const reason = error instanceof Error ? (error as Error & { cause?: { code?: string } }).cause?.code ?? error.message : String(error);
    throw new GitHubError('network', `Could not reach GitHub: ${reason}`);
  }
  if (response.ok) return response;
  if (response.status === 404) throw new GitHubError('not_found', `GitHub returned 404 for ${new URL(url).pathname}`);
  // A branch, tag or commit that does not exist: GitHub answers 422 "No commit found for SHA"
  if (response.status === 422 && /\/commits\/[^/]+$/.test(new URL(url).pathname)) {
    throw new GitHubError('not_found', `GitHub has no commit for ${new URL(url).pathname}`);
  }
  const reset = rateLimitReset(response.status, response.headers);
  if (reset !== null) {
    throw new GitHubError('rate_limited', "GitHub's API rate limit has been reached. Try again later.", reset ? new Date(reset).toISOString() : undefined);
  }
  if (response.status === 401 && headers.Authorization) throw new GitHubError('token_refused', 'GitHub does not accept the saved token');
  throw new GitHubError('network', `GitHub returned ${response.status} for ${new URL(url).pathname}`);
}

async function readJson(response: Response): Promise<unknown> {
  try {
    return await response.json();
  } catch {
    throw new GitHubError('network', 'GitHub returned a response that is not valid JSON');
  }
}

function repoApiUrl(owner: string, repo: string): string {
  return `${githubApiUrl()}/repos/${encodeURIComponent(owner)}/${encodeURIComponent(repo)}`;
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return !!value && typeof value === 'object' && !Array.isArray(value);
}

/** Resolve a branch, tag or commit (default `HEAD`) to a commit sha */
export async function resolveCommitSha(owner: string, repo: string, ref: string | undefined, opts: GitHubRequestOptions = {}): Promise<string> {
  const url = `${repoApiUrl(owner, repo)}/commits/${encodeURIComponent(ref ?? 'HEAD')}`;
  const body = await readJson(await request(url, 'application/vnd.github+json', { ...opts, api: true }));
  const sha = isRecord(body) && typeof body.sha === 'string' ? body.sha.trim() : '';
  if (!COMMIT_SHA_PATTERN.test(sha)) throw new GitHubError('network', 'GitHub returned an unrecognised commit sha');
  return sha;
}

export interface GitHubDirEntry {
  name: string;
  path: string;
  type: 'file' | 'dir' | 'symlink' | 'submodule';
  size: number;
  sha: string;
}

const ENTRY_TYPES = new Set(['file', 'dir', 'symlink', 'submodule']);

/** List one directory at a commit through the contents API */
export async function listDirectory(owner: string, repo: string, commitSha: string, path: string, opts: GitHubRequestOptions = {}): Promise<GitHubDirEntry[]> {
  const encoded = encodePath(path);
  const url = `${repoApiUrl(owner, repo)}/contents${encoded ? `/${encoded}` : ''}?ref=${encodeURIComponent(commitSha)}`;
  const body = await readJson(await request(url, 'application/vnd.github+json', { ...opts, api: true }));
  if (!Array.isArray(body)) throw new GitHubError('not_found', `"${normalizePath(path)}" is not a directory`);
  return body.map((raw) => {
    if (!isRecord(raw) || typeof raw.name !== 'string' || typeof raw.path !== 'string' || typeof raw.type !== 'string'
      || !ENTRY_TYPES.has(raw.type) || typeof raw.size !== 'number' || typeof raw.sha !== 'string') {
      throw new GitHubError('network', 'GitHub returned an unrecognised directory listing');
    }
    return { name: raw.name, path: raw.path, type: raw.type as GitHubDirEntry['type'], size: raw.size, sha: raw.sha };
  });
}

/**
 * Git tree sha of a folder at a commit: it changes exactly when anything inside
 * the folder changes, which makes it a cheap update check.
 */
export async function getFolderTreeSha(owner: string, repo: string, commitSha: string, path: string, opts: GitHubRequestOptions = {}): Promise<string> {
  const normalized = normalizePath(path);
  if (!normalized) {
    const url = `${repoApiUrl(owner, repo)}/git/commits/${encodeURIComponent(commitSha)}`;
    const body = await readJson(await request(url, 'application/vnd.github+json', { ...opts, api: true }));
    const sha = isRecord(body) && isRecord(body.tree) && typeof body.tree.sha === 'string' ? body.tree.sha : undefined;
    if (!sha) throw new GitHubError('network', 'GitHub returned an unrecognised commit');
    return sha;
  }
  const slash = normalized.lastIndexOf('/');
  const parent = slash === -1 ? '' : normalized.slice(0, slash);
  const name = normalized.slice(slash + 1);
  const entry = (await listDirectory(owner, repo, commitSha, parent, opts)).find(e => e.type === 'dir' && e.name === name);
  if (!entry) throw new GitHubError('not_found', `Folder "${normalized}" was not found`);
  return entry.sha;
}

export interface GitHubFolderFile {
  /** Relative to the skill folder, forward slashes */
  path: string;
  /** Relative to the repository root */
  repoPath: string;
  size: number;
  /** Git blob sha */
  sha: string;
  type: 'file' | 'symlink' | 'submodule';
}

const DEFAULT_MAX_DIRS = 30;

/**
 * Every non-directory entry under a folder, breadth first. Symlinks and
 * submodules are returned as they are (validation refuses them). Stops with an
 * error once more than `maxDirs` directories would have to be listed.
 */
export async function listFolderRecursive(
  owner: string,
  repo: string,
  commitSha: string,
  path: string,
  opts: GitHubRequestOptions & { maxDirs?: number } = {},
): Promise<GitHubFolderFile[]> {
  const maxDirs = opts.maxDirs ?? DEFAULT_MAX_DIRS;
  const root = normalizePath(path);
  const files: GitHubFolderFile[] = [];
  const queue: string[] = [''];
  let listed = 0;
  while (queue.length > 0) {
    const relativeDir = queue.shift()!;
    if (listed >= maxDirs) throw new Error('Skill folder has too many directories');
    listed++;
    const repoDir = [root, relativeDir].filter(Boolean).join('/');
    for (const entry of await listDirectory(owner, repo, commitSha, repoDir, opts)) {
      const relative = relativeDir ? `${relativeDir}/${entry.name}` : entry.name;
      const repoPath = repoDir ? `${repoDir}/${entry.name}` : entry.name;
      if (entry.type === 'dir') queue.push(relative);
      else files.push({ path: relative, repoPath, size: entry.size, sha: entry.sha, type: entry.type });
    }
  }
  return files;
}

/** Raw bytes of a file at a commit (raw.githubusercontent.com; no token) */
export async function fetchRawFile(owner: string, repo: string, commitSha: string, repoPath: string, opts: GitHubRequestOptions = {}): Promise<Buffer> {
  const url = `${githubRawUrl()}/${encodeURIComponent(owner)}/${encodeURIComponent(repo)}/${encodeURIComponent(commitSha)}/${encodePath(repoPath)}`;
  const response = await request(url, '*/*', { signal: opts.signal, api: false });
  try {
    return Buffer.from(await response.arrayBuffer());
  } catch (error) {
    throw new GitHubError('network', `Could not download ${repoPath}: ${error instanceof Error ? error.message : String(error)}`);
  }
}

/** Git blob sha of some content: sha1 over `blob <length>\0<content>`, hex */
export function gitBlobSha(content: Buffer): string {
  return createHash('sha1').update(`blob ${content.length}\0`).update(content).digest('hex');
}
