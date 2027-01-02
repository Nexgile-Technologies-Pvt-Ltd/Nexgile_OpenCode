/**
 * The "always ask" class (issue #12, CW-40 and KR-131).
 *
 * Three kinds of action need an explicit "Allow" every time, in every permission
 * mode, whatever was remembered before:
 *
 * 1. Permanent deletion of files: `rm`, `rmdir`, `unlink`, `shred`, `find -delete`,
 *    `git clean`, `git rm`, `rsync --delete`, Windows `del`/`rd`/`Remove-Item`,
 *    inline interpreter code that deletes (`python -c "shutil.rmtree(...)"`, `python - <<EOF`), and
 *    MCP tools that delete files or folders (`delete_file`, `remove_directory`).
 *    The shell check sees every command in a line (chains, pipes, `$(...)`,
 *    `sh -c`, `<(...)`, a text that a shell reads), so `true && rm -rf x` asks too.
 * 2. Writes to protected paths:
 *    - any `.git` folder (`.git/**`: history, hooks, config);
 *    - agent configuration: `.nexgile/agents`, `.claude/agents`, `.claude/settings*.json`,
 *      `.mcp.json`, and the app's own config (`<config>/config.json`, `<config>/agents`,
 *      `<config>/permissions`, a workspace's or source's `permissions.json`);
 *    - hook configuration: `.nexgile/hooks`, `.claude/hooks`, `<config>/hooks`, a
 *      workspace's `automations.json`.
 * 3. `nexgile`, the program for the terminal (CLI-1), where it does more than show something: an agent that runs it
 *    could trust a folder, choose a mode for itself or start another agent that nobody watches. In a cloud workspace the same word is another program
 *    (`infra/runner/bin/nexgile`): `nexgile identity` signs the work in to the organisation's own cloud, as an administrator allowed, and asks nobody.
 *
 * Explore mode never prompts, so there these actions are blocked. Elsewhere they
 * become a permission prompt that cannot be remembered ("Always Allow" is not
 * offered, and earlier "Always Allow" answers or allow rules do not skip it).
 */

import { readdirSync, readFileSync } from '../../utils/guarded-fs.ts';
import { hostHasSandbox } from '../../sandbox/command-launcher.ts';
import { homedir } from 'node:os';
import { basename, dirname, isAbsolute, join, relative, resolve } from 'node:path';
import { resolveConfigDir } from '../../config/paths.ts';
import { openedPath, realPlace } from '../../utils/file-place.ts';
import { collectShellCommands, commandBaseName, isDeviceTarget, optionLength, plainCommand, shellPathFrom, shellPathToNative, unwrapCommand, wrapperFolders, type ShellCommand } from './shell-commands.ts';

/** `rules`: a set of rules of the chat asks (CTL-6, `rule-checks.ts`). */
export type AlwaysAskKind = 'deletion' | 'protected_path' | 'own_rights' | 'rules';

export interface AlwaysAskMatch {
  kind: AlwaysAskKind;
  /** One line for the prompt and for block messages. */
  description: string;
  /** Files or folders involved, when known. */
  targets: string[];
}

export interface AlwaysAskContext {
  /** Where relative paths resolve (the session's working directory). */
  workingDirectory?: string;
  /** The workspace folder (`<config>/workspaces/<slug>`), for its permissions.json and automations.json. */
  workspaceRootPath?: string;
}

const FILE_WRITE_TOOLS = new Set(['Write', 'Edit', 'MultiEdit', 'NotebookEdit']);

/** Commands whose job is deleting files. */
const DELETE_COMMANDS = new Set(['rm', 'rmdir', 'unlink', 'shred', 'srm', 'wipe', 'rimraf', 'del', 'erase', 'rd', 'remove-item', 'ri']);

/** Inline code (`python -c`, `node -e`, ...) that deletes files. */
const INLINE_DELETE = new RegExp([
  /\bos\.(?:remove|unlink|rmdir|removedirs)\b|\bshutil\.rmtree\b/, /\.(?:rm|unlink|rmdir)\s*\(/, /\b(?:rmSync|unlinkSync|rmdirSync|rmtree|remove_tree|unlink|rmdir)\s*\(/,
  /\b(?:File|Dir|FileUtils)\.(?:delete|unlink|rm|remove)|\bDeno\.remove/, /\bRemove-Item\b|\brimraf\b/,
  // Perl: `unlink "x"`, `unlink glob "*.o"`; then a text or a list of words that is given to a shell, and its quotes in Bun
  /\bunlink\s*(?:["'$@<]|glob\b|qw\b)/, /\b(?:system|popen|exec|execSync|execFile|execFileSync|spawn|spawnSync|Popen|run|call|check_call|check_output|getoutput|shell_exec|passthru)[\s([]*["'`](?:sudo\s+)?rm["'`\s]/, /\$`\s*rm\s/,
].map(part => part.source).join('|'));
const INTERPRETERS = new Set(['python', 'python3', 'node', 'bun', 'deno', 'ruby', 'perl', 'php', 'pwsh', 'powershell']);

/** What starts a program that its arguments name. */
const PROGRAM_RUNNERS = new Set([...INTERPRETERS, 'npx', 'bunx', 'pnpx', 'tsx']);
const PACKAGE_MANAGERS = new Set(['npm', 'pnpm', 'yarn']);

/** MCP tools that delete files or folders. */
const MCP_FILE_DELETE = /(?:^|[_.-])(?:delete|remove|rm|unlink|trash|erase|destroy)[_.-]?(?:files?|dirs?|directory|directories|folders?|paths?|items?|documents?|attachments?)(?:$|[_.-])|^(?:rm|rmdir|unlink|delete|remove)$/i;

/**
 * Read-only commands: naming a protected path is fine (`cat .git/config`, `ls .claude/agents`), and
 * folder-scope.ts counts their path arguments as reads. Only commands that never write a file their
 * arguments name: not `sort` (-o), `uniq` (its second operand), `tee`, `sed`, `awk` or `xxd`.
 * `tr ':' '\n'` and `df -h /c` asked as "Writes outside the connected folders (C:\n, C:\)" in Auto.
 */
export const READ_ONLY_COMMANDS = new Set([
  'cat', 'less', 'more', 'head', 'tail', 'ls', 'dir', 'tree', 'stat', 'file', 'wc', 'grep', 'egrep', 'fgrep', 'rg', 'ag',
  'diff', 'cmp', 'md5sum', 'sha1sum', 'sha256sum', 'shasum', 'du', 'find', 'fd', 'jq', 'yq', 'bat', 'realpath', 'readlink',
  'basename', 'dirname', 'echo', 'printf', 'test', '[', '[[', 'expr', 'get-content', 'gc', 'type', 'get-childitem', 'gci', 'code', 'open',
  // Filters that read files or stdin and print the result
  'tr', 'cut', 'nl', 'tac', 'rev', 'column', 'fold', 'paste', 'comm', 'od', 'hexdump', 'strings', 'base64',
  'sha512sum', 'b2sum', 'cksum',
  // System facts
  'df', 'uname', 'pwd', 'whoami', 'id', 'which', 'whereis', 'printenv', 'ps', 'free', 'uptime', 'nproc',
  // Windows (Git Bash runs these too): Cygwin path conversion, PATH lookup, processes, network, system
  'cygpath', 'where', 'tasklist', 'netstat', 'systeminfo', 'ipconfig',
]);

function expandHome(path: string): string {
  if (path === '~') return homedir();
  if (path.startsWith('~/') || path.startsWith('~\\')) return `${homedir()}${path.slice(1)}`;
  if (path.startsWith('$HOME/')) return `${homedir()}${path.slice(5)}`;
  return path;
}

const baseOf = (ctx: AlwaysAskContext): string => ctx.workingDirectory ?? ctx.workspaceRootPath ?? process.cwd();
const isNoPath = (word: string): boolean => !word || word.startsWith('-') || /^[a-z][a-z0-9+.-]*:\/\//i.test(word);

function toAbsolute(path: string, ctx: AlwaysAskContext): string | null {
  if (isNoPath(path)) return null;
  return resolve(baseOf(ctx), expandHome(path));
}

/** A path word of a shell command (Git Bash `/c/x` on Windows), or null for a device such as `/dev/null`. */
function shellWordToAbsolute(word: string, ctx: AlwaysAskContext): string | null {
  return isDeviceTarget(word) || isNoPath(word) ? null : shellPathFrom(baseOf(ctx), expandHome(word));
}

function isInside(base: string, target: string): boolean {
  const rel = relative(resolve(base), target);
  return rel === '' || (!rel.startsWith('..') && !isAbsolute(rel));
}

function segments(path: string): string[] {
  return path.split(/[\\/]+/).filter(Boolean);
}

/**
 * Why `absolutePath` is protected (a short label), or null. Exported for tests
 * and for the settings page that lists the protected paths.
 */
export function protectedPathReason(absolutePath: string, ctx: AlwaysAskContext = {}): string | null {
  return reasonOf(absolutePath, ctx, path => path);
}

/**
 * The same for a file that is about to be written: also of where its links lead. A repository can bring `tools`, a link to `.git/hooks`,
 * and a file that is made in there is a hook.
 */
function protectedPlaceReason(absolutePath: string, ctx: AlwaysAskContext): string | null {
  const place = realPlace(absolutePath);
  return protectedPathReason(absolutePath, ctx) ?? (place === absolutePath ? null : reasonOf(place, ctx, realPlace));
}

/** `place`: how the app's own folders are written, to compare them with the path. */
function reasonOf(absolutePath: string, ctx: AlwaysAskContext, place: (path: string) => string): string | null {
  // `.GIT/config` is the same file on most disks of Windows and macOS. Where it is another one, the question does no harm
  const parts = segments(absolutePath.toLowerCase());
  if (parts.includes('.git')) return 'git internals (.git)';

  for (let i = 0; i < parts.length - 1; i++) {
    const dir = parts[i];
    const next = parts[i + 1];
    if (dir === '.nexgile' && next === 'agents') return 'agent configuration (.nexgile/agents)';
    if (dir === '.nexgile' && next === 'hooks') return 'hook configuration (.nexgile/hooks)';
    if (dir === '.claude' && next === 'agents') return 'agent configuration (.claude/agents)';
    if (dir === '.claude' && next === 'hooks') return 'hook configuration (.claude/hooks)';
    if (dir === '.claude' && (next === 'settings.json' || next === 'settings.local.json')) return 'agent and hook settings (.claude/settings.json)';
    // Project MCP files (MCP-03): what they declare runs once approved
    if ((dir === '.nexgile' || dir === '.cursor') && next === 'mcp.json' && i === parts.length - 2) return `MCP server configuration (${dir}/mcp.json)`;
    if (dir === '.kiro' && next === 'settings' && parts[i + 2] === 'mcp.json' && i === parts.length - 3) return 'MCP server configuration (.kiro/settings/mcp.json)';
  }
  const name = basename(absolutePath).toLowerCase();
  if (name === '.mcp.json') return 'MCP server configuration (.mcp.json)';

  const configDir = place(resolve(resolveConfigDir()));
  if (isInside(configDir, absolutePath)) {
    const rel = segments(relative(configDir, absolutePath));
    // `config.json.last-saved` and the daily copies take the place of a config.json that broke
    if (rel.length === 1 && (/^config\.json(\.|$)/.test(rel[0]!) || rel[0] === 'credentials.enc' || rel[0] === 'nexgileignore')) return 'app configuration';
    if (rel.length === 1 && rel[0] === 'trusted-folders.json') return 'trusted folders (trusted-folders.json)';
    if (rel.length === 1 && rel[0] === 'mcp-project-approvals.json') return 'project MCP approvals (mcp-project-approvals.json)';
    if (rel.length === 1 && rel[0] === 'hook-approvals.json') return 'hook approvals (hook-approvals.json)';
    if (rel[0] === 'agents') return 'agent configuration';
    if (rel[0] === 'hooks') return 'hook configuration';
    if (rel[0] === 'permissions') return 'permission rules';
  }
  // A workspace's own rules and hooks (and its sources' rules)
  const workspaceRoots = [ctx.workspaceRootPath && place(resolve(ctx.workspaceRootPath)), resolve(configDir, 'workspaces')].filter((p): p is string => !!p);
  for (const root of workspaceRoots) {
    if (!isInside(root, absolutePath)) continue;
    if (name === 'permissions.json') return 'permission rules (permissions.json)';
    if (name === 'automations.json') return 'hook configuration (automations.json)';
    // What the tasks used is what their limits are held by
    if (name === 'automations-usage.json') return 'the use of the scheduled tasks (automations-usage.json)';
  }
  // A workspace's own config.json sets the default permission mode of every new chat, so an
  // agent must not change it unasked (it could raise its own future permission level).
  if (name === 'config.json' && isWorkspaceConfigFile(absolutePath, configDir, ctx, place)) return 'workspace configuration (config.json)';
  const roots = knownRoots(configDir, ctx, place);
  // A person's yes to what a page may do stands in it, and the script that it starts by itself
  if (name === 'page.json' && PAGE_FOLDERS.has(parts.at(-3) ?? '') && isWorkspaceRoot(resolve(absolutePath, '../../..'), configDir, roots)) return 'the record of a page (page.json)';
  // In a sandbox such a script may do no more than a command of the agent. On a person's own computer it may do what the person may
  if (!hostHasSandbox()) for (let folder = dirname(absolutePath); folder !== dirname(folder); folder = dirname(folder)) {
    if (isWorkspaceRoot(folder, configDir, roots) && startsByItself(absolutePath, folder)) return 'a script that the app starts by itself';
  }
  return null;
}

/** Root folders of the workspaces the app knows (config.json `workspaces[].rootPath`), read on each call. */
function registeredWorkspaceRoots(configDir: string): string[] {
  try {
    const raw = JSON.parse(readFileSync(join(configDir, 'config.json'), 'utf8')) as { workspaces?: Array<{ rootPath?: unknown }> };
    return (raw.workspaces ?? [])
      .map(w => w?.rootPath)
      .filter((p): p is string => typeof p === 'string' && p.length > 0)
      .map(p => resolve(expandHome(p)));
  } catch {
    return [];
  }
}

/** Whether `absolutePath` is the config.json at the root of a workspace (this session's, a registered one, or one under `<config>/workspaces`). */
function isWorkspaceConfigFile(absolutePath: string, configDir: string, ctx: AlwaysAskContext, place: (path: string) => string): boolean {
  return isWorkspaceRoot(resolve(dirname(absolutePath)), configDir, knownRoots(configDir, ctx, place));
}

const knownRoots = (configDir: string, ctx: AlwaysAskContext, place: (path: string) => string): string[] =>
  [ctx.workspaceRootPath, ...registeredWorkspaceRoots(configDir)].filter((p): p is string => !!p).map(p => place(resolve(p)));

function isWorkspaceRoot(dir: string, configDir: string, roots: readonly string[]): boolean {
  if (roots.includes(dir)) return true;
  // <config>/workspaces/<id> or <config>/workspaces/<id>/.nexgile
  const workspacesDir = resolve(configDir, 'workspaces');
  if (!isInside(workspacesDir, dir)) return false;
  const rel = segments(relative(workspacesDir, dir));
  return rel.length === 1 || (rel.length === 2 && rel[1] === '.nexgile');
}

/** Where a workspace keeps its pages, and where it kept them before. */
const PAGE_FOLDERS: ReadonlySet<string> = new Set(['artifacts', 'pages']);

const CODE = /\.(?:[cm]?[jt]sx?|py|sh)$/;
/** What Bun, Node.js and uv read before the script, from its folder and from each one above it. */
const READ_FIRST = /^(?:bunfig\.toml|package\.json|[tj]sconfig\.json|pyproject\.toml|uv\.toml|\.python-version|\.env(?:\..+)?|node_modules|\.venv)$/;

/**
 * Whether the app runs this file of a workspace without anybody: the script of a scheduled task, of a page that renews its data, or of a button that a person
 * allowed a page. They said yes to what it did then. What it can take in from beside it counts too, and what its program reads first.
 */
function startsByItself(path: string, root: string): boolean {
  // The same file on most disks of Windows and macOS, as above
  const [file, top] = [path.toLowerCase(), resolve(root).toLowerCase()];
  return scriptsOf(root).some(script => {
    const started = resolve(top, script.toLowerCase());
    if (!isInside(top, started)) return false;
    if (file === started) return true;
    const folder = dirname(started);
    if (CODE.test(file) && (folder === top ? dirname(file) === top : isInside(folder, file))) return true;
    for (let above = folder; isInside(top, above); above = dirname(above)) {
      if (isInside(above, file) && READ_FIRST.test(segments(relative(above, file))[0] ?? '')) return true;
    }
    return false;
  });
}

function scriptsOf(root: string): string[] {
  const records = [join(root, 'automations.json')];
  for (const folder of PAGE_FOLDERS) {
    try {
      for (const page of readdirSync(join(root, folder))) records.push(join(root, folder, page, 'page.json'));
    } catch { /* no pages */ }
  }
  const found: string[] = [];
  const look = (value: unknown): void => {
    if (Array.isArray(value)) value.forEach(look);
    else if (value && typeof value === 'object') for (const [key, inner] of Object.entries(value)) {
      if (key === 'script' && typeof inner === 'string' && inner.trim()) found.push(inner);
      else look(inner);
    }
  };
  for (const record of records) {
    try {
      look(JSON.parse(readFileSync(record, 'utf8')));
    } catch { /* not there, or not to be read: the app starts nothing of it either */ }
  }
  return found;
}

/** Options after which `find` deletes more than the folders that the line names: what a link leads to, and folders out of a file. */
const FIND_GOES_ELSEWHERE = /^-(?:[HP]*L[HLP]*|follow|files0-from|f)$/;

/** The folders that `find` starts from: the words before its first test. */
function foldersOfFind(args: readonly string[]): string[] {
  let at = 0;
  while (/^-(?:[HLPEXdsx]+|O\d?|D|-)$/.test(args[at] ?? '')) at += args[at] === '-D' ? 2 : 1;
  const end = args.findIndex((arg, i) => i >= at && /^[-(!]/.test(arg));
  const folders = args.slice(at, end < 0 ? undefined : end);
  return folders.length > 0 ? folders : ['.'];
}

/** Whether words start the command that deletes, also behind a wrapper (`-exec nice rm {} \;`). */
const startsDeletion = (words: readonly string[]): boolean => DELETE_COMMANDS.has(commandBaseName(unwrapCommand(words).argv[0] ?? ''));

/**
 * Whether a command deletes files: `named` when `targets` then has all that it deletes, `unnamed` when it deletes what the
 * line does not name, or more than it names.
 */
function deletionInCommand(cmd: ShellCommand, targets: string[]): 'named' | 'unnamed' | false {
  const { argv } = unwrapCommand(cmd.argv);
  if (argv.length === 0) return false;
  const name = commandBaseName(argv[0]!);
  const args = argv.slice(1);

  if (DELETE_COMMANDS.has(name)) {
    const end = args.indexOf('--');
    const words = args.flatMap((arg, i) => {
      if (end >= 0 && i >= end) return i > end ? [arg.replace(/^-/, './-')] : [];
      if (/^(?:del|erase|rd|rmdir)$/.test(name) && /^(?:\/[a-z](?::[a-z-]+)?)+$/i.test(arg)) return [];
      // `Remove-Item -Path:x`
      return arg.startsWith('-') ? /^-(?:Literal)?Path:(.+)$/i.exec(arg)?.[1] ?? [] : [arg];
    });
    // `find x -exec rm {} +`: these are the files below the folders that `find` names
    const more = cmd.startedByFind ? words.filter(word => word !== '{}') : words;
    targets.push(...more);
    return cmd.startedByFind ? (more.every(word => isAbsolute(word)) ? 'named' : 'unnamed') : more.length > 0 ? 'named' : 'unnamed';
  }
  if (name === 'find' && (args.includes('-delete') || args.some((arg, i) => /^-(?:exec|ok)(?:dir)?$/.test(arg) && startsDeletion(args.slice(i + 1, i + 20))))) {
    targets.push(...foldersOfFind(args));
    return args.some(arg => FIND_GOES_ELSEWHERE.test(arg)) ? 'unnamed' : 'named';
  }
  if (name === 'git') {
    let at = 1;
    const folders: string[] = [];
    for (let length = optionLength(argv, at); length > 0; length = optionLength(argv, at)) {
      if (argv[at] === '-C') folders.push(argv[at + 1] ?? '');
      at += length;
    }
    const isElsewhere = argv.slice(1, at).some(arg => /^--(?:git-dir|work-tree)/.test(arg));
    const rest = argv.slice(at + 1);
    if (argv[at] === 'rm' && !rest.includes('--cached')) {
      const end = rest.indexOf('--');
      const words = rest.filter((arg, i) => !arg.startsWith('-') || (end >= 0 && i > end)).map(arg => arg.replace(/^-/, './-'));
      targets.push(...words.map(word => inFolders(folders, word)));
      // `:/src` and `:!bin` say with a rule what goes
      return words.length === 0 || isElsewhere || words.some(word => word.startsWith(':')) ? 'unnamed' : 'named';
    }
    if (argv[at] === 'clean' && !rest.some(arg => arg === '--dry-run' || /^-[a-zA-Z]*n/.test(arg))) return 'unnamed';
  }
  if (name === 'rsync' && args.some(arg => arg === '--del' || arg === '--delete' || arg.startsWith('--delete-') || arg === '--remove-source-files')) return 'unnamed';
  if (name === 'mv' && args.includes('/dev/null')) return 'unnamed';
  // Programs that pack files and then delete them
  if ((/^(?:g|bsd)?tar$/.test(name) && args.includes('--remove-files')) || (name === 'zip' && args.some(arg => arg === '--move' || /^-[a-zA-Z]*m/.test(arg))) || (/^7z[arz]?$/.test(name) && args.includes('-sdel'))) return 'unnamed';
  if (INTERPRETERS.has(name.replace(/[\d.]+$/, ''))) {
    const deletes = (code: string): boolean => INLINE_DELETE.test(code) || (/^(?:perl|ruby|php)/.test(name) && /`\s*rm\s/.test(code));
    if (args.some(deletes) || (deletes(cmd.input ?? '') && readsItsProgram(args))) return 'unnamed';
  }
  const program = RUNS_A_PACKAGE.exec(plainCommand(argv).filter(arg => !arg.startsWith('-')).map(commandBaseName).join(' '))?.[1];
  if (program === 'rimraf') return 'unnamed';
  return false;
}

/** The program of a package that a line starts: `npx x`, `pnpm dlx x`, `npm exec x`, `yarn x`. */
const RUNS_A_PACKAGE = /^(?:npx|bunx|pnpx|bun x|(?:npm|pnpm|yarn) (?:exec |x |dlx |run )?)\s*([^\s@]+)/;

/** A word as it reads from the folder where the line stands, when the command first goes through `folders`. */
const inFolders = (folders: readonly string[], word: string): string => [...folders, word].reduce((path, next) => (!path || isAbsolute(shellPathToNative(next)) || next.startsWith('~') ? next : `${path.replace(/\/+$/, '')}/${next}`), '');

/** Whether an interpreter with these arguments reads its program (`python3 - <<EOF`), not what a program works on. */
function readsItsProgram(args: readonly string[]): boolean {
  const word = args.find(arg => arg === '-' || !arg.startsWith('-') || /^(?:-[a-z]*[cemp]|--(?:eval|print))$/i.test(arg));
  return word === undefined || word === '-';
}

/**
 * The protected paths a command writes. `folders` are the ones a relative path may start from: where the line runs, and
 * each folder it changed to before this command. A `cd` may run inside a subshell, so every reading counts.
 */
function protectedWriteInCommand(cmd: ShellCommand, ctx: AlwaysAskContext, folders: readonly string[], found: Array<{ path: string; reason: string }>): void {
  const check = (word: string, folder: string) => {
    const abs = shellWordToAbsolute(word, { ...ctx, workingDirectory: folder });
    const reason = abs ? protectedPlaceReason(abs, ctx) : null;
    if (abs && reason) found.push({ path: abs, reason });
  };
  for (const redirect of cmd.redirects) {
    if (!redirect.op.includes('>') || /^\d+$/.test(redirect.target)) continue;
    for (const folder of folders) check(redirect.target, folder);
  }
  const { argv } = unwrapCommand(cmd.argv);
  if (argv.length === 0) return;
  // `env -C .git/hooks cp x pre-commit`: the command alone goes there
  const inside = wrapperFolders(cmd.argv);
  if (inside.length > 0) folders = [...folders, ...folders.flatMap(folder => shellWordToAbsolute(inFolders(inside, '.'), { ...ctx, workingDirectory: folder }) ?? [])];
  const name = commandBaseName(argv[0]!);
  if (READ_ONLY_COMMANDS.has(name) && !(name === 'find' && argv.some(a => a === '-delete' || a === '-exec'))) return;
  if (FOLDER_CHANGES.has(name)) return;
  // `git` writes .git itself as part of normal work; only an explicit .git path argument counts.
  for (const word of argv.slice(1)) {
    for (const [index, folder] of folders.entries()) {
      // A bare word (`cp hook pre-commit`) is a file name only where the line went into a folder for it
      if (/[\\/.]/.test(word) || (index > 0 && name !== 'git')) check(word.startsWith('of=') ? word.slice(3) : word, folder);
    }
  }
}

/** Shell builtins that change the folder the rest of a line runs in. */
const FOLDER_CHANGES = new Set(['cd', 'pushd', 'popd', 'chdir', 'set-location', 'sl']);

/** The folder a `cd`-like command moves to from `folder`; null for any other command and for one that cannot be followed (`cd $X`, `cd -`, `popd`). */
function changedFolder(cmd: ShellCommand, folder: string): string | null {
  const { argv } = unwrapCommand(cmd.argv);
  const name = argv.length ? commandBaseName(argv[0]!) : '';
  if (!FOLDER_CHANGES.has(name) || name === 'popd') return null;
  const to = argv.slice(1).find(a => !a.startsWith('-'));
  if (!to) return argv.includes('-') || name === 'pushd' ? null : homedir();
  return /[$`]/.test(to.replace(/^\$HOME(?=\/|$)/, '')) ? null : shellWordToAbsolute(to, { workingDirectory: folder });
}

/** `/tmp/build-*`: a path whose last part alone has a `*` or `?`, and which holds no variable, braces or brackets. */
const GLOB_IN_LAST_PART = /^[^*?[\]{}$`]*\/[^/[\]{}$`]*[*?][^/[\]{}$`]*$/;

/** `T` for the word `$T` or `${T}`; null for any other. */
export function variableName(word: string): string | null {
  const found = /^\$(?:([A-Za-z_]\w*)|\{([A-Za-z_]\w*)\})$/.exec(word);
  return found?.[1] ?? found?.[2] ?? null;
}

/**
 * The files a shell line deletes, as written (#347), for a caller that decides some deletions
 * need no ask: `words` are the path words of the line's deleting commands, `globs` those with a
 * `*` or `?` in their last part alone (`/tmp/build-*`), `variables` the names of those that are a
 * variable and nothing else (`"$T"`), `opaque` says a deleting command names no path the line
 * shows (`git clean`, `xargs rm`, inline code, a word with a variable in it or any other glob), or more than it shows, and
 * `folderChanges` holds the argument words of each `cd`-like command of the line (an empty list for one without an
 * argument). `arrivals` are the places that the line moves files to or makes links at, before it deletes. Null when the
 * line deletes nothing. Never throws.
 */
export function shellDeletionTargets(command: string): { words: string[]; globs: string[]; variables: string[]; opaque: boolean; folderChanges: string[][]; arrivals: string[] } | null {
  try {
    const commands = collectShellCommands(command);
    const words: string[] = [];
    const folderChanges: string[][] = [];
    const arrivals: string[] = [];
    let deletes = false;
    let opaque = false;
    for (const cmd of commands) {
      const { wrappers, argv } = unwrapCommand(cmd.argv);
      const name = argv.length ? commandBaseName(argv[0]!) : '';
      if (FOLDER_CHANGES.has(name)) folderChanges.push(argv.slice(1).filter(a => !a.startsWith('-') || a === '-'));
      arrivals.push(...arrivesAt(name, argv.slice(1)));
      const does = deletionInCommand(cmd, words);
      if (!does) continue;
      deletes = true;
      // A deletion as another user, in another folder or through xargs is none that the line shows
      if (does === 'unnamed' || !wrappers.every(wrapper => RUNS_IT_AS_IT_IS.has(wrapper))) opaque = true;
    }
    if (!deletes) return null;
    const globs = words.filter(word => GLOB_IN_LAST_PART.test(word));
    const variables = words.flatMap(word => variableName(word) ?? []);
    const plain = words.filter(word => !GLOB_IN_LAST_PART.test(word) && variableName(word) === null);
    // Also what PowerShell (`a,b`, `@list`) and the Command Prompt (`%HOME%`, `a,b`) make of a word, and `~name`
    if (plain.some(word => /[*?[\]{}$`,%!^]|^@|^~(?![\\/]|$)/.test(word) || !word.trim()) || globs.some(word => /[,%!^]/.test(word))) opaque = true;
    return { words: plain, globs, variables, opaque, folderChanges, arrivals };
  } catch {
    return { words: [], globs: [], variables: [], opaque: true, folderChanges: [], arrivals: [] };
  }
}

/** Wrappers that start a command where the line stands, as the person who runs it. */
const RUNS_IT_AS_IT_IS = new Set(['command', 'builtin', 'exec', 'nohup', 'time', 'timeout', 'nice', 'ionice', 'stdbuf', 'setsid', 'coproc', 'caffeinate', 'unbuffer', 'busybox', 'toybox']);

/** The places where a command puts files that it takes away elsewhere, or links. */
function arrivesAt(name: string, args: readonly string[]): string[] {
  const words = args.filter(arg => !arg.startsWith('-'));
  if (name !== 'mv' && name !== 'ln') return /^(?:move|move-item|mi|ren|rename-item|mklink|new-item|ni|rename|mount|link)$/.test(name) ? words : [];
  const option = args.findIndex(arg => /^(?:-[a-zA-Z]*t|--target-directory)$/.test(arg));
  const glued = args.flatMap(arg => /^--target-directory=(.+)$/.exec(arg)?.[1] ?? []);
  if (option >= 0 || glued.length > 0) return [...glued, ...(option >= 0 ? [args[option + 1] ?? ''] : [])];
  return name === 'ln' && words.length === 1 ? [commandBaseName(words[0]!)] : words.slice(-1);
}

/** What `nexgile` only shows. Everything else of it decides what an agent may do, holds a key, or starts another agent. */
const NEXGILE_SHOWS: Readonly<Record<string, (rest: string[]) => boolean>> = {
  sessions: () => true,
  doctor: () => true,
  config: (rest) => rest.length < 2,
  mcp: (rest) => rest[0] === 'list',
  help: () => true,
};
/** `nexgile identity` of a cloud workspace (MCH-13), in its own words only. Work that nobody watches needs it, and its note tells the agent to use it. */
const NEXGILE_IDENTITY = /^identity (?:list|token|env)(?: (?:--json|--(?:audience|name)(?:=| )[^ ]+|[^- ][^ ]*))*$/;
/** The program in a package manager's words (`npx @nexgile/terminal`), and in a checkout of this repository. */
const NEXGILE_ELSEWHERE = /^@nexgile\/terminal(?:@.*)?$|(?:^|[\\/])apps[\\/]terminal[\\/]src[\\/]main\.ts$/;

function nexgileInCommand(cmd: ShellCommand): string | null {
  const { argv } = unwrapCommand(cmd.argv);
  const at = argv.length && commandBaseName(argv[0]!) === 'nexgile' ? 0 : argv.findIndex(word => NEXGILE_ELSEWHERE.test(word));
  if (at < 0) return null;
  // Not the package's name in `npm view`, and not the file in `cat`
  const starter = commandBaseName(argv[0]!);
  if (at > 0 && !PROGRAM_RUNNERS.has(starter) && !(PACKAGE_MANAGERS.has(starter) && /^(?:exec|x|dlx)$/.test(argv[1]!))) return null;
  const args = argv.slice(at + 1);
  if (args.some(arg => arg === '-h' || arg === '--help' || arg === '--version' || arg === '-V')) return null;
  const words = args.filter(arg => !arg.startsWith('-'));
  if (at === 0 && NEXGILE_IDENTITY.test(args.join(' '))) return null;
  const isShown = !args.includes('--trust') && !args.includes('-p') && !args.includes('--print') && NEXGILE_SHOWS[words[0] ?? '']?.(words.slice(1));
  return isShown ? null : ['nexgile', ...args].join(' ');
}

/** A path that begins with a variable or a command's output (`$tmp`, `${DIR}/x`, `$(mktemp)`), but not `$HOME/…`. */
const STARTS_WITH_A_VALUE = /^(?!\$HOME\/)[$`]/;

function describeTargets(targets: string[]): string {
  const shown = targets.slice(0, 3).join(', ');
  return targets.length > 3 ? `${shown} and ${targets.length - 3} more` : shown;
}

/**
 * Whether this call is in the always-ask class, and why. Never throws.
 */
export function getAlwaysAskMatch(toolName: string, input: Record<string, unknown>, ctx: AlwaysAskContext): AlwaysAskMatch | null {
  try {
    if (FILE_WRITE_TOOLS.has(toolName)) {
      const raw = typeof input.file_path === 'string' ? input.file_path : typeof input.notebook_path === 'string' ? input.notebook_path : '';
      const abs = raw.trim() ? openedPath(raw, ctx.workingDirectory ?? ctx.workspaceRootPath ?? process.cwd()) : null;
      const reason = abs ? protectedPlaceReason(abs, ctx) : null;
      if (abs && reason) {
        return { kind: 'protected_path', description: `Writes to a protected path, ${reason}: ${abs}`, targets: [abs] };
      }
      return null;
    }

    if (toolName === 'Bash' || (toolName === 'Monitor' && typeof input.command === 'string')) {
      const command = typeof input.command === 'string' ? input.command : '';
      if (!command.trim()) return null;
      const commands = collectShellCommands(command);
      // Where the line runs, then each folder it changes to: `cd /tmp && rm -rf old` deletes /tmp/old, not the
      // project's `old`, and `cd .git/hooks && cp x pre-commit` writes a hook
      const start = ctx.workingDirectory ?? ctx.workspaceRootPath ?? process.cwd();
      const named = new Set<string>();
      let deletes = false;
      let folder = start;
      for (const cmd of commands) {
        const words: string[] = [];
        if (deletionInCommand(cmd, words)) deletes = true;
        const inside = wrapperFolders(cmd.argv);
        // `rm "$tmp"`: only the shell knows where that is, so the word stays as written instead of naming a file of the folder
        for (const word of words) named.add((STARTS_WITH_A_VALUE.test(word) ? null : shellWordToAbsolute(inFolders(inside, word), { ...ctx, workingDirectory: folder })) ?? word);
        folder = changedFolder(cmd, folder) ?? folder;
      }
      if (deletes) {
        // A line that deletes the same file before and after its work names it once
        const targets = [...named];
        return {
          kind: 'deletion',
          description: targets.length > 0 ? `Permanently deletes ${describeTargets(targets)}` : 'Permanently deletes files',
          targets,
        };
      }
      for (const cmd of commands) {
        const run = nexgileInCommand(cmd);
        if (run) return { kind: 'own_rights', description: `Runs nexgile, which can change what an agent may do: ${run.length > 200 ? `${run.slice(0, 200)}…` : run}`, targets: [] };
      }
      const writes: Array<{ path: string; reason: string }> = [];
      const folders = [start];
      for (const cmd of commands) {
        protectedWriteInCommand(cmd, ctx, folders, writes);
        const next = changedFolder(cmd, folders[folders.length - 1]!);
        if (next && !folders.includes(next)) folders.push(next);
      }
      if (writes.length > 0) {
        return {
          kind: 'protected_path',
          description: `Writes to a protected path, ${writes[0]!.reason}: ${describeTargets([...new Set(writes.map(w => w.path))])}`,
          targets: writes.map(w => w.path),
        };
      }
      return null;
    }

    if (toolName.startsWith('mcp__')) {
      const [, server, ...rest] = toolName.split('__');
      if (server === 'session') return null;
      const tool = rest.join('__');
      if (MCP_FILE_DELETE.test(tool)) {
        const target = ['path', 'file_path', 'filePath', 'file', 'directory', 'dir', 'folder', 'target']
          .map(key => input[key]).find((v): v is string => typeof v === 'string');
        return {
          kind: 'deletion',
          description: target ? `Permanently deletes ${target} (${server} · ${tool})` : `Permanently deletes files (${server} · ${tool})`,
          targets: target ? [target] : [],
        };
      }
    }
  } catch {
    // A check that cannot run must not break the tool path; the other checks still apply.
  }
  return null;
}

/** Prompt/block wording shared by both agents. */
export function alwaysAskPromptDescription(match: AlwaysAskMatch): string {
  const what = match.kind === 'deletion' ? 'permanent deletion' : match.kind === 'own_rights' ? 'rights of an agent' : 'protected path';
  return `Always asks (${what}) · ${match.description}`;
}

export function alwaysAskBlockReason(match: AlwaysAskMatch, modeName: string): string {
  const what = match.kind === 'deletion' ? 'Permanent deletion' : match.kind === 'own_rights' ? 'Running nexgile' : 'Writing to a protected path';
  return `${what} is not allowed here (${match.description}): it needs an explicit "Allow", and nobody is watching this ${modeName}-mode session to give it. Run it from a chat someone is watching.`;
}
