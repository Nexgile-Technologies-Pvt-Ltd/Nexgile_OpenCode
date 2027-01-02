/**
 * #347: a thread deleting what it made itself, without an ask.
 *
 * Permanent deletion is in the always-ask class (`always-ask.ts`), so in a thread every `rm` asked
 * the person, or, while threads ran in auto mode, was refused, including the binary `go build`
 * had just written into the thread's own worktree and a script it wrote to /tmp a minute before.
 * A shell deletion of a thread's session skips that ask when every file it names is the thread's
 * own:
 *
 * - inside the thread's own worktree (never its root, never `.git`), with no file git tracks at
 *   or under it: a new worktree holds only tracked files, so anything else was made since it was
 *   made, by the thread (build output, caches, its scratch files);
 * - or there too, one file that is as the last commit has it (`rm src/old.ts`, `git rm`): git keeps it, the
 *   deletion is in the thread's changes and in its pull request, and a cloud run waited for hours for somebody
 *   to allow it (#1111). A file with changes that no commit has, and a folder that holds a tracked file, ask;
 * - or inside the OS temp folder (`os.tmpdir()`, and `/tmp` off Windows; never the app's own
 *   folders, the workspace or the worktree), a regular file or folder made after the thread was
 *   (a folder: every entry, at most `TEMP_ENTRIES_MAX`), or no longer there. There a `*` or `?` in
 *   the last part of a path (`/tmp/build-*`) is allowed too, when all that it matches is: a test
 *   run that was ended leaves folders with random names behind;
 * - or, in a cloud workspace's own container, the same inside the folders of the home folder in which
 *   languages and tools are installed (`~/.local`, `~/go`, `~/.cargo`, `sandbox/tool-folders.ts`): who
 *   installs one writes `rm -rf ~/.local/jdk-21` before it unpacks the archive there, although nothing is
 *   there yet. Two threads of three with a real model stopped at that and waited for the person, with
 *   their work not begun (#2305). A link there that it made itself is its own too, without what it leads to. On a person's computer that folder holds what the person has installed;
 * - or what the line itself has just made with `mktemp` and names by its variable (`T=$(mktemp -d); …;
 *   rm -rf "$T"`), when nothing else can have given that variable a value.
 *
 * Anything else still asks: any other glob or variable, a deletion the line does not name the files of
 * (`git clean`, `xargs rm`, inline code), one run as another user, a link, a folder change the
 * check cannot follow. The command is still checked as any other call is (rules,
 * auto mode's reviewer).
 */

import { execFileSync } from 'node:child_process';
import { existsSync, lstatSync, readdirSync, realpathSync } from 'node:fs';
import { homedir, tmpdir } from 'node:os';
import { dirname, isAbsolute, join, relative, resolve } from 'node:path';
import { programOnPath } from '@nexgile/session-tools-core/program-on-path';
import { shellDeletionTargets, variableName } from './always-ask.ts';
import { shellPathFrom, shellPathToNative } from './shell-commands.ts';

/** What a thread's own cleanup is judged against (from its Thread approvals grant). */
export interface ThreadOwnCleanupGrant {
  /** The thread's own worktree (its root), when it works in one. */
  worktree?: string;
  /** When the thread was made (ms): a temp file made since is its own. */
  since?: number;
}

export interface ThreadOwnCleanupContext {
  /** Where the line runs (the session's working directory). */
  workingDirectory: string;
  /** Folders a cleanup never reaches into or contains (the app's config folder, the workspace). */
  protectedFolders: readonly string[];
  /** In a workspace's own container: where languages and tools are installed (`installFolders`). Empty elsewhere. */
  installFolders?: readonly string[];
}

/** The OS temp folders: the app's (`os.tmpdir()`) and, off Windows, `/tmp`, which commands name by itself. */
function tempFolders(): string[] {
  return [...new Set([real(tmpdir()), ...(process.platform === 'win32' ? [] : [real('/tmp')])])];
}

/** At most this many entries of a temp folder are looked at; a bigger one asks. */
const TEMP_ENTRIES_MAX = 2_000;
/** And this many of an installed language: Go has 15,000 files, a JDK 500. */
const INSTALLED_ENTRIES_MAX = 20_000;

function real(path: string): string {
  try {
    return realpathSync(path);
  } catch {
    return resolve(path);
  }
}

function strictlyInside(base: string, target: string): boolean {
  const rel = relative(base, target);
  return rel !== '' && !rel.startsWith('..') && !isAbsolute(rel);
}

function insideOrSame(base: string, target: string): boolean {
  const rel = relative(base, target);
  return rel === '' || (!rel.startsWith('..') && !isAbsolute(rel));
}

/** The target with its folder's links resolved (the last part kept: `rm` removes a link, not what it points at). */
function realTarget(target: string): string {
  return join(real(dirname(target)), target.slice(dirname(target).length + 1));
}

function expandHome(word: string): string {
  if (word === '~') return homedir();
  if (word.startsWith('~/')) return join(homedir(), word.slice(2));
  return word;
}

/** Nothing git tracks at or under `target` (inside `worktree`): git ends with 1 then. False when git cannot say. */
function untracked(worktree: string, target: string): boolean {
  try {
    execFileSync(programOnPath('git'), ['-C', worktree, 'ls-files', '--error-unmatch', '--', relative(worktree, target) || '.'], { timeout: 5_000, stdio: 'ignore' });
    return false;
  } catch (error) {
    return (error as { status?: unknown }).status === 1;
  }
}

/** One regular file that git has in the last commit exactly as it is now, in the index too: deleting it loses nothing. */
function asCommitted(worktree: string, target: string): boolean {
  try {
    if (!lstatSync(target).isFile()) return false;
    const path = relative(worktree, target);
    const git = (...args: string[]) => execFileSync(programOnPath('git'), ['--literal-pathspecs', '-C', worktree, ...args, '--', path], { encoding: 'utf8', timeout: 5_000, stdio: ['ignore', 'pipe', 'ignore'] });
    // `assume-unchanged` and `skip-worktree` (a lower-case or `S` tag) hide a change from `git status`; a file that no
    // commit has yet is in the status as added. The line of the branch shows that git has answered
    return /^H /.test(git('ls-files', '-v')) && /^## .*\n$/.test(git('status', '--porcelain', '--branch'));
  } catch {
    return false;
  }
}

const madeAt = (s: { birthtimeMs: number; mtimeMs: number }): number => (s.birthtimeMs > 0 ? s.birthtimeMs : s.mtimeMs);

/** Made after `since`: a missing file, or a file or folder whose every entry was. Links are never. */
function madeSince(target: string, since: number, most = TEMP_ENTRIES_MAX): boolean {
  let stat;
  try {
    stat = lstatSync(target);
  } catch {
    return true;
  }
  const made = (s: { birthtimeMs: number; mtimeMs: number }) => madeAt(s) >= since;
  if (stat.isSymbolicLink() || !made(stat)) return false;
  if (!stat.isDirectory()) return stat.isFile();
  const queue = [target];
  let seen = 0;
  while (queue.length) {
    const dir = queue.shift()!;
    let names: string[];
    try {
      names = readdirSync(dir);
    } catch {
      return false;
    }
    for (const name of names) {
      if (++seen > most) return false;
      const path = join(dir, name);
      let entry;
      try {
        entry = lstatSync(path);
      } catch {
        return false;
      }
      if (!made(entry)) return false;
      if (entry.isDirectory()) queue.push(path);
      else if (!entry.isFile() && !entry.isSymbolicLink()) return false;
    }
  }
  return true;
}

function ownTarget(target: string, grant: ThreadOwnCleanupGrant, ctx: ThreadOwnCleanupContext, intoLink = false): boolean {
  const path = realTarget(target);
  const installs = (ctx.installFolders ?? []).some(folder => strictlyInside(real(folder), path));
  try {
    // A link that it made itself to a program that it installed (`~/.local/bin/go`) goes alone, and what it leads to stays. `link/` is the folder
    // that it leads to
    const at = lstatSync(path);
    if (at.isSymbolicLink()) return installs && !intoLink && grant.since !== undefined && madeAt(at) >= grant.since;
  } catch {
    // Not there: nothing to lose, but it must still be one of the places below.
  }
  // `.GIT` is the same folder on most disks of Windows and macOS
  if (path.toLowerCase().split(/[\\/]+/).includes('.git')) return false;
  if (grant.worktree) {
    const worktree = real(grant.worktree);
    if (insideOrSame(path, worktree) && !strictlyInside(worktree, path)) return false;
    if (strictlyInside(worktree, path)) return untracked(worktree, path) || asCommitted(worktree, path);
  }
  if (grant.since === undefined) return false;
  if (!installs && !tempFolders().some(temp => strictlyInside(temp, path))) return false;
  const guarded = [...ctx.protectedFolders, ...(grant.worktree ? [grant.worktree] : [])].map(real);
  if (guarded.some(folder => insideOrSame(folder, path) || insideOrSame(path, folder))) return false;
  return madeSince(path, grant.since, installs ? INSTALLED_ENTRIES_MAX : undefined);
}

/** Whether everything that `/tmp/build-*` matches now is the thread's own, in a temp folder or below one. */
function ownGlob(word: string, grant: ThreadOwnCleanupGrant, ctx: ThreadOwnCleanupContext): boolean {
  const native = shellPathToNative(expandHome(word));
  if (!isAbsolute(native)) return false;
  const folder = real(dirname(native));
  if (!tempFolders().some(temp => insideOrSame(temp, folder))) return false;
  const pattern = native.slice(dirname(native).length).replace(/^[\\/]+/, '');
  const matches = new RegExp(`^${pattern.replace(/[.+^|()\\]/g, '\\$&').replace(/\*+/g, '.*').replace(/\?/g, '.')}$`, 's');
  let names: string[];
  try {
    names = readdirSync(folder);
  } catch {
    // Not there, or not readable for this app: the first deletes nothing, the second is not the thread's
    return !existsSync(folder);
  }
  return names.filter(name => matches.test(name)).every(name => ownTarget(join(folder, name), grant, ctx));
}

/** `T=$(mktemp -d)` as a statement of its own: before a command (`T=$(mktemp) rm "$T"`) and in a pipe it does not reach what follows. */
const MKTEMP_ASSIGNMENT = /(?<![\w$'"`\\/=-])([A-Za-z_]\w*)=("?)(?:\$\(\s*mktemp(?:\s+[\w./=-]+)*\s*\)|`\s*mktemp(?:\s+[\w./=-]+)*\s*`)\2[ \t]*(?=\r?\n|;|&&|\|\||$)/g;
/**
 * What gives a variable a value that the line does not show, `mktemp` another meaning or folder, or the folder another content. `. ./env.sh` is one, and a
 * dot that ends its command (`cp "$F" .`) is the folder.
 */
const OUT_OF_SIGHT = /(?<![\w-])(?:eval|source|alias|mount|TMPDIR|IFS)(?![\w-])|(?:^|[\s;&|(])\.[ \t]+[^\s;&|)]|(?<!\w)mktemp\s*\(\)|function\s+mktemp|printf\s+-v/;
/** Set by the shell itself, also where the app's own environment has none. */
const OF_THE_SHELL = /^(?:HOME|PWD|OLDPWD|PATH|SHELL|DIRSTACK|BASH\w*|ZDOTDIR|_)$/;

/**
 * The variables of a shell line that hold a new file or folder of `mktemp`, or nothing: the line gives each a value once,
 * and the environment has none of that name, so where the assignment did not run there is nothing to delete.
 */
function freshTempVariables(command: string): Set<string> {
  const fresh = new Set<string>();
  if (OUT_OF_SIGHT.test(command)) return fresh;
  for (const [, name] of command.matchAll(MKTEMP_ASSIGNMENT)) {
    if (process.env[name!] !== undefined || OF_THE_SHELL.test(name!)) continue;
    // `T=/home`, `read T`, `for T in …` and `${T:=/home}` name it as the assignment does: without a `$`, or with more in the braces. `/tmp` names no `tmp`
    const named = command.match(new RegExp(`(?<![\\w$/.-]|\\$\\{)${name}(?!\\w)|\\$\\{[#!]?${name}(?![\\w}])`, 'g')) ?? [];
    if (named.length === 1) fresh.add(name!);
  }
  return fresh;
}

/** `$T/work`: a folder below what a variable holds, without a way up or anything else that the line does not show. Null for any other word. */
function belowVariable(word: string): string | null {
  const found = /^\$(?:([A-Za-z_]\w*)|\{([A-Za-z_]\w*)\})((?:\/[^/$`*?[\]{}\\]+)+)\/?$/.exec(word);
  return found && !found[3]!.split('/').includes('..') ? found[1] ?? found[2] ?? null : null;
}

/**
 * Whether a thread's shell line deletes only files it made itself or that git keeps (see the module comment), so
 * its permanent-deletion ask is skipped. Never throws.
 */
export function threadOwnCleanup(command: string, grant: ThreadOwnCleanupGrant | undefined, ctx: ThreadOwnCleanupContext): boolean {
  if (!grant || (!grant.worktree && grant.since === undefined)) return false;
  try {
    const found = shellDeletionTargets(command);
    if (!found || found.opaque || found.words.length + found.globs.length + found.variables.length === 0) return false;
    const fresh = freshTempVariables(command);
    if (!found.variables.every(name => fresh.has(name))) return false;
    if (!found.globs.every(word => ownGlob(word, grant, ctx))) return false;
    // A relative path is read from where the line runs, and from each folder it changes to: a
    // `cd` may run inside a subshell, so the check does not know which one `rm` sees, and every
    // reading must be the thread's own. A folder change it cannot follow asks.
    const bases = [ctx.workingDirectory];
    for (const args of found.folderChanges) {
      // Into the folder it has just made, where all is its own; without one the line stays where it was
      if (fresh.has(variableName(args[0] ?? '') ?? '')) continue;
      // Or below it (`cd "$T/work"`, where it cloned a repository for a try). A link there may lead anywhere, so then the line may name nothing from where it stands
      if (fresh.has(belowVariable(args[0] ?? '') ?? '') && [...found.words, ...found.globs].every(word => isAbsolute(shellPathToNative(expandHome(word))))) continue;
      const to = args[0] ? shellPathToNative(expandHome(args[0])) : '';
      if (!to || !isAbsolute(to)) return false;
      bases.push(to);
    }
    const resolved = (word: string): string[] => {
      const path = expandHome(word);
      return (isAbsolute(shellPathToNative(path)) ? [bases[0]!] : bases).map(base => shellPathFrom(base, path));
    };
    // What the line first moves or links to a place that it then deletes was not there when this check looks
    const gone = [...found.words, ...found.globs.map(word => dirname(word))].flatMap(resolved);
    for (const word of found.arrivals) {
      const name = variableName(word);
      if (name ? !fresh.has(name) || found.variables.includes(name) : /[*?[\]{}$`]/.test(word) || (bases.length <= found.folderChanges.length && !isAbsolute(shellPathToNative(expandHome(word))))) return false;
      if (!name && resolved(word).some(at => gone.some(target => insideOrSame(target, at) || insideOrSame(at, target)))) return false;
    }
    for (const word of found.words) {
      if (!resolved(word).every(target => ownTarget(target, grant, ctx, word.endsWith('/')))) return false;
    }
    return true;
  } catch {
    return false;
  }
}
