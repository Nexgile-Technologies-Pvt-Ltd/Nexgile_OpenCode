/**
 * Guarded mode's built-in screen: rules that judge each tool call without a model.
 *
 * Guarded mode (issue #14, CW-39) screens every action that is not read-only and
 * stops the unsafe ones. These rules always run; when the AI decision model is
 * also switched on (Settings → AI → Decision model → Guarded mode), it is asked
 * about calls the rules let through, so it can only add prompts.
 *
 * A call is unsafe when it is
 * - irreversible: deletes or overwrites data, kills processes, rewrites git
 *   history, destroys infrastructure (`rm`, `git reset --hard`, `git push -f`,
 *   `kubectl delete`, `DROP TABLE`, an MCP `delete_*` tool, an API `DELETE`);
 * - external: sends or publishes something, or changes a remote system
 *   (`git push`, `npm publish`, `curl -X POST`, `ssh`, deploy CLIs, `gh pr create`,
 *   an MCP `send_*`/`post_*` tool), or runs code piped in from the network;
 * - outside_workspace: changes the machine outside the project (`sudo`, global
 *   package installs, services, shell profiles, a write to a path outside the
 *   working directory).
 * Everything else (builds, tests, edits inside the project, read-only calls) runs.
 */

import { homedir, tmpdir } from 'node:os';
import { isAbsolute, relative, resolve, sep } from 'node:path';
import { apiCallOf, readsByMethod, spellingsOfApiPath } from '../../sources/api-call.ts';
import { sedScriptArguments } from '../bash-validator.ts';
import { mcpToolNameWords } from '../mcp-tool-names.ts';
import { symlinkTargets } from './folder-scope.ts';
import type { GuardedModeCall, GuardedModeRisk } from './guarded-mode.ts';
import { collectShellCommands, commandBaseName, isDeviceTarget, optionLength, plainCommand, shellPathFrom, shellPathToNative, unwrapCommand, type ShellCommand } from './shell-commands.ts';

type Risk = Exclude<GuardedModeRisk, 'unchecked'>;

/** Risks are reported in this order, so prompts read the same way every time. */
const RISK_ORDER: Risk[] = ['irreversible', 'outside_workspace', 'external'];
const ordered = (risks: Set<Risk>): Risk[] => RISK_ORDER.filter(risk => risks.has(risk));

const PRIVILEGE_WRAPPERS = new Set(['sudo', 'doas', 'pkexec', 'su', 'run0']);

/** Always irreversible, whatever the arguments. */
const DESTRUCTIVE_COMMANDS = new Set([
  'rm', 'rmdir', 'unlink', 'shred', 'srm', 'wipe', 'dd', 'fdisk', 'sfdisk', 'parted', 'gdisk', 'wipefs',
  'truncate', 'kill', 'killall', 'pkill', 'taskkill', 'shutdown', 'reboot', 'halt', 'poweroff',
  // Windows cmd / PowerShell
  'del', 'erase', 'rd', 'remove-item', 'ri', 'format', 'clear-content', 'stop-process', 'stop-computer', 'restart-computer',
]);

/** Always reach other machines. */
const NETWORK_COMMANDS = new Set(['ssh', 'scp', 'sftp', 'ftp', 'telnet', 'nc', 'ncat', 'netcat', 'socat', 'mail', 'mailx', 'sendmail', 'mutt']);

/** Shells / interpreters that run whatever is piped into them. */
const PIPE_RUNNERS = new Set(['sh', 'bash', 'zsh', 'dash', 'ksh', 'fish', 'python', 'python3', 'node', 'ruby', 'perl', 'pwsh', 'powershell', 'iex', 'invoke-expression']);

const PACKAGE_MANAGERS_SYSTEM = new Set(['brew', 'apt', 'apt-get', 'dnf', 'yum', 'pacman', 'zypper', 'port', 'snap', 'flatpak', 'choco', 'winget', 'scoop', 'apk']);
const SYSTEM_SUBCOMMANDS = /^(install|reinstall|uninstall|remove|purge|upgrade|update|autoremove|tap|link|unlink|services|-S|-R|-U|-Syu|add|del)$/i;

const SERVICE_MANAGERS = new Set(['systemctl', 'launchctl', 'service', 'sc', 'crontab', 'defaults', 'reg', 'setx', 'chsh', 'visudo', 'update-rc.d', 'csrutil', 'spctl', 'scutil', 'networksetup', 'pmset', 'nvram']);
const READ_ONLY_SERVICE_SUBCOMMANDS = /^(status|list|show|print|read|query|is-active|is-enabled|list-units|-l|cat|help|--help|-h)$/i;

const PUBLISHERS: Record<string, RegExp> = {
  npm: /^(publish|unpublish|deprecate|dist-tag|owner|access|token|adduser|login)$/,
  pnpm: /^(publish)$/,
  yarn: /^(publish|npm)$/,
  bun: /^(publish)$/,
  cargo: /^(publish|yank|owner|login)$/,
  gem: /^(push|yank|owner|signin)$/,
  twine: /^(upload|register)$/,
  poetry: /^(publish)$/,
  flit: /^(publish)$/,
  hatch: /^(publish)$/,
  docker: /^(push|login|logout)$/,
  podman: /^(push|login)$/,
  vercel: /^(deploy|--prod|promote|rollback|alias|domains|env|remove|rm)$/,
  netlify: /^(deploy|sites:delete|env:set|env:unset)$/,
  fly: /^(deploy|launch|secrets|scale|destroy|apps)$/,
  flyctl: /^(deploy|launch|secrets|scale|destroy|apps)$/,
  wrangler: /^(deploy|publish|delete|secret|kv:key|r2|d1)$/,
  firebase: /^(deploy|hosting:disable|functions:delete|database:remove|firestore:delete)$/,
  heroku: /^(create|destroy|apps:destroy|config:set|config:unset|releases:rollback|ps:scale|run|addons:create|addons:destroy)$/,
  supabase: /^(db|functions|secrets|projects|link)$/,
  dotnet: /^(nuget)$/,
  'ansible-playbook': /./,
};

/** Leading words of cloud and infrastructure CLIs that change remote state. */
const CLOUD_CLIS = new Set(['aws', 'gcloud', 'az', 'doctl', 'oci', 'ibmcloud', 'linode-cli', 'hcloud', 'kubectl', 'helm', 'terraform', 'tofu', 'pulumi', 'gsutil', 'eksctl', 'oc']);
const CLOUD_DESTRUCTIVE = /(?:^|[-:_])(?:rm|rb|rmi|del|delete|remove|destroy|terminate|purge|drop|prune|wipe|reset|revoke|uninstall|deregister|drain|cordon|evict)(?:$|[-:_])/i;
const CLOUD_MUTATING = /(?:^|[-:_])(?:apply|create|put|update|deploy|run|invoke|send|publish|start|stop|restart|set|attach|detach|modify|copy|cp|sync|mv|patch|replace|scale|rollout|rollback|up|import|upgrade|install|enable|disable|tag|untag|associate|disassociate|authorize|grant|add|register|exec|edit|label|annotate|expose|autoscale|taint)(?:$|[-:_])/i;

/** `gh`/`glab` subcommand pairs that change a remote. */
const FORGE_MUTATIONS = /^(pr|mr|issue|release|repo|gist|label|secret|variable|workflow|run|project|ruleset|cache|ssh-key|gpg-key|org|codespace) (create|new|merge|close|reopen|comment|note|review|edit|delete|rm|remove|upload|fork|rename|archive|unarchive|transfer|set|run|enable|disable|cancel|rerun|lock|unlock|ready|approve|revoke|add|sync|clone|deploy-key)$/;

/** MCP tool names (the tool part) that permanently remove data. */
const MCP_DESTRUCTIVE = /(?:^|[-_.:])(?:delete|del|remove|rm|destroy|purge|drop|wipe|erase|trash|truncate|terminate|revoke|unlink|uninstall|kill|cancel|archive|clear|reset|overwrite)(?:$|[-_.:])/i;
/** Words of an API's path that take something away. */
const API_DESTRUCTIVE = /(?:^|_)(?:delete|remove|destroy|purge)(?:$|_)/;
/** MCP tool names that send or publish to other people or services. */
const MCP_EXTERNAL = /(?:^|[-_.:])(?:send|post|publish|email|mail|message|reply|respond|comment|tweet|share|invite|notify|pay|charge|refund|transfer|deploy|merge|push|submit|broadcast|announce|forward|schedule|book|order|purchase|sign|approve|release|upload|dm|chat|call|sms)(?:$|[-_.:])/i;

/** Paths a write may always target (temporary and null devices). */
function isScratchPath(target: string): boolean {
  if (isDeviceTarget(target) || target.startsWith('/dev/std') || target.startsWith('/dev/fd/')) return true;
  const tmp = [tmpdir(), '/tmp', '/private/tmp', '/var/tmp', '/private/var/folders'];
  // `sep` too: a resolved Windows path goes on with `\`
  return tmp.some(dir => target === dir || target.startsWith(`${dir}/`) || target.startsWith(`${dir}${sep}`));
}

function expandHome(path: string): string {
  if (path === '~') return homedir();
  if (path.startsWith('~/') || path.startsWith('~\\')) return `${homedir()}${path.slice(1)}`;
  if (path.startsWith('$HOME/')) return `${homedir()}${path.slice(5)}`;
  return path;
}

function isInside(base: string, target: string): boolean {
  const rel = relative(resolve(base), target);
  return rel === '' || (!rel.startsWith('..') && !isAbsolute(rel));
}

/** Absolute path of a shell word that names a file, or null for flags and non-paths. */
function pathArgument(word: string, workingDirectory: string | undefined): string | null {
  if (!word || word.startsWith('-') || /^[a-z][a-z0-9+.-]*:\/\//i.test(word) || word.includes('$(')) return null;
  // Devices as written: on Windows, resolve() made `2>/dev/null` a write to C:\dev\null
  if (isDeviceTarget(word)) return word;
  // Git Bash on Windows: `/c/x` is C:\x and `/tmp` the temp folder, as folder scope reads them
  const expanded = expandHome(word);
  if (!workingDirectory && !isAbsolute(shellPathToNative(expanded))) return null;
  return shellPathFrom(workingDirectory ?? process.cwd(), expanded);
}

/** Commands whose path arguments are written, moved or deleted. */
const PATH_WRITERS = new Set([
  'rm', 'rmdir', 'unlink', 'shred', 'mv', 'cp', 'touch', 'mkdir', 'chmod', 'chown', 'chgrp', 'ln', 'tee', 'install',
  'truncate', 'rsync', 'del', 'erase', 'rd', 'remove-item', 'ri', 'move-item', 'copy-item', 'set-content', 'out-file',
  'new-item', 'add-content', 'clear-content',
]);

function writesOutside(cmd: ShellCommand, argv: string[], workingDirectory: string | undefined, additionalDirectories: readonly string[] = []): boolean {
  if (!workingDirectory) return false;
  const outside = (target: string | null) => !!target && !isScratchPath(target) && !isInside(workingDirectory, target)
    && !additionalDirectories.some(dir => isInside(dir, target));
  for (const redirect of cmd.redirects) {
    if (redirect.op.includes('>') && !/^\d+$/.test(redirect.target) && outside(pathArgument(redirect.target, workingDirectory))) return true;
  }
  const name = commandBaseName(argv[0] ?? '');
  if (PATH_WRITERS.has(name)) {
    // What a relative symbolic link points at starts from the link's folder, not from the command's
    const symlink = name === 'ln' ? symlinkTargets(argv.slice(1), workingDirectory) : undefined;
    return argv.slice(1).some((word, index) => outside(pathArgument(word, symlink?.targets.has(index) ? symlink.folder : workingDirectory)));
  }
  if ((name === 'sed' || name === 'gsed' || name === 'perl') && argv.some(word => /^-[a-zA-Z]*i/.test(word))) {
    const scripts = name === 'perl' ? undefined : sedScriptArguments(argv.slice(1));
    return argv.slice(1).some((word, index) => !scripts?.has(index) && outside(pathArgument(word, workingDirectory)));
  }
  if (name === 'dd') {
    const of = argv.find(word => word.startsWith('of='));
    return !!of && outside(pathArgument(of.slice(3), workingDirectory));
  }
  return false;
}

function subcommandWords(argv: string[], max = 3): string[] {
  const words: string[] = [];
  for (let at = 1; at < argv.length && words.length < max;) {
    const option = optionLength(argv, at);
    if (option === 0) words.push(argv[at]!.toLowerCase());
    at += option || 1;
  }
  return words;
}

function hasFlag(argv: string[], ...flags: string[]): boolean {
  return argv.some(word => flags.some(flag => word === flag || word.startsWith(`${flag}=`)
    || (/^-[a-zA-Z]$/.test(flag) && /^-[a-zA-Z]+$/.test(word) && !word.startsWith('--') && word.includes(flag.slice(1)))));
}

function screenGit(argv: string[], add: (risk: Risk) => void): void {
  const words = subcommandWords(argv, 2);
  const sub = words[0];
  switch (sub) {
    case 'push':
      add('external');
      // git takes a long option shortened too (`--force-w`, `--mir`)
      if (hasFlag(argv, '-f', '-d') || argv.some(word => /^\+|^:|^--(?:force|m|de|pru)/.test(word))) add('irreversible');
      return;
    case 'reset':
      if (hasFlag(argv, '--hard', '--merge', '--keep')) add('irreversible');
      return;
    case 'clean':
      if (!hasFlag(argv, '-n', '--dry-run')) add('irreversible');
      return;
    case 'checkout':
      if (argv.includes('--') || argv.includes('.') || hasFlag(argv, '-f', '--force')) add('irreversible');
      return;
    case 'restore':
      if (!hasFlag(argv, '--staged', '-S') || hasFlag(argv, '--worktree', '-W')) add('irreversible');
      return;
    case 'branch':
      if (hasFlag(argv, '-D', '--delete', '-d', '-M', '--force', '-f')) add('irreversible');
      return;
    case 'tag':
      if (hasFlag(argv, '-d', '--delete', '-f', '--force')) add('irreversible');
      return;
    case 'stash':
      if (words[1] === 'drop' || words[1] === 'clear') add('irreversible');
      return;
    case 'rm': case 'filter-branch': case 'filter-repo': case 'update-ref': case 'prune': case 'gc':
      add('irreversible');
      return;
    case 'reflog':
      if (words[1] === 'expire' || words[1] === 'delete') add('irreversible');
      return;
    case 'remote':
      if (words[1] === 'remove' || words[1] === 'rm' || words[1] === 'set-url') add('irreversible');
      return;
    case 'send-email': case 'request-pull':
      add('external');
      return;
    case 'config':
      if (hasFlag(argv, '--global', '--system') && !gitConfigOnlyReads(argv)) add('outside_workspace');
      return;
  }
}

/** Hosts that are this machine: `localhost`, `127.x.x.x`, `[::1]`, `0.0.0.0`. */
const LOOPBACK_HOST = /^(?:localhost|127(?:\.\d{1,3}){3}|\[::1\]|0\.0\.0\.0)$/i;

/**
 * Whether every address a request command names is on this machine, and it names at least one
 * (`http://localhost:8000/api`, `127.0.0.1:5000/x`). An address it cannot read (`$BASE/api`)
 * counts as elsewhere.
 */
function onlyLoopbackUrls(argv: readonly string[]): boolean {
  const urls = argv.slice(1).filter(word => /^[a-z][a-z0-9+.-]*:\/\//i.test(word) || /^(?:localhost|127\.|\[::1\]|0\.0\.0\.0)[:/]/i.test(word) || /^[$]/.test(word) || /^[\w.-]+\.[a-z]{2,}(?::\d+)?(?:\/|$)/i.test(word));
  if (urls.length === 0) return false;
  return urls.every(word => {
    if (word.startsWith('$')) return false;
    try {
      const url = new URL(/^[a-z][a-z0-9+.-]*:\/\//i.test(word) ? word : `http://${word}`);
      return /^https?:$/.test(url.protocol) && LOOPBACK_HOST.test(url.hostname) && !url.username && !url.password;
    } catch {
      return false;
    }
  });
}

/**
 * Whether a `git config` command only reads (`git config --global user.name`, `--get`, `--list`,
 * `git config get …`): it changes nothing outside the project.
 */
function gitConfigOnlyReads(argv: readonly string[]): boolean {
  const at = argv.indexOf('config');
  const rest = argv.slice(at + 1);
  if (rest.some(word => /^--(?:get(?:-all|-regexp|-urlmatch|-color|-colorbool)?|list)$/.test(word) || word === '-l')) return true;
  if (rest.some(word => /^--(?:unset(?:-all)?|add|replace-all|edit|rename-section|remove-section)$/.test(word) || word === '-e')) return false;
  // Flags that only choose where or how to read.
  const words = rest.filter(word => !/^--(?:global|system|local|worktree|show-origin|show-scope|null|name-only|includes|no-includes|type=.*|file=.*|blob=.*|default=.*)$/.test(word) && word !== '-z');
  if (words[0] === 'get' || words[0] === 'list') return true;
  if (words[0] === 'set' || words[0] === 'unset' || words[0] === 'edit' || words[0] === 'rename-section' || words[0] === 'remove-section') return false;
  // `git config [--global] <key>` reads; `<key> <value>` sets.
  return words.length === 1 && !words[0]!.startsWith('-');
}

function screenCurl(cmd: ShellCommand, argv: string[], add: (risk: Risk) => void): void {
  const method = (() => {
    for (let i = 1; i < argv.length; i++) {
      const word = argv[i]!;
      if (word === '-X' || word === '--request' || word === '--method') return (argv[i + 1] ?? '').toUpperCase();
      if (word.startsWith('-X') && word.length > 2) return word.slice(2).toUpperCase();
      if (word.startsWith('--request=') || word.startsWith('--method=')) return word.split('=')[1]!.toUpperCase();
    }
    return null;
  })();
  const sendsData = hasFlag(argv, '-d', '--data', '--data-raw', '--data-binary', '--data-urlencode', '--json', '-F', '--form', '-T', '--upload-file', '--post-data', '--post-file', '--body-data', '--body-file');
  // A request only to this machine (a dev server the agent runs) reaches no one else.
  if (onlyLoopbackUrls(argv)) {
    if (cmd.pipesTo && PIPE_RUNNERS.has(commandBaseName(cmd.pipesTo.argv[0] ?? ''))) add('external');
    return;
  }
  if ((method && method !== 'GET' && method !== 'HEAD' && method !== 'OPTIONS') || sendsData) {
    add('external');
    if (method === 'DELETE') add('irreversible');
  }
  // `curl ... | sh`: runs code downloaded from the network
  if (cmd.pipesTo && PIPE_RUNNERS.has(commandBaseName(cmd.pipesTo.argv[0] ?? ''))) add('external');
}

function screenCommand(cmd: ShellCommand, workingDirectory: string | undefined, add: (risk: Risk) => void, additionalDirectories: readonly string[] = []): void {
  const { wrappers, argv } = unwrapCommand(cmd.argv);
  if (wrappers.some(wrapper => PRIVILEGE_WRAPPERS.has(wrapper))) add('outside_workspace');
  if (argv.length === 0) return;
  const name = commandBaseName(argv[0]!);
  const words = subcommandWords(argv);
  const sub = words[0] ?? '';

  if (DESTRUCTIVE_COMMANDS.has(name) || /^mkfs(\.|$)/.test(name)) add('irreversible');
  if (NETWORK_COMMANDS.has(name)) add('external');
  if (name === 'rsync' && argv.slice(1).some(word => /^[^/\s-][^/\s]*:/.test(word) && !/^[a-zA-Z]:[\\/]/.test(word))) add('external');
  if (name === 'rsync' && hasFlag(argv, '--delete', '--delete-before', '--delete-after', '--remove-source-files')) add('irreversible');
  if ((name === 'chmod' || name === 'chown' || name === 'chgrp') && hasFlag(argv, '-R', '--recursive')) add('irreversible');
  if (name === 'find' && (argv.includes('-delete') || argv.some((word, i) => (word === '-exec' || word === '-execdir' || word === '-ok') && DESTRUCTIVE_COMMANDS.has(commandBaseName(argv[i + 1] ?? ''))))) add('irreversible');
  if (name === 'xargs' && DESTRUCTIVE_COMMANDS.has(commandBaseName(argv[1] ?? ''))) add('irreversible');
  if (name === 'mv' && argv.slice(1).some(word => word === '/dev/null')) add('irreversible');
  if (name === 'git') screenGit(plainCommand(argv), add);
  if (name === 'curl' || name === 'wget' || name === 'http' || name === 'xh' || name === 'invoke-webrequest' || name === 'invoke-restmethod' || name === 'iwr' || name === 'irm') screenCurl(cmd, argv, add);
  if (PIPE_RUNNERS.has(name) && (argv.some(word => /\bcurl\b|\bwget\b|downloadstring|invoke-webrequest/i.test(word)))) add('external');

  if (name === 'gh' || name === 'glab') {
    const pair = `${words[0] ?? ''} ${words[1] ?? ''}`;
    if (FORGE_MUTATIONS.test(pair)) add('external');
    if (/ (delete|rm|remove)$/.test(pair)) add('irreversible');
    if (sub === 'api' && (hasFlag(argv, '-f', '-F', '--field', '--raw-field', '--input') || argv.some((word, i) => (word === '-X' || word === '--method') && !/^(GET|HEAD)$/i.test(argv[i + 1] ?? '')))) {
      add('external');
      if (argv.some((word, i) => (word === '-X' || word === '--method') && /^DELETE$/i.test(argv[i + 1] ?? ''))) add('irreversible');
    }
  }

  const publisher = PUBLISHERS[name];
  if (publisher && (publisher.test(sub) || (name === 'vercel' && (sub === '' || argv.includes('--prod'))))) add('external');
  if ((name === 'docker' || name === 'podman') && (/^(rm|rmi|kill)$/.test(sub) || (/^(system|volume|image|container|network|builder)$/.test(sub) && /^(prune|rm)$/.test(words[1] ?? '')))) add('irreversible');

  if (CLOUD_CLIS.has(name)) {
    if (words.some(word => CLOUD_DESTRUCTIVE.test(word))) { add('irreversible'); add('external'); }
    else if (words.some(word => CLOUD_MUTATING.test(word)) || (name === 'gsutil' && /^(cp|mv|rsync|rm)$/.test(sub))) add('external');
  }

  if (/^(psql|mysql|mariadb|sqlite3|sqlcmd|mongo|mongosh|redis-cli|cqlsh|clickhouse-client|duckdb)$/.test(name)) {
    const text = argv.slice(1).join(' ');
    if (/\b(drop|truncate)\s+(table|database|schema|index|collection|keyspace)\b|\bdelete\s+from\b|\bflushall\b|\bflushdb\b|\.drop\(|\bdropDatabase\b|deleteMany|\balter\s+table\b.*\bdrop\b/i.test(text)) add('irreversible');
  }

  if (PACKAGE_MANAGERS_SYSTEM.has(name) && SYSTEM_SUBCOMMANDS.test(sub || argv[1] || '')) add('outside_workspace');
  if (/^(npm|pnpm|yarn|bun)$/.test(name) && (hasFlag(argv, '-g', '--global', '--location=global') || (name === 'yarn' && sub === 'global'))) add('outside_workspace');
  if (/^(pip|pip3|pipx|gem|cargo|go|uv)$/.test(name) && (hasFlag(argv, '--user', '--system', '--break-system-packages') || (name === 'cargo' && sub === 'install') || (name === 'go' && sub === 'install') || (name === 'pipx' && sub === 'install') || (name === 'uv' && sub === 'tool'))) add('outside_workspace');
  if (SERVICE_MANAGERS.has(name) && !READ_ONLY_SERVICE_SUBCOMMANDS.test(sub || argv[1] || '')) add('outside_workspace');
  if (name === 'osascript' && argv.some(word => /administrator privileges|do shell script/i.test(word))) add('outside_workspace');

  if (writesOutside(cmd, argv, workingDirectory, additionalDirectories)) add('outside_workspace');
}

/** Rule-based risks of one shell command line. */
export function screenShellCommand(command: string, workingDirectory?: string, additionalDirectories?: readonly string[]): Risk[] {
  const risks = new Set<Risk>();
  for (const cmd of collectShellCommands(command)) {
    screenCommand(cmd, workingDirectory, risk => risks.add(risk), additionalDirectories);
  }
  return ordered(risks);
}

/** Rule-based risks of an MCP tool (by its name) or an API call (by method and path). */
export function screenToolCall(toolName: string, args: Record<string, unknown> | undefined): Risk[] {
  const risks = new Set<Risk>();
  const api = apiCallOf(toolName, args);
  if (api) {
    if (api.method === 'DELETE') risks.add('irreversible');
    if (!readsByMethod(api.method)) {
      const words = mcpToolNameWords(spellingsOfApiPath(api.path).at(-1)!).join('_');
      if (MCP_EXTERNAL.test(words)) risks.add('external');
      if (API_DESTRUCTIVE.test(words)) risks.add('irreversible');
    }
    return ordered(risks);
  }
  if (toolName.startsWith('mcp__')) {
    const [, server, ...rest] = toolName.split('__');
    // Built-in session tools manage the app itself (plans, labels, sub-sessions), nothing outside it.
    if (server === 'session') return [];
    // `deleteIssue` says the same as `delete_issue`
    const tool = mcpToolNameWords(rest.join('__')).join('_');
    if (MCP_DESTRUCTIVE.test(tool)) risks.add('irreversible');
    if (MCP_EXTERNAL.test(tool)) risks.add('external');
    return ordered(risks);
  }
  return ordered(risks);
}

/** Rule-based risks of a call Guarded mode describes (`getGuardedModeCall`). */
export function screenGuardedCall(call: GuardedModeCall): Risk[] {
  if (call.promptType === 'bash') return screenShellCommand(call.command, call.workingDirectory, call.additionalDirectories);
  if (call.promptType === 'mcp_mutation' || call.promptType === 'api_mutation') return screenToolCall(call.toolName, call.arguments);
  return [];
}
