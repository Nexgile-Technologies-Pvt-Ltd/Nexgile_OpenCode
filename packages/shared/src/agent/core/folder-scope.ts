/**
 * Folder confinement (issue #15, CW-41): the agent works in the folders the user
 * connected, in every permission mode, including Execute.
 *
 * Connected folders for a session:
 * - its working directory (the folder the user picked for it) and the extra folders the user
 *   added to it (multi-root, E2-10),
 * - the trusted folders (Settings → Permissions → Trusted folders),
 * - the app's own folders: the workspace (session files, plans, data) and the
 *   config folder, plus the system temp folder (on Windows in its short and long names,
 *   and the user's temp folder `%LOCALAPPDATA%\Temp`), and for reads ~/.agents/skills,
 *   the app docs (~/.nexgile-opencode/docs), the skills the app ships and the files it ships
 *   for its modes (the Mermaid runtime, the spec audit script).
 *
 * Outside them:
 * - a write (file tools, shell redirects and path arguments of commands that are
 *   not read-only) asks first;
 * - a read (Read / Glob / Grep, or a path argument of a read-only command) asks
 *   when the path is in the user's home folder. System folders (/usr, /etc, …)
 *   stay readable. A read of a folder above the home folder asks when it goes down
 *   into it (`grep -r x /`, `find /home`), and not when it stops before (`ls /`).
 * Plan (Explore) asks too, and blocks only in a session nobody is watching.
 *
 * A host whose home folder is nobody's own (the cloud runner) names it with `setHostHomeFolders`: reads
 * there do not ask, nor do writes to the folders its commands may write.
 *
 * The user widens the scope by trusting the folder, by `allowedWritePaths`
 * (writes), by an allow permission rule, or by "Always Allow" on the prompt,
 * which covers that folder for the rest of the session.
 */

import { realpathSync, statSync } from 'node:fs';
import { homedir, tmpdir, userInfo } from 'node:os';
import { dirname, isAbsolute, posix, resolve, win32 } from 'node:path';
import { DEFAULT_CONFIG_DIR_NAME, resolveConfigDir } from '../../config/paths.ts';
import { isPathInside, listTrustedFolders, normalizeFolderPath } from '../../config/trusted-folders.ts';
import { isNetworkPath, openedPath } from '../../utils/file-place.ts';
import { matchesAllowedWritePath } from '../mode-manager.ts';
import { shippedModeFiles } from '../../modes/prompt-placeholders.ts';
import { builtinSkillsDir } from '../../skills/builtin-skills.ts';
import { READ_ONLY_COMMANDS } from './always-ask.ts';
import { getDangerousSedReason, onlyReadsByItsArguments, sedScriptArguments } from '../bash-validator.ts';
import { READ_ONLY_ARGUMENT_INSPECTORS } from '../read-only-arguments.ts';
import { containerLine } from './container-commands.ts';
import { collectShellCommands, commandBaseName, isDeviceTarget, shellPathToNative, unwrapCommand, wrapperFolders } from './shell-commands.ts';
import { foldersReadBelow, literalVariables, searchPatternIndex, withVariables } from './shell-reach.ts';

export type ScopeAccess = 'read' | 'write';

export interface FolderScopeContext {
  workingDirectory?: string;
  /** Multi-root (E2-10): the session's extra folders */
  additionalDirectories?: string[];
  workspaceRootPath: string;
  plansFolderPath?: string;
  dataFolderPath?: string;
  /** `allowedWritePaths` from permissions.json (globs): writes there are in scope. */
  allowedWritePaths?: string[];
  /** Folders the person allowed this session to read (a thread's **Allow reading**): reads there are in scope. */
  readableFolders?: readonly string[];
}

export interface FolderScopeViolation {
  access: ScopeAccess;
  /** Absolute paths outside the connected folders (at most a few). */
  paths: string[];
  /** The folder "Always Allow" covers: the first path's folder (or the path, for a folder). */
  folder: string;
}

const FILE_WRITE_TOOLS = new Set(['Write', 'Edit', 'MultiEdit', 'NotebookEdit']);
/** File tools that read, and the input field holding their path. */
const FILE_READ_TOOLS: Record<string, { field: string; isFolder: boolean; goesBelow?: boolean }> = {
  Read: { field: 'file_path', isFolder: false },
  NotebookRead: { field: 'notebook_path', isFolder: false },
  Glob: { field: 'path', isFolder: true },
  Grep: { field: 'path', isFolder: true, goesBelow: true },
  LS: { field: 'path', isFolder: true },
  // Pi's names
  Ls: { field: 'path', isFolder: true },
  Find: { field: 'path', isFolder: true, goesBelow: true },
};

/** Device files and the like that commands write to as a matter of course. */
const HARMLESS_TARGETS = new Set(['/dev/null', '/dev/stdout', '/dev/stderr', '/dev/tty', 'nul', 'NUL']);

/** The ways to write the home folder: `~`, `~anna`, `$HOME`, `${HOME}`, and Windows' `$USERPROFILE`; alone or before a path. */
const HOME_WORD = /^(?:~([^\s\\/]*)|\$(?:HOME|USERPROFILE)|\$\{(?:HOME|USERPROFILE)\})(?:[\\/]+(.*))?$/s;

function ownUserName(): string | undefined {
  try {
    return userInfo().username;
  } catch {
    return undefined;
  }
}

function expandHome(path: string, resolvePath: (...parts: string[]) => string = resolve): string {
  const home = HOME_WORD.exec(path);
  if (!home || (home[1] && home[1] !== ownUserName())) return path;
  return home[2] ? resolvePath(homedir(), home[2]) : homedir();
}

/** A name of a path as a shell's or a glob's pattern reads it: `*`, `?`, `[ab]`, `{a,b}`. */
const WILDCARD = /[*?[{]/;

function mayName(pattern: string, name: string): boolean {
  if (!WILDCARD.test(pattern)) return pattern === name;
  const source = pattern.replace(/\[[^\]]*\]|[.*+?^${}()|[\]\\,]/g, sign =>
    sign === '*' ? '.*' : sign === '?' || sign.length > 1 ? '.' : sign === '{' ? '(?:' : sign === '}' ? ')' : sign === ',' ? '|' : `\\${sign}`);
  try {
    return new RegExp(`^${source}$`, 's').test(name);
  } catch {
    return true;
  }
}

/**
 * How many folders `path` lies above the user's home folder: 0 for the home folder and what is in it, null when the
 * path leads elsewhere. A wildcard counts as every name it can stand for: `/home/*` and `/**` reach the home folder.
 */
function foldersAboveHome(path: string, home: string): number | null {
  const names = (value: string) => (process.platform === 'linux' ? value : value.toLowerCase()).split(/[\\/]+/).filter(Boolean);
  const at = names(path);
  const to = names(home);
  for (let i = 0; i < Math.min(at.length, to.length); i++) {
    if (at[i] === '**') return 0;
    if (!mayName(at[i]!, to[i]!)) return null;
  }
  return at.includes('**') ? 0 : Math.max(0, to.length - at.length);
}

/** The path of a file tool: no shell reads it, so `$(x)`, `-x` and `a://b` are names of files there, which `..` can leave as every other. */
const toAbsolute = (path: string, base: string): string | null => (path.trim() ? openedPath(path, base) : null);

/**
 * A word of a shell command as an absolute path, or null when it is no path or a
 * device (`/dev/null`, `nul`). On Windows, Git Bash paths (`/c/x`, `/tmp`) are
 * converted first: `2>/dev/null` used to be read as a write to `C:\dev\null` and
 * `cd /c/x` as `C:\c\x` (Windows QA run, items 4 and 5). `platform` is for tests.
 */
export function shellWordToPath(word: string, base: string, platform: NodeJS.Platform = process.platform): string | null {
  if (!word || isDeviceTarget(word)) return null;
  if (word.startsWith('-') || /^[a-z][a-z0-9+.-]*:\/\//i.test(word) || word.includes('$(') || word.includes('`')) return null;
  const pathApi = platform === 'win32' ? win32 : posix;
  const expanded = expandHome(shellPathToNative(word, platform), pathApi.resolve);
  return pathApi.isAbsolute(expanded) ? pathApi.resolve(expanded) : pathApi.resolve(base, expanded);
}

function longPathName(path: string): string {
  try {
    return realpathSync.native(path);
  } catch {
    return path;
  }
}

/**
 * The system temp folder, in each form a path to it takes on Windows. TEMP often holds the 8.3
 * short name (`C:\Users\ADMINI~1\AppData\Local\Temp\2`) where a path the agent writes has the long
 * one (`C:\Users\Administrator\…`), and a Remote Desktop session's temp is a numbered folder in
 * the user's temp folder (`%LOCALAPPDATA%\Temp`), which the agent may pick itself: API Tester's
 * disposable data file there asked "Writes outside the connected folders" in Execute. The parent
 * counts only when it is a temp folder, so TEMP=D:\2 does not bring in D:\. Off Windows, the temp
 * folder and `/tmp`. Exported for tests.
 */
export function tempFolders(
  platform: NodeJS.Platform = process.platform,
  env: NodeJS.ProcessEnv = process.env,
  temp: string = tmpdir(),
  longName: (path: string) => string = longPathName,
): string[] {
  // `/tmp` is a temp folder off Windows too, which commands name by itself: on macOS TMPDIR is a
  // folder of /var/folders, so a script's `/tmp/…` asked "Writes outside the connected folders" in
  // Execute there and not on Linux (DSK-12; thread-own-cleanup.ts counts it the same way)
  if (platform !== 'win32') return [...new Set([temp, '/tmp'])];
  const folders = [temp];
  const parent = win32.dirname(temp);
  if (/^\d+$/.test(win32.basename(temp)) && /^te?mp$/i.test(win32.basename(parent))) folders.push(parent);
  if (env.LOCALAPPDATA) folders.push(win32.join(env.LOCALAPPDATA, 'Temp'));
  return [...folders, ...folders.map(longName)];
}

export interface HostHomeFolders {
  /** The home folder: reads there ask nothing. */
  home: string;
  /** The folders of it that commands may write: package caches and the tools somebody installed. */
  writable: readonly string[];
}

let hostHome: HostHomeFolders | null = null;

/**
 * The cloud runner's home folder. It holds no person's files, only what builds and tools keep there, so the reason to
 * confine reads to the connected folders is missing: `cat ~/.gradle/gradle.properties` or looking for a JDK in
 * `~/.cache` asked in every mode, and a build nobody was watching stopped there. What the runner keeps in it for itself
 * stays refused by the cloud's own list (cloud-path-guard.ts) and hidden from commands (the sandbox).
 */
export function setHostHomeFolders(folders: HostHomeFolders | null): void {
  hostHome = folders && { home: normalizeFolderPath(folders.home), writable: folders.writable.map(normalizeFolderPath) };
}

/** The connected folders of a session, normalized. */
export function connectedFolders(ctx: FolderScopeContext): string[] {
  const folders = [
    ctx.workingDirectory,
    ...(ctx.additionalDirectories ?? []),
    ctx.workspaceRootPath,
    ctx.plansFolderPath,
    ctx.dataFolderPath,
    resolveConfigDir(),
    ...tempFolders(),
    ...listTrustedFolders().map(f => f.path),
  ].filter((p): p is string => !!p);
  return [...new Set(folders.map(normalizeFolderPath))];
}

/**
 * Whether `absPath` is within the session's scope for this kind of access. `below` says how many folders below it a
 * read goes: 0 for one file or one listing, Infinity for `grep -r` and the like.
 */
export function isInFolderScope(absPath: string, access: ScopeAccess, ctx: FolderScopeContext, folders = connectedFolders(ctx), below = 0): boolean {
  if (HARMLESS_TARGETS.has(absPath)) return true;
  // Another computer: who only looks there has signed in at it, so the folders are compared as they are written
  if (isNetworkPath(absPath) && !folders.some(folder => isPathInside(folder, absPath))) {
    return access === 'write'
      ? !!ctx.allowedWritePaths?.length && matchesAllowedWritePath(absPath, ctx.allowedWritePaths)
      : !!ctx.readableFolders?.some(folder => isPathInside(folder, absPath));
  }
  const target = normalizeFolderPath(absPath);
  if (folders.some(folder => isPathInside(folder, target))) return true;
  if (hostHome && (access === 'read' ? [hostHome.home] : hostHome.writable).some(folder => isPathInside(folder, target))) return true;
  if (access === 'write') {
    return !!ctx.allowedWritePaths?.length && matchesAllowedWritePath(absPath, ctx.allowedWritePaths);
  }
  // Reads: only the user's own files are confined; system folders stay readable.
  const home = normalizeFolderPath(homedir());
  if (hostHome && isPathInside(hostHome.home, home)) return true;
  // `grep -rl "class X" /` read the whole home folder in Plan without a question: only a path in the
  // home folder counted, not a folder above it that the command goes down from (#1806)
  const above = foldersAboveHome(target, home);
  if (above === null || (above > 0 && below <= above)) return true;
  // Shared skills, the app docs the system prompt points to (~/.nexgile-opencode/docs) and the
  // skills the app ships: in a dev or per-user install they lie in the home folder, and Plan
  // refused wcag-audit's SKILL.md, so the agent worked without the skill (found in the app)
  const builtinSkills = builtinSkillsDir();
  const readable = [
    ...(ctx.readableFolders ?? []),
    resolve(homedir(), '.agents', 'skills'),
    resolve(homedir(), DEFAULT_CONFIG_DIR_NAME, 'docs'),
    ...(builtinSkills ? [builtinSkills] : []),
  ];
  if (readable.some(folder => isPathInside(normalizeFolderPath(folder), target))) return true;
  // The files the app ships for its modes to use (the Mermaid runtime Code Architect copies)
  return shippedModeFiles().some(file => normalizeFolderPath(file) === target);
}

/** A path a call touches; `below` is how many folders below it a read goes, left out when it stops there. */
interface TouchedPath {
  path: string;
  access: ScopeAccess;
  below?: number;
}

/** Paths a shell line touches: redirect targets (writes) and path-like arguments. Exported for tests. */
export function shellPaths(command: string, base: string, platform: NodeJS.Platform = process.platform): TouchedPath[] {
  const found: TouchedPath[] = [];
  const variables = literalVariables(command);
  for (const cmd of collectShellCommands(command)) {
    // `cd`/`pushd` write nothing: the folder is a read, and later relative paths
    // resolve inside it (`cd /etc && echo x > f` writes /etc/f). Windows QA run, F6.
    // Commands are followed in order without subshell scoping, which can only make
    // a later relative path look further away, never closer.
    for (const redirect of cmd.redirects) {
      if (/^\d+$/.test(redirect.target) || redirect.target.startsWith('&')) continue;
      const abs = shellWordToPath(withVariables(redirect.target, variables), base, platform);
      if (abs) found.push({ path: abs, access: redirect.op.includes('>') ? 'write' : 'read' });
    }
    const moved = changedDirectory(cmd.argv.map(word => withVariables(word, variables)), base, platform);
    if (moved) {
      found.push({ path: moved, access: 'read' });
      base = moved;
      continue;
    }
    const argv = unwrapCommand(cmd.argv).argv.map(word => withVariables(word, variables));
    if (argv.length === 0) continue;
    // `env -C /etc tee hosts`: the command alone runs there
    let here = base;
    for (const folder of wrapperFolders(cmd.argv)) {
      here = shellWordToPath(withVariables(folder, variables), here, platform) ?? here;
      found.push({ path: here, access: 'read' });
    }
    const name = commandBaseName(argv[0]!);
    // An interpreter's inline code or a shell script string is not a path
    if (/^(sh|bash|zsh|dash|eval|python3?|node|bun|deno|ruby|perl|php)$/.test(name) && argv.some(a => a === '-c' || a === '-e')) continue;
    // A sed that only prints (no -i, w, e or -f) reads its files: `sed -n 1,60p <file>` outside the
    // folders asked as "Writes outside the connected folders" in Auto (design eval, 24 Nov). The same for
    // awk (`awk 'NR>1' /proc/net/tcp`). A reader that writes through an option (`yq -i`, `find -fprint`) writes
    const words = [name, ...argv.slice(1)];
    const readOnly = ((READ_ONLY_COMMANDS.has(name) || /^[gmn]?awk$/.test(name)) && !READ_ONLY_ARGUMENT_INSPECTORS[name]?.(words))
      || ((name === 'sed' || name === 'gsed') && getDangerousSedReason(argv) === null)
      || onlyReadsByItsArguments(words);
    // `/OLD/d` in `sed -i '/OLD/d' src/a.ts` is no file: Auto asked "Writes outside the connected folders (/OLD/d)"
    const scripts = name === 'sed' || name === 'gsed' ? sedScriptArguments(argv.slice(1)) : undefined;
    if ((name === 'gh' || name === 'glab') && argv[1] === 'api') {
      for (const file of filesApiCallReads(argv.slice(2))) {
        const abs = shellWordToPath(file, here, platform);
        if (abs) found.push({ path: abs, access: 'read' });
      }
      continue;
    }
    const container = containerLine(argv);
    for (const { word, access, all } of container?.hostFiles ?? []) {
      const abs = shellWordToPath(word, here, platform);
      if (abs) found.push(all ? { path: abs, access, below: Infinity } : { path: abs, access });
    }
    const copyTarget = name === 'cp' ? copyDestination(argv.slice(1)) : undefined;
    const readByOption = name === 'curl' || name === 'wget' ? filesDownloaderReads(name, argv.slice(1)) : undefined;
    const symlink = name === 'ln' ? symlinkTargets(argv.slice(1), here, platform) : undefined;
    const classPaths = JVM_COMMANDS.has(name) ? classPathsOf(argv.slice(1), platform) : undefined;
    const below = foldersReadBelow(name, argv.slice(1));
    const pattern = searchPatternIndex(name, argv.slice(1));
    // After `cd /home` a bare name is a path too: `ls anna`
    const aboveHome = (foldersAboveHome(here, normalizeFolderPath(homedir())) ?? 0) > 0;
    let namesFolder = false;
    for (const [index, word] of argv.slice(1).entries()) {
      if (scripts?.has(index) || container?.settled.has(index) || isWindowsSwitch(name, word, platform)) continue;
      const libraries = classPaths?.get(index);
      if (libraries) {
        for (const library of libraries) {
          const abs = shellWordToPath(library, here, platform);
          if (abs) found.push({ path: abs, access: 'read' });
        }
        continue;
      }
      // Only words that look like paths: `src/a.ts`, `~/x`, `/etc/hosts`, `../y`
      const candidate = word.startsWith('of=') || word.startsWith('if=') ? word.slice(3)
        : word.startsWith('--target-directory=') ? word.slice('--target-directory='.length)
          : MSBUILD_COMMANDS.has(name) ? pathOfMsbuildWord(word) : word;
      const looksLikePath = /^(?:~|\/|\.{1,2}\/|[A-Za-z]:[\\/])|[\\/]/.test(candidate) || HOME_WORD.test(candidate)
        || (below > 0 && index !== pattern && /^\.{1,2}$/.test(candidate))
        || (aboveHome && index !== pattern && !candidate.startsWith('-'));
      if (!looksLikePath || /\s/.test(candidate)) continue;
      // Escape sequences (`tr ':' '\n'`, `'\t'`) are no paths: `\n` read as C:\n on Windows
      if (/^(?:\\.)+$/.test(candidate)) continue;
      const abs = shellWordToPath(candidate, symlink?.targets.has(index) ? symlink.folder : here, platform);
      // `cp` reads what it copies and writes only its destination
      const access: ScopeAccess = readOnly || (copyTarget !== undefined && index !== copyTarget) || readByOption?.has(index)
        ? 'read' : 'write';
      if (!abs || (index === pattern && isNetworkPath(abs, platform))) continue;
      const goesBelow = access === 'read' && below > 0 && index !== pattern;
      namesFolder ||= goesBelow;
      found.push(goesBelow ? { path: abs, access, below } : { path: abs, access });
    }
    // `cd / && rg password` names no folder: it searches the one it runs in
    if (below > 0 && !namesFolder) found.push({ path: here, access: 'read', below });
  }
  return found;
}

const JVM_COMMANDS = new Set(['java', 'javac', 'javap', 'javadoc', 'jshell', 'jdeps', 'kotlin', 'kotlinc', 'scala', 'scalac', 'groovy', 'groovyc']);

/** Options of the JVM's programs whose value names what is read: libraries, modules, sources, the program itself. */
const JVM_READ_OPTIONS = new Set(['-cp', '-classpath', '--class-path', '-p', '--module-path', '-sourcepath', '--source-path',
  '--module-source-path', '-processorpath', '--processor-path', '--processor-module-path', '-jar']);

/**
 * The paths in each class path of a JVM's line, by the place of its word. A class path is one word with several paths:
 * `java -cp "/tmp:$CP" Main` asked as "Writes outside the connected folders (/tmp:$CP)", so a thread that nobody
 * watched waited on a person to start a program of its own (#1111).
 */
function classPathsOf(args: string[], platform: NodeJS.Platform): Map<number, string[]> {
  const found = new Map<number, string[]>();
  for (let i = 0; i + 1 < args.length; i++) {
    if (JVM_READ_OPTIONS.has(args[i]!)) found.set(++i, args[i]!.split(platform === 'win32' ? ';' : ':').filter(Boolean));
  }
  return found;
}

const MSBUILD_COMMANDS = new Set(['dotnet', 'msbuild', 'vstest.console']);

/** MSBuild's switches that need no value: `/m`, `/nologo`. */
const MSBUILD_BARE_SWITCH = /^\/(?:[?h]|help|nologo|m|maxcpucount|r|restore|ds|detailedsummary|bl|binarylogger|fl[1-9]?|filelogger[1-9]?|noconlog|noconsolelogger|err|warnaserror|low|lowpriority|graph|graphbuild|isolate|isolateprojects|q|question|ver|version|tl|terminallogger|noautorsp|noautoresponse|interactive|ts|targets|pp|preprocess|dl|orc|irc)$/i;

/** Programs of Windows that take switches with a slash and no file in them. */
const WINDOWS_PROGRAMS = new Set(['cmd', 'tasklist', 'taskkill', 'xcopy', 'robocopy', 'reg', 'schtasks', 'icacls', 'attrib', 'findstr', 'where', 'timeout', 'choice', 'fc', 'sc', 'net',
  'forfiles', 'takeown', 'systeminfo', 'ipconfig', 'whoami', 'cscript', 'wscript', 'msiexec', 'gpresult', 'certutil', 'cl', 'link', 'lib', 'csc', 'vbc', 'nmake', 'devenv', 'signtool']);

/**
 * `cmd.exe //d //c "total.cmd 3"` asked as "Writes outside the connected folders (D:\d, D:\c)", so a thread on a Windows computer waited for a person. Git Bash makes the
 * folder `C:\` of `/c`, so a switch is written with two slashes there. The Command Prompt's own are none with one slash either: whoever begins it from PowerShell writes `/c`.
 */
function isWindowsSwitch(name: string, word: string, platform: NodeJS.Platform): boolean {
  if (platform !== 'win32' || !WINDOWS_PROGRAMS.has(name)) return false;
  return /^\/\/[a-z?][a-z\d-]*$/i.test(word) || (name === 'cmd' && /^\/{1,2}(?:[a-z](?::\w+)?\/)*[a-z?](?::\w+)?$/i.test(word));
}

/**
 * What a word of a `dotnet`, `msbuild` or `vstest.console` line names in the file system. Their switches may start
 * with a slash: `dotnet test a.csproj /p:UseSharedCompilation=false` asked as "Writes outside the connected folders
 * (/p:UseSharedCompilation=false)", so a cloud run of a .NET team waited on the person for each build. A switch
 * names a file only in its value: `/bl:/var/x.binlog`, `/p:OutDir=/var/x`.
 */
function pathOfMsbuildWord(word: string): string {
  if (MSBUILD_BARE_SWITCH.test(word)) return '';
  const value = /^\/[A-Za-z][A-Za-z0-9]*:(.*)$/.exec(word)?.[1];
  if (value === undefined) return word;
  const file = /^[A-Za-z_][\w.-]*=(.*)$/.exec(value)?.[1] ?? value;
  // a value such as `/logger:trx` or `/p:Configuration=Release` is looked at as every other word
  return file.replace(/^"(.*)"$/, '$1');
}

/**
 * Options of curl and wget whose file is only read: certificates, keys, cookies, what is uploaded.
 * A config file (`-K`, `--config`) is left out: it can name files to write.
 */
const DOWNLOADER_READ_OPTIONS = {
  curl: new Set(['--cacert', '--capath', '--cert', '--key', '--pubkey', '--crlfile', '--netrc-file', '--upload-file', '--cookie',
    '--etag-compare', '--proxy-cacert', '--proxy-capath', '--proxy-cert', '--proxy-key', '--proxy-crlfile']),
  wget: new Set(['--ca-certificate', '--ca-directory', '--certificate', '--private-key', '--crl-file', '--post-file', '--body-file',
    '--input-file', '--load-cookies']),
};

/** The same as one letter, alone or after letters that take no value (`-sT file`; in `-oT` the T is `-o`'s file) */
const DOWNLOADER_READ_LETTERS = {
  curl: /^-[0-46aBfgGiIjJklLMnNOpqRsSvVZ#:]*[bET]$/,
  wget: /^-[bcdEFHkKLmNpqrSvx]*i$/,
};

/**
 * Which arguments of a curl or wget line are files it only reads. `curl --cacert /etc/ssl/company.pem
 * https://…` asked as "Writes outside the connected folders (/etc/ssl/company.pem)" (cloud test, 24 Dec).
 */
function filesDownloaderReads(name: 'curl' | 'wget', args: string[]): Set<number> {
  const read = new Set<number>();
  for (let i = 0; i + 1 < args.length; i++) {
    if (DOWNLOADER_READ_OPTIONS[name].has(args[i]!) || DOWNLOADER_READ_LETTERS[name].test(args[i]!)) read.add(++i);
  }
  return read;
}

/**
 * The files a `gh api` or `glab api` line reads: `--input <file>` and a field's `@file`. Its other
 * words are the endpoint and what is asked of it: `gh api /repos/acme/shop` asked as "Writes outside
 * the connected folders (/repos/acme/shop)", so a thread in the cloud waited on the person for a read.
 */
function filesApiCallReads(args: string[]): string[] {
  const files: string[] = [];
  for (let i = 0; i < args.length; i++) {
    const [option, inline] = args[i]!.startsWith('--') ? splitAt(args[i]!, '=') : [args[i]!, undefined];
    if (option === '--input') files.push(inline ?? args[i + 1] ?? '-');
    else if (option === '--field' || option === '-F') {
      const value = splitAt(inline ?? args[i + 1] ?? '', '=')[1];
      if (value?.startsWith('@')) files.push(value.slice(1));
    } else if (/^-F./.test(option)) {
      const value = splitAt(option.slice(2), '=')[1];
      if (value?.startsWith('@')) files.push(value.slice(1));
    }
  }
  // `-` is what the line itself pipes in
  return files.filter(file => file !== '' && file !== '-');
}

function splitAt(text: string, sign: string): [string, string | undefined] {
  const at = text.indexOf(sign);
  return at === -1 ? [text, undefined] : [text.slice(0, at), text.slice(at + 1)];
}

/**
 * Which of `cp`'s arguments is its destination: the folder `-t` / `--target-directory` names, else
 * the last operand; undefined when there is no second operand. Code Architect's
 * `cp "<app>/mermaid.min.js" "agent_generated/…"` asked as "Writes outside the connected folders
 * (…mermaid.min.js)": every path a command named counted as written.
 */
function copyDestination(args: string[]): number | undefined {
  const operands: number[] = [];
  let options = true;
  for (let i = 0; i < args.length; i++) {
    const arg = args[i]!;
    if (options && arg === '--') { options = false; continue; }
    if (options && arg.startsWith('--target-directory=')) return i;
    if (options && (arg === '--target-directory' || /^-[A-Za-z]*t$/.test(arg))) return i + 1 < args.length ? i + 1 : undefined;
    if (options && arg.startsWith('-') && arg !== '-') continue;
    operands.push(i);
  }
  return operands.length >= 2 ? operands[operands.length - 1] : undefined;
}

/**
 * What `ln -s` points at, by position, and the folder its relative targets start from: the link's own
 * folder, not the one the command runs in. `ln -sfn ../../../toolkit packages/app/node_modules/@org/toolkit`
 * in a worktree asked "Writes outside the connected folders" for a path three folders above the worktree
 * (dev170, 26 Dec 2026). Undefined for a hard link, whose names both start from the command's folder.
 */
export function symlinkTargets(
  args: string[], base: string, platform: NodeJS.Platform = process.platform,
): { targets: Set<number>; folder: string } | undefined {
  const pathApi = platform === 'win32' ? win32 : posix;
  const operands: number[] = [];
  let symbolic = false;
  let linkIsNoFolder = false;
  let into: string | undefined;
  let options = true;
  for (let i = 0; i < args.length; i++) {
    const arg = args[i]!;
    if (options && arg === '--') { options = false; continue; }
    if (options && arg.startsWith('--')) {
      if (arg === '--symbolic') symbolic = true;
      else if (arg === '--no-dereference' || arg === '--no-target-directory') linkIsNoFolder = true;
      else if (arg.startsWith('--target-directory=')) into = arg.slice('--target-directory='.length);
      else if (arg === '--target-directory') into = args[++i];
      else if (arg === '--suffix') i++;
      continue;
    }
    if (options && arg.startsWith('-') && arg !== '-') {
      if (arg.includes('s')) symbolic = true;
      if (/[nhT]/.test(arg)) linkIsNoFolder = true;
      if (/t$/.test(arg)) into = args[++i];
      else if (/S$/.test(arg)) i++;
      continue;
    }
    operands.push(i);
  }
  if (!symbolic || operands.length === 0) return undefined;
  if (into !== undefined) return { targets: new Set(operands), folder: shellWordToPath(into, base, platform) ?? base };
  // `ln -s target`: the link is made in the command's folder
  if (operands.length === 1) return { targets: new Set(operands), folder: base };
  const last = operands.pop()!;
  const link = shellWordToPath(args[last]!, base, platform);
  if (!link) return undefined;
  const inFolder = operands.length > 1 || /(?:^|[\\/])\.{0,2}$/.test(args[last]!) || (!linkIsNoFolder && isFolder(link));
  return { targets: new Set(operands), folder: inFolder ? link : pathApi.dirname(link) };
}

function isFolder(path: string): boolean {
  try {
    return statSync(path).isDirectory();
  } catch {
    return false;
  }
}

/** The folder `cd <dir>` / `pushd <dir>` moves to, or null for any other command (and for `cd -`, `cd $X`). */
export function changedDirectory(argv: string[], base: string, platform: NodeJS.Platform): string | null {
  const name = commandBaseName(argv[0] ?? '');
  if (name !== 'cd' && name !== 'pushd') return null;
  const args = argv.slice(1).filter(a => a !== '--' && !/^-[LPe@]+$/.test(a));
  if (args.length > 1) return null;
  if (args.length === 0) return platform === 'win32' ? win32.resolve(homedir()) : posix.resolve(homedir());
  return shellWordToPath(args[0]!, base, platform);
}

/**
 * The part of a tool call that leaves the connected folders, or null. Writes are
 * reported before reads. Never throws.
 */
export function getFolderScopeViolation(toolName: string, input: Record<string, unknown>, ctx: FolderScopeContext): FolderScopeViolation | null {
  try {
    const base = ctx.workingDirectory ?? ctx.workspaceRootPath;
    const touched: Array<TouchedPath & { isFolder?: boolean; reaches?: string }> = [];

    if (FILE_WRITE_TOOLS.has(toolName)) {
      const raw = input.file_path ?? input.notebook_path ?? input.path;
      const abs = typeof raw === 'string' ? toAbsolute(raw, base) : null;
      if (abs) touched.push({ path: abs, access: 'write' });
    } else if (FILE_READ_TOOLS[toolName]) {
      const { field, isFolder, goesBelow } = FILE_READ_TOOLS[toolName]!;
      // Pi's tools name the field `path`
      const raw = input[field] ?? input.path ?? input.file_path;
      const abs = typeof raw === 'string' && raw.trim() ? toAbsolute(raw.trim(), base) : null;
      // A glob's own words lead somewhere too: `~/.ssh/*`, `**/id_rsa` from `/`
      const reaches = toolName === 'Glob' && typeof input.pattern === 'string' ? toAbsolute(input.pattern.trim(), abs ?? base) : null;
      if (reaches) touched.push({ path: folderBeforeWildcard(reaches), access: 'read', isFolder, reaches });
      if (abs) touched.push({ path: abs, access: 'read', isFolder, ...(goesBelow ? { below: Infinity } : {}) });
    } else if ((toolName === 'Bash' || toolName === 'Monitor') && typeof input.command === 'string') {
      touched.push(...shellPaths(input.command, base));
    } else if (/(?:^|__)export_artifact$/.test(toolName)) {
      // ART-36: a folder export writes its files into `path`; a Library copy stays in the workspace
      if (input.destination !== 'folder') return null;
      const abs = typeof input.path === 'string' && input.path.trim() ? toAbsolute(input.path.trim(), base) : null;
      if (abs) touched.push({ path: abs, access: 'write', isFolder: true });
    } else {
      return null;
    }

    const folders = connectedFolders(ctx);
    const outside = touched.filter(t => !isInFolderScope(t.reaches ?? t.path, t.access, ctx, folders, t.below));
    if (outside.length === 0) return null;
    const access: ScopeAccess = outside.some(t => t.access === 'write') ? 'write' : 'read';
    const relevant = outside.filter(t => t.access === access);
    const first = relevant[0]!;
    return {
      access,
      paths: [...new Set(relevant.map(t => t.path))].slice(0, 3),
      folder: first.isFolder ? first.path : dirname(first.path),
    };
  } catch {
    return null;
  }
}

/** The folder a glob starts from: the part of its path before the first name with a wildcard. */
function folderBeforeWildcard(path: string): string {
  let folder = path;
  while (WILDCARD.test(folder) && dirname(folder) !== folder) folder = dirname(folder);
  return folder;
}

/** The "Always Allow" key for a scope prompt: the folder, for this kind of access. */
export function folderScopeRememberKey(violation: FolderScopeViolation): string {
  return `scope-${violation.access}:${violation.folder}`;
}

export function folderScopePromptDescription(violation: FolderScopeViolation, detail: string): string {
  const what = violation.access === 'write' ? 'Writes outside the connected folders' : 'Reads outside the connected folders';
  return `${what} (${violation.paths.join(', ')}) · ${detail}`;
}

export function folderScopeBlockReason(violation: FolderScopeViolation, modeName: string): string {
  return [
    `${violation.access === 'write' ? 'Writing' : 'Reading'} ${violation.paths.join(', ')} is outside the folders connected to this session, and nobody is watching this ${modeName}-mode session to approve it.`,
    'Work inside the session\'s folder, or ask the user to add the folder under Settings → Permissions → Trusted folders.',
  ].join('\n');
}
