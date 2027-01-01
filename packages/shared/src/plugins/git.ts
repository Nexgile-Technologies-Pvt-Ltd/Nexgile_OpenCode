/**
 * Git access for plugin installs (#63): parse what the user pasted (a GitHub
 * page URL, a clone URL, a file:// URL or a local repository path), clone it
 * shallowly into a temporary folder, and ask a remote for its current commit
 * to check for updates. Uses the `git` command line, which works with the
 * user's own credentials for private repositories.
 */

import { execFile } from 'child_process';
import { chmodSync, existsSync, lstatSync, mkdtempSync, readdirSync, realpathSync, rmSync, statSync } from 'fs';
import { homedir, tmpdir } from 'os';
import { isAbsolute, join } from 'path';
import { programOnPath } from '@nexgile/session-tools-core/program-on-path';
import { isPathInside } from '../config/trusted-folders.ts';
import { networkProblemText } from '../utils/network-refusal.ts';
import { removeFolderNow } from '../utils/remove-folder.ts';

/** A Git location: what to clone, which ref and which folder inside it */
export interface GitPluginLocation {
  url: string;
  ref?: string;
  path?: string;
}

export const COMMIT_PATTERN = /^[0-9a-f]{40}$/i;
const GIT_TIMEOUT_MS = 120_000;

/** Clean a folder path inside a repository: forward slashes, no leading/trailing slash, no `..` */
export function normalizeRepoSubpath(path: string | undefined): string | undefined {
  if (!path) return undefined;
  const parts = path.split(/[\\/]+/).filter(p => p && p !== '.');
  if (parts.some(p => p === '..')) throw new Error('The plugin path cannot leave the repository');
  return parts.length > 0 ? parts.join('/') : undefined;
}

/** The folder `sub` of a repository at its real place, or why it cannot be used: a link in a repository can lead to any folder of this computer. */
export function folderInRepository(dir: string, sub: string | undefined): string {
  const path = sub ? join(dir, sub) : dir;
  if (!existsSync(path) || !statSync(path).isDirectory()) throw new Error(`Folder "${sub}" not found in the repository`);
  const real = realpathSync(path);
  if (!isPathInside(realpathSync(dir), real)) throw new Error(`The folder "${sub}" is a link that leads out of the repository`);
  return real;
}

/**
 * Turn user input into a clone location.
 * - `https://github.com/owner/repo` and `.../tree/{ref}/{path}` page URLs
 * - any clone URL (`https://…/repo.git`, `git@host:owner/repo.git`, `ssh://`, `file://`)
 * - a local repository path
 * An explicit `ref` or `path` overrides what the URL says. A `#ref` suffix sets the ref.
 */
export function parseGitPluginUrl(input: string, explicit: { ref?: string; path?: string } = {}): GitPluginLocation {
  let text = input.trim();
  if (!text) throw new Error('No repository URL given');
  let ref: string | undefined;
  let path: string | undefined;

  const hash = text.lastIndexOf('#');
  if (hash > 0 && !text.startsWith('file:') && !existsSync(text)) {
    ref = text.slice(hash + 1) || undefined;
    text = text.slice(0, hash);
  }

  let url = text;
  const github = text.match(/^https?:\/\/(?:www\.)?github\.com\/([^/\s]+)\/([^/\s#?]+)(?:\/(?:tree|blob)\/([^/\s]+)(?:\/(.*))?)?\/?$/i);
  if (github) {
    const [, owner, repo, treeRef, treePath] = github;
    url = `https://github.com/${owner}/${repo!.replace(/\.git$/i, '')}.git`;
    if (treeRef) ref = treeRef;
    if (treePath) path = treePath;
  } else if (/^(https?|ssh|git|file):\/\//i.test(text) || /^[\w.-]+@[\w.-]+:/.test(text)) {
    url = text;
  } else if (isAbsolute(text)) {
    url = text;
  } else if (text === '~' || text.startsWith('~/')) {
    url = join(homedir(), text.slice(1));
  } else {
    throw new Error('Enter a GitHub URL, a Git clone URL or a local repository path');
  }

  if (/^(ext|fd)::/i.test(url) || url.startsWith('-')) throw new Error('Unsupported repository URL');

  const finalRef = explicit.ref?.trim() || ref;
  if (finalRef && (finalRef.startsWith('-') || /\s/.test(finalRef))) throw new Error('Invalid branch or tag');
  return {
    url,
    ref: finalRef || undefined,
    path: normalizeRepoSubpath(explicit.path?.trim() || path),
  };
}

/** A readable label for a clone URL: `owner/repo` for GitHub, the URL otherwise */
export function describeGitUrl(url: string): string {
  const github = url.match(/github\.com[/:]([^/]+)\/([^/]+?)(?:\.git)?$/i);
  return github ? `${github[1]}/${github[2]}` : url;
}

/**
 * Git's last error lines, for a person. A cloud workspace's credential helper says why it refuses ("This repository
 * is not connected to this cloud workspace.") and stops; git then adds that a helper at such a path "told us to
 * quit", which tells the person nothing.
 */
export function gitErrorText(stderr: string): string {
  const address = stderr.match(/unable to access '([^']+)'/)?.[1];
  const problem = address ? networkProblemText(stderr, address) : null;
  if (problem) return problem;
  const lines = stderr.trim().split('\n').filter(Boolean);
  const said = lines.filter(line => !/^fatal: credential helper '.*' told us to quit$/.test(line.trim()));
  return (said.length > 0 ? said : lines).slice(-3).join(' ');
}

/**
 * What a clone (or fetch) of an address needs besides the address. A folder of this machine that the person named is
 * read with git's `file` transport, which a cloud workspace turns off for what a repository names itself (a submodule,
 * a remote); and git has no `--depth` for such a folder (it only warns).
 */
export function gitTransport(url: string): { config: string[]; shallow: string[] } {
  const folder = isAbsolute(url);
  return {
    config: folder || /^file:\/\//i.test(url) ? ['-c', 'protocol.file.allow=always'] : [],
    shallow: folder ? [] : ['--depth', '1'],
  };
}

/** Run a git command without prompts; rejects with git's last error lines */
export function runGit(args: string[], cwd?: string): Promise<string> {
  return new Promise((resolvePromise, reject) => {
    execFile(programOnPath('git'), args, {
      cwd,
      timeout: GIT_TIMEOUT_MS,
      maxBuffer: 4 * 1024 * 1024,
      // Never prompt for credentials in the background: fail instead
      env: { ...process.env, GIT_TERMINAL_PROMPT: '0', GIT_ASKPASS: '', SSH_ASKPASS: '' },
      windowsHide: true,
    }, (error, stdout, stderr) => {
      if (error) {
        const code = (error as NodeJS.ErrnoException).code;
        if (code === 'ENOENT') {
          reject(new Error('Git is not installed. Install Git to add plugins or marketplaces from a repository.'));
          return;
        }
        const detail = gitErrorText(String(stderr || error.message));
        reject(new Error(detail || 'git failed'));
        return;
      }
      resolvePromise(String(stdout));
    });
  });
}

export interface ClonedRepository {
  /** Root of the clone */
  dir: string;
  /** The plugin folder inside it (dir + path) */
  pluginDir: string;
  commit: string;
  /** Removes the temporary clone */
  cleanup: () => void;
}

/**
 * Remove a folder that holds a git clone. Git makes its object files read-only, and on Windows the rmSync of
 * Electron's Node then failed with "EPERM, Permission denied" on the clone (DSK-06: adding a marketplace from a
 * repository that is not one showed that instead of the reason). There the files are made writable and the
 * removal is tried again.
 */
export function removeGitClone(dir: string): void {
  try {
    rmSync(dir, { recursive: true, force: true });
  } catch (e) {
    const code = (e as NodeJS.ErrnoException).code;
    if (process.platform !== 'win32' || (code !== 'EPERM' && code !== 'EACCES')) throw e;
    makeWritable(dir);
    removeFolderNow(dir);
  }
}

function makeWritable(path: string): void {
  let stat;
  try {
    stat = lstatSync(path);
  } catch {
    return;
  }
  if (stat.isSymbolicLink()) return;
  if (stat.isDirectory()) {
    for (const name of readdirSync(path)) makeWritable(join(path, name));
  } else {
    chmodSync(path, 0o666);
  }
}

/** Shallow-clone a location into a temporary folder */
export async function cloneGitPlugin(location: GitPluginLocation): Promise<ClonedRepository> {
  const parent = mkdtempSync(join(tmpdir(), 'nexgile-plugin-'));
  const dir = join(parent, 'repo');
  const cleanup = () => removeGitClone(parent);
  const { config, shallow } = gitTransport(location.url);
  try {
    if (location.ref && COMMIT_PATTERN.test(location.ref)) {
      await runGit([...config, 'clone', '--quiet', '--no-checkout', '--', location.url, dir]);
      await runGit(['checkout', '--quiet', location.ref], dir);
    } else {
      const branch = location.ref ? ['--branch', location.ref] : [];
      await runGit([...config, 'clone', '--quiet', ...shallow, ...branch, '--', location.url, dir]);
    }
    const commit = (await runGit(['rev-parse', 'HEAD'], dir)).trim();
    const sub = normalizeRepoSubpath(location.path);
    const pluginDir = sub ? folderInRepository(dir, sub) : dir;
    return { dir, pluginDir, commit, cleanup };
  } catch (e) {
    cleanup();
    throw e;
  }
}

/** The commit a remote ref points at now (the default branch when no ref is given) */
export async function getRemoteCommit(url: string, ref?: string): Promise<string> {
  if (ref && COMMIT_PATTERN.test(ref)) return ref.toLowerCase();
  const out = await runGit([...gitTransport(url).config, 'ls-remote', '--', url, ref ?? 'HEAD']);
  const lines = out.trim().split('\n').filter(Boolean).map(l => l.split(/\s+/));
  if (lines.length === 0) throw new Error(ref ? `Branch or tag "${ref}" not found` : 'The repository has no commits');
  // An annotated tag lists the tag object and the peeled commit (`^{}`); prefer the commit
  const peeled = lines.find(([, name]) => name?.endsWith('^{}'));
  const exact = lines.find(([, name]) => !ref || name === ref || name === `refs/heads/${ref}` || name === `refs/tags/${ref}`);
  return (peeled ?? exact ?? lines[0]!)[0]!;
}
