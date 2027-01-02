/**
 * What the Git settings of a folder start by themselves. A repository that somebody cloned has harmless settings, because
 * a clone never brings the other side's. A folder that came as it is (an archive, a stick, a share) brings its `.git`
 * along, and there a setting can name a program: `git status` alone runs `core.fsmonitor`, the filters of files and the
 * hooks. So before somebody trusts such a folder, the app asks Git nothing there, and an agent's Git command asks first
 * (KR-130: nothing of a folder runs until it is trusted).
 *
 * Only settings that can name no program are known here; any other one counts as one that can. What the person set for
 * the whole computer is theirs and does not count. Every call of Git in a folder that may be untrusted goes through
 * `gitProgramOf` first (own-programs.test.ts lists the files that call Git).
 */
import { spawnSync } from 'node:child_process';
import { lstatSync, readdirSync, readFileSync, statSync } from 'node:fs';
import { homedir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { programOnPath } from '@nexgile/session-tools-core/program-on-path';
import { isFolderTrusted } from '../config/trusted-folders.ts';

/** Settings without a program, as `section.key` or, with a name between them, `section.*.key`. A `*` at the end: every key. */
const HARMLESS = new Set([
  ...['repositoryformatversion', 'filemode', 'bare', 'logallrefupdates', 'ignorecase', 'precomposeunicode', 'symlinks', 'autocrlf', 'eol', 'safecrlf', 'quotepath',
    'longpaths', 'abbrev', 'compression', 'bigfilethreshold', 'checkstat', 'trustctime', 'preloadindex', 'untrackedcache', 'sparsecheckout', 'sparsecheckoutcone',
    'protecthfs', 'protectntfs', 'hidedotfiles', 'fscache', 'multipackindex', 'commitgraph', 'excludesfile', 'attributesfile', 'worktree'].map(key => `core.${key}`),
  ...['url', 'pushurl', 'fetch', 'push', 'tagopt', 'prune', 'prunetags', 'mirror', 'skipdefaultupdate', 'skipfetchall', 'promisor', 'partialclonefilter', 'gh-resolved'].map(key => `remote.*.${key}`),
  ...['allowfilter', 'allowtipsha1inwant', 'allowreachablesha1inwant', 'allowanysha1inwant', 'hiderefs', 'keepalive'].map(key => `uploadpack.${key}`), 'receive.denycurrentbranch',
  'url.*.insteadof', 'url.*.pushinsteadof',
  ...['remote', 'merge', 'rebase', 'pushremote', 'description', 'vscode-merge-base', 'gh-merge-base', 'github-pr-owner-number'].map(key => `branch.*.${key}`),
  ...['autosetupmerge', 'autosetuprebase', 'sort'].map(key => `branch.${key}`),
  ...['url', 'active', 'branch', 'ignore', 'fetchrecursesubmodules'].map(key => `submodule.*.${key}`), 'submodule.active', 'submodule.recurse',
  ...['worktreeconfig', 'partialclone', 'noop', 'refstorage', 'relativeworktrees', 'preciousobjects', 'objectformat'].map(key => `extensions.${key}`),
  ...['name', 'email', 'signingkey', 'useconfigonly'].map(key => `user.${key}`), 'author.*', 'committer.*',
  'lfs.repositoryformatversion', 'lfs.*.access', 'lfs.*.locksverify',
  ...['auto', 'autodetach', 'autopacklimit', 'aggressivedepth', 'aggressivewindow', 'pruneexpire', 'reflogexpire', 'reflogexpireunreachable', 'worktreepruneexpire', 'writecommitgraph', 'packrefs', 'cruftpacks', 'bigpackthreshold'].map(key => `gc.${key}`),
  'pull.*', 'push.*', 'fetch.*', 'pack.*', 'index.*', 'color.*', 'column.*', 'advice.*', 'status.*', 'rerere.*', 'maintenance.*', 'init.defaultbranch',
  'merge.conflictstyle', 'merge.ff', 'merge.renamelimit', 'rebase.autosquash', 'rebase.autostash', 'rebase.updaterefs', 'commit.gpgsign', 'commit.verbose', 'commit.cleanup', 'tag.sort', 'tag.gpgsign',
  'log.date', 'log.decorate', 'log.follow', 'diff.algorithm', 'diff.renames', 'diff.renamelimit', 'diff.mnemonicprefix', 'diff.noprefix', 'diff.colormoved', 'diff.context',
  'http.*', 'http.*.extraheader', 'http.*.proxy', 'http.*.sslverify', 'gitflow.*', 'gitflow.*.*', 'gui.wmstate', 'gui.geometry',
]);

function isHarmless(setting: string): boolean {
  const cut = setting.indexOf('\n');
  const key = (cut < 0 ? setting : setting.slice(0, cut));
  const value = cut < 0 ? 'true' : setting.slice(cut + 1);
  const first = key.indexOf('.');
  const last = key.lastIndexOf('.');
  const section = key.slice(0, first).toLowerCase();
  const name = key.slice(last + 1).toLowerCase();
  // Git's own watcher, and no program by name
  if (section === 'core' && first === last && name === 'fsmonitor') return /^(?:true|false|yes|no|on|off|0|1|)$/i.test(value);
  return first === last ? HARMLESS.has(`${section}.${name}`) || HARMLESS.has(`${section}.*`) : HARMLESS.has(`${section}.*.${name}`) || HARMLESS.has(`${section}.*.*`);
}

const mark = (path: string): string => {
  try {
    const { mtimeMs, size } = statSync(path);
    return `${mtimeMs}:${size}`;
  } catch {
    return '-';
  }
};
const isFolder = (path: string): boolean => {
  try {
    return statSync(path).isDirectory();
  } catch {
    return false;
  }
};
const firstLine = (path: string): string | null => {
  try {
    return readFileSync(path, 'utf8').split(/\r?\n/, 1)[0]!;
  } catch {
    return null;
  }
};

/** Where Git keeps what belongs to a folder (`own`), and the folder whose files these are. */
interface Place { own: string; root: string }

/** As Git looks for it: from the folder upwards. */
function placeOf(folder: string): Place | null {
  for (let at = resolve(folder); ; at = dirname(at)) {
    const own = join(at, '.git');
    if (isFolder(own)) return { own, root: at };
    const named = /^gitdir: (.+)$/.exec(firstLine(own) ?? '')?.[1];
    if (named) return { own: resolve(at, named), root: at };
    // A repository without files of its own, which can lie in the middle of another one's files
    if (firstLine(join(at, 'HEAD')) !== null && (firstLine(join(at, 'commondir')) !== null || (isFolder(join(at, 'objects')) && isFolder(join(at, 'refs'))))) return { own: at, root: at };
    if (dirname(at) === at) return null;
  }
}

/** Git's own reading of one file of settings, so that nothing is understood otherwise here. It starts nothing and follows no other file. */
function settingsOf(file: string): string[] | null {
  const env = Object.fromEntries(Object.entries(process.env).filter(([name]) => !name.startsWith('GIT_')));
  const read = spawnSync(programOnPath('git'), ['config', '--file', file, '--no-includes', '--null', '--list'], { cwd: homedir(), env, encoding: 'utf8', timeout: 5_000, maxBuffer: 4 * 1024 * 1024, windowsHide: true });
  if (read.status !== 0) return null;
  const found = read.stdout.split('\0').filter(Boolean);
  // Nothing said about a file with more in it than comments and names of sections: the answer was lost
  return found.length === 0 && hasSettings(file) ? null : found;
}

function hasSettings(file: string): boolean {
  try {
    return /^\s*(?:\[[^\]]*\])?\s*[^\s#;[]/m.test(readFileSync(file, 'utf8'));
  } catch {
    return true;
  }
}

/**
 * The paths of the repositories that are part of this one (submodules), from Git's list of files. Git asks each of them with
 * its own settings. Null: the list cannot be read here.
 */
function innerRepositories(index: string, hashBytes: number): string[] | null {
  let bytes: Buffer;
  try {
    bytes = readFileSync(index);
  } catch {
    return [];
  }
  const version = bytes.length >= 12 && bytes.toString('latin1', 0, 4) === 'DIRC' ? bytes.readUInt32BE(4) : 0;
  if (version < 2 || version > 4) return null;
  const found: string[] = [];
  let at = 12;
  let name = '';
  for (let left = bytes.readUInt32BE(8); left > 0; left--) {
    const flags = at + 40 + hashBytes;
    if (flags + 2 > bytes.length) return null;
    let from = flags + (version > 2 && (bytes[flags]! & 0x40) !== 0 ? 4 : 2);
    let kept = 0;
    if (version === 4) {
      // Only what differs from the name before stands there, after the number of letters to take away
      let byte = bytes[from++]!;
      let away = byte & 0x7f;
      while ((byte & 0x80) !== 0) {
        byte = bytes[from++]!;
        away = (away + 1) * 128 + (byte & 0x7f);
      }
      kept = name.length - away;
    }
    const end = bytes.indexOf(0, from);
    if (end < 0 || kept < 0) return null;
    name = name.slice(0, kept) + bytes.toString('latin1', from, end);
    if (bytes.readUInt32BE(at + 24) >>> 12 === 0o16) {
      const path = Buffer.from(name, 'latin1').toString('utf8');
      if (Buffer.from(path).toString('latin1') !== name) return null;
      found.push(path);
    }
    at = version === 4 ? end + 1 : at + Math.ceil((end - at + 1) / 8) * 8;
  }
  // It can name another file that holds the rest of it
  return bytes.toString('latin1', at, at + 4) === 'link' ? null : found;
}

interface Looked { marks: string; program: string | null; inner: string[] }

/** What the settings name, and which other repositories are part of this one. */
function look({ own, root }: Place, common: string, marks: string): Looked {
  const all: string[] = [];
  for (const file of [join(common, 'config'), join(own, 'config.worktree')]) {
    if (mark(file) === '-') continue;
    const settings = settingsOf(file);
    const program = settings === null ? file : settings.find(setting => !isHarmless(setting))?.split('\n', 1)[0];
    if (program !== undefined) return { marks, program, inner: [] };
    all.push(...settings!);
  }
  const last = (key: string) => all.findLast(setting => setting.toLowerCase().startsWith(`${key}\n`))?.slice(key.length + 1);
  const inner = innerRepositories(join(own, 'index'), last('extensions.objectformat')?.toLowerCase() === 'sha256' ? 32 : 20);
  const files = resolve(own, last('core.worktree') ?? root);
  return { marks, program: inner ? null : 'submodule', inner: (inner ?? []).map(path => join(files, path)) };
}

/** Looked for every time, because a file can become a program without a new date. */
function activeHook(common: string): string | null {
  const folder = join(common, 'hooks');
  try {
    const name = readdirSync(folder).find(name => {
      if (name.endsWith('.sample')) return false;
      const entry = lstatSync(join(folder, name));
      return !entry.isDirectory() && (process.platform === 'win32' || entry.isSymbolicLink() || (entry.mode & 0o111) !== 0);
    });
    return name === undefined ? null : `hooks/${name}`;
  } catch {
    return null;
  }
}

/** A host that runs every Git in a box of its own (the cloud runner): there a folder's settings start nothing outside of it. */
let isBoxed = false;
export function setGitIsBoxed(boxed: boolean): void {
  isBoxed = boxed;
}

const known = new Map<string, Looked>();

function programIn(place: Place, seen: Set<string>): string | null {
  const { own, root } = place;
  if (seen.has(own)) return null;
  seen.add(own);
  const common = resolve(own, firstLine(join(own, 'commondir')) ?? '.');
  const marks = [root, ...[join(common, 'config'), join(own, 'config.worktree'), join(own, 'index')].map(mark)].join(' ');
  let looked = known.get(own);
  if (looked?.marks !== marks) {
    if (known.size > 200) known.clear();
    looked = look(place, common, marks);
    known.set(own, looked);
  }
  const program = looked.program ?? activeHook(common);
  if (program) return program;
  for (const folder of looked.inner) {
    // One that is not fetched yet has nothing of its own
    const inner = mark(join(folder, '.git')) === '-' ? null : placeOf(folder);
    const itsProgram = inner && programIn(inner, seen);
    if (itsProgram) return itsProgram;
  }
  return null;
}

/** Options in front of Git's command, and how many words each has. */
const BEFORE_COMMAND = new Map([['-c', 2], ['-C', 2], ['--no-pager', 1], ['--no-optional-locks', 1], ['--literal-pathspecs', 1]]);

/**
 * Questions that Git answers from its settings and the names of its branches alone. Nothing is started for them: no file is
 * read, and no content either, which a partial clone would fetch with a program.
 */
function isAnsweredByNames(args: readonly string[]): boolean {
  let at = 0;
  while (BEFORE_COMMAND.has(args[at]!)) at += BEFORE_COMMAND.get(args[at]!)!;
  const [command, ...rest] = args.slice(at);
  switch (command) {
    case 'config': case 'symbolic-ref': case 'check-ref-format': return true;
    case 'remote': return rest.length === 0 || rest[0] === '-v' || rest[0] === 'get-url';
    case 'worktree': return rest[0] === 'list';
    case 'rev-parse': return rest.every(word => word.startsWith('--') || word === 'HEAD' || /^refs\/[\w./-]+$/.test(word) || /^[^^~:]*@\{(?:push|upstream|u)\}$/.test(word));
    default: return false;
  }
}

/**
 * What Git could start in this folder that nobody trusts: the name of the setting, `hooks/<name>`, or `submodule` where the
 * repositories inside cannot be told. Null: nothing, or the folder is trusted, or it belongs to no repository, or `args`
 * (what Git is asked) is a question for which it starts nothing.
 */
export function gitProgramOf(folder: string, args?: readonly string[]): string | null {
  if (isBoxed || (args && isAnsweredByNames(args)) || isFolderTrusted(folder)) return null;
  const place = placeOf(folder);
  return place && programIn(place, new Set());
}

/** What the person reads where the app would have asked Git. */
export const gitRestsText = (program: string): string =>
  `Git is not asked in this folder until you trust it: the folder brings Git settings of its own that can start a program (${program}).`;
