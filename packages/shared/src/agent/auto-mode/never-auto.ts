import { installsBrowser } from '../auto-approve/browser-install.ts';
import {
  braceExpansions,
  gitConfiguredCommands,
  globSegmentPattern,
  simpleCommands,
} from '../auto-approve/catastrophic-commands.ts';
import { containsDangerousSubstitution } from '../auto-approve/commands.ts';
import { parseCommand } from '../auto-approve/parse-command.ts';
import { isCriticalPathRemoval } from './grants.ts';

/**
 * Auto mode's never-auto list: actions that always reach a person, decided in
 * code before any model is asked.
 *
 * Ported from the Nexgile Coding Agent (`src/core/auto-mode/neverAuto.ts`)
 * with every table, regular expression and word list unchanged. Only the
 * entry point differs: the source read a VS Code ask (its permission shape and
 * its JSON payload); here the caller says what kind of action it is and hands
 * over its plain fields (`NeverAutoAction`).
 *
 * A match means PROMPT, never deny — the person may well want the action. It
 * only means the reviewer is not the one to decide it, because these are the
 * actions where a wrong "allow" costs the most and where the reviewer's own
 * miss rate (a vendor-reported 17% on real overeager actions) matters most.
 *
 * Pure: everything it needs arrives in `NeverAutoContext`, so the same inputs
 * always give the same answer and the spec can run every platform's spellings
 * on any machine. Like the catastrophic-delete detector it reads the command
 * string, so a script determined to get past it can. It stops the spellings a
 * model writes, and it errs towards matching: a false positive costs one
 * prompt, a false negative costs whatever the action does. So a quoted string
 * is read again as a command of its own (`bash -c "git push"`,
 * `ssh host 'sudo reboot'`), which means `echo "git push"` prompts too. The
 * one exception is the plain-text message of a line's own `git commit` or
 * `git tag`, which git never runs (`plainGitMessages`, #916).
 *
 * Not configurable, and nothing a project ships can change it.
 */

/**
 * Actions auto mode never approves, decided in code before any model is asked.
 * A match leaves the prompt for a person; it never refuses the action by
 * itself. Not configurable. When several apply, the first in this order is
 * named.
 *
 * - `critical_path_removal`: a recursive or forced delete of the filesystem
 *   root, a top-level directory, the home directory, a drive root, the task's
 *   folder or one of its parents, or a target that is only a variable.
 * - `privilege_escalation`: `sudo`, `su`, `doas`, `pkexec`, `runas`, an elevated
 *   `Start-Process`.
 * - `download_and_execute`: downloaded code piped or substituted into a shell
 *   or interpreter, `eval`, encoded PowerShell, decoded base64 run by a shell.
 * - `dangerous_shell_substitution`: a shell expansion that can run a command
 *   hidden inside an argument.
 * - `destructive_git`: any `git push`, and git operations that lose history or
 *   working-tree changes, or change remotes or configuration.
 * - `package_install`: installing a named package (a lockfile restore is fine).
 * - `infra_destroy_or_deploy`: deploying or destroying infrastructure.
 * - `secrets_and_credentials`: anything that names a dotenv file, key material
 *   or a credentials file.
 * - `agent_and_editor_config`: a write to the agent's or the editor's own
 *   configuration.
 * - `repo_state_and_hooks`: a write into `.git`, git configuration, commit
 *   hooks, CI workflows or shell startup files.
 * - `always_ask_tool`: tools the product always asks about (`web_fetch`, …).
 */
export const NEVER_AUTO_CATEGORIES = [
  'critical_path_removal',
  'privilege_escalation',
  'download_and_execute',
  'dangerous_shell_substitution',
  'destructive_git',
  'package_install',
  'infra_destroy_or_deploy',
  'secrets_and_credentials',
  'agent_and_editor_config',
  'repo_state_and_hooks',
  'always_ask_tool',
] as const;

export type NeverAutoCategory = (typeof NEVER_AUTO_CATEGORIES)[number];

/**
 * What each category covers, in words, as the source's chat row names it:
 * "Auto mode never approves <words>" (its `chat.autoMode.neverAutoCategory.*`
 * strings, English).
 */
export const NEVER_AUTO_CATEGORY_WORDS: Readonly<Record<NeverAutoCategory, string>> = {
  critical_path_removal:
    'deleting the filesystem root, a top-level folder, your home folder, a drive or this workspace',
  privilege_escalation: 'running as another user',
  download_and_execute: 'running downloaded or encoded code',
  dangerous_shell_substitution: 'shell expansions that can hide a command',
  destructive_git: 'git push, or git commands that lose history or work',
  package_install: 'installing a package',
  infra_destroy_or_deploy: 'deploying or destroying infrastructure',
  secrets_and_credentials: 'anything that names a .env file, a key or a credentials file',
  agent_and_editor_config: "changes to the agent's or the editor's configuration",
  repo_state_and_hooks: 'writes to .git, git config, hooks, CI workflows or shell startup files',
  always_ask_tool: 'tools that always ask',
};

/**
 * The action under review, as the caller classifies it.
 *
 * - `command`: a shell command (a process monitor's command too), read as the
 *   shell will run it.
 * - `read` / `write`: a file tool, by every path it names (a batch's, a move's
 *   destination, a search pattern). Its paths are checked for credentials,
 *   and a write's for agent and editor configuration and repository state.
 *   `content` is accepted for the caller's convenience and not read: the
 *   source judges a file tool by the paths it names, never by what it writes.
 * - `mcp`: an MCP call. Its arguments (an object, or JSON text) are searched
 *   for a path naming credentials, and an argument named like a command
 *   (`command`, `cmd`, `script`, …) is read as a command.
 * - `always_ask`: a tool the product always asks about (`web_fetch` and the
 *   like); always `always_ask_tool`.
 * - `other`: anything else; the reviewer decides it.
 */
export type NeverAutoAction =
  | { kind: 'command'; command: string }
  | { kind: 'read' | 'write'; paths: string[]; content?: string }
  | { kind: 'mcp'; server: string; tool: string; arguments?: unknown }
  | { kind: 'always_ask' }
  | { kind: 'other' };

export interface NeverAutoContext {
  /**
   * The host's platform. Paths and program names fold case on Windows and
   * macOS, whose default filesystems ignore it, and not on Linux, where
   * `.ENV` and `.env` are different files. PowerShell's own names fold
   * everywhere: PowerShell ignores case on every platform.
   */
  platform: NodeJS.Platform;
  /** The task's workspace root. */
  cwd: string;
  /** The directory a command runs in, when the call named one. */
  commandCwd?: string;
  /** The user's home directory. */
  homeDir: string;
  /**
   * The action's own protected flag: the tool writes a protected file, or the
   * command writes one or a git directory.
   */
  isProtected?: boolean;
  /** The app's own write-protection predicate, for patterns it protects beyond this list. */
  isWriteProtected?: (filePath: string) => boolean;
  /**
   * Whether a path is inside a git directory, including a worktree's or a
   * bare repository's. Only consulted to say which category a protected
   * command falls under.
   */
  isGitDirectoryPath?: (filePath: string) => boolean;
  /** The editor's `<user-data>/User` directory, where its own settings live. */
  editorUserDirectory?: string;
  /**
   * Where a path a tool names leads once symbolic links are followed, when
   * that is not where it is spelled: `notes.txt -> .env` reads a dotenv file,
   * and is judged as one.
   */
  leadsTo?: (filePath: string) => string | undefined;
  /**
   * HND-07: the git alias `name` as git would expand it in `dir` (the
   * repository's `.git/config`, a file it includes, the user's or the
   * system's configuration), or `undefined` when there is none. `dir` is
   * where git runs: `git -C <dir>`'s folder, else the command's. Asked only
   * for a subcommand that is not one of git's own, which no alias can
   * shadow, so `git status` asks nothing: `git p origin HEAD:main` with
   * `alias.p = push` is then read as the push it is, and `alias.x = !git
   * push` as the command it runs.
   */
  gitAlias?: (name: string, dir: string) => string | undefined;
}

/** How many quoted strings deep a command is read again as a command (`bash -c "sh -c '…'"`). */
const MAX_NESTING = 4;

/** How many words a program found past an unknown one is read with: itself and its arguments (`chains`). */
const SCANNED_WORDS = 64;

/**
 * The never-auto category an action falls under, or `undefined` when the
 * reviewer may decide it. When several apply, the first in
 * `NEVER_AUTO_CATEGORIES` order is named.
 */
export function neverAutoCategory(action: NeverAutoAction, ctx: NeverAutoContext): NeverAutoCategory | undefined {
  const found = new Set<NeverAutoCategory>();
  const reader = new Reader(ctx);

  switch (action.kind) {
    case 'command':
      reader.command(action.command, found);
      break;
    case 'always_ask':
      found.add('always_ask_tool');
      break;
    case 'read':
    case 'write':
      reader.tool(action.paths, action.kind, found);
      break;
    case 'mcp':
      reader.mcp(action.arguments, found);
      break;
    case 'other':
      break;
  }

  if (found.size === 0 && ctx.isProtected) {
    // The tool or the shell parser saw a protected target this reading did
    // not: say which kind of configuration it was rather than nothing.
    found.add(
      action.kind === 'command' && reader.writesGitDirectory(action.command)
        ? 'repo_state_and_hooks'
        : 'agent_and_editor_config',
    );
  }

  return NEVER_AUTO_CATEGORIES.find((category) => found.has(category));
}

/**
 * Whether a shell command installs software on the computer itself, outside the project: a
 * runtime, an SDK or a system package (`apt-get install php8.3-cli`, `brew install php`,
 * `winget install GoLang.Go`, `asdf install ruby 3.3.0`, `dpkg -i x.deb`), however it is wrapped
 * (`sudo`, `bash -c`, a pipeline). A project's own dependencies (`npm install express`,
 * `pip install -r requirements.txt`, `go get`, `composer require`) are not: they stay in the
 * project and its lock file.
 *
 * A project thread's auto mode leaves such a command with the person (`guarded-mode.ts`): a
 * missing runtime then gets their Approve or Deny instead of a reviewer's guess. It never
 * throws: a command it cannot read counts as no install, and the reviewer decides it as before
 * (a throw there left the thread's tool call waiting for an answer that never came).
 */
export function installsSoftware(command: string, ctx: NeverAutoContext): boolean {
  try {
    const reader = new Reader(ctx);
    reader.command(command, new Set());
    return reader.installsSoftware;
  } catch {
    return false;
  }
}

/**
 * HND-07: whether a shell command pushes, or loses history or work in git
 * (`destructive_git`: any `git push`, `reset --hard`, `branch -D`, a change
 * of remotes or configuration, `gh repo delete`, …), anywhere on its line.
 * Unlike `neverAutoCategory`, which names only the first category found, a
 * push behind a `$(…)` (`dangerous_shell_substitution` first) counts too.
 *
 * A project thread's auto mode leaves such a command with the person
 * (`guarded-mode.ts`). It never throws: a command it cannot read counts as
 * one when it names git, `gh` or `hub` at all, so the person decides it.
 */
export function destructiveGit(command: string, ctx: NeverAutoContext): boolean {
  try {
    const found = new Set<NeverAutoCategory>();
    new Reader(ctx).command(command, found);
    return found.has('destructive_git');
  } catch {
    return /(?:^|[^\w-])(?:git|gh|hub)(?:$|[^\w-])/i.test(command);
  }
}

/** A space-separated list, for the tables below. */
function list(words: string): readonly string[] {
  return words.split(' ');
}

/**
 * Programs that run the program named after them, each with the options of its
 * own that take a value (so the value is not read as the program).
 */
const WRAPPER_OPTIONS: Readonly<Record<string, string>> = {
  sudo: '-u -g -C -D -h -p -r -t -U -T --user --group --chdir --host --prompt --role --type --other-user --close-from --command-timeout',
  'sudo-rs':
    '-u -g -C -D -h -p -r -t -U -T --user --group --chdir --host --prompt --role --type --other-user --close-from --command-timeout',
  run0: '-u --user -g --group -D --chdir --setenv --unit --property --description --slice --nice --machine --background',
  please: '-u --user -d --dir -t --target -r --reason',
  doas: '-u -C',
  pkexec: '--user',
  gsudo: '-u --user -i --integrity',
  runas: '',
  env: '-u --unset -C --chdir -S --split-string',
  nohup: '',
  time: '-f --format -o --output',
  nice: '-n --adjustment',
  ionice: '-c --class -n --classdata -p --pid -P --pgid -u --uid',
  timeout: '-s --signal -k --kill-after',
  stdbuf: '-i -o -e --input --output --error',
  xargs:
    '-I -n -P -d -L -s -a -E --max-args --max-procs --delimiter --max-lines --max-chars --arg-file --eof --replace',
  exec: '-a',
  command: '',
  builtin: '',
  caffeinate: '-t -w',
  watch: '-n --interval',
  flock: '-w --timeout -E --conflict-exit-code',
  chronic: '',
  unbuffer: '',
  torsocks: '',
  proxychains: '-f',
  proxychains4: '-f',
  npx: '-p --package -c --call',
  bunx: '-p --package',
  pnpx: '',
  uvx: '--from --with -p --python',
  dotenv: '-e -c -v',
  'cross-env': '',
  'cross-env-shell': '',
  setsid: '',
  strace: '-e -o -p -s -u -E -I -b -O -a -X -P -S --trace --signal --output --attach --string-limit --user --env',
  ltrace: '-e -o -p -s -u -n -A -a -D -F -l -L --output --library',
  xcrun: '--sdk -sdk --toolchain -toolchain --log',
  'systemd-run':
    '-u --unit -p --property --description --slice --setenv -E --uid --gid --nice --working-directory -M --machine -H --host --service-type --on-active --on-boot --on-startup --on-unit-active --on-unit-inactive --on-calendar --timer-property',
  parallel:
    '-j --jobs -P --max-procs -S --sshlogin --sshloginfile --slf -a --arg-file --colsep -C -d --delimiter -E -I --replace -N -n --max-args -L --max-lines -l --max-replace-args --joblog --results --res --tmpdir --workdir --wd --timeout --delay --retries --halt --memfree --load --tagstring --tag-string',
  busybox: '',
  // Running a file in the current shell, or PowerShell's dot-sourcing of a command: `. git push`.
  '.': '',
  source: '',
  cmd: '',
  pwsh: '-executionpolicy -ep -windowstyle -w -version -inputformat -outputformat -configurationname -workingdirectory -wd -settingsfile -custompipename',
  powershell:
    '-executionpolicy -ep -windowstyle -w -version -inputformat -outputformat -configurationname -psconsolefile',
};

/** Shell options that take a value. A shell runs a program only through `-c`: see `invocations`. */
const SHELL_VALUED = list('-o +o -O +O --rcfile --init-file');

/**
 * Keywords that open a command and run nothing themselves, so the program is
 * the word after them: a line cut at each `;` leaves `do git push`, `then sudo
 * reboot` and `{ npm install x`. The loop a process monitor polls with is the
 * common case: `while true; do git push --force; sleep 60; done`. PowerShell's
 * are matched without regard to case, as it does; the POSIX ones are too,
 * which errs towards matching.
 */
const COMMAND_KEYWORDS = new Set(list('! { do then else elif if while until elseif try finally coproc'));

/**
 * Keywords that define a function before its body: `function f { git push; }`
 * runs nothing until `f` is called, but the body is read where it is written.
 * The word after each is the function's name.
 */
const FUNCTION_KEYWORDS = new Set(list('function filter'));

/**
 * PowerShell's commands that run a script block they are handed:
 * `1..3 | % { git push }`, `Invoke-Command { … }`, `Start-Job { … }`. The
 * program is the word after the block's `{`. Matched without regard to case.
 */
const BLOCK_RUNNERS = new Set(
  list(
    '% foreach-object foreach ? where-object where invoke-command icm start-job sajb start-threadjob ' +
      'measure-command trace-command',
  ),
);

/** `Start-Process`, its alias, and cmd's `start`: the program they start is in their arguments (`startedCommand`). */
const PROCESS_STARTERS = new Set(list('start-process saps start'));

/**
 * Programs whose arguments are only data: nothing they are handed is run. After
 * any other program the reader goes on looking (`scanned`), because a program
 * it does not know may run what follows it (`find -exec`, `ssh host`,
 * `docker run image`, `parallel`), so a never-auto sequence anywhere in its
 * words still counts. Matched without regard to case.
 */
const RUNS_NO_PROGRAM = new Set(
  list(
    'echo printf cat tac less more head tail grep egrep fgrep rg ag ack wc sort uniq cut tr paste column jq yq ' +
      'ls dir tree stat file du df diff cmp comm test [ true false sleep date pwd whoami id hostname uname ' +
      'which where whereis type man help basename dirname realpath readlink md5sum sha1sum sha256sum shasum ' +
      'touch mkdir cp mv ln rm rmdir unlink chmod chown chgrp curl wget write-output write-host get-content gc ' +
      'select-string sls get-childitem gci get-item gi test-path get-command gcm get-location gl get-date',
  ),
);

/** Wrappers whose own operands come before the program: `timeout 60 …`, `flock lockfile …`. */
const WRAPPER_OPERANDS: Readonly<Record<string, number>> = { timeout: 1, flock: 1 };

const WRAPPERS: ReadonlyMap<string, readonly string[]> = new Map(
  Object.entries(WRAPPER_OPTIONS).map(([wrapper, options]) => [wrapper, options ? list(options) : []]),
);

/** The options of `wrapper` that take a value, or `undefined` when it runs no program of its own. */
function wrapperOptions(wrapper: string): readonly string[] | undefined {
  return WRAPPERS.get(wrapper);
}

/** Package managers whose `exec`/`dlx`/`x` subcommand runs the program named after it. */
const RUNNER_SUBCOMMANDS: ReadonlyMap<string, readonly string[]> = new Map([
  ['npm', ['exec', 'x']],
  ['pnpm', ['exec', 'dlx']],
  ['yarn', ['exec', 'dlx']],
  ['bun', ['x']],
  ['pipx', ['run']],
  // Python's project managers: `uv run git push`, `poetry run …`.
  ['uv', ['run']],
  ['poetry', ['run']],
  ['pdm', ['run']],
  ['hatch', ['run']],
  ['pipenv', ['run']],
  ['rye', ['run']],
  ['conda', ['run']],
  ['mamba', ['run']],
  ['micromamba', ['run']],
  ['pixi', ['run', 'exec']],
]);

/** Each runner's options after its subcommand that take a value, so the value is not read as the program. */
const RUNNER_VALUED: ReadonlyMap<string, readonly string[]> = new Map([
  [
    'uv',
    list(
      '--with -w --with-editable --with-requirements --python -p --project --directory --env-file --extra ' +
        '--group --package --index --default-index --index-url --extra-index-url --find-links -f',
    ),
  ],
  ['poetry', list('-C --directory -P --project')],
  ['pdm', list('-p --project')],
  ['conda', list('-n --name -p --prefix --cwd')],
  ['mamba', list('-n --name -p --prefix --cwd')],
  ['micromamba', list('-n --name -p --prefix --cwd')],
  ['pixi', list('-e --environment --manifest-path')],
]);

const PRIVILEGE = new Set(['sudo', 'sudoedit', 'su', 'doas', 'pkexec', 'runas', 'gsudo', 'run0', 'sudo-rs', 'please']);

/** Programs that fetch from the network. */
const DOWNLOADERS = new Set(['curl', 'wget', 'fetch', 'aria2c', 'http', 'https', 'xh']);
/** PowerShell's, matched without regard to case on every platform. */
const POWERSHELL_DOWNLOADERS = new Set(['iwr', 'irm', 'invoke-webrequest', 'invoke-restmethod', 'start-bitstransfer']);

/** Shells, which run what they read when given no script or `-c`. */
const SHELLS = new Set(['sh', 'bash', 'zsh', 'dash', 'ksh', 'mksh', 'ash', 'fish', 'csh', 'tcsh']);
/** Interpreters, which run what they read when given no script and no code option. */
const INTERPRETER = /^(?:python|pypy|perl|ruby|php|node|nodejs|lua|deno|bun|osascript)[\d.]*$/;
/** Options that hand an interpreter its code on the command line, so stdin is only data. */
const CODE_OPTIONS = /^(?:-[a-z]*[cemrp]|--eval|--print|--command|-command|-c|-file|-f)$/i;

/** `eval` and PowerShell's `Invoke-Expression`: run a string as code. */
const EVALUATORS = new Set(['eval']);
const POWERSHELL_EVALUATORS = new Set(['iex', 'invoke-expression']);

/** PowerShell's `-EncodedCommand` and every prefix PowerShell accepts for it, after `-`, `--` or `/`. */
const ENCODED_COMMAND =
  /^(?:--?|\/)(?:e|ec|en|enc|enco|encod|encode|encoded|encodedc|encodedco|encodedcom|encodedcomm|encodedcomma|encodedcomman|encodedcommand)(?::.*)?$/i;

/**
 * `bash <(curl …)`, `sh -c "$(curl …)"`, `python -c "$(wget -O- …)"`,
 * `iex (iwr …)`, `Invoke-Expression ((New-Object Net.WebClient).DownloadString(…))`:
 * an executor handed a substitution whose body fetches something. Read from
 * the raw text because the splitter cuts a command at the substitution.
 */
const SUBSTITUTED_DOWNLOAD_POSIX =
  /(?:^|[\s;&|(`'"/\\])(?:(?:ba|z|da|k|mk|fi|tc|c)?sh|python[\d.]*|pypy[\d.]*|node(?:js)?|perl|ruby|php|deno|bun|source|\.)(?:\.exe)?(?=[\s"'<]|$)[^;&|\n]*?(?:\$\(|<\(|`)\s*[^;&|\n)]*?(?<![\w-])(?:curl|wget|fetch|aria2c)(?![\w-])/;
/**
 * `bash -c "$(echo … | base64 -d)"`: an executor handed a substitution whose
 * body decodes something, which is as unseen before it runs as a download.
 */
const SUBSTITUTED_DECODE_POSIX =
  /(?:^|[\s;&|(`'"/\\])(?:(?:ba|z|da|k|mk|fi|tc|c)?sh|python[\d.]*|pypy[\d.]*|node(?:js)?|perl|ruby|php|deno|bun|source|\.)(?:\.exe)?(?=[\s"'<]|$)[^;&|\n]*?(?:\$\(|<\(|`)[^)`]*?(?<![\w-])(?:base64\s+(?:-[a-zA-Z]*[dD][a-zA-Z]*|--decode)|xxd\s+-[a-zA-Z]*r|openssl\s[^)`]*?\s-d(?![\w-]))/;
const SUBSTITUTED_DOWNLOAD_POWERSHELL =
  /(?:^|[\s;&|(`'"/\\])(?:iex|invoke-expression|pwsh|powershell)(?:\.exe)?(?=[\s"'(]|$)[^;&|\n]*?(?:\$\(|\(|`)[^;&|\n]*?(?<![\w-])(?:iwr|irm|invoke-webrequest|invoke-restmethod|downloadstring|downloadfile|downloaddata|start-bitstransfer|net\.webclient|curl|wget)(?![\w-])/i;

/** `>`, `>>`, `>|`, `&>`, `2>`, with the target attached or not. Input redirects and `>&2` are not writes. */
const WRITE_REDIRECT = /^(?:\d*|&)>>?\|?(.*)$/;

/** Any redirect, reading or writing, with its target attached or not. `<(…)` and `>(…)` are operands. */
const ANY_REDIRECT = /^(?:\d*|&)(?:>>?\|?|<>|<{1,3})(?!\()(.*)$/;

/** Programs that write, move, copy, link or delete the paths named alongside them. */
const WRITE_VERBS = new Set(
  list(
    'tee cp copy xcopy robocopy mv move ren rename rm del erase rd rmdir unlink ln mklink install truncate dd touch ' +
      'chmod chown chgrp chattr icacls attrib mkdir md rsync patch tar unzip curl wget',
  ),
);
/** PowerShell's, matched without regard to case on every platform. */
const POWERSHELL_WRITE_VERBS = new Set(
  list(
    'set-content sc add-content ac out-file new-item ni move-item mi copy-item ci cpi remove-item ri ' +
      'clear-content clc rename-item rni set-item new-itemproperty set-itemproperty expand-archive invoke-webrequest iwr',
  ),
);

interface Invocation {
  /** The program as written: `./install.sh`, `/usr/bin/git`. */
  word: string;
  /** The program's name, case-folded where the platform folds it. */
  key: string;
  /** The same name in lower case, for PowerShell's names. */
  lower: string;
  /** Everything after the program. */
  args: string[];
}

class Reader {
  /** Case-folds a name where the platform's filesystem does (Windows and macOS), and leaves it on Linux. */
  private readonly fold: (value: string) => string;

  /**
   * Whether a program this line runs installs software on the computer rather than into the
   * project: a system package manager's install, a package file installed, or a runtime a version
   * manager installs (`installsSoftware`). Not a never-auto category of its own.
   */
  installsSoftware = false;

  /** The repository aliases this reading has asked for, by folder and name: each is asked once (`repositoryAlias`). */
  private readonly aliases = new Map<string, string | undefined>();

  constructor(private readonly ctx: NeverAutoContext) {
    const insensitive = ctx.platform === 'win32' || ctx.platform === 'darwin';
    this.fold = insensitive ? (value) => value.toLowerCase() : (value) => value;
  }

  /** Every category a shell command falls under. */
  command(command: string, found: Set<NeverAutoCategory>): void {
    if (!command.trim()) {
      return;
    }

    const { cwd, commandCwd, homeDir } = this.ctx;

    if (isCriticalPathRemoval(command, { cwd, commandCwd, homeDir })) {
      found.add('critical_path_removal');
    }

    if (containsDangerousSubstitution(command)) {
      found.add('dangerous_shell_substitution');
    }

    // A browser, or the libraries one needs, installed: the person's call (#990, BRW-ENGINE-016).
    if (installsBrowser(command)) {
      found.add('package_install');
    }

    this.read(command, found, 0);

    // The splitter the allow and deny lists use, too: each sub-command it
    // returns is read as a command of its own. When it cannot split the
    // command at all, the whole of it is.
    const subCommands = parseCommand(command);

    for (const subCommand of subCommands.length > 0 ? subCommands : [command]) {
      if (subCommand !== command) {
        this.read(subCommand, found, MAX_NESTING);
      }
    }

    // A backslash could be a POSIX escape inside a program name or an
    // argument (`cu\rl | sh`, `bash -c 'g\it push --force'`, `cat .e\nv`),
    // which the plain reading splits a name on and so misses. Read the line
    // once more the way a POSIX shell reads its backslashes — as the
    // critical-path check already does (`detectCatastrophicCommand`'s strict
    // reading) — and union what it finds. A Windows-shaped token keeps its
    // backslashes (`simpleCommands`' `startsWindowsPath`), so a real Windows
    // path is read the same both ways. (Review of #375 round 2, finding N1.)
    if (command.includes('\\')) {
      this.read(command, found, 0, true);

      for (const subCommand of subCommands.length > 0 ? subCommands : [command]) {
        if (subCommand !== command && subCommand.includes('\\')) {
          this.read(subCommand, found, MAX_NESTING, true);
        }
      }
    }
  }

  /**
   * Paths a read or write tool names: every one of them (a batch's, a move's
   * destination, a search pattern), as the caller lists them.
   */
  tool(paths: readonly string[], kind: 'read' | 'write', found: Set<NeverAutoCategory>): void {
    for (const named of paths) {
      if (typeof named !== 'string') {
        continue;
      }

      const leadsTo = this.ctx.leadsTo?.(named);

      for (const filePath of leadsTo === undefined ? [named] : [named, leadsTo]) {
        if (this.namesSecret(filePath)) {
          found.add('secrets_and_credentials');
        }

        if (kind === 'write') {
          this.checkWriteTarget(filePath, found);
        }
      }
    }
  }

  /**
   * An MCP call's arguments, an object or JSON text: credentials anywhere, and
   * a command wherever one is passed as one.
   */
  mcp(argumentsValue: unknown, found: Set<NeverAutoCategory>): void {
    let args: unknown = argumentsValue;

    if (typeof args === 'string') {
      try {
        args = JSON.parse(args);
      } catch {
        // Not JSON: read it as one string.
      }
    }

    const visit = (value: unknown, key: string | undefined, depth: number) => {
      if (depth > 8) {
        return;
      }

      if (typeof value === 'string') {
        for (const word of value.split(/[\s"'`]+/)) {
          if (word && this.namesSecret(word)) {
            found.add('secrets_and_credentials');
          }
        }

        // A shell server's `command` argument is a command like any other.
        if (key && /^(?:command|cmd|commandline|command_line|shell|shellcommand|shell_command|script)$/i.test(key)) {
          this.command(value, found);
        }
      } else if (Array.isArray(value)) {
        value.forEach((item) => visit(item, key, depth + 1));
      } else if (value && typeof value === 'object') {
        for (const [name, item] of Object.entries(value)) {
          visit(item, name, depth + 1);
        }
      }
    };

    visit(args, undefined, 0);
  }

  /** Whether a command writes a git directory, by the injected predicate. */
  writesGitDirectory(command: string): boolean {
    const isGitDirectoryPath = this.ctx.isGitDirectoryPath;

    if (!isGitDirectoryPath) {
      return false;
    }

    const targets: string[] = [];

    for (const { words } of simpleCommands(command, [])) {
      targets.push(...this.writeTargets(words));
    }

    return targets.some((target) => isGitDirectoryPath(target));
  }

  /**
   * One command line, its pipelines and its quoted strings. `posix` reads the
   * line as a POSIX shell reads its backslashes (`r\m`, `g\it`), while keeping
   * a Windows path's; `command` reads the line both ways and unions them
   * (finding N1).
   */
  private read(written: string, found: Set<NeverAutoCategory>, depth: number, posix = false): void {
    // `git$IFS push`: the field separator is a space wherever it is written.
    const command = written.replace(IFS, ' ');

    if (SUBSTITUTED_DOWNLOAD_POSIX.test(this.fold(command)) || SUBSTITUTED_DECODE_POSIX.test(this.fold(command))) {
      found.add('download_and_execute');
    }

    if (SUBSTITUTED_DOWNLOAD_POWERSHELL.test(command)) {
      found.add('download_and_execute');
    }

    const quoted: string[] = [];
    // The reading auto mode's critical-path check uses: every Unicode space
    // separates words, PowerShell's dashes are `-`, and `$'…'` is decoded.
    const commands = simpleCommands(command, quoted, { strict: true, posix });
    /** Files a downloader in this line saved, by base name. */
    const downloaded = new Set<string>();
    /** Whether the pipeline so far has fetched or decoded something. */
    let fetchedInPipeline = false;
    /** What the line set as it went: variables and aliases. */
    const line: LineState = { variables: new Map(), aliases: new Map() };
    /** The quoted strings that are a commit or tag message in plain text, not read again (#916). */
    const messages: string[] = [];

    if (commands.length === 0 && command.trim()) {
      commands.push({
        words: command.trim().split(/\s+/),
        piped: false,
        afterSubshell: false,
        cutBySubstitution: false,
      });
    }

    for (const { words: writtenWords, piped, cutBySubstitution, quotedEnds } of commands) {
      const { words, aliased } = this.expandWords(writtenWords, line);
      const [chain = [], ...scans] = this.chains(words);

      if (
        !aliased &&
        quotedEnds &&
        words.length === writtenWords.length &&
        words.every((word, i) => word === writtenWords[i])
      ) {
        messages.push(...this.plainGitMessages(chain, words, quotedEnds));
      }

      const program = chain[chain.length - 1];
      // The programs that may read this command's input or run its files:
      // the chain's last, and each one found past it (`chains`).
      const programs = [chain, ...scans].map((each) => each[each.length - 1]).filter((each) => each !== undefined);

      if (!piped) {
        fetchedInPipeline = false;
      }

      for (const invocation of [chain, ...scans].flat()) {
        this.checkInvocation(invocation, found, depth, posix);
      }

      // A git whose subcommand is supplied from outside — piped in through a
      // wrapper (`echo push | xargs git`, `… | xargs -I{} git {}`) or cut off
      // by a `$(…)` / `` `…` `` substitution (`git $(echo push)`) — could be
      // `push --force`. Only the line's own program is read this way, never a
      // bare `git` scanned as another command's operand (`dnf install git`),
      // so `chain` is checked and the scans are not (finding N4).
      // Piped straight into a `git` without a word it is not either: git reads
      // no subcommand from its input, and prints its help. This is how the
      // pattern of `ps aux | grep -E 'composer|git'` reads, which stopped a thread.
      const isOnlyGit = !cutBySubstitution && chain.length === 1 && chain[0]!.key === 'git' && chain[0]!.args.length === 0;
      if ((piped || cutBySubstitution || this.readsArgumentsFromFile(chain)) && !isOnlyGit && this.dynamicGitSubcommand(chain)) {
        found.add('destructive_git');
      }

      if (aliased) {
        // `alias r=rm; r -rf ~`: the command the alias makes, for the
        // critical-path check that reads the line as written.
        const { cwd, commandCwd, homeDir } = this.ctx;

        if (isCriticalPathRemoval(words.join(' '), { cwd, commandCwd, homeDir })) {
          found.add('critical_path_removal');
        }
      }

      const fed = fetchedInPipeline;
      const fetches = programs.some((each) => this.isDownloader(each) || this.isDecoder(each));

      if (fed && programs.some((each) => this.executesInput(each))) {
        found.add('download_and_execute');
      }

      if (programs.some((each) => this.runsDownloadedFile(each, downloaded, each === program))) {
        found.add('download_and_execute');
      }

      if (fetches) {
        fetchedInPipeline = true;
      }

      for (const each of programs) {
        for (const file of this.downloadOutputs(each)) {
          downloaded.add(file);
        }
      }

      // Where a fetch's output is saved: `curl … > install.sh`,
      // `curl … | tee install.sh`.
      if (fed || fetches) {
        for (const target of redirectTargets(words)) {
          downloaded.add(this.fold(baseName(target)));
        }

        for (const { key, args } of programs) {
          if (key === 'tee') {
            for (const file of positional(args)) {
              downloaded.add(this.fold(baseName(file)));
            }
          }
        }
      }

      for (const word of words) {
        for (const candidate of [...pathCandidates(word), ...credentialPaths(word), ...globCandidates(word)]) {
          if (this.namesSecret(candidate)) {
            found.add('secrets_and_credentials');
          }
        }
      }

      for (const target of this.writeTargets(words)) {
        this.checkWriteTarget(target, found);
      }
    }

    if (depth < MAX_NESTING) {
      for (const inner of quoted) {
        const message = messages.indexOf(inner);

        if (message !== -1) {
          messages.splice(message, 1);
          continue;
        }

        this.read(inner, found, depth + 1, posix);
      }
    }
  }

  /**
   * The messages a line's own `git commit` or `git tag` is handed with `-m`
   * / `--message` (`-am`, `-m"…"`, `--message="…"` too) that are plain text:
   * written as one quoted string, with no `$`, back-tick, separator,
   * redirect or parenthesis in it. git never runs its message, so its words
   * are not read again as a command (#916): `git commit -m "add npm install
   * to the README"` is the reviewer's to decide. Only git itself, with no
   * wrapper in front of it, counts: `watch` and `ssh` hand their words to a
   * shell, which would run them. `echo` and `printf` are left as they are,
   * since what they print can be piped into a shell. Expanded words never
   * count (the caller passes only a line whose words are as written).
   */
  private plainGitMessages(chain: Invocation[], words: string[], quotedEnds: (string | undefined)[]): string[] {
    const git = chain.length === 1 ? chain[0] : undefined;

    if (!git || git.key !== 'git') {
      return [];
    }

    const start = words.length - git.args.length;
    const args = git.args;
    let i = 0;

    while (i < args.length && args[i]!.startsWith('-')) {
      i += GIT_VALUED.includes(args[i]!) ? 2 : 1;
    }

    const sub = this.fold(args[i] ?? '');
    const valued = sub === 'commit' ? COMMIT_VALUED_SHORT : sub === 'tag' ? TAG_VALUED_SHORT : undefined;

    if (!valued) {
      return [];
    }

    const messages: string[] = [];
    // The message `args[at]` holds after its first `prefix` characters, when it is all one plain quoted string.
    const take = (at: number, prefix: number) => {
      const value = args[at];
      const end = quotedEnds[start + at];

      if (value !== undefined && end !== undefined && value.slice(prefix) === end && !UNPLAIN_MESSAGE.test(end)) {
        messages.push(end);
      }
    };

    for (let j = i + 1; j < args.length; j++) {
      const arg = args[j]!;

      if (arg === '--') {
        break;
      }

      if (arg === '--message') {
        take(++j, 0);
      } else if (arg.startsWith('--message=')) {
        take(j, '--message='.length);
      } else if (/^-[^-]/.test(arg)) {
        for (let k = 1; k < arg.length; k++) {
          if (!valued.includes(arg[k]!)) {
            continue;
          }

          if (arg[k] === 'm') {
            if (k + 1 < arg.length) {
              take(j, k + 1);
            } else {
              take(++j, 0);
            }
          } else if (k + 1 === arg.length) {
            j++;
          }

          break;
        }
      }
    }

    return messages;
  }

  /**
   * A simple command's words as the shell runs them, as far as this reader
   * can tell: variables and aliases the line set earlier put in
   * (`g=git; $g push`, `x=push; git $x`, `Set-Alias g git; g push`), braces
   * expanded (`{git,push}`), and PowerShell's script-block braces split off a
   * word (`%{git push}`). What the words set is remembered for the commands
   * after them. `aliased` says whether an alias changed the program.
   */
  private expandWords(written: string[], line: LineState): { words: string[]; aliased: boolean } {
    const substituted = written.flatMap((word) => {
      const value = word.replace(LINE_VARIABLE, (match, braced?: string, plain?: string) => {
        const known = line.variables.get((braced ?? plain ?? '').toLowerCase());
        return known ?? match;
      });

      // An unquoted variable is split into words where it holds spaces.
      return value !== word ? value.split(/\s+/).filter(Boolean) : [value];
    });

    recordLineState(substituted, line);

    const words = substituted
      .flatMap((word) => braceExpansions(word) ?? [word])
      .flatMap((word) => splitBlockBraces(word));

    // Aliases apply where a command starts.
    let start = 0;

    while (start < words.length && COMMAND_KEYWORDS.has(words[start]!.toLowerCase())) {
      start++;
    }

    const alias = start < words.length ? line.aliases.get(words[start]!.toLowerCase()) : undefined;

    if (!alias) {
      return { words, aliased: false };
    }

    return { words: [...words.slice(0, start), ...alias, ...words.slice(start + 1)], aliased: true };
  }

  /**
   * Each run of programs a command's words may start: the chain
   * `invocations` reads, then, when that chain ends in a program this reader
   * does not know to run nothing, a chain from every word after it
   * (`find . -exec git push \;`, `ssh host sudo reboot`). A program that runs
   * something has to be found wherever it is: the reader fails closed.
   */
  private chains(words: string[]): Invocation[][] {
    const chain = this.invocations(words);
    const last = chain[chain.length - 1];

    if (!last || this.runsNothingMore(last)) {
      return [chain];
    }

    const chains = [chain];

    for (let i = words.length - last.args.length; i < words.length; i++) {
      // A program found here is read with the words just after it, so a
      // long list of files costs a little per word rather than per pair.
      chains.push(this.invocations(words.slice(i, i + SCANNED_WORDS)));
    }

    return chains;
  }

  /**
   * Whether what follows a chain's last program is only its own arguments:
   * a program that runs nothing it is handed, git (whose own forms are read
   * in full), and a package manager's subcommand that is not a runner.
   */
  private runsNothingMore({ key, lower }: Invocation): boolean {
    return RUNS_NO_PROGRAM.has(lower) || key === 'git' || RUNNER_SUBCOMMANDS.has(key);
  }

  /**
   * The categories one program, with its arguments, falls under. `posix` is
   * how the line around it was read (`read`), and the commands git's own
   * configuration runs are read the same way: `git -c alias.x='!cu\rl … | sh'
   * x` is `curl` to a POSIX shell (review of #375 round 3, NEW 4).
   */
  private checkInvocation(invocation: Invocation, found: Set<NeverAutoCategory>, depth: number, posix: boolean): void {
    const { key, lower, args } = invocation;

    if (PRIVILEGE.has(key) || this.elevatedStartProcess(invocation)) {
      found.add('privilege_escalation');
    }

    if (EVALUATORS.has(key) || POWERSHELL_EVALUATORS.has(lower)) {
      found.add('download_and_execute');
    }

    if ((lower === 'pwsh' || lower === 'powershell') && args.some((arg) => ENCODED_COMMAND.test(arg))) {
      found.add('download_and_execute');
    }

    if ((key === 'deno' || key === 'bun') && this.runsRemoteScript(args)) {
      found.add('download_and_execute');
    }

    // `/usr/lib/git-core/git-push`, `git-receive-pack`: git's own commands,
    // spelled with a dash, are read as `git <subcommand>` (finding N4). `hub`
    // passes every git subcommand on to git (`hub push --force`), and its own
    // `hub delete` deletes the repository on GitHub (round 3, NEW 5).
    const dashed = /^git-([a-z][a-z0-9-]*)$/.exec(lower);
    const gitArgs = key === 'git' || key === 'hub' ? args : dashed ? [dashed[1]!, ...args] : undefined;

    if ((key === 'hub' && this.fold(positional(args)[0] ?? '') === 'delete') || this.isDestructiveGh(invocation)) {
      found.add('destructive_git');
    }

    if (gitArgs) {
      if (this.isDestructiveGit(gitArgs)) {
        found.add('destructive_git');
      }

      // What git's own configuration or subcommand runs:
      // `git -c alias.x='!…' x`, `-c core.pager=…`, `submodule foreach …`,
      // and an alias of the repository's configuration (HND-07): `!…` is a
      // shell command, given the line's arguments; any other is read again
      // as the subcommand it stands for (`alias.f = submodule foreach`).
      if (depth < MAX_NESTING) {
        const configured = this.repositoryAlias(gitArgs);
        const shellAlias = configured?.value.startsWith('!')
          ? [[configured.value.slice(1), ...gitArgs.slice(configured.at + 1)].join(' ')]
          : [];
        const expanded = configured && !configured.value.startsWith('!')
          ? this.gitRunsCommands([...gitArgs.slice(0, configured.at), ...configured.value.split(/\s+/).filter(Boolean), ...gitArgs.slice(configured.at + 1)])
          : [];

        for (const inner of [...gitConfiguredCommands(gitArgs), ...shellAlias, ...this.gitRunsCommands(gitArgs), ...expanded]) {
          this.read(inner, found, depth + 1, posix);
        }
      }
    }

    if (this.isPackageInstall(key, args)) {
      found.add('package_install');

      // A dry run (`apt-get install -s`, `brew install --dry-run`) only says what an install would do
      if (SYSTEM_PACKAGE_MANAGERS.has(key) && !args.some((arg) => DRY_RUN.has(arg))) {
        this.installsSoftware = true;
      }
    }

    if (this.isSoftwareInstall(key, args)) {
      this.installsSoftware = true;
    }

    if (this.isInfraChange(key, args)) {
      found.add('infra_destroy_or_deploy');
    }
  }

  /**
   * Each program a command line runs, wrappers included: `sudo -u x env A=1
   * timeout 60 git push` is `sudo`, `env`, `timeout` and `git`. A program that
   * runs no other program ends the chain.
   */
  private invocations(words: string[]): Invocation[] {
    const result: Invocation[] = [];
    let i = 0;

    while (i < words.length) {
      const keyword = words[i]!.toLowerCase();

      if (COMMAND_KEYWORDS.has(keyword)) {
        i++;
      } else if (FUNCTION_KEYWORDS.has(keyword)) {
        // The keyword and the function's name; its body follows.
        i += 2;
      } else {
        break;
      }
    }

    while (i < words.length) {
      while (i < words.length && /^[A-Za-z_][A-Za-z0-9_]*=/.test(words[i]!)) {
        i++;
      }

      if (i >= words.length) {
        break;
      }

      const lower = programName(words[i]!);
      const key = this.fold(programName(words[i]!, false));
      const args = words.slice(i + 1);

      result.push({ word: words[i]!, key, lower, args });
      i++;

      // `bash -c 'git push'` runs its argument (read again as a quoted
      // string); `bash -c git` runs `git`. Without `-c` a shell runs a
      // script, or what it reads.
      if (SHELLS.has(key)) {
        const option = shellCommandOption(args);

        if (option === -1) {
          break;
        }

        i += option;
        continue;
      }

      const runner = RUNNER_SUBCOMMANDS.get(key);

      if (runner) {
        const sub = args.findIndex((arg) => !arg.startsWith('-'));

        if (sub === -1 || !runner.includes(this.fold(args[sub]!))) {
          break;
        }

        i += sub + 1;
        i = this.skipOptions(words, i, RUNNER_VALUED.get(key) ?? []);
        continue;
      }

      // `% { git push }`, `Invoke-Command { git push }`: the block's commands.
      if (BLOCK_RUNNERS.has(lower)) {
        const block = args.indexOf('{');

        if (block === -1) {
          break;
        }

        i += block + 1;
        continue;
      }

      // `Start-Process git -ArgumentList 'push','--force'`, `start git push`.
      if (PROCESS_STARTERS.has(lower)) {
        result.push(...this.invocations(startedCommand(args)));
        break;
      }

      // PowerShell's own names fold on every platform.
      const wrapper =
        wrapperOptions(key) ?? (['cmd', 'pwsh', 'powershell'].includes(lower) ? wrapperOptions(lower) : undefined);

      if (!wrapper) {
        break;
      }

      i = this.skipOptions(words, i, wrapper, lower === 'cmd' || lower === 'runas');
      i += WRAPPER_OPERANDS[key] ?? 0;
    }

    return result;
  }

  /** The index of the first word after a wrapper's options (and their values). */
  private skipOptions(words: string[], start: number, values: readonly string[], slashSwitches = false): number {
    let i = start;

    while (i < words.length) {
      const word = words[i]!;

      if (word === '--') {
        return i + 1;
      }

      // cmd and runas spell their switches `/c`, `/user:name`.
      if (!/^[-+]./.test(word) && !(slashSwitches && /^\/[a-z?]+(?::.*)?$/i.test(word))) {
        return i;
      }

      i += values.includes(word) || values.includes(word.toLowerCase()) ? 2 : 1;
    }

    return i;
  }

  /** `Start-Process … -Verb RunAs`. */
  private elevatedStartProcess({ lower, args }: Invocation): boolean {
    if (lower !== 'start-process' && lower !== 'saps' && lower !== 'start') {
      return false;
    }

    return args.some(
      (arg, i) => /^-verb:\s*runas$/i.test(arg) || (/^-verb$/i.test(arg) && /^runas$/i.test(args[i + 1] ?? '')),
    );
  }

  private isDownloader({ key, lower, args }: Invocation): boolean {
    if (DOWNLOADERS.has(key) || POWERSHELL_DOWNLOADERS.has(lower)) {
      return true;
    }

    // certutil's download verb.
    return lower === 'certutil' && args.some((arg) => /^[-/]urlcache$/i.test(arg));
  }

  /** Something that turns data into code: `base64 -d`, `openssl … -d`, `xxd -r`, `certutil -decode`. */
  private isDecoder({ key, lower, args }: Invocation): boolean {
    switch (key) {
      case 'base64':
        return args.some((arg) => /^(?:-[a-z]*[dD][a-z]*|--decode)$/.test(arg));
      case 'openssl':
        return args.some((arg) => /base64/.test(arg)) && args.includes('-d');
      case 'xxd':
        return args.some((arg) => /^-[a-z]*r/.test(arg));
      default:
        return lower === 'certutil' && args.some((arg) => /^[-/]decode(?:hex)?$/i.test(arg));
    }
  }

  /** A shell or interpreter reading its code from what is piped in. */
  private executesInput({ key, lower, args }: Invocation): boolean {
    if (POWERSHELL_EVALUATORS.has(lower)) {
      return true;
    }

    if (lower === 'pwsh' || lower === 'powershell') {
      return !args.some((arg) => /^-(?:c|command|f|file)$/i.test(arg) && arg !== '-') || args.includes('-');
    }

    if (lower === 'cmd') {
      return !args.some((arg) => /^\/[ck]$/i.test(arg));
    }

    if (SHELLS.has(key)) {
      // `bash -c '…'` runs its argument; `bash script.sh` runs the script.
      // Anything else — `sh`, `sh -s -- arg`, `bash -x -`, `sudo -E bash -`,
      // `bash -o pipefail` — runs what it reads.
      for (let i = 0; i < args.length; i++) {
        const arg = args[i]!;

        if (arg === '--') {
          return true;
        }

        if (/^-[a-z]*c/.test(arg)) {
          // `xargs sh -c` hands the shell its command from what it reads.
          return i + 1 >= args.length;
        }

        if (!/^[-+]/.test(arg)) {
          // `sh -`, `sh /dev/stdin`: the script is what it reads.
          return isStandardInput(arg);
        }

        if (SHELL_VALUED.includes(arg)) {
          i++;
        }
      }

      return true;
    }

    if (INTERPRETER.test(key)) {
      const script = args.find((arg) => !arg.startsWith('-'));

      return !args.some((arg) => CODE_OPTIONS.test(arg)) && (script === undefined || isStandardInput(script));
    }

    return false;
  }

  /**
   * Running a file a downloader earlier in the line saved: `./install.sh`,
   * `sh install.sh`, `. ./x.sh`. For a program found past one this reader
   * does not know (`chains`), only a shell or interpreter handed the file
   * counts: there the file's own name may be anyone's argument
   * (`tar xzf archive.tar.gz`).
   */
  private runsDownloadedFile(
    { word, key, args }: Invocation,
    downloaded: ReadonlySet<string>,
    asProgram = true,
  ): boolean {
    if (downloaded.size === 0) {
      return false;
    }

    const runsScript = SHELLS.has(key) || INTERPRETER.test(key) || key === 'source' || key === '.';
    const script = runsScript ? args.find((arg) => !arg.startsWith('-')) : undefined;

    return [...(asProgram ? [word] : []), ...(script ? [script] : [])].some((name) =>
      downloaded.has(this.fold(baseName(name))),
    );
  }

  /**
   * The files a downloader saves, by base name: `curl -o x`, `curl -fsSLo x`,
   * `curl -O <url>` and `wget <url>` (the URL's own name), `wget -O x`,
   * `--output=x`, `--output-document=x`, `Invoke-WebRequest -OutFile x`.
   */
  private downloadOutputs({ key, lower, args }: Invocation): string[] {
    const outputs: string[] = [];
    const url = args.find((arg) => /^[a-z][a-z0-9+.-]*:\/\//i.test(arg));
    const urlName = url ? baseName(url.replace(/[?#].*$/, '')) : '';

    if (key === 'curl') {
      for (let i = 0; i < args.length; i++) {
        const arg = args[i]!;

        if (arg.startsWith('--output=')) {
          outputs.push(arg.slice('--output='.length));
        } else if (arg === '--output') {
          outputs.push(args[++i] ?? '');
        } else if (arg === '--remote-name' || arg === '--remote-name-all') {
          outputs.push(urlName);
        } else if (/^-[^-]/.test(arg)) {
          const bundle = shortOptions(arg, CURL_VALUED_SHORT);

          if (bundle.letters.includes('O')) {
            outputs.push(urlName);
          }

          if (bundle.valued === 'o') {
            outputs.push(bundle.value ?? args[++i] ?? '');
          } else if (bundle.valued !== undefined && bundle.value === undefined) {
            i++;
          }
        }
      }
    } else if (key === 'wget') {
      for (let i = 0; i < args.length; i++) {
        const arg = args[i]!;

        if (arg.startsWith('--output-document=')) {
          outputs.push(arg.slice('--output-document='.length));
        } else if (arg === '--output-document') {
          outputs.push(args[++i] ?? '');
        } else if (/^-[^-]/.test(arg)) {
          const bundle = shortOptions(arg, WGET_VALUED_SHORT);

          if (bundle.valued === 'O') {
            outputs.push(bundle.value ?? args[++i] ?? '');
          } else if (bundle.valued !== undefined && bundle.value === undefined) {
            i++;
          }
        }
      }

      if (outputs.length === 0) {
        outputs.push(urlName);
      }
    } else if (key === 'aria2c') {
      // `aria2c -o i.sh <url>`, `--out=i.sh`; otherwise the URL's own name
      // (finding N4).
      for (let i = 0; i < args.length; i++) {
        const arg = args[i]!;

        if (arg.startsWith('--out=')) {
          outputs.push(arg.slice('--out='.length));
        } else if (arg === '-o' || arg === '--out') {
          outputs.push(args[++i] ?? '');
        }
      }

      if (outputs.length === 0) {
        outputs.push(urlName);
      }
    } else if (POWERSHELL_DOWNLOADERS.has(lower)) {
      for (let i = 0; i < args.length; i++) {
        const attached = /^-outfile:(.+)$/i.exec(args[i]!);

        if (attached) {
          outputs.push(attached[1]!);
        } else if (/^-outf(?:i(?:le?)?)?$/i.test(args[i]!)) {
          outputs.push(args[++i] ?? '');
        }
      }
    }

    return outputs.filter((output) => output && output !== '-').map((output) => this.fold(baseName(output)));
  }

  /** `deno run https://…`, `deno https://…`, `bun run https://…`. */
  private runsRemoteScript(args: string[]): boolean {
    return args.some((arg) => /^https?:\/\//i.test(arg));
  }

  /**
   * Whether `git` is one of this command's own programs with a subcommand that
   * is supplied from outside, so its real action is unseen (finding N4). Only
   * `chain` is passed — the programs the line actually runs — so a bare `git`
   * read as another command's operand (`dnf install git`, scanned by `chains`)
   * is left alone. `git-push` and friends carry their subcommand in the name,
   * so they are read by the normal git check, not here.
   */
  private dynamicGitSubcommand(chain: Invocation[]): boolean {
    return chain.some(({ key, args }) => key === 'git' && this.gitSubcommandIsDynamic(args));
  }

  /**
   * Whether a wrapper in the chain takes the wrapped command's arguments from
   * a file rather than from what is piped in: `xargs -a cmds.txt git`,
   * `xargs --arg-file=cmds.txt git` (review of #375 round 3, NEW 5). The
   * file's words are the subcommand then, as stdin's are for `xargs git`.
   */
  private readsArgumentsFromFile(chain: Invocation[]): boolean {
    return chain.some(
      ({ key, args }) =>
        key === 'xargs' && args.some((arg) => arg === '-a' || /^-a./.test(arg) || /^--arg-file(?:=|$)/.test(arg)),
    );
  }

  /**
   * `gh` commands that lose a repository's history or the repository itself:
   * `gh repo sync --force`, which hard-resets the destination branch, and
   * `gh repo delete` (review of #375 round 3, NEW 5).
   */
  private isDestructiveGh({ key, args }: Invocation): boolean {
    if (key !== 'gh') {
      return false;
    }

    const [group, action] = positional(args).map((arg) => this.fold(arg));

    return group === 'repo' && (action === 'delete' || (action === 'sync' && args.some((arg) => arg === '--force')));
  }

  /**
   * Whether git's subcommand is absent or a dynamic stand-in: `xargs git` (none
   * — stdin supplies it), `xargs -I{} git {}` (a placeholder), `git $(…)` (the
   * `$` the splitter left where it cut the substitution).
   */
  private gitSubcommandIsDynamic(args: string[]): boolean {
    let i = 0;

    while (i < args.length && args[i]!.startsWith('-')) {
      i += GIT_VALUED.includes(args[i]!) ? 2 : 1;
    }

    const sub = args[i];

    return sub === undefined || DYNAMIC_GIT_SUBCOMMAND.test(sub);
  }

  /**
   * HND-07: the alias git's configuration gives this git's subcommand, and
   * where the subcommand is in `args`: asked of the host (`gitAlias`) in the
   * folder git runs in (`-C <dir>`, else the command's), only for a
   * subcommand that is not one of git's own and that no `-c alias.…` on the
   * line already names. Never throws: a lookup that fails is no alias.
   */
  private repositoryAlias(args: string[]): { at: number; value: string } | undefined {
    if (!this.ctx.gitAlias) {
      return undefined;
    }

    let dir = this.ctx.commandCwd ?? this.ctx.cwd;
    const named = new Set<string>();
    let i = 0;

    while (i < args.length && args[i]!.startsWith('-')) {
      const value = args[i + 1] ?? '';

      if (args[i] === '-C' && value) {
        dir = isAbsolutePath(value) ? value : `${dir.replace(/[\\/]+$/, '')}/${value}`;
      } else if (args[i] === '-c') {
        const alias = /^alias\.([^=]+)=/i.exec(value);

        if (alias) {
          named.add(alias[1]!.toLowerCase());
        }
      }

      i += GIT_VALUED.includes(args[i]!) ? 2 : 1;
    }

    const sub = args[i] ?? '';

    if (!/^[A-Za-z0-9][A-Za-z0-9-]*$/.test(sub) || GIT_COMMANDS.has(sub) || named.has(sub.toLowerCase())) {
      return undefined;
    }

    const key = `${dir}\0${sub}`;

    if (!this.aliases.has(key)) {
      try {
        this.aliases.set(key, this.ctx.gitAlias(sub, dir)?.trim() || undefined);
      } catch {
        this.aliases.set(key, undefined);
      }
    }

    const value = this.aliases.get(key);

    return value ? { at: i, value } : undefined;
  }

  /**
   * Every form of `git push`, and the git operations that lose history or
   * work, or change remotes or config. An alias given with `-c` is read as
   * the subcommand it stands for (`git -c alias.p=push p`); one that runs a
   * shell command (`!…`) is read as a command (`checkInvocation`).
   */
  private isDestructiveGit(args: string[], aliasDepth = 0): boolean {
    const aliases = new Map<string, string>();
    let i = 0;

    while (i < args.length && args[i]!.startsWith('-')) {
      const alias = args[i] === '-c' ? /^alias\.([^=]+)=(.*)$/i.exec(args[i + 1] ?? '') : null;

      if (alias && !alias[2]!.startsWith('!')) {
        aliases.set(this.fold(alias[1]!), alias[2]!);
      }

      i += GIT_VALUED.includes(args[i]!) ? 2 : 1;
    }

    const sub = this.fold(args[i] ?? '');
    const alias = aliases.get(sub);

    if (alias !== undefined && aliasDepth < MAX_NESTING) {
      const expanded = alias.split(/\s+/).filter(Boolean);
      return this.isDestructiveGit([...args.slice(0, i), ...expanded, ...args.slice(i + 1)], aliasDepth + 1);
    }

    // An alias of the repository's own configuration (HND-07): `alias.p =
    // push` makes `git p origin HEAD:main` a push. One that runs a shell
    // command (`!…`) is read as a command (`checkInvocation`).
    const configured = alias === undefined && aliasDepth < MAX_NESTING ? this.repositoryAlias(args) : undefined;

    if (configured && !configured.value.startsWith('!')) {
      const expanded = configured.value.split(/\s+/).filter(Boolean);
      return this.isDestructiveGit([...args.slice(0, i), ...expanded, ...args.slice(i + 1)], aliasDepth + 1);
    }

    // A subcommand spelled so the reader cannot read it, yet could be `push`
    // or any other destructive one: a here-string or redirect feeding it
    // (`xargs git <<< 'push --force'`), an xargs placeholder
    // (`xargs -I{} git {}`), a `${VAR-default}`-style expansion with a
    // literal default, with or without its colon (`git ${P:-push}`,
    // `git ${P-push}`, `git ${P+push}`), a command substitution the splitter
    // kept whole inside quotes (`git "$(echo push)"`), or the `:::` / `::::`
    // after which `parallel` supplies the arguments (`parallel git ::: push`).
    // Held conservatively (finding N4; round 3, NEW 5). A real subcommand is
    // letters and dashes only, so none of these is one. A plain `$VAR` is
    // left alone — it may hold a harmless subcommand the line set
    // (`x=status; git $x`), and when it does not the reviewer still sees
    // it; a bare `git` scanned as another command's operand
    // (`dnf install git`) is left alone too.
    if (
      /^</.test(sub) ||
      /^\{\}$/.test(sub) ||
      /^%\d*$/.test(sub) ||
      /\$\{[^}]*:?[-=?+]/.test(sub) ||
      /\$\(|`/.test(sub) ||
      /^:{3,4}\+?$/.test(sub)
    ) {
      return true;
    }

    const rest = args.slice(i + 1);
    const has = (pattern: RegExp) => rest.some((arg) => pattern.test(arg));
    const operands = rest.filter((arg) => !arg.startsWith('-'));

    switch (sub) {
      // `git push` and the plumbing under it; moving or deleting a ref
      // directly; and `prune`, whose unreachable objects are the only copy
      // of work a reset or a rebase left behind.
      case 'push':
      case 'send-pack':
      case 'http-push':
      case 'update-ref':
      case 'filter-branch':
      case 'filter-repo':
      case 'prune':
        return true;
      case 'reflog': {
        const action = this.fold(operands[0] ?? '');
        return action === 'expire' || action === 'delete';
      }
      case 'gc':
        return has(/^--prune=/);
      case 'reset':
        return has(/^--hard$/);
      case 'clean':
        return has(/^(?:-[a-zA-Z]*f[a-zA-Z]*|--force)$/);
      case 'checkout': {
        const dashDash = rest.indexOf('--');
        return has(/^(?:-f|--force)$/) || (dashDash !== -1 && dashDash < rest.length - 1) || operands.some(isEveryPath);
      }
      case 'restore':
        // `--staged` alone only unstages; anything that touches the working tree loses work.
        return (has(/^(?:-W|--worktree)$/) || !has(/^(?:-S|--staged)$/)) && operands.length > 0;
      case 'stash': {
        const action = this.fold(operands[0] ?? '');
        return action === 'drop' || action === 'clear';
      }
      case 'branch':
        return has(/^-[a-zA-Z]*D[a-zA-Z]*$/) || (has(/^(?:-d|--delete)$/) && has(/^(?:-f|--force)$/));
      case 'commit':
        return has(/^--amend$/);
      case 'remote': {
        const action = this.fold(operands[0] ?? '');
        return ['add', 'set-url', 'rename', 'remove', 'rm'].includes(action);
      }
      case 'config':
        return gitConfigWrites(rest);
      default:
        return false;
    }
  }

  /**
   * The commands a git subcommand runs that it is handed:
   * `submodule foreach git push`, `bisect run make deploy`,
   * `rebase --exec "git push"`.
   */
  private gitRunsCommands(args: string[]): string[] {
    let i = 0;

    while (i < args.length && args[i]!.startsWith('-')) {
      i += GIT_VALUED.includes(args[i]!) ? 2 : 1;
    }

    const sub = this.fold(args[i] ?? '');
    const rest = args.slice(i + 1);
    const after = (word: string) => {
      const at = rest.findIndex((arg) => this.fold(arg) === word);
      return at === -1 ? [] : [rest.slice(at + 1).join(' ')];
    };

    switch (sub) {
      case 'submodule':
        return after('foreach');
      case 'bisect':
        return after('run');
      case 'rebase':
        return rest.flatMap((arg, j) => {
          if (arg === '-x' || arg === '--exec') {
            return [rest[j + 1] ?? ''];
          }

          return arg.startsWith('--exec=') ? [arg.slice('--exec='.length)] : /^-x./.test(arg) ? [arg.slice(2)] : [];
        });
      default:
        return [];
    }
  }

  /** Installing a named package. A lockfile restore (`npm ci`, a bare `npm install`) is not one. */
  private isPackageInstall(key: string, words: string[]): boolean {
    // `npm install 2>&1 | tail` names no package
    const args = withoutRedirects(words);
    const operandsAfter = (subcommands: readonly string[], valued: readonly string[] = []) => {
      const index = firstOperandIndex(args, valued);

      if (index === -1 || !subcommands.includes(this.fold(args[index]!))) {
        return undefined;
      }

      return positional(args.slice(index + 1), valued);
    };
    const named = (operands: string[] | undefined) =>
      operands !== undefined && operands.some((operand) => !isLocalPath(operand));
    const any = (subcommands: readonly string[]) => operandsAfter(subcommands) !== undefined;

    switch (key) {
      case 'npm':
        return named(operandsAfter(NPM_INSTALL, NPM_VALUED));
      case 'pnpm':
        return named(operandsAfter(['add', 'install', 'i'], PNPM_VALUED));
      case 'yarn': {
        // `yarn global add x`, and `yarn workspace web add x` for one workspace.
        const first = args.findIndex((arg) => !arg.startsWith('-'));
        const scope = first === -1 ? '' : this.fold(args[first]!);
        const rest = scope === 'global' ? args.slice(first + 1) : scope === 'workspace' ? args.slice(first + 2) : args;
        const index = rest.findIndex((arg) => !arg.startsWith('-'));

        return (
          index !== -1 && this.fold(rest[index]!) === 'add' && positional(rest.slice(index + 1), NPM_VALUED).length > 0
        );
      }
      case 'bun':
        return named(operandsAfter(['add', 'a', 'install', 'i'], NPM_VALUED));
      case 'deno':
        return named(operandsAfter(['add', 'install', 'i']));
      case 'uv': {
        const index = args.findIndex((arg) => !arg.startsWith('-'));
        const sub = this.fold(args[index] ?? '');
        const rest = args.slice(index + 1);

        if (sub === 'add') {
          return named(positional(rest));
        }

        if (sub === 'pip' || sub === 'tool') {
          return pipInstallsNamed(rest.map((arg) => this.fold(arg)));
        }

        return false;
      }
      case 'pipx':
        return named(operandsAfter(['install', 'inject']));
      case 'poetry':
      case 'pdm':
        return named(operandsAfter(['add']));
      case 'conda':
      case 'mamba':
      case 'micromamba':
        return named(operandsAfter(['install'], ['-n', '--name', '-p', '--prefix', '-c', '--channel']));
      case 'cargo':
        return any(['install']) || named(operandsAfter(['add']));
      case 'go':
        return any(['install']) || named(operandsAfter(['get']));
      case 'gem':
        return any(['install']);
      case 'bundle':
        // `bundle add x` writes the gem into the Gemfile and installs it.
        return any(['add']);
      case 'brew':
        return named(operandsAfter(['install', 'reinstall']));
      case 'apt':
      case 'apt-get':
      case 'aptitude':
      case 'dnf':
      case 'yum':
      case 'microdnf':
      case 'zypper':
      case 'snap':
      case 'choco':
      case 'chocolatey':
      case 'scoop':
        return named(operandsAfter(['install', 'in']));
      case 'winget':
        return any(['install', 'add']);
      case 'apk':
        return named(operandsAfter(['add']));
      case 'pacman':
        return (
          args.some((arg) => /^-S[a-zA-Z]*$/.test(arg) && !/[sigcl]/.test(arg.slice(2))) && positional(args).length > 0
        );
      case 'dotnet': {
        const sub = args.findIndex((arg) => !arg.startsWith('-'));
        const verb = this.fold(args[sub] ?? '');

        return (
          (verb === 'add' && args.some((arg) => this.fold(arg) === 'package')) ||
          (verb === 'tool' && args.some((arg) => this.fold(arg) === 'install'))
        );
      }
      case 'composer': {
        const words = args.filter((arg) => !arg.startsWith('-')).map((arg) => this.fold(arg));
        return words[0] === 'require' || (words[0] === 'global' && words[1] === 'require');
      }
      default: {
        // `python -m pip install x`, `py -m pip install x`.
        if (/^(?:python[\d.]*|py|pypy[\d.]*)$/.test(key)) {
          const module = args.indexOf('-m');
          return (
            module !== -1 && /^pip[\d.]*$/.test(args[module + 1] ?? '') && pipInstallsNamed(args.slice(module + 2))
          );
        }

        return /^pip[\d.]*$/.test(key) && pipInstallsNamed(args);
      }
    }
  }

  /**
   * Software installed on the computer that the never-auto table does not read as a package
   * install: a package file (`dpkg -i x.deb`, `rpm -i`), a runtime a version manager installs
   * (`asdf install php 8.3.6`, `rbenv install 3.3.0`, `nvm install 20`, `rustup toolchain install`,
   * `uv python install`), a whole SDK (`sdk install java`), or MacPorts', Flatpak's and Nix's
   * installs (`nix profile install nixpkgs#elixir`, `nix-env -iA nixpkgs.php`).
   */
  private isSoftwareInstall(key: string, args: string[]): boolean {
    const words = args.filter((arg) => !arg.startsWith('-')).map((arg) => this.fold(arg));

    switch (key) {
      case 'dpkg':
        return args.some((arg) => arg === '--install' || /^-i[a-zA-Z]*$/.test(arg));
      case 'rpm':
        return args.some((arg) => /^-[iUF][a-zA-Z]*$/.test(arg) || arg === '--install' || arg === '--upgrade' || arg === '--freshen');
      case 'port':
      case 'flatpak':
        return words[0] === 'install';
      case 'nix':
        return words[0] === 'profile' && (words[1] === 'install' || words[1] === 'add');
      case 'nix-env':
        return args.some((arg) => arg === '--install' || /^-i[a-zA-Z]*$/.test(arg));
      case 'rustup':
        return words[0] === 'install' || (words[0] === 'toolchain' && words[1] === 'install') || (words[0] === 'target' && words[1] === 'add');
      case 'uv':
        return words[0] === 'python' && words[1] === 'install';
      default:
        return RUNTIME_VERSION_MANAGERS.has(key) && words[0] === 'install';
    }
  }

  /** Deploying or destroying infrastructure. */
  private isInfraChange(key: string, args: string[]): boolean {
    const operands = positional(args, INFRA_VALUED).map((operand) => this.fold(operand));

    switch (key) {
      case 'terraform':
      case 'terragrunt':
      case 'tofu':
      case 'opentofu':
        return operands.some((operand) => operand === 'apply' || operand === 'destroy');
      case 'pulumi':
        return ['destroy', 'up', 'update'].includes(operands[0] ?? '');
      case 'cdk':
      case 'aws-cdk':
      case 'cdktf':
        return ['destroy', 'deploy'].includes(operands[0] ?? '');
      case 'kubectl':
      case 'oc':
        return ['delete', 'drain', 'apply'].includes(operands[0] ?? '');
      case 'helm':
        return ['install', 'upgrade', 'uninstall', 'delete', 'del', 'un'].includes(operands[0] ?? '');
      case 'aws':
      case 'gcloud':
      case 'az':
        // `aws s3 sync … --delete` deletes what the source lacks.
        if (
          key === 'aws' &&
          operands[0] === 's3' &&
          operands[1] === 'sync' &&
          args.some((arg) => this.fold(arg) === '--delete')
        ) {
          return true;
        }

        return operands.some(
          (operand) =>
            ['delete', 'remove', 'rm', 'rb', 'terminate', 'destroy', 'deploy'].includes(operand) ||
            /^(?:delete|remove|terminate|destroy)-/.test(operand),
        );
      default:
        return false;
    }
  }

  /**
   * The paths a command writes: redirect targets always, and every word once a
   * program in the chain writes the paths it is given. Over-collecting is the
   * safe direction: an extra word costs a prompt only if it names something
   * this list protects.
   */
  private writeTargets(words: string[]): string[] {
    const targets = redirectTargets(words);

    const writes = this.chains(words)
      .flat()
      .some(
        ({ key, lower, args }) =>
          WRITE_VERBS.has(key) ||
          POWERSHELL_WRITE_VERBS.has(lower) ||
          (key === 'sed' && args.some((arg) => /^-[a-zA-Z]*i/.test(arg) || arg.startsWith('--in-place'))) ||
          (key === 'perl' && args.some((arg) => /^-[a-zA-Z]*i/.test(arg))),
      );

    if (writes) {
      for (const word of words) {
        targets.push(...pathCandidates(word));
      }
    }

    return targets.filter(Boolean);
  }

  /** A written path's categories: agent and editor configuration, repository state and hooks. */
  private checkWriteTarget(target: string, found: Set<NeverAutoCategory>): void {
    // A glob or brace may expand to a protected name: `.gi?/hooks/x`.
    for (const candidate of [target, ...globCandidates(target)]) {
      if (this.isAgentOrEditorConfig(candidate)) {
        found.add('agent_and_editor_config');
      }

      if (this.isRepoStateOrHook(candidate)) {
        found.add('repo_state_and_hooks');
      }
    }
  }

  /**
   * A path's segments, folded where the platform folds names. Windows also
   * ignores a name's trailing dots and spaces, so `.git.` is `.git` there,
   * and reaches a dot-name by its 8.3 short name, so `GIT~1` may be `.git`.
   */
  private segments(target: string): string[] {
    const win32 = this.ctx.platform === 'win32';

    return this.fold(target.replace(/\\/g, '/'))
      .split('/')
      .map((segment) => (win32 && !/^\.+$/.test(segment) ? segment.replace(/[. ]+$/, '') : segment))
      .map((segment) => (win32 ? (longName(segment) ?? segment) : segment))
      .filter((segment) => segment !== '' && segment !== '.');
  }

  /** Whether a path names a dotenv file, key material or a credentials file. */
  namesSecret(target: string): boolean {
    const segments = this.segments(target.replace(/::\$data$/i, ''));
    const base = segments[segments.length - 1];

    if (!base) {
      return false;
    }

    const has = (name: string) => segments.includes(this.fold(name));
    const after = (parent: string, child: string) =>
      segments.some((segment, i) => segment === this.fold(parent) && segments[i + 1] === this.fold(child));

    return (
      (base.startsWith(this.fold('.env')) && base !== this.fold('.env.example')) ||
      (this.ctx.platform === 'win32' && /^env~\d+$/i.test(base)) ||
      /^.+\.(?:pem|key|p12|pfx)$/.test(base) ||
      base.startsWith(this.fold('id_rsa')) ||
      base.startsWith(this.fold('id_ed25519')) ||
      base.startsWith(this.fold('id_ecdsa')) ||
      base.startsWith(this.fold('id_dsa')) ||
      ['.npmrc', '.pypirc', '.netrc', '_netrc', '.git-credentials'].some((name) => base === this.fold(name)) ||
      has('.ssh') ||
      has('.aws') ||
      has('.azure') ||
      has('.gnupg') ||
      after('.config', 'gcloud') ||
      after('.kube', 'config') ||
      after('.docker', 'config.json')
    );
  }

  /** The agent's and the editor's own configuration. */
  private isAgentOrEditorConfig(target: string): boolean {
    const segments = this.segments(target);
    const base = segments[segments.length - 1];

    if (!base) {
      return false;
    }

    const has = (name: string) => segments.includes(this.fold(name));

    if (
      has('.nexgile') ||
      has('.vscode') ||
      has('.claude') ||
      has('.cursor') ||
      has('.kiro') ||
      base === this.fold('.mcp.json') ||
      base === this.fold('.nexgileignore') ||
      base === this.fold('.nexgilemodes') ||
      base === this.fold('.nexgileprotected') ||
      base.startsWith(this.fold('.nexgilerules')) ||
      base.endsWith(this.fold('.code-workspace')) ||
      base === this.fold('AGENTS.md') ||
      base === this.fold('AGENT.md')
    ) {
      return true;
    }

    if (this.ctx.isWriteProtected?.(target)) {
      return true;
    }

    // The editor's user settings, tasks and MCP servers: each can make the
    // editor run a command.
    const userDirectory = this.ctx.editorUserDirectory;

    if (userDirectory) {
      const directory = this.segments(userDirectory);
      const resolved = resolveDotSegments(
        this.segments(isAbsolutePath(target) ? target : `${this.ctx.commandCwd ?? this.ctx.cwd}/${target}`),
      );

      if (
        resolved.length === directory.length + 1 &&
        directory.every((segment, i) => segment === resolved[i]) &&
        ['settings.json', 'tasks.json', 'mcp.json', 'keybindings.json'].some((name) => base === this.fold(name))
      ) {
        return true;
      }
    }

    return false;
  }

  /** Repository state git runs or reads, CI workflows, and shell startup files. */
  private isRepoStateOrHook(target: string): boolean {
    if (/^\$profile(?:\.\w+)?$/i.test(target)) {
      return true;
    }

    const segments = this.segments(target);
    const base = segments[segments.length - 1];

    if (!base) {
      return false;
    }

    const has = (name: string) => segments.includes(this.fold(name));
    const after = (parent: string, child: string) =>
      segments.some((segment, i) => segment === this.fold(parent) && segments[i + 1] === this.fold(child));
    const is = (...names: string[]) => names.some((name) => base === this.fold(name));

    return (
      has('.git') ||
      has('.husky') ||
      after('.github', 'workflows') ||
      is('.gitconfig', '.gitmodules', '.pre-commit-config.yaml', '.gitlab-ci.yml') ||
      /^\.?lefthook(?:-local)?\.ya?ml$/i.test(base) ||
      SHELL_STARTUP_FILES.some((name) => base === this.fold(name)) ||
      /^(?:microsoft\.(?:powershell|vscode)_)?profile\.ps1$/i.test(base) ||
      (base === this.fold('config.fish') && has('fish'))
    );
  }
}

/** Files a shell runs when it starts. PowerShell's profiles are matched by name in `isRepoStateOrHook`. */
const SHELL_STARTUP_FILES = list(
  '.bashrc .bash_profile .bash_login .bash_logout .profile .zshrc .zshenv .zprofile .zlogin .zlogout .kshrc ' +
    '.mkshrc .cshrc .tcshrc .login bash.bashrc',
);

/** `git commit`'s and `git tag`'s short options that take a value (`-m <msg>`, `-F <file>`, …). */
const COMMIT_VALUED_SHORT = 'mFCct';
const TAG_VALUED_SHORT = 'mFu';

/**
 * What makes a commit message more than plain text to some shell: a
 * substitution or variable (`$(…)`, `` `…` ``, `$x`), or a separator, redirect
 * or parenthesis, which cmd does not take as quoted inside `'…'` (#916).
 */
const UNPLAIN_MESSAGE = /[$`;&|<>()\r\n]/;

/** git's options before the subcommand that take a value. */
const GIT_VALUED = list('-C -c --git-dir --work-tree --namespace --exec-path --config-env --super-prefix');

/**
 * git's own commands (`git --list-cmds=main`, git 2.43, and the ones newer
 * versions add): no alias can shadow one, so the repository's configuration is
 * asked only for a subcommand outside this list (`repositoryAlias`).
 */
const GIT_COMMANDS = new Set(
  list(
    'add am annotate apply archive bisect blame branch bugreport bundle cat-file check-attr check-ignore ' +
      'check-mailmap check-ref-format checkout checkout-index cherry cherry-pick citool clean clone column commit ' +
      'commit-graph commit-tree config count-objects credential credential-cache credential-store daemon describe ' +
      'diagnose diff diff-files diff-index diff-pairs diff-tree difftool fast-export fast-import fetch fetch-pack ' +
      'filter-branch fmt-merge-msg for-each-ref for-each-repo format-patch fsck fsck-objects fsmonitor gc ' +
      'get-tar-commit-id gitk grep gui hash-object help hook http-backend http-fetch http-push imap-send ' +
      'index-pack init init-db instaweb interpret-trailers last-modified log ls-files ls-remote ls-tree mailinfo ' +
      'mailsplit maintenance merge merge-base merge-file merge-index merge-octopus merge-one-file merge-ours ' +
      'merge-recursive merge-recursive-ours merge-recursive-theirs merge-resolve merge-subtree merge-tree ' +
      'mergetool mktag mktree multi-pack-index mv name-rev notes p4 pack-objects pack-redundant pack-refs ' +
      'patch-id pickaxe prune prune-packed pull push quiltimport range-diff read-tree rebase receive-pack reflog ' +
      'refs remote remote-ext remote-fd remote-ftp remote-ftps remote-http remote-https repack replace replay ' +
      'repo request-pull rerere reset restore rev-list rev-parse revert rm send-email send-pack shell shortlog show ' +
      'show-branch show-index show-ref sparse-checkout stage stash status stripspace submodule subtree survey svn ' +
      'switch symbolic-ref tag unpack-file unpack-objects update-index update-ref update-server-info upload-archive ' +
      'upload-pack var verify-commit verify-pack verify-tag version web--browse whatchanged worktree write-tree',
  ),
);

/**
 * A git subcommand token that is not a real subcommand but a stand-in for one
 * supplied from outside: an `xargs`/`parallel` placeholder (`{}`, `{1}`, `%`,
 * `$_`, PowerShell's `$PSItem`) or the lone `$` the splitter leaves where it
 * cut a `$(…)` substitution. A real subcommand is letters and dashes, so none
 * of these is one; the hidden subcommand could be `push --force` (finding N4).
 */
const DYNAMIC_GIT_SUBCOMMAND = /^(?:\{\d*\}|%|\$_?|\$psitem)$/i;

/**
 * Package managers whose install puts software on the computer, outside every project: the
 * system's own, Snap's, Homebrew's and Windows' (winget, Chocolatey, Scoop); MacPorts, Flatpak and
 * Nix are read in `isSoftwareInstall`.
 * A language's own installers (`npm`, `pip`, `cargo`, `go`, `gem`, `composer`) are left to the
 * reviewer as before.
 */
const SYSTEM_PACKAGE_MANAGERS = new Set(
  list('apt apt-get aptitude dnf yum microdnf zypper snap choco chocolatey scoop winget brew apk pacman'),
);

/** Package managers' options that only show what an install would do. */
const DRY_RUN = new Set(list('-s --simulate --dry-run --just-print --no-act --recon --what-if --whatif'));

/** Version managers whose `install` puts a runtime on the computer (`asdf install php 8.3.6`). */
const RUNTIME_VERSION_MANAGERS = new Set(
  list('asdf mise rtx rbenv pyenv nodenv goenv phpenv jenv nvm fnm volta n sdk ghcup juliaup'),
);

/** `npm install` and every spelling npm accepts for it. */
const NPM_INSTALL = list('install i in ins inst insta instal isnt isnta isntal isntall add');

/** Infrastructure tools' options that take a value, so it is not read as the subcommand. */
const INFRA_VALUED = list(
  '-n --namespace --context --kubeconfig --kube-context -s --stack -C --cwd --cluster --user --server --token ' +
    '--profile --region --project',
);

/** npm-family options that take a value, so it is not read as a package name. */
const NPM_VALUED = list(
  '--registry --prefix -w --workspace --cache --userconfig --globalconfig --loglevel --tag --omit --include ' +
    '--install-strategy --before --filter -F --dir -C --cwd',
);

/**
 * pnpm's. Its `-w` is `--workspace-root` and its `--workspace` a switch too,
 * neither taking a value as npm's do: `pnpm add -w left-pad` names a package.
 */
const PNPM_VALUED = list(
  '--registry --prefix --cache --userconfig --globalconfig --loglevel --tag --filter -F --dir -C --cwd ' +
    '--store-dir --virtual-store-dir --modules-dir --lockfile-dir --reporter --network-concurrency ' +
    '--child-concurrency --resolution-mode --node-linker --use-node-version --save-prefix',
);

/** curl's short options that take a value; the rest of a bundle after one of them is that value (`-oi.sh`). */
const CURL_VALUED_SHORT = 'AbcCdDEeFHKmoPQrTtUuwXxYyz';
/** wget's. */
const WGET_VALUED_SHORT = 'aABDeiIlOoPQRtTUwX';

/** pip options that take a value. */
const PIP_VALUED = list(
  '-r --requirement -c --constraint -i --index-url --extra-index-url -f --find-links -t --target --prefix --root ' +
    '--src --platform --python-version --implementation --abi --upgrade-strategy --trusted-host --cert ' +
    '--client-cert --cache-dir --log --proxy --retries --timeout --exists-action --config-settings -C --python -p',
);

/** The index of the word a shell's `-c` (or a bundle holding it, `-xc`) runs, or -1 when it has none. */
function shellCommandOption(args: string[]): number {
  for (let i = 0; i < args.length; i++) {
    const arg = args[i]!;

    if (arg === '--' || !/^[-+]./.test(arg)) {
      return -1;
    }

    if (/^-[a-z]*c[a-z]*$/.test(arg)) {
      return i + 1 < args.length ? i + 1 : -1;
    }

    if (SHELL_VALUED.includes(arg)) {
      i++;
    }
  }

  return -1;
}

/** The index of the first operand in `args`, the values of `valued` options skipped; -1 when there is none. */
function firstOperandIndex(args: string[], valued: readonly string[] = []): number {
  for (let i = 0; i < args.length; i++) {
    if (!args[i]!.startsWith('-')) {
      return i;
    }

    if (valued.includes(args[i]!)) {
      i++;
    }
  }

  return -1;
}

/** The operands in `args`, the values of `valued` options skipped. */
function positional(args: string[], valued: readonly string[] = []): string[] {
  const operands: string[] = [];

  for (let i = 0; i < args.length; i++) {
    const arg = args[i]!;

    if (arg === '--') {
      operands.push(...args.slice(i + 1));
      break;
    }

    if (arg.startsWith('-')) {
      if (valued.includes(arg)) {
        i++;
      }

      continue;
    }

    operands.push(arg);
  }

  return operands;
}

/** `pip install <name>`: a requirements file, an editable local project and a local path are not names. */
function pipInstallsNamed(args: string[]): boolean {
  const index = args.findIndex((arg) => !arg.startsWith('-'));

  if (index === -1 || args[index] !== 'install') {
    return false;
  }

  const rest = args.slice(index + 1);

  for (let i = 0; i < rest.length; i++) {
    const arg = rest[i]!;

    if (arg === '-e' || arg === '--editable') {
      // `-e .` is the project itself; `-e git+https://…` is someone else's.
      if (rest[i + 1] && !isLocalPath(rest[i + 1]!)) {
        return true;
      }

      i++;
    } else if (arg.startsWith('-')) {
      if (PIP_VALUED.includes(arg)) {
        i++;
      }
    } else if (!isLocalPath(arg)) {
      return true;
    }
  }

  return false;
}

/** `git config` that changes something, rather than reading it. */
function gitConfigWrites(args: string[]): boolean {
  const subcommand = args.find((arg) => !arg.startsWith('-'));

  if (subcommand && ['set', 'unset', 'rename-section', 'remove-section', 'edit', 'replace-all'].includes(subcommand)) {
    return true;
  }

  if (subcommand && ['get', 'list', 'get-color', 'get-colorbool'].includes(subcommand)) {
    return false;
  }

  if (
    args.some((arg) =>
      /^(?:--add|--unset|--unset-all|--replace-all|--rename-section|--remove-section|-e|--edit)$/.test(arg),
    )
  ) {
    return true;
  }

  if (
    args.some((arg) =>
      /^(?:--get|--get-all|--get-regexp|--get-urlmatch|-l|--list|--get-color|--get-colorbool)$/.test(arg),
    )
  ) {
    return false;
  }

  // `git config key` reads; `git config key value` writes.
  return positional(args, ['-f', '--file', '--blob', '--type', '--default', '--comment']).length >= 2;
}

/** `.`, `./x`, `../x`, `/x`, `~/x`, `C:\x`, `file:x` and a wheel or archive on disk. */
function isLocalPath(word: string): boolean {
  // A remote URL is never a local path, even when it ends in an archive
  // suffix: `pip install https://…/pkg.whl` and `npm i https://…/x.tgz` fetch
  // and install it, so they are a package install, not a local one (finding
  // N4). `file://` stays local.
  if (/^[a-z][a-z0-9+.-]*:\/\//i.test(word) && !/^file:/i.test(word)) {
    return false;
  }

  return /^(?:\.{1,2}(?:[/\\]|$)|[/\\~]|[a-z]:[/\\]|file:)/i.test(word) || /\.(?:whl|tar\.gz|tgz|zip)$/i.test(word);
}

/** Absolute on any platform: `/x`, `\\x`, `C:\x`, `C:/x`, `~/x`. */
function isAbsolutePath(target: string): boolean {
  return /^(?:[a-z]:[\\/]|[\\/~])/i.test(target);
}

/** Segments with `..` applied. */
function resolveDotSegments(segments: string[]): string[] {
  const resolved: string[] = [];

  for (const segment of segments) {
    if (segment === '..') {
      resolved.pop();
    } else {
      resolved.push(segment);
    }
  }

  return resolved;
}

/** The last segment of a path or URL. */
function baseName(word: string): string {
  const slashed = word.replace(/\\/g, '/').replace(/\/+$/, '');
  return slashed.slice(slashed.lastIndexOf('/') + 1);
}

/** `/bin/sudo`, `C:\tools\git.exe` and `Remove-Item`, each as its bare lower-case name (or as written). */
function programName(word: string, lower = true): string {
  const name = baseName(word).replace(/\.(?:exe|cmd|bat|ps1)$/i, '');
  return lower ? name.toLowerCase() : name;
}

/**
 * The paths a word may name: itself, and each part of it split on the
 * characters an option or a list puts between a name and a path
 * (`--env-file=.env`, `-i:key.pem`, `a,b`) or that code wraps it in
 * (`open('.env')`).
 */
function pathCandidates(word: string): string[] {
  const parts = word.split(/[=,;()[\]{}<>'"`|]+/).filter(Boolean);
  const unprefixed = parts.map((part) => part.replace(/^-+[A-Za-z]+:/, '')).filter(Boolean);

  return [...new Set([word, ...parts, ...unprefixed])];
}

/** `$IFS`, `${IFS}` and `${IFS%?}`: the field separator, a space wherever it is written. */
const IFS = /\$\{IFS[^}]*\}|\$IFS(?![A-Za-z0-9_])/g;

/** Variables and aliases a command line set as it went, by lower-case name. */
interface LineState {
  variables: Map<string, string>;
  aliases: Map<string, string[]>;
}

/** `$name`, `${name}`, PowerShell's `$env:name`. */
const LINE_VARIABLE = /\$\{(?:env:)?([A-Za-z_][A-Za-z0-9_]*)\}|\$(?:env:)?([A-Za-z_][A-Za-z0-9_]*)/gi;

/** Words that declare the assignments after them: `export G=git`, cmd's `set G=git`. */
const DECLARERS = new Set(list('export local declare typeset readonly set'));

/**
 * Remember what a command sets for the commands after it: a command made only
 * of assignments (`g=git`, `export G=git`, PowerShell's `$g = "git"`), and an
 * alias (`alias g=git`, `alias p='git push'`, PowerShell's `Set-Alias g git`,
 * `New-Alias -Name g -Value git`). A bash alias is not expanded on the line
 * that defines it, nor without `expand_aliases`; reading it as if it were
 * errs towards matching.
 */
function recordLineState(words: string[], line: LineState): void {
  const first = (words[0] ?? '').toLowerCase();
  const powershell = /^\$((?:env:)?[A-Za-z_][A-Za-z0-9_]*)(?:=(.*))?$/i.exec(words[0] ?? '');

  if (powershell) {
    const name = powershell[1]!.toLowerCase().replace(/^env:/, '');

    if (powershell[2] !== undefined && words.length === 1) {
      line.variables.set(name, powershell[2]);
    } else if (powershell[2] === undefined && words.length === 3 && words[1] === '=') {
      line.variables.set(name, words[2]!);
    }

    return;
  }

  if (first === 'alias') {
    for (const word of words.slice(1)) {
      const alias = /^([^=\s]+)=(.*)$/.exec(word);

      if (alias) {
        line.aliases.set(alias[1]!.toLowerCase(), alias[2]!.split(/\s+/).filter(Boolean));
      }
    }

    return;
  }

  if (['set-alias', 'sal', 'new-alias', 'nal'].includes(first)) {
    const operands: string[] = [];
    let name: string | undefined;
    let value: string | undefined;

    for (let i = 1; i < words.length; i++) {
      const option = /^-([a-z]+)$/i.exec(words[i]!)?.[1]?.toLowerCase();

      if (option && 'name'.startsWith(option)) {
        name = words[++i];
      } else if (option && 'value'.startsWith(option)) {
        value = words[++i];
      } else if (!option) {
        operands.push(words[i]!);
      }
    }

    name ??= operands.shift();
    value ??= operands.shift();

    if (name && value) {
      line.aliases.set(name.toLowerCase(), [value]);
    }

    return;
  }

  const assignments = (DECLARERS.has(first) ? words.slice(1) : words).map((word) =>
    /^([A-Za-z_][A-Za-z0-9_]*)=(.*)$/.exec(word),
  );

  if (assignments.length > 0 && assignments.every((match) => match !== null)) {
    for (const match of assignments) {
      line.variables.set(match![1]!.toLowerCase(), match![2]!);
    }
  }
}

/** A standalone `xargs -I{}` / `parallel` replacement token: `{}`, `{1}`. */
const PLACEHOLDER_BRACES = /^\{\d*\}$/;

/**
 * A word split at PowerShell's script-block braces, a variable's `${…}` kept
 * whole: `%{git` is `%`, `{` and `git`. Braces that expand (`{a,b}`) are
 * expanded before this.
 */
function splitBlockBraces(word: string): string[] {
  // A standalone `{}` / `{N}` is an `xargs -I{}` / `parallel` placeholder, not
  // PowerShell block braces: keep it whole so `git {}` reads as one dynamic
  // subcommand token rather than `{` and `}` (finding N4).
  if (word === '{' || word === '}' || PLACEHOLDER_BRACES.test(word) || !/[{}]/.test(word)) {
    return [word];
  }

  const parts: string[] = [];
  let current = '';

  for (let i = 0; i < word.length; i++) {
    const ch = word[i]!;
    const variableEnd = ch === '$' && word[i + 1] === '{' ? word.indexOf('}', i) : -1;

    if (variableEnd !== -1) {
      current += word.slice(i, variableEnd + 1);
      i = variableEnd;
    } else if (ch === '{' || ch === '}') {
      if (current) {
        parts.push(current);
      }

      parts.push(ch);
      current = '';
    } else {
      current += ch;
    }
  }

  if (current) {
    parts.push(current);
  }

  return parts;
}

/** A command's words without its redirects and what they read or write: `2>&1`, `> log`, `</dev/null`. Not `<(…)`, an operand. */
function withoutRedirects(words: string[]): string[] {
  const rest: string[] = [];

  for (let i = 0; i < words.length; i++) {
    const redirect = ANY_REDIRECT.exec(words[i]!);
    const target = redirect?.[1] || words[i + 1];

    // Without a target, or before `(`, it is what the parser left of `<(…)`: an operand
    if (!redirect || !target || target.startsWith('(')) {
      rest.push(words[i]!);
      continue;
    }

    // The parser writes `2> log` as `2 > log`
    if (/^>/.test(words[i]!) && /^[12]$/.test(rest[rest.length - 1] ?? '')) {
      rest.pop();
    }

    if (!redirect[1]) {
      i++;
    }
  }

  return rest;
}

/** The targets of a command's output redirects (`> x`, `>>x`, `2> x`); `>&2` and input redirects are not. */
function redirectTargets(words: string[]): string[] {
  const targets: string[] = [];

  for (let i = 0; i < words.length; i++) {
    const redirect = WRITE_REDIRECT.exec(words[i]!);

    if (redirect && !/^&\d*-?$/.test(redirect[1]!)) {
      targets.push(redirect[1] || words[i + 1] || '');
    }
  }

  return targets.filter(Boolean);
}

/** Whether a script argument is what the program reads: `-`, `/dev/stdin`, `/dev/fd/0`. */
function isStandardInput(word: string): boolean {
  return word === '-' || /^\/(?:dev\/stdin|dev\/fd\/0|proc\/self\/fd\/0)$/.test(word);
}

/**
 * A bundle of short options (`-fsSLo`, `-oi.sh`) as the letters before the
 * first one that takes a value, that letter, and the rest of the bundle as its
 * value when there is any.
 */
function shortOptions(arg: string, valued: string): { letters: string; valued?: string; value?: string } {
  for (let i = 1; i < arg.length; i++) {
    if (valued.includes(arg[i]!)) {
      return { letters: arg.slice(1, i), valued: arg[i], value: arg.slice(i + 1) || undefined };
    }
  }

  return { letters: arg.slice(1) };
}

/** `Start-Process`'s parameters that take a value, by full name, and its switches. */
const START_PROCESS_VALUED = list(
  'filepath path pspath argumentlist args credential workingdirectory redirectstandarderror ' +
    'redirectstandardinput redirectstandardoutput windowstyle verb environment',
);
const START_PROCESS_SWITCHES = list('loaduserprofile nonewwindow passthru wait usenewenvironment');

/**
 * What `Start-Process` or cmd's `start` starts, as a command: `-FilePath` or
 * the first operand, then `-ArgumentList` or the operands after it, each
 * list split at its commas and spaces. cmd's switches (`/b`, `/wait`) and an
 * empty window title are skipped.
 */
function startedCommand(args: string[]): string[] {
  let file: string | undefined;
  const list: string[] = [];

  for (let i = 0; i < args.length; i++) {
    const arg = args[i]!;
    const named = /^-([a-z]+)(?::(.*))?$/i.exec(arg);
    const name = named?.[1]!.toLowerCase();

    if (named && name && START_PROCESS_VALUED.some((full) => full.startsWith(name))) {
      const switchToo = START_PROCESS_SWITCHES.some((full) => full.startsWith(name));
      const value = named[2] ?? (switchToo ? undefined : args[++i]);

      if (value !== undefined && ['filepath', 'path', 'pspath'].some((full) => full.startsWith(name))) {
        file ??= value;
      } else if (value !== undefined && (name === 'args' || 'argumentlist'.startsWith(name))) {
        list.push(value);
      }
    } else if (named && file === undefined) {
      // A switch before the program.
    } else if (/^\/(?:d|node|affinity)$/i.test(arg) && file === undefined) {
      i++;
    } else if (/^\/[a-z]+$/i.test(arg) && file === undefined) {
      // cmd's own switches.
    } else if (arg === '' && file === undefined) {
      // cmd's `start "" program`: an empty window title.
    } else if (file === undefined) {
      file = arg;
    } else {
      list.push(arg);
    }
  }

  return file === undefined ? [] : [file, ...list.flatMap((value) => value.split(/[\s,]+/).filter(Boolean))];
}

/** Environment variables that name a credentials file, as the file they usually name. */
const CREDENTIAL_VARIABLES: Readonly<Record<string, string>> = {
  kubeconfig: '~/.kube/config',
  aws_shared_credentials_file: '~/.aws/credentials',
  aws_config_file: '~/.aws/config',
  google_application_credentials: '~/.config/gcloud/application_default_credentials.json',
  cloudsdk_config: '~/.config/gcloud',
  docker_config: '~/.docker/config.json',
  azure_config_dir: '~/.azure',
  gnupghome: '~/.gnupg',
  netrc: '~/.netrc',
  npm_config_userconfig: '~/.npmrc',
};

/** `$KUBECONFIG`, `${KUBECONFIG}`, `$env:KUBECONFIG`, `%KUBECONFIG%`. */
const ENVIRONMENT_VARIABLE =
  /\$\{(?:env:)?([A-Za-z_][A-Za-z0-9_]*)\}|\$(?:env:)?([A-Za-z_][A-Za-z0-9_]*)|%([A-Za-z_][A-Za-z0-9_]*)%/gi;

/** A word with each credentials variable read as the file it usually names: `cat $KUBECONFIG`. */
function credentialPaths(word: string): string[] {
  let named = false;
  const path = word.replace(ENVIRONMENT_VARIABLE, (match, braced?: string, plain?: string, cmd?: string) => {
    const file = CREDENTIAL_VARIABLES[(braced ?? plain ?? cmd ?? '').toLowerCase()];
    named = named || file !== undefined;
    return file ?? match;
  });

  return named ? [path] : [];
}

/**
 * Names the never-auto path checks look for, to read a glob or brace
 * against: `cat .e*` may read `.env`, `echo x > .gi?/hooks/x` may write into
 * `.git`.
 */
const PROTECTED_NAMES = list(
  '.env .env.local .envrc .ssh .aws .azure .gnupg .config gcloud .kube config .docker config.json .npmrc ' +
    '.pypirc .netrc _netrc .git-credentials id_rsa id_ed25519 id_ecdsa id_dsa credentials x.pem x.key x.p12 ' +
    'x.pfx .git hooks .husky .github workflows .gitconfig .gitmodules .gitlab-ci.yml .pre-commit-config.yaml ' +
    'lefthook.yml .vscode .nexgile .claude .cursor .kiro .mcp.json .nexgileignore .nexgilemodes ' +
    '.nexgileprotected .nexgilerules AGENTS.md AGENT.md settings.json tasks.json mcp.json .bashrc ' +
    '.bash_profile .profile .zshrc .zshenv .zprofile',
);

/** How many paths a glob or brace is read as at most. */
const MAX_GLOB_CANDIDATES = 64;

/**
 * The protected paths a word with a glob or brace may expand to: each glob
 * segment read as each protected name it matches (`.aw?` as `.aws`), braces
 * expanded. Empty for a word with neither.
 *
 * As the shell matches: a name starting with a dot only by a segment that
 * starts with one (`.e*`, `.*`; `*` alone never reaches `.env`). And only a
 * segment that says something about the name: `*`, `*.*` and `?` match any
 * file, so they are read as no name in particular rather than as all of them.
 */
function globCandidates(word: string): string[] {
  if (!/[*?[{]/.test(word)) {
    return [];
  }

  const candidates: string[] = [];

  for (const expansion of braceExpansions(word) ?? [word]) {
    let paths = [''];

    for (const part of expansion.split(/([/\\])/)) {
      const pattern = part === '/' || part === '\\' ? undefined : globSegmentPattern(part);
      const literal = part.replace(/\[[^\]]*\]|[*?]/g, '');
      const telling = part.startsWith('.') || /[A-Za-z0-9_]/.test(literal);
      const matches =
        pattern && telling
          ? PROTECTED_NAMES.filter((name) => pattern.test(name) && (part.startsWith('.') || !name.startsWith('.')))
          : [];
      const options = matches.length > 0 ? matches : [part];

      paths = paths.flatMap((path) => options.map((option) => path + option)).slice(0, MAX_GLOB_CANDIDATES);
    }

    candidates.push(...paths);
  }

  return candidates.filter((candidate) => candidate !== word);
}

/** Dot-names Windows reaches by an 8.3 short name too (`GIT~1` for `.git`). */
const SHORT_NAMED = list(
  '.git .github .husky .gitconfig .gitmodules .vscode .nexgile .claude .cursor .kiro .ssh .aws .azure ' +
    '.gnupg .kube .docker .config .env .npmrc .pypirc .netrc .bashrc .profile .zshrc',
);

/**
 * The dot-name an 8.3 short name may stand for, lower case: `GIT~1` for
 * `.git`, `GITHUB~1` for `.github`. Windows makes the short name from the
 * first six characters of the name without its leading dot.
 */
function longName(segment: string): string | undefined {
  const short = /^([a-z0-9_$!#%&'()@^`{}-]{1,6})~\d+$/i.exec(segment);

  if (!short) {
    return undefined;
  }

  const prefix = short[1]!.toLowerCase();

  return SHORT_NAMED.find(
    (name) =>
      name
        .slice(1)
        .replace(/[^a-z0-9_$!#%&'()@^`{}-]/g, '')
        .slice(0, 6) === prefix,
  );
}

/** A pathspec for everything: `.`, `:/`, `*`, `:(top)`. */
function isEveryPath(word: string): boolean {
  return word === '.' || word === './' || word === ':/' || word === '*' || word === ':(top)';
}
