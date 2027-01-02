/**
 * Organisation skills repositories (SKL-06, the Coding Agent's SK-24): a folder of skills in a
 * git repository on the organisation's own server (GitLab, Bitbucket, Gitea, a bare repository
 * on a share), synced with the person's own `git`, and loaded above every other skill.
 * Ported from the Coding Agent's `orgSkills.ts`. Node-only.
 *
 * Where the list comes from:
 * - the managed policy's `skillsPolicy.skillsRepositories` (an administrator's: cannot be
 *   removed; `[]` turns the feature off), or, only when the policy sets none,
 * - the person's own entries, `~/.nexgile-opencode/org-skills/repositories.json`, which
 *   Settings → Skills → Organisation skills edits.
 *
 * How it is fetched: the person's own `git`, which brings its credential helper and SSH agent;
 * Nexgile asks for and keeps no password.
 * - every call is spawned without a shell, with `--git-dir` (never a discovered repository),
 *   `protocol.allow=never` except the URL's own scheme, no redirects, no submodules, hooks
 *   pointed at an empty folder, no prompts, and a 60-second limit after which the call (and
 *   its ssh) is killed;
 * - the only URL ever passed is the entry's own;
 * - the commit is fetched shallow into a bare repository, checked (signed, when
 *   `requireSignedCommits`; the folder present), and only then written out, symbolic links as
 *   plain files, into `checkouts/<sha>/`. A sync that fails at any step keeps the last good
 *   copy and records why.
 *
 * Layout under `~/.nexgile-opencode/org-skills/`:
 *   repositories.json          the person's own entries
 *   .no-hooks/                 the empty hooks folder every call points at
 *   <id>/git/                  the bare repository (id: a hash of URL, ref, path)
 *   <id>/checkouts/<sha>/      the commit in use (and the one before it)
 *   <id>/state.json            what was synced, when, and the last error
 *
 * Synced at app start, every six hours, when the policy changes, and on Sync now.
 */

import { spawn } from 'child_process';
import { createHash, randomBytes } from 'crypto';
import { existsSync, readdirSync, readFileSync, statSync } from '../utils/guarded-fs.ts';
import fs from 'fs/promises';
import { homedir } from 'os';
import path from 'path';
import { programOnPath } from '@nexgile/session-tools-core/program-on-path';
import { resolveConfigDir } from '../config/paths.ts';
import { networkRefusalText, refusedByNetworkRules } from '../utils/network-refusal.ts';
import { readLibraryBundle, sha256Hex, unpackLibraryBundle } from './library-bundle.ts';
import { currentSkillsPolicy } from './policy-state.ts';
import { withoutUserInfo, type SkillsPolicyDecision, type SkillsRepository } from './skills-policy.ts';
import type {
  OrgSkillsChange,
  OrgSkillsError,
  OrgSkillsRepositoryInput,
  OrgSkillsRepositoryState,
  OrgSkillsState,
  OrgSkillsSyncResult,
} from './org-skills-types.ts';
import type { SkillOrgOrigin } from './types.ts';

export const ORG_SKILLS_FOLDER = 'org-skills';
export const ORG_SKILLS_OWN_FILE = 'repositories.json';
export const ORG_SKILLS_SYNC_INTERVAL_MS = 6 * 60 * 60 * 1000;
export const ORG_SKILLS_GIT_TIMEOUT_MS = 60_000;
export const ORG_SKILLS_DEFAULT_REF = 'main';
export const ORG_SKILLS_DEFAULT_PATH = 'skills';

/** A half-written copy older than this was left by a sync that died: removed by the next one. */
const STALE_PARTIAL_MS = 10 * 60_000;
/** The ref the fetched commit is kept under in the bare repository. */
const FETCHED_REF = 'refs/nexgile/fetched';
/** git's own output is cut to this, one line. */
const MAX_REASON_LENGTH = 300;

export type OrgUrlScheme = 'https' | 'ssh' | 'file';

const err = (code: OrgSkillsError['code'], values?: Record<string, string>): OrgSkillsError => (values ? { code, values } : { code });

/* --------------------------------------------------------------- entries */

/** Where everything lives: `~/.nexgile-opencode/org-skills`. */
export function orgSkillsRoot(configDir: string = resolveConfigDir()): string {
  return path.join(configDir, ORG_SKILLS_FOLDER);
}

function hasControlOrSpace(text: string): boolean {
  // eslint-disable-next-line no-control-regex -- matching them is the point
  return /[\s\u0000-\u001f\u007f]/.test(text);
}

/**
 * Which protocol a URL needs, or why it cannot be used. Only `https://`, `ssh://`,
 * `git@host:path` (scp style) and `file://` are allowed: plain `http://` sends credentials in
 * clear, and `ext::`, `git://` or a bare path are not what the setting is for.
 */
export function parseOrgSkillsUrl(url: string): { ok: true; scheme: OrgUrlScheme; shown: string } | { ok: false; error: OrgSkillsError } {
  const shown = withoutUserInfo(url);
  if (url.trim() === '' || hasControlOrSpace(url) || url.startsWith('-')) return { ok: false, error: err('notAUrl', { url: shown }) };
  if (/^https:\/\/[^/\s]+\/.+/i.test(url)) return { ok: true, scheme: 'https', shown };
  if (/^ssh:\/\/[^/\s]+\/.+/i.test(url)) return { ok: true, scheme: 'ssh', shown };
  // scp style: user@host:path, never a drive letter (C:/…) or a "::" transport
  if (/^[A-Za-z0-9._-]+@[A-Za-z0-9.-]+:(?!:)[^\s]+$/.test(url)) return { ok: true, scheme: 'ssh', shown };
  if (/^file:\/\/\/?[^\s]+/i.test(url)) return { ok: true, scheme: 'file', shown };
  return { ok: false, error: err('notAUrl', { url: shown }) };
}

/** A branch or tag as git accepts one, and nothing that could be read as an option or a range. */
export function isValidOrgSkillsRef(ref: string): boolean {
  return /^[A-Za-z0-9._/-]+$/.test(ref)
    && !ref.startsWith('-') && !ref.startsWith('/') && !ref.endsWith('/') && !ref.endsWith('.')
    && !ref.endsWith('.lock') && !ref.includes('..') && !ref.includes('//');
}

/** The folder of skills inside the repository, as a relative POSIX path (`.` for its root), or undefined when it would leave it. */
export function normalizeOrgSkillsPath(value: string): string | undefined {
  if (/^[A-Za-z]:/.test(value) || value.startsWith('/') || value.startsWith('\\')) return undefined;
  const parts = value.replace(/\\/g, '/').split('/').filter(part => part !== '' && part !== '.');
  if (parts.some(part => part === '..' || hasControlOrSpace(part) || part.startsWith('-'))) return undefined;
  return parts.length === 0 ? '.' : parts.join('/');
}

/** A repository entry with its defaults filled in and every rule checked. */
export interface OrgSkillsEntry {
  id: string;
  url: string;
  shownUrl: string;
  scheme: OrgUrlScheme;
  ref: string;
  path: string;
  requireSignedCommits: boolean;
  allowedSigners?: string;
  setBy: 'policy' | 'you';
}

/** The folder an entry is kept in: a hash of what makes it one sync. */
export function orgSkillsEntryId(url: string, ref: string, repoPath: string): string {
  return createHash('sha256').update(`${url}\n${ref}\n${repoPath}`).digest('hex').slice(0, 16);
}

/** Expands `~/` in a signers file path, and requires the result to be absolute. */
function signersFile(value: string | undefined, home: string): string | undefined | false {
  if (value === undefined) return undefined;
  const expanded = value === '~' || value.startsWith('~/') || value.startsWith('~\\') ? path.join(home, value.slice(1)) : value;
  return path.isAbsolute(expanded) ? expanded : false;
}

type NormalizedEntry =
  | { ok: true; entry: OrgSkillsEntry }
  | { ok: false; error: OrgSkillsError; id: string; shownUrl: string; ref: string; path: string; setBy: 'policy' | 'you' };

export function normalizeOrgSkillsEntry(raw: SkillsRepository, setBy: 'policy' | 'you', home: string = homedir()): NormalizedEntry {
  const ref = raw.ref ?? ORG_SKILLS_DEFAULT_REF;
  const rawPath = raw.path ?? ORG_SKILLS_DEFAULT_PATH;
  const repoPath = normalizeOrgSkillsPath(rawPath);
  const url = parseOrgSkillsUrl(raw.url);
  const shownUrl = withoutUserInfo(raw.url);
  const failed = (error: OrgSkillsError): NormalizedEntry => ({
    ok: false, error, id: orgSkillsEntryId(raw.url, ref, repoPath ?? rawPath), shownUrl, ref, path: rawPath, setBy,
  });
  if (!url.ok) return failed(url.error);
  if (!isValidOrgSkillsRef(ref)) return failed(err('badRef', { ref }));
  if (repoPath === undefined) return failed(err('badPath', { path: rawPath }));
  const signers = signersFile(raw.allowedSigners, home);
  if (signers === false) return failed(err('badSigners', { path: raw.allowedSigners ?? '' }));
  return {
    ok: true,
    entry: {
      id: orgSkillsEntryId(raw.url, ref, repoPath),
      url: raw.url,
      shownUrl: url.shown,
      scheme: url.scheme,
      ref,
      path: repoPath,
      requireSignedCommits: raw.requireSignedCommits === true,
      ...(signers ? { allowedSigners: signers } : {}),
      setBy,
    },
  };
}

/* ------------------------------------------------- the person's own list */

function parseRepository(item: unknown): SkillsRepository | null {
  if (!item || typeof item !== 'object' || Array.isArray(item)) return null;
  const value = item as Record<string, unknown>;
  if (typeof value.url !== 'string' || !value.url) return null;
  const repo: SkillsRepository = { url: value.url };
  for (const key of ['ref', 'path', 'allowedSigners'] as const) {
    if (typeof value[key] === 'string' && value[key]) repo[key] = value[key] as string;
  }
  if (value.requireSignedCommits === true) repo.requireSignedCommits = true;
  return repo;
}

/** The person's own entries. A missing or unreadable file has none; entries that are not one are skipped. */
export function readOwnOrgSkillsRepositories(root: string): SkillsRepository[] {
  let parsed: unknown;
  try {
    parsed = JSON.parse(readFileSync(path.join(root, ORG_SKILLS_OWN_FILE), 'utf8'));
  } catch {
    return [];
  }
  const list = parsed && typeof parsed === 'object' ? (parsed as { repositories?: unknown }).repositories : undefined;
  return Array.isArray(list) ? list.map(parseRepository).filter((repo): repo is SkillsRepository => repo !== null) : [];
}

async function writeJsonAtomically(file: string, value: unknown): Promise<void> {
  await fs.mkdir(path.dirname(file), { recursive: true });
  const temporary = `${file}.${process.pid}.${randomBytes(4).toString('hex')}.tmp`;
  await fs.writeFile(temporary, `${JSON.stringify(value, null, 2)}\n`, { mode: 0o600 });
  await fs.rename(temporary, file);
}

export async function writeOwnOrgSkillsRepositories(root: string, repositories: SkillsRepository[]): Promise<void> {
  await writeJsonAtomically(path.join(root, ORG_SKILLS_OWN_FILE), { version: 1, repositories });
}

/* ------------------------------------------------------------------ git */

export interface GitResult {
  code: number | null;
  stdout: string;
  stderr: string;
  timedOut: boolean;
}

/** Runs git with these arguments, no shell, in `cwd`. Injected in tests to see every call. */
export type GitRunner = (args: string[], options: { cwd: string; env?: Record<string, string>; timeoutMs: number }) => Promise<GitResult>;

/** Environment variables that would point git at another repository than the one named. */
const REPOSITORY_ENV = ['GIT_DIR', 'GIT_WORK_TREE', 'GIT_INDEX_FILE', 'GIT_OBJECT_DIRECTORY', 'GIT_ALTERNATE_OBJECT_DIRECTORIES', 'GIT_NAMESPACE', 'GIT_COMMON_DIR'];
const MAX_OUTPUT = 64 * 1024;

export const runGit: GitRunner = (args, options) => new Promise(resolve => {
  const env: NodeJS.ProcessEnv = { ...process.env };
  for (const key of REPOSITORY_ENV) delete env[key];
  // Never wait for a person: no username or passphrase prompt, no credential manager window
  Object.assign(env, { GIT_TERMINAL_PROMPT: '0', GCM_INTERACTIVE: 'never', ...options.env });
  let stdout = '';
  let stderr = '';
  let settled = false;
  const child = spawn(programOnPath('git'), args, {
    cwd: options.cwd,
    env,
    shell: false,
    windowsHide: true,
    stdio: ['ignore', 'pipe', 'pipe'],
    // Its own process group, so a timeout also stops the ssh it started
    detached: process.platform !== 'win32',
  });
  const finish = (result: GitResult) => {
    if (settled) return;
    settled = true;
    clearTimeout(timer);
    resolve(result);
  };
  const timer = setTimeout(() => {
    try {
      if (process.platform !== 'win32' && child.pid) process.kill(-child.pid, 'SIGKILL');
      else child.kill('SIGKILL');
    } catch {
      child.kill('SIGKILL');
    }
    finish({ code: null, stdout, stderr, timedOut: true });
  }, options.timeoutMs);
  child.stdout?.setEncoding('utf8').on('data', (text: string) => { stdout = (stdout + text).slice(-MAX_OUTPUT); });
  child.stderr?.setEncoding('utf8').on('data', (text: string) => { stderr = (stderr + text).slice(-MAX_OUTPUT); });
  child.on('error', error => finish({ code: null, stdout, stderr: error.message, timedOut: false }));
  child.on('close', code => finish({ code, stdout, stderr, timedOut: false }));
});

/**
 * The `-c` settings every git call carries: only the entry's own protocol, no redirects to
 * another host, no submodules, no hooks (the folder they point at is empty), no filesystem
 * monitor, no background maintenance.
 */
export function safeGitConfig(scheme: OrgUrlScheme, noHooksFolder: string): string[] {
  return [
    '-c', 'protocol.allow=never',
    '-c', `protocol.${scheme}.allow=always`,
    '-c', 'http.followRedirects=false',
    '-c', 'submodule.recurse=false',
    '-c', 'fetch.recurseSubmodules=false',
    '-c', `core.hooksPath=${noHooksFolder}`,
    '-c', 'core.fsmonitor=false',
    '-c', 'gc.auto=0',
    '-c', 'maintenance.auto=false',
  ];
}

/** git's message, one line, without credentials. */
function reasonFrom(result: GitResult, entry: OrgSkillsEntry, fallback: string): string {
  const lines = result.stderr.split(/\r?\n/).map(line => line.trim()).filter(line => line !== '' && !/^hint:/i.test(line));
  const last = lines.find(line => /^(fatal|error):/i.test(line)) ?? lines[lines.length - 1] ?? fallback;
  // Git's words for a refusal of the network rules name neither the address nor who can allow it
  if (refusedByNetworkRules(result.stderr)) return networkRefusalText(entry.shownUrl);
  const text = last.split(entry.url).join(entry.shownUrl).replace(/(https?:\/\/)[^/@\s]*@/gi, '$1');
  return text.length > MAX_REASON_LENGTH ? `${text.slice(0, MAX_REASON_LENGTH - 1)}…` : text;
}

function gitError(result: GitResult, entry: OrgSkillsEntry, fallback: string): OrgSkillsError {
  return result.timedOut ? err('timedOut', { seconds: String(ORG_SKILLS_GIT_TIMEOUT_MS / 1000) }) : err('git', { reason: reasonFrom(result, entry, fallback) });
}

/* --------------------------------------------------------------- state */

interface EntryStateFile {
  version: 1;
  url: string;
  ref: string;
  path: string;
  sha?: string;
  syncedAt?: number;
  lastAttemptAt?: number;
  lastError?: OrgSkillsError;
  change?: OrgSkillsChange;
  /** `folderDigest` of the copy as checked out, so a copy edited on disk is checked out again. */
  digest?: string;
  /** A library entry's skills in use, name → the bundle's SHA-256 (an unchanged skill is copied, not downloaded). */
  skills?: Record<string, string>;
}

const entryFolder = (root: string, entry: Pick<OrgSkillsEntry, 'id'>) => path.join(root, entry.id);
const checkoutFolder = (root: string, entry: Pick<OrgSkillsEntry, 'id'>, sha: string) => path.join(entryFolder(root, entry), 'checkouts', sha);

/** The folder of skills in a checkout. */
export function skillsFolderOf(root: string, entry: Pick<OrgSkillsEntry, 'id' | 'path'>, sha: string): string {
  const checkout = checkoutFolder(root, entry, sha);
  return entry.path === '.' ? checkout : path.join(checkout, ...entry.path.split('/'));
}

function readEntryState(root: string, entry: Pick<OrgSkillsEntry, 'id'>): EntryStateFile | undefined {
  try {
    const value = JSON.parse(readFileSync(path.join(entryFolder(root, entry), 'state.json'), 'utf8'));
    if (!value || typeof value !== 'object' || value.version !== 1) return undefined;
    // An error written as text (an older state file) is shown as git's reason
    if (typeof value.lastError === 'string') value.lastError = err('git', { reason: value.lastError });
    return value as EntryStateFile;
  } catch {
    return undefined;
  }
}

function isDirectory(folder: string): boolean {
  try {
    return statSync(folder).isDirectory();
  } catch {
    return false;
  }
}

/** Every file under `folder`, by its path and content, as one hash. */
async function folderDigest(folder: string): Promise<string> {
  const hash = createHash('sha256');
  const walk = async (relative: string): Promise<void> => {
    const entries = await fs.readdir(path.join(folder, relative), { withFileTypes: true }).catch(() => []);
    for (const item of entries.sort((a, b) => (a.name < b.name ? -1 : a.name > b.name ? 1 : 0))) {
      const name = relative === '' ? item.name : `${relative}/${item.name}`;
      if (item.isDirectory()) {
        hash.update(`d\0${name}\0`);
        await walk(name);
      } else if (item.isFile()) {
        hash.update(`f\0${name}\0`);
        hash.update(await fs.readFile(path.join(folder, name)));
        hash.update('\0');
      } else {
        hash.update(`o\0${name}\0`);
      }
    }
  };
  await walk('');
  return hash.digest('hex');
}

/** The skill folders of a checkout: folders holding a SKILL.md, by name. */
export function skillNamesIn(folder: string): string[] {
  let entries: import('fs').Dirent[];
  try {
    entries = readdirSync(folder, { withFileTypes: true });
  } catch {
    return [];
  }
  return entries
    .filter(entry => entry.isDirectory() && existsSync(path.join(folder, entry.name, 'SKILL.md')))
    .map(entry => entry.name)
    .sort();
}

async function changeBetween(previous: string | undefined, next: string, from: string | undefined, to: string): Promise<OrgSkillsChange> {
  const before = previous ? skillNamesIn(previous) : [];
  const after = skillNamesIn(next);
  const changed: string[] = [];
  for (const name of after.filter(name => before.includes(name))) {
    if ((await folderDigest(path.join(previous!, name))) !== (await folderDigest(path.join(next, name)))) changed.push(name);
  }
  return {
    ...(from ? { from } : {}),
    to,
    added: after.filter(name => !before.includes(name)),
    removed: before.filter(name => !after.includes(name)),
    changed,
  };
}

/* ---------------------------------------------------------------- sync */

export interface OrgSkillsEnvironment {
  /** `~/.nexgile-opencode/org-skills`. */
  root: string;
  /** The home folder `~/` in `allowedSigners` stands for. */
  home: string;
  git: GitRunner;
  now(): number;
  /** The skills policy in force (read fresh on every call). */
  policy(): SkillsPolicyDecision;
}

function defaultEnvironment(): OrgSkillsEnvironment {
  return { root: orgSkillsRoot(), home: homedir(), git: runGit, now: () => Date.now(), policy: currentSkillsPolicy };
}

let environmentOverride: OrgSkillsEnvironment | undefined;
const environment = () => environmentOverride ?? defaultEnvironment();

/** For tests: a temporary root, a git that records its calls, a policy of their own. */
export function setOrgSkillsEnvironmentForTests(next: OrgSkillsEnvironment | undefined): void {
  environmentOverride = next;
  syncing = undefined;
  listeners.clear();
  libraryClients.clear();
  librarySyncs.clear();
}

/**
 * Fetches one entry's ref, checks it and puts it in use, or records why not.
 * Never throws; never touches the copy in use until the new one is complete.
 */
export async function syncOrgSkillsEntry(entry: OrgSkillsEntry, env: OrgSkillsEnvironment = environment()): Promise<OrgSkillsSyncResult> {
  const folder = entryFolder(env.root, entry);
  const gitDir = path.join(folder, 'git');
  const noHooks = path.join(env.root, '.no-hooks');
  const previous = readEntryState(env.root, entry);
  const attemptedAt = env.now();
  const base = { id: entry.id, url: entry.shownUrl, ref: entry.ref };
  const config = safeGitConfig(entry.scheme, noHooks);
  const git = (args: string[], extra: { env?: Record<string, string> } = {}) =>
    env.git(['--git-dir', gitDir, ...config, ...args], { cwd: env.root, timeoutMs: ORG_SKILLS_GIT_TIMEOUT_MS, ...extra });
  const previousSkills = previous?.sha ? skillNamesIn(skillsFolderOf(env.root, entry, previous.sha)) : [];

  const failWith = async (error: OrgSkillsError): Promise<OrgSkillsSyncResult> => {
    await writeJsonAtomically(path.join(folder, 'state.json'), {
      ...(previous ?? {}),
      version: 1,
      url: entry.shownUrl,
      ref: entry.ref,
      path: entry.path,
      lastAttemptAt: attemptedAt,
      lastError: error,
    } satisfies EntryStateFile).catch(() => {});
    return { ...base, outcome: 'error', ...(previous?.sha ? { sha: previous.sha } : {}), error, skills: previousSkills };
  };

  try {
    await fs.mkdir(noHooks, { recursive: true });
    await fs.mkdir(path.join(folder, 'checkouts'), { recursive: true });

    if (!existsSync(path.join(gitDir, 'HEAD'))) {
      // `--template=`: no hook samples, nothing from the person's template folder
      const init = await git(['init', '--quiet', '--bare', '--template=']);
      if (init.code !== 0) return failWith(err('initFailed', { reason: reasonFrom(init, entry, 'git init failed') }));
    }

    const fetched = await git(['fetch', '--quiet', '--depth=1', '--no-tags', '--no-recurse-submodules', '--end-of-options', entry.url, `+${entry.ref}:${FETCHED_REF}`]);
    if (fetched.code !== 0) {
      // The server answered and has no such ref: say so in our words, not git's
      if (/couldn't find remote ref/i.test(fetched.stderr) && !fetched.timedOut) return failWith(err('notACommit', { ref: entry.ref, url: entry.shownUrl }));
      return failWith(gitError(fetched, entry, 'git fetch failed'));
    }

    const parsed = await git(['rev-parse', '--verify', '--quiet', `${FETCHED_REF}^{commit}`]);
    const sha = parsed.stdout.trim();
    if (parsed.code !== 0 || !/^[0-9a-f]{40,64}$/.test(sha)) return failWith(err('notACommit', { ref: entry.ref, url: entry.shownUrl }));

    // The same commit: up to date, unless its copy was changed on disk, which is then checked out again
    const sameCommit = previous?.sha === sha && isDirectory(checkoutFolder(env.root, entry, sha));
    const intact = sameCommit && previous?.digest !== undefined
      && previous.digest === (await folderDigest(checkoutFolder(env.root, entry, sha)).catch(() => undefined));
    if (intact) {
      await writeJsonAtomically(path.join(folder, 'state.json'), { ...previous!, lastAttemptAt: attemptedAt, syncedAt: attemptedAt, lastError: undefined } satisfies EntryStateFile);
      return { ...base, outcome: 'upToDate', sha, skills: previousSkills };
    }

    if (entry.requireSignedCommits) {
      const verified = await git([
        ...(entry.allowedSigners ? ['-c', `gpg.ssh.allowedSignersFile=${entry.allowedSigners}`] : []),
        // Checked with ssh-keygen, git's own default: a person's gpg.ssh.program is often a signing-only helper
        '-c', 'gpg.ssh.program=ssh-keygen',
        'verify-commit', sha,
      ]);
      if (verified.code !== 0) {
        const detail = verified.timedOut || verified.stderr.trim() !== '' ? `: ${reasonFrom(verified, entry, '')}` : '';
        return failWith(err('notSigned', { sha: sha.slice(0, 7), detail }));
      }
    }

    if (entry.path !== '.') {
      const listed = await git(['ls-tree', '-d', '--name-only', sha, '--', entry.path]);
      if (listed.code !== 0 || listed.stdout.trim() === '') return failWith(err('folderMissing', { path: entry.path, ref: entry.ref, sha: sha.slice(0, 7) }));
    }

    // Written out beside the copy in use, then renamed into place: a reader sees the old copy or the whole new one
    const suffix = `${process.pid}-${randomBytes(4).toString('hex')}`;
    const partial = path.join(folder, 'checkouts', `${sha}.partial-${suffix}`);
    const index = path.join(folder, `index-${suffix}`);
    await fs.mkdir(partial, { recursive: true });
    const checkedOut = await git(
      ['-c', 'core.symlinks=false', '--work-tree', partial, 'checkout', '--quiet', '--force', sha, '--', entry.path],
      { env: { GIT_INDEX_FILE: index } },
    );
    await fs.rm(index, { force: true });
    if (checkedOut.code !== 0) {
      await fs.rm(partial, { recursive: true, force: true });
      return failWith(err('checkoutFailed', { sha: sha.slice(0, 7), reason: reasonFrom(checkedOut, entry, 'git checkout failed') }));
    }

    const target = checkoutFolder(env.root, entry, sha);
    if (sameCommit) {
      // The copy in use was changed on disk: the fresh one takes its place
      const replaced = `${target}.replaced-${suffix}`;
      const movedAside = await fs.rename(target, replaced).then(() => true, () => false);
      const placed = await fs.rename(partial, target).then(() => true, () => false);
      await fs.rm(movedAside ? replaced : partial, { recursive: true, force: true });
      if (!placed) await fs.rm(partial, { recursive: true, force: true });
    } else if (isDirectory(target)) {
      await fs.rm(partial, { recursive: true, force: true });
    } else {
      await fs.rename(partial, target);
    }

    const previousFolder = previous?.sha ? skillsFolderOf(env.root, entry, previous.sha) : undefined;
    const change = sameCommit
      ? previous?.change
      : await changeBetween(previousFolder && isDirectory(previousFolder) ? previousFolder : undefined, skillsFolderOf(env.root, entry, sha), previous?.sha, sha);

    await writeJsonAtomically(path.join(folder, 'state.json'), {
      version: 1,
      url: entry.shownUrl,
      ref: entry.ref,
      path: entry.path,
      sha,
      syncedAt: attemptedAt,
      lastAttemptAt: attemptedAt,
      ...(change ? { change } : {}),
      digest: await folderDigest(target),
    } satisfies EntryStateFile);

    // Keep the copy in use and the one before it (a session may be reading it right now)
    const keep = new Set([sha, ...(previous?.sha ? [previous.sha] : [])]);
    for (const name of await fs.readdir(path.join(folder, 'checkouts')).catch(() => [] as string[])) {
      const item = path.join(folder, 'checkouts', name);
      const stale = name.includes('.partial-')
        ? ((await fs.stat(item).catch(() => undefined))?.mtimeMs ?? 0) < Date.now() - STALE_PARTIAL_MS
        : name.includes('.replaced-') || (!sameCommit && !keep.has(name));
      if (stale) await fs.rm(item, { recursive: true, force: true });
    }

    return { ...base, outcome: 'synced', sha, skills: skillNamesIn(skillsFolderOf(env.root, entry, sha)), ...(change ? { change } : {}) };
  } catch (error) {
    return failWith(err('git', { reason: error instanceof Error ? error.message : String(error) }));
  }
}

/* ------------------------------------------------------- Skills Library (SAG-03) */

/** The Skills Library entries in force, written by the app that holds the cloud account (`configureLibrarySkills`). */
export const ORG_SKILLS_LIBRARY_FILE = 'library.json';
/** The `ref` a library entry shows: it has no branch, its `sha` is the list's revision. */
export const LIBRARY_ENTRY_REF = 'library';
const LIBRARY_NAME = /^[a-z0-9]+(-[a-z0-9]+)*$/;
const LIBRARY_REVISION = /^(?:[0-9a-f]{64}|disabled)$/;
const SHA256 = /^[0-9a-f]{64}$/;
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const LIBRARY_LIST_MAX = 1000;

/**
 * What an organisation's library loads for this app: `GET /api/v1/orgs/:orgId/me/library-skills` (a desktop) or the
 * runner route (a cloud workspace), `LibrarySkillList` of `@nexgile/platform-client`. `revision` is `disabled` while
 * the library's kill switch is off: no skill then.
 */
export interface LibrarySkillListing {
  revision: string;
  skills: ReadonlyArray<{ name: string; version: number; sha256: string; sizeBytes: number }>;
}

/** One organisation's Skills Library, pure of transport: the desktop's and the runner's clients, and tests' fakes. */
export interface LibrarySkillsClient {
  orgId: string;
  list(): Promise<LibrarySkillListing>;
  /** The tar of one version (the canonical bundle the library stores). */
  bundle(name: string, version: number): Promise<Uint8Array>;
}

/** A library entry: one organisation of the signed-in cloud account. No git fields: its copy comes from the client. */
export interface LibrarySkillsEntry {
  kind: 'library';
  /** `library-<orgId>`. */
  id: string;
  orgId: string;
  orgName: string;
  /** The organisation's library address, as Settings shows it. */
  shownUrl: string;
}

export interface LibrarySource {
  orgId: string;
  orgName: string;
  shownUrl: string;
}

export const libraryEntryId = (orgId: string): string => `library-${orgId.toLowerCase()}`;

function libraryEntryOf(source: LibrarySource): LibrarySkillsEntry | null {
  if (!UUID.test(source.orgId)) return null;
  return {
    kind: 'library',
    id: libraryEntryId(source.orgId),
    orgId: source.orgId.toLowerCase(),
    orgName: String(source.orgName).slice(0, 200),
    shownUrl: withoutUserInfo(String(source.shownUrl)).slice(0, 2000),
  };
}

/** The library entries in force (none when the file is missing or unreadable). */
export function readLibraryEntries(root: string): LibrarySkillsEntry[] {
  let parsed: unknown;
  try {
    parsed = JSON.parse(readFileSync(path.join(root, ORG_SKILLS_LIBRARY_FILE), 'utf8'));
  } catch {
    return [];
  }
  const list = parsed && typeof parsed === 'object' ? (parsed as { sources?: unknown }).sources : undefined;
  if (!Array.isArray(list)) return [];
  const out: LibrarySkillsEntry[] = [];
  for (const item of list) {
    if (!item || typeof item !== 'object') continue;
    const value = item as Record<string, unknown>;
    if (typeof value.orgId !== 'string' || typeof value.orgName !== 'string' || typeof value.shownUrl !== 'string') continue;
    const entry = libraryEntryOf({ orgId: value.orgId, orgName: value.orgName, shownUrl: value.shownUrl });
    if (entry && !out.some(e => e.id === entry.id)) out.push(entry);
  }
  return out;
}

/** The clients of the library entries, kept by the process that holds the account (never on disk). */
const libraryClients = new Map<string, LibrarySkillsClient>();

/**
 * Sets the library entries in force (the organisations of the signed-in cloud account, each with its client) and
 * writes them for every process that loads skills. With `prune` (at app start), the copies of entries no longer in
 * force are deleted: after a sign-out, the library's skills and checkouts are gone at the next start.
 */
export async function configureLibrarySkills(
  sources: ReadonlyArray<LibrarySource & { client?: LibrarySkillsClient }>,
  options: { prune?: boolean } = {},
  env: OrgSkillsEnvironment = environment(),
): Promise<void> {
  const entries: LibrarySkillsEntry[] = [];
  libraryClients.clear();
  for (const source of sources) {
    const entry = libraryEntryOf(source);
    if (!entry || entries.some(e => e.id === entry.id)) continue;
    entries.push(entry);
    if (source.client) libraryClients.set(entry.id, source.client);
  }
  const before = readLibraryEntries(env.root);
  const same = JSON.stringify(before) === JSON.stringify(entries);
  if (!same) {
    await writeJsonAtomically(path.join(env.root, ORG_SKILLS_LIBRARY_FILE), {
      version: 1,
      sources: entries.map(e => ({ orgId: e.orgId, orgName: e.orgName, shownUrl: e.shownUrl })),
    });
  }
  if (options.prune) {
    const kept = new Set(entries.map(e => e.id));
    const names = await fs.readdir(env.root).catch(() => [] as string[]);
    for (const name of names) {
      if (name.startsWith('library-') && !kept.has(name)) await fs.rm(path.join(env.root, name), { recursive: true, force: true });
    }
  }
  if (!same) fireChanged();
}

class LibrarySyncError extends Error {
  constructor(readonly error: OrgSkillsError) {
    super(error.code);
  }
}

/** The list as the client gave it, checked: a revision, and each skill once with a valid name, version and SHA-256. */
function checkedListing(value: unknown): LibrarySkillListing {
  const bad = (reason: string) => new LibrarySyncError(err('library', { reason }));
  if (!value || typeof value !== 'object') throw bad('The library answered no list.');
  const { revision, skills } = value as { revision?: unknown; skills?: unknown };
  if (typeof revision !== 'string' || !LIBRARY_REVISION.test(revision)) throw bad('The library answered no revision.');
  if (!Array.isArray(skills) || skills.length > LIBRARY_LIST_MAX) throw bad('The library answered no list.');
  const seen = new Set<string>();
  const out: Array<LibrarySkillListing['skills'][number]> = [];
  for (const item of skills) {
    const s = item as Record<string, unknown>;
    if (!s || typeof s.name !== 'string' || s.name.length > 64 || !LIBRARY_NAME.test(s.name)) throw bad('The library listed a skill without a valid name.');
    if (typeof s.version !== 'number' || !Number.isInteger(s.version) || s.version < 1) throw bad(`The library listed ${s.name} without a valid version.`);
    if (typeof s.sha256 !== 'string' || !SHA256.test(s.sha256)) throw bad(`The library listed ${s.name} without a valid SHA-256.`);
    // The library's names are unique; a repeat is ignored, the first kept
    if (seen.has(s.name)) continue;
    seen.add(s.name);
    out.push({ name: s.name, version: s.version, sha256: s.sha256, sizeBytes: typeof s.sizeBytes === 'number' ? s.sizeBytes : 0 });
  }
  if (revision === 'disabled' && out.length > 0) throw bad('The library answered skills with revision disabled.');
  return { revision, skills: out };
}

/**
 * When this process last found a library's copy up to date, by entry id: such a sync writes nothing, and Settings must
 * still say after "Sync now" that it was synced just now.
 */
const libraryCheckedAt = new Map<string, number>();

/**
 * One library entry's sync: reads the list; when its revision is the one in use (and the copy is intact) does nothing
 * else and writes nothing; otherwise downloads the skills that changed (those whose SHA-256 is the same are copied from
 * the copy in use), checks each download's SHA-256 and the bundle rules, writes them out into
 * `<root>/library-<orgId>/checkouts/<revision>/<name>/` beside the copy in use, then puts it in use and keeps the one
 * before it until the next sync, as git entries do. A failure at any step keeps the copy in use and records why.
 * Never throws.
 */
export async function syncLibrarySkills(
  client: LibrarySkillsClient,
  env: OrgSkillsEnvironment = environment(),
  source?: LibrarySource,
): Promise<OrgSkillsSyncResult> {
  const entry = (source ? libraryEntryOf(source) : null) ?? readLibraryEntries(env.root).find(e => e.orgId === client.orgId.toLowerCase())
    ?? libraryEntryOf({ orgId: client.orgId, orgName: client.orgId, shownUrl: client.orgId });
  if (!entry) return { id: libraryEntryId(client.orgId), url: client.orgId, ref: LIBRARY_ENTRY_REF, outcome: 'invalid', error: err('library', { reason: 'Not an organisation id.' }), skills: [] };
  const where = { id: entry.id, path: '.' };
  const folder = entryFolder(env.root, entry);
  const previous = readEntryState(env.root, entry);
  const attemptedAt = env.now();
  const base = { id: entry.id, url: entry.shownUrl, ref: LIBRARY_ENTRY_REF };
  const previousSkills = previous?.sha ? skillNamesIn(skillsFolderOf(env.root, where, previous.sha)) : [];
  let partial: string | undefined;

  try {
    const listing = checkedListing(await client.list().catch((error: unknown) => {
      throw new LibrarySyncError(err('library', { reason: error instanceof Error ? error.message.slice(0, MAX_REASON_LENGTH) : 'The library did not answer.' }));
    }));
    const revision = listing.revision;
    const target = checkoutFolder(env.root, entry, revision);
    const sameRevision = previous?.sha === revision && isDirectory(target);
    const intact = sameRevision && previous?.digest !== undefined && previous.digest === (await folderDigest(target).catch(() => undefined));
    if (intact) {
      libraryCheckedAt.set(entry.id, attemptedAt);
      // Nothing to do, and nothing written (unless the last attempt had failed)
      if (previous?.lastError) await writeJsonAtomically(path.join(folder, 'state.json'), { ...previous, lastAttemptAt: attemptedAt, lastError: undefined } satisfies EntryStateFile);
      return { ...base, outcome: 'upToDate', sha: revision, skills: previousSkills };
    }

    const suffix = `${process.pid}-${randomBytes(4).toString('hex')}`;
    partial = path.join(folder, 'checkouts', `${revision}.partial-${suffix}`);
    await fs.mkdir(partial, { recursive: true });
    const previousFolder = previous?.sha ? checkoutFolder(env.root, entry, previous.sha) : undefined;
    // An unchanged skill is copied from the copy in use only while that copy is as it was checked out
    const copyFrom = !sameRevision && previousFolder && previous?.digest !== undefined && isDirectory(previousFolder)
      && previous.digest === (await folderDigest(previousFolder).catch(() => undefined))
      ? previousFolder
      : undefined;
    const hashes: Record<string, string> = {};
    for (const skill of listing.skills) {
      const into = path.join(partial, skill.name);
      const kept = copyFrom && previous?.skills?.[skill.name] === skill.sha256 && isDirectory(path.join(copyFrom, skill.name));
      if (kept) {
        await fs.cp(path.join(copyFrom, skill.name), into, { recursive: true, verbatimSymlinks: true });
      } else {
        const bytes = await client.bundle(skill.name, skill.version).catch((error: unknown) => {
          throw new LibrarySyncError(err('library', { reason: `${skill.name}: ${error instanceof Error ? error.message.slice(0, MAX_REASON_LENGTH) : 'not downloaded'}` }));
        });
        if (sha256Hex(bytes) !== skill.sha256) throw new LibrarySyncError(err('checksum', { name: skill.name }));
        let bundle;
        try {
          bundle = readLibraryBundle(bytes);
        } catch (error) {
          throw new LibrarySyncError(err('library', { reason: `${skill.name}: ${error instanceof Error ? error.message.slice(0, MAX_REASON_LENGTH) : 'not a skill bundle'}` }));
        }
        if (bundle.name !== skill.name) throw new LibrarySyncError(err('library', { reason: `${skill.name}: the bundle holds ${bundle.name}` }));
        unpackLibraryBundle(bundle, into);
      }
      hashes[skill.name] = skill.sha256;
    }

    if (sameRevision) {
      // The copy in use was changed on disk: the fresh one takes its place
      const replaced = `${target}.replaced-${suffix}`;
      const movedAside = await fs.rename(target, replaced).then(() => true, () => false);
      const placed = await fs.rename(partial, target).then(() => true, () => false);
      await fs.rm(movedAside ? replaced : partial, { recursive: true, force: true });
      if (!placed) await fs.rm(partial, { recursive: true, force: true });
    } else if (isDirectory(target)) {
      await fs.rm(target, { recursive: true, force: true });
      await fs.rename(partial, target);
    } else {
      await fs.rename(partial, target);
    }
    partial = undefined;

    const change = await changeBetween(previousFolder && isDirectory(previousFolder) && !sameRevision ? previousFolder : undefined, target, previous?.sha, revision);
    await writeJsonAtomically(path.join(folder, 'state.json'), {
      version: 1,
      url: entry.shownUrl,
      ref: LIBRARY_ENTRY_REF,
      path: '.',
      sha: revision,
      syncedAt: attemptedAt,
      lastAttemptAt: attemptedAt,
      change,
      digest: await folderDigest(target),
      skills: hashes,
    } satisfies EntryStateFile);

    // Keep the copy in use and the one before it (a session may be reading it right now)
    const keep = new Set([revision, ...(previous?.sha ? [previous.sha] : [])]);
    for (const name of await fs.readdir(path.join(folder, 'checkouts')).catch(() => [] as string[])) {
      const item = path.join(folder, 'checkouts', name);
      const stale = name.includes('.partial-')
        ? ((await fs.stat(item).catch(() => undefined))?.mtimeMs ?? 0) < Date.now() - STALE_PARTIAL_MS
        : name.includes('.replaced-') || !keep.has(name);
      if (stale) await fs.rm(item, { recursive: true, force: true });
    }
    return { ...base, outcome: 'synced', sha: revision, skills: skillNamesIn(target), change };
  } catch (error) {
    if (partial) await fs.rm(partial, { recursive: true, force: true }).catch(() => {});
    const reason: OrgSkillsError = error instanceof LibrarySyncError ? error.error : err('library', { reason: error instanceof Error ? error.message.slice(0, MAX_REASON_LENGTH) : String(error) });
    await writeJsonAtomically(path.join(folder, 'state.json'), {
      ...(previous ?? {}),
      version: 1,
      url: entry.shownUrl,
      ref: LIBRARY_ENTRY_REF,
      path: '.',
      lastAttemptAt: attemptedAt,
      lastError: reason,
    } satisfies EntryStateFile).catch(() => {});
    return { ...base, outcome: 'error', ...(previous?.sha ? { sha: previous.sha } : {}), error: reason, skills: previousSkills };
  }
}

/* ------------------------------------------------------------ the list */

interface ConfiguredEntries {
  decision: SkillsPolicyDecision;
  policySetsList: boolean;
  entries: NormalizedEntry[];
  ignoredOwn: SkillsRepository[];
}

/** The entries in force: the policy's when it sets them, else the person's own. */
function configuredEntries(env: OrgSkillsEnvironment): ConfiguredEntries {
  const decision = env.policy();
  const own = readOwnOrgSkillsRepositories(env.root);
  const policyList = decision.failedClosed ? undefined : decision.skillsRepositories;
  const raw = policyList ?? own;
  const setBy = policyList ? 'policy' : 'you';
  return {
    decision,
    policySetsList: policyList !== undefined,
    ignoredOwn: policyList ? own : [],
    entries: raw.map(item => normalizeOrgSkillsEntry(item, setBy, env.home)),
  };
}

/** A folder of organisation skills to load, in the order the list gives (the first wins a name). */
export interface OrgSkillFolder {
  dir: string;
  org: SkillOrgOrigin;
}

/**
 * The folders of organisation skills to load now, from the copies on disk: every valid entry
 * the policy allows with a commit in use. When the policy cannot be read, the copies already
 * synced keep loading, and none is fetched again until it is fixed. Synchronous: skills load so.
 */
export function listOrgSkillFolders(env: OrgSkillsEnvironment = environment()): { folders: OrgSkillFolder[]; problems: OrgSkillsError[] } {
  const configured = configuredEntries(env);
  const folders: OrgSkillFolder[] = [];
  const seen = new Map<string, string>();
  const problems: OrgSkillsError[] = [];
  const shownUrls = configured.entries.map(item => (item.ok ? item.entry.shownUrl : item.shownUrl));
  const shownEntry = (entry: OrgSkillsEntry) => (shownUrls.filter(url => url === entry.shownUrl).length > 1
    ? `${entry.shownUrl} @ ${entry.ref}${entry.path === ORG_SKILLS_DEFAULT_PATH ? '' : ` (${entry.path})`}`
    : entry.shownUrl);

  for (const item of configured.entries) {
    if (!item.ok || (!configured.decision.failedClosed && !configured.decision.isGitUrlAllowed(item.entry.url))) continue;
    const { entry } = item;
    const state = readEntryState(env.root, entry);
    if (!state?.sha) continue;
    const dir = skillsFolderOf(env.root, entry, state.sha);
    if (!isDirectory(dir)) continue;
    for (const name of skillNamesIn(dir)) {
      const first = seen.get(name);
      if (first !== undefined) problems.push(err('duplicateName', { name, url: shownEntry(entry), first }));
      else seen.set(name, shownEntry(entry));
    }
    folders.push({ dir, org: { id: entry.id, repository: entry.shownUrl, ref: entry.ref, sha: state.sha, syncedAt: state.syncedAt ?? 0 } });
  }

  // The Skills Library entries, after the repositories: no git URL to check, the policy's librarySkills switch instead
  // (when the policy cannot be read, the copies already synced keep loading, as the repositories' do)
  if (configured.decision.failedClosed || configured.decision.allowLibrarySkills) {
    for (const entry of readLibraryEntries(env.root)) {
      const state = readEntryState(env.root, entry);
      if (!state?.sha) continue;
      const dir = checkoutFolder(env.root, entry, state.sha);
      if (!isDirectory(dir)) continue;
      const shown = `${entry.orgName} (${entry.shownUrl})`;
      for (const name of skillNamesIn(dir)) {
        const first = seen.get(name);
        if (first !== undefined) problems.push(err('duplicateName', { name, url: shown, first }));
        else seen.set(name, shown);
      }
      folders.push({
        dir,
        org: { id: entry.id, repository: entry.shownUrl, ref: LIBRARY_ENTRY_REF, sha: state.sha, syncedAt: state.syncedAt ?? 0, library: { orgId: entry.orgId, orgName: entry.orgName } },
      });
    }
  }
  return { folders, problems };
}

/* ------------------------------------------------------------- service */

const listeners = new Set<() => void>();
let syncing: Promise<OrgSkillsSyncResult[]> | undefined;

/** Something about the organisation skills changed: a new commit, an entry added or removed, the policy. */
export function onOrgSkillsChanged(listener: () => void): () => void {
  listeners.add(listener);
  return () => { listeners.delete(listener); };
}

function fireChanged(): void {
  for (const listener of [...listeners]) {
    try {
      listener();
    } catch (error) {
      console.error('[orgSkills] A listener failed:', error);
    }
  }
}

export function isOrgSkillsSyncing(): boolean {
  return syncing !== undefined;
}

/**
 * Syncs every entry in force, one after another, and announces a change when any commit in use
 * changed. A sync already running is joined, not repeated. An entry the policy does not allow
 * is never contacted.
 */
export function syncOrgSkills(env: OrgSkillsEnvironment = environment()): Promise<OrgSkillsSyncResult[]> {
  syncing ??= (async () => {
    const configured = configuredEntries(env);
    const results: OrgSkillsSyncResult[] = [];
    let changed = false;
    for (const item of configured.entries) {
      if (!item.ok) {
        results.push({ id: item.id, url: item.shownUrl, ref: item.ref, outcome: 'invalid', error: item.error, skills: [] });
        continue;
      }
      const { entry } = item;
      const base = { id: entry.id, url: entry.shownUrl, ref: entry.ref, skills: [] as string[] };
      if (configured.decision.failedClosed) {
        results.push({ ...base, outcome: 'skipped', error: err('policyFailedClosed', { reason: configured.decision.failedClosed.reason }) });
        continue;
      }
      if (!configured.decision.isGitUrlAllowed(entry.url)) {
        results.push({ ...base, outcome: 'notAllowed', error: err('notAllowed') });
        continue;
      }
      const result = await syncOrgSkillsEntry(entry, env);
      changed ||= result.outcome === 'synced';
      results.push(result);
    }
    const library = await syncLibraryEntriesWith(configured.decision, env);
    results.push(...library.results);
    changed ||= library.changed;
    if (changed) fireChanged();
    return results;
  })().finally(() => {
    syncing = undefined;
  });
  return syncing;
}

const librarySyncs = new Map<string, Promise<OrgSkillsSyncResult>>();
const librarySyncListeners = new Set<(result: OrgSkillsSyncResult) => void>();

/**
 * Hears the end of every Skills Library entry's sync, whatever started it (start, the six-hour timer, Sync now, or a
 * cloud runner's `skills:syncLibrary`): the runner logs each one. Returns the unsubscribe.
 */
export function onLibrarySynced(listener: (result: OrgSkillsSyncResult) => void): () => void {
  librarySyncListeners.add(listener);
  return () => { librarySyncListeners.delete(listener); };
}

/** One library entry's sync, joined when one is already running for it. */
function syncLibraryEntry(entry: LibrarySkillsEntry, client: LibrarySkillsClient, env: OrgSkillsEnvironment): Promise<OrgSkillsSyncResult> {
  let running = librarySyncs.get(entry.id);
  if (!running) {
    running = syncLibrarySkills(client, env, entry)
      .then((result) => {
        for (const listener of [...librarySyncListeners]) {
          try {
            listener(result);
          } catch (error) {
            console.error('[orgSkills] A library sync listener failed:', error);
          }
        }
        return result;
      })
      .finally(() => librarySyncs.delete(entry.id));
    librarySyncs.set(entry.id, running);
  }
  return running;
}

/** The Skills Library entries this process holds a client for (the one that holds the cloud account), as the policy allows. */
async function syncLibraryEntriesWith(decision: SkillsPolicyDecision, env: OrgSkillsEnvironment): Promise<{ results: OrgSkillsSyncResult[]; changed: boolean }> {
  const results: OrgSkillsSyncResult[] = [];
  let changed = false;
  for (const entry of readLibraryEntries(env.root)) {
    const client = libraryClients.get(entry.id);
    if (!client) continue;
    const base = { id: entry.id, url: entry.shownUrl, ref: LIBRARY_ENTRY_REF, skills: [] as string[] };
    if (decision.failedClosed) {
      results.push({ ...base, outcome: 'skipped', error: err('policyFailedClosed', { reason: decision.failedClosed.reason }) });
      continue;
    }
    if (!decision.allowLibrarySkills) {
      results.push({ ...base, outcome: 'notAllowed', error: err('libraryOff') });
      continue;
    }
    const result = await syncLibraryEntry(entry, client, env);
    changed ||= result.outcome === 'synced';
    results.push(result);
  }
  return { results, changed };
}

/**
 * Syncs the Skills Library entries alone (after a sign-in, or at start once their clients are set), beside a sync of the
 * repositories that may be running; announces a change when a revision in use changed.
 */
export async function syncLibraryEntries(env: OrgSkillsEnvironment = environment()): Promise<OrgSkillsSyncResult[]> {
  const { results, changed } = await syncLibraryEntriesWith(env.policy(), env);
  if (changed) fireChanged();
  return results;
}

/** What Settings shows: every entry, its state, and the problems that are not one entry's. */
export function getOrgSkillsState(env: OrgSkillsEnvironment = environment()): OrgSkillsState {
  const configured = configuredEntries(env);
  const repositories: OrgSkillsRepositoryState[] = configured.entries.map(item => {
    if (!item.ok) {
      return { id: item.id, url: item.shownUrl, ref: item.ref, path: item.path, requireSignedCommits: false, setBy: item.setBy, status: 'invalid', error: item.error, skills: [] };
    }
    const { entry } = item;
    const state = readEntryState(env.root, entry);
    const inUse = state?.sha !== undefined && isDirectory(skillsFolderOf(env.root, entry, state.sha));
    const allowed = configured.decision.failedClosed !== undefined || configured.decision.isGitUrlAllowed(entry.url);
    return {
      id: entry.id,
      url: entry.shownUrl,
      ref: entry.ref,
      path: entry.path,
      requireSignedCommits: entry.requireSignedCommits,
      ...(entry.allowedSigners ? { allowedSigners: entry.allowedSigners } : {}),
      setBy: entry.setBy,
      status: !allowed ? 'notAllowed' : state?.lastError ? 'error' : inUse ? 'ok' : 'never',
      ...(inUse && state?.sha ? { sha: state.sha } : {}),
      ...(state?.syncedAt ? { syncedAt: state.syncedAt } : {}),
      ...(state?.lastAttemptAt ? { lastAttemptAt: state.lastAttemptAt } : {}),
      ...(!allowed ? { error: err('notAllowed') } : state?.lastError ? { error: state.lastError } : {}),
      // A repository the policy does not allow loads no skills, whatever an earlier sync left
      skills: allowed && inUse && state?.sha ? skillNamesIn(skillsFolderOf(env.root, entry, state.sha)) : [],
      ...(allowed && state?.change ? { change: state.change } : {}),
    };
  });
  const libraryAllowed = configured.decision.failedClosed !== undefined || configured.decision.allowLibrarySkills;
  for (const entry of readLibraryEntries(env.root)) {
    const state = readEntryState(env.root, entry);
    const dir = state?.sha ? checkoutFolder(env.root, entry, state.sha) : undefined;
    const inUse = dir !== undefined && isDirectory(dir);
    const syncedAt = Math.max(state?.syncedAt ?? 0, libraryCheckedAt.get(entry.id) ?? 0);
    const lastAttemptAt = Math.max(state?.lastAttemptAt ?? 0, syncedAt);
    repositories.push({
      id: entry.id,
      kind: 'library',
      orgName: entry.orgName,
      url: entry.shownUrl,
      ref: LIBRARY_ENTRY_REF,
      path: '.',
      requireSignedCommits: false,
      setBy: 'account',
      status: !libraryAllowed ? 'notAllowed' : state?.lastError ? 'error' : inUse ? 'ok' : 'never',
      ...(inUse && state?.sha ? { sha: state.sha } : {}),
      ...(syncedAt ? { syncedAt } : {}),
      ...(lastAttemptAt ? { lastAttemptAt } : {}),
      ...(!libraryAllowed ? { error: err('libraryOff') } : state?.lastError ? { error: state.lastError } : {}),
      skills: libraryAllowed && inUse && dir ? skillNamesIn(dir) : [],
      ...(libraryAllowed && state?.change ? { change: state.change } : {}),
    });
  }
  return {
    repositories,
    policySetsList: configured.policySetsList,
    ignoredOwn: configured.ignoredOwn.map(item => ({ url: withoutUserInfo(item.url), ...(item.ref ? { ref: item.ref } : {}), ...(item.path ? { path: item.path } : {}) })),
    ...(configured.decision.failedClosed ? { policyFailedClosed: configured.decision.failedClosed.reason } : {}),
    syncing: syncing !== undefined,
    problems: listOrgSkillFolders(env).problems,
  };
}

/** The id an entry of the person's own list has, valid or not, so it can always be removed. */
function ownEntryId(item: SkillsRepository): string {
  const ref = item.ref ?? ORG_SKILLS_DEFAULT_REF;
  const raw = item.path ?? ORG_SKILLS_DEFAULT_PATH;
  return orgSkillsEntryId(item.url, ref, normalizeOrgSkillsPath(raw) ?? raw);
}

/** Adds one of the person's own entries (Settings), after checking it. Refused while the policy sets the list. */
export async function addOwnOrgSkillsRepository(
  input: OrgSkillsRepositoryInput,
  env: OrgSkillsEnvironment = environment(),
): Promise<{ ok: true; id: string } | { ok: false; error: OrgSkillsError }> {
  const raw = parseRepository({
    url: input.url?.trim(),
    ...(input.ref?.trim() ? { ref: input.ref.trim() } : {}),
    ...(input.path?.trim() ? { path: input.path.trim() } : {}),
    ...(input.allowedSigners?.trim() ? { allowedSigners: input.allowedSigners.trim() } : {}),
    ...(input.requireSignedCommits ? { requireSignedCommits: true } : {}),
  });
  if (!raw) return { ok: false, error: err('incomplete') };
  const configured = configuredEntries(env);
  if (configured.policySetsList) return { ok: false, error: err('policySetsList') };
  const normalized = normalizeOrgSkillsEntry(raw, 'you', env.home);
  if (!normalized.ok) return { ok: false, error: normalized.error };
  const own = readOwnOrgSkillsRepositories(env.root);
  if (own.some(item => ownEntryId(item) === normalized.entry.id)) return { ok: false, error: err('alreadyListed') };
  const entry: SkillsRepository = {
    url: raw.url,
    ref: normalized.entry.ref,
    path: normalized.entry.path,
    ...(raw.requireSignedCommits ? { requireSignedCommits: true } : {}),
    ...(raw.allowedSigners ? { allowedSigners: raw.allowedSigners } : {}),
  };
  await writeOwnOrgSkillsRepositories(env.root, [...own, entry]);
  fireChanged();
  return { ok: true, id: normalized.entry.id };
}

/** Removes one of the person's own entries and its copy. A policy entry cannot be removed. */
export async function removeOwnOrgSkillsRepository(id: string, env: OrgSkillsEnvironment = environment()): Promise<{ ok: true } | { ok: false; error: OrgSkillsError }> {
  if (!/^[0-9a-f]{16}$/.test(id)) return { ok: false, error: err('noSuchRepository') };
  const own = readOwnOrgSkillsRepositories(env.root);
  const kept = own.filter(item => ownEntryId(item) !== id);
  if (kept.length === own.length) {
    const fromPolicy = configuredEntries(env).entries.some(item => item.ok && item.entry.id === id && item.entry.setBy === 'policy');
    return { ok: false, error: err(fromPolicy ? 'setByPolicy' : 'noSuchRepository') };
  }
  await writeOwnOrgSkillsRepositories(env.root, kept);
  await fs.rm(path.join(env.root, id), { recursive: true, force: true });
  fireChanged();
  return { ok: true };
}

/**
 * Starts syncing for the life of the app: once now, every six hours, and whenever
 * `onPolicyChange` reports a change. The timer never keeps a process alive.
 */
export function startOrgSkillsSync(onPolicyChange?: (listener: () => void) => () => void): () => void {
  const run = () => {
    void syncOrgSkills().catch(error => console.error('[orgSkills] Sync failed:', error));
  };
  const timer = setInterval(run, ORG_SKILLS_SYNC_INTERVAL_MS);
  timer.unref?.();
  const stopPolicy = onPolicyChange?.(() => {
    fireChanged();
    run();
  });
  run();
  return () => {
    clearInterval(timer);
    stopPolicy?.();
  };
}
