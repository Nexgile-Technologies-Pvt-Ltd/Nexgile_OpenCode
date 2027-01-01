/**
 * "Always Allow" keys for Ask mode.
 *
 * When the user answers a permission prompt with Always Allow, the agent
 * remembers a key and later auto-allows calls with the same key. The key is
 * computed by the code that checks the whitelist (`shouldPromptInAskMode`) and
 * travels with the prompt, so the agent never re-derives it and approving one
 * call can never approve a broader one.
 *
 * Bash keys exist only for a single plain command (no chains, pipes, redirects,
 * environment assignments or expansions): approving `git commit` must not
 * approve `git commit -m x && rm -rf ~`. Their granularity follows where the
 * command's effect is decided:
 * - CLIs with subcommands are keyed by the leading words before the first flag
 *   (up to three): `git commit`, `npm install lodash`, `aws s3 ls` (≠ `aws s3 rb`),
 *   `gh pr merge 12`;
 * - single-purpose commands are keyed by name: `mkdir`, `touch`, `open`;
 *   When more words follow than the key holds, or an option stands among them that decides what runs or where
 *   (`make build --eval …`, `npm install -D lodash`, `gh pr create -R other/repo`), the key is the exact argv;
 * - everything else is keyed by its exact argv, because flags or arguments
 *   decide what it does (`tar -tf` vs `tar -xf`, `psql -c "<any SQL>"`). That
 *   includes interpreters and runners, which execute whatever follows them
 *   (`python script.py --delete-all`, `docker run img rm -rf /`, `npx pkg`).
 * No key at all for dangerous commands, wrappers that run another command
 * (`sudo`, `env`, `xargs`, ...), a flag before the subcommand of a keyed CLI
 * (`git -C dir push`) or `gh api` (its method is a flag).
 *
 * File writes are keyed by folder, curl/wget by every host the call contacts.
 */

import { dirname, resolve } from 'node:path';
import { expandPath } from '../../utils/paths.ts';
import { parseSimpleCommand } from '../bash-validator.ts';

/** What an "Always Allow" answer remembers. */
export type PermissionRemember =
  | { kind: 'command'; key: string; /** Further keys the same answer covers (one prompt for two checks). */ alsoKeys?: string[] }
  | { kind: 'domains'; domains: string[] };

/**
 * Commands that always require permission in Ask mode and are never remembered.
 * Two-word entries match `<command> <subcommand>`: destructive, publishing or
 * infrastructure-changing operations whose target is not in their leading words.
 */
export const DANGEROUS_COMMANDS: ReadonlySet<string> = new Set([
  'rm', 'rmdir', 'sudo', 'su', 'chmod', 'chown', 'chgrp',
  'mv', 'cp', 'dd', 'mkfs', 'fdisk', 'parted',
  'kill', 'killall', 'pkill',
  'reboot', 'shutdown', 'halt', 'poweroff',
  'curl', 'wget', 'ssh', 'scp', 'rsync',
  'git push', 'git reset', 'git rebase', 'git checkout', 'git clean', 'git restore', 'git switch',
  'git stash', 'git branch', 'git tag', 'git rm', 'git worktree', 'git gc', 'git reflog',
  'kubectl apply', 'kubectl delete', 'kubectl drain', 'kubectl replace',
  'helm install', 'helm upgrade', 'helm uninstall', 'helm rollback',
  'terraform apply', 'terraform destroy', 'tofu apply', 'tofu destroy', 'pulumi up', 'pulumi destroy',
  'npm publish', 'npm unpublish', 'pnpm publish', 'yarn publish', 'bun publish', 'cargo publish',
  'gem push', 'docker push', 'podman push',
  'netlify deploy', 'fly deploy', 'flyctl deploy', 'wrangler deploy', 'wrangler publish', 'firebase deploy',
]);

/** Commands that run another command given in their arguments: remembering them would approve anything. */
const COMMAND_WRAPPERS = new Set([
  'sudo', 'su', 'doas', 'pkexec', 'gosu', 'runuser', 'run0', 'sg', 'newgrp', 'setpriv', 'chpst',
  'env', 'xargs', 'nohup', 'time', 'timeout', 'watch', 'exec', 'eval', 'command', 'builtin',
  'nice', 'ionice', 'stdbuf', 'script', 'parallel', 'chroot', 'flock', 'caffeinate', 'arch',
  'unbuffer', 'strace', 'ltrace', 'dtruss', 'sandbox-exec', 'firejail', 'bwrap', 'nsenter', 'unshare',
]);

/** CLIs whose effect is decided by their leading words (subcommand, resource + action, script). */
const KEYED_BY_LEADING_WORDS = new Set([
  // Version control and forges
  'git', 'gh', 'glab', 'hg', 'svn',
  // Package managers and runners
  'npm', 'npx', 'pnpm', 'pnpx', 'yarn', 'bun', 'bunx', 'deno', 'pip', 'pip3', 'pipx', 'uv', 'uvx',
  'poetry', 'conda', 'gem', 'bundle', 'cargo', 'go', 'composer', 'brew', 'port', 'apt', 'apt-get',
  'dnf', 'yum', 'pacman', 'mise', 'asdf', 'nix',
  // Build tools
  'make', 'just', 'rake', 'gradle', 'gradlew', 'mvn', 'dotnet', 'swift', 'xcodebuild', 'flutter',
  'dart', 'cmake', 'ninja', 'bazel',
  // Containers, infrastructure and cloud CLIs
  'docker', 'podman', 'kubectl', 'helm', 'terraform', 'tofu', 'pulumi', 'aws', 'gcloud', 'az',
  'doctl', 'fly', 'flyctl', 'vercel', 'netlify', 'wrangler', 'heroku', 'supabase', 'firebase',
  // Services
  'systemctl', 'launchctl', 'service',
]);

/** Leading words kept after the command name: enough for `gcloud compute instances delete`. */
const MAX_LEADING_WORDS = 3;

/**
 * A destructive verb among a keyed CLI's leading words means the target may come
 * after a flag (`aws s3 rm --recursive s3://prod`), outside the key: never remembered.
 * Matches whole words and dashed/colon forms (`terminate-instances`, `apps:destroy`).
 */
const DESTRUCTIVE_WORD = /(?:^|[-:_])(?:rm|rb|rmi|del|delete|remove|destroy|terminate|purge|drop|prune|kill|wipe|reset|revoke|uninstall|unpublish|deregister)(?:$|[-:_])/i;

/** Single-purpose commands: the name alone says what they do. */
const KEYED_BY_NAME = new Set([
  'mkdir', 'touch', 'open', 'xdg-open', 'code', 'cursor', 'subl', 'zed', 'pbcopy', 'say', 'afplay',
  'notify-send', 'sleep',
]);

/** Those that open a file with the program that belongs to it: for an app or a script that is running it. */
const OPENERS = new Set(['open', 'xdg-open', 'code', 'cursor', 'subl', 'zed']);
const RUNS_WHEN_OPENED = /\.(?:app|command|tool|terminal|sh|bash|zsh|desktop|appimage|run|exe|com|bat|cmd|ps1|vbs|js|jar|msi|pkg|dmg|deb|rpm|workflow|scpt|applescript|action|prefpane|url|webloc|inetloc|fileloc|lnk|reg|html?|svg|code-workspace|vsix)$/i;
/** `open README.md`, `code .`, `code src/`; no option, address, app or file without an ending. */
const opensAsDocument = (word: string): boolean => /^(?![-+])(?![a-z][a-z0-9+.-]+:)(?:.*\.[\w~-]+|\.{1,2}|.*\/)$/i.test(word) && !RUNS_WHEN_OPENED.test(word.replace(/\/+$/, ''));

/** Subcommand pairs that must never be remembered although their command is keyed. */
const NEVER_REMEMBERED_SUBCOMMANDS = new Set(['gh api']);

/** Commands and subcommands that execute whatever follows them: keyed by the exact argv. */
const RUNNER_COMMANDS = new Set(['npx', 'pnpx', 'bunx', 'uvx']);
const RUNNER_SUBCOMMANDS = new Set(['run', 'exec', 'x', 'dlx', 'run-script', 'eval', 'foreach', 'filter-branch']);

const option = (long: string, short = ''): RegExp => new RegExp(`^(?:--?(?:${long})(?:[=:]|$)${short ? `|-(?:${short})` : ''})`);
const PACKAGE_OPTIONS = option('script-shell|shell|prefix|dir|cwd|config|userconfig|globalconfig|registry|node-options|preload|require|env-file|global-pnpmfile|pnpmfile|unsafe-perm|global|location', 'C|g$|r$');
const PYTHON_OPTIONS = option('index-url|extra-index-url|index|default-index|find-links|target|prefix|root|trusted-host|config-settings|global-option|requirement|constraint|editable|python|directory|project|config-file|source|channel|override-channels|file', '[irefctp]');
const IMAGE_OPTIONS = option('file|output|volume|mount|privileged|build-context|secret|ssh|config|project-directory|env-file|entrypoint|cap-add|device|host|context|security-opt|volumes', '[fovH]');
const CLOUD_OPTIONS = option('profile|endpoint-url|cli-input-json|cli-input-yaml|project|account|subscription|configuration|impersonate-service-account|access-token|context|api-url|flags-file');
const CLUSTER_OPTIONS = option('filename|kustomize|kubeconfig|context|cluster|namespace|all-namespaces|server|as|token|values|post-renderer|chdir|var|var-file|plugin-dir|cwd|stack|target|auto-approve|yes|replace', '[fknAsy]');
const HOSTING_OPTIONS = option('app|config|cwd|project|account|scope|team|token|remote|env|local-config|global-config|db-url|access-token|prod|site|script', '[acAPSTters]');
/** Options of the CLIs above that start another program, take their orders from elsewhere or work on another place. */
const DECIDES_BY_AN_OPTION: Readonly<Record<string, RegExp>> = {
  git: option('upload-pack|receive-pack|exec|extcmd|config|template|open-files-in-pager|no-index|output', '[xO]'),
  gh: option('repo|hostname', 'R'), glab: option('repo|hostname|group', '[Rg]'),
  npm: PACKAGE_OPTIONS, pnpm: PACKAGE_OPTIONS, yarn: PACKAGE_OPTIONS, bun: PACKAGE_OPTIONS,
  deno: option('allow-.*|config|import-map|preload|env-file|reload|unstable-.*|global', '[AcrgRWNES]'),
  pip: PYTHON_OPTIONS, pip3: PYTHON_OPTIONS, pipx: PYTHON_OPTIONS, uv: PYTHON_OPTIONS, poetry: PYTHON_OPTIONS, conda: PYTHON_OPTIONS, gem: PYTHON_OPTIONS,
  cargo: option('config|manifest-path|target-dir|git|path|registry|index|root|out-dir', '[ZC]'),
  go: option('exec|toolexec|vettool|overlay|modfile|ldflags|gcflags|asmflags|gccgoflags|pkgdir|C|o|mod'),
  make: option('eval|file|makefile|directory|include-dir|environment-overrides', '[fCIEe]'),
  just: option('justfile|working-directory|set|shell|shell-arg|command', '[fdc]'),
  rake: option('rakefile|execute|execute-print|execute-continue|libdir|rakelibdir|require', '[fepEIRr]'),
  ninja: option('f|C'),
  gradle: option('init-script|build-file|project-dir|settings-file|include-build|gradle-user-home|system-prop|project-prop', '[IbpcgDP]'),
  mvn: option('file|settings|global-settings|toolchains|define|f|s|gs|t', 'D'),
  dotnet: option('property|source|configfile|tool-path|add-source|settings|p|s'),
  cmake: option('toolchain|build', '[DPCEG]'),
  bazel: option('run_under|workspace_status_command|bazelrc|override_.*|extra_toolchains|config|shell_executable'),
  swift: option('package-path|build-path|scratch-path|toolchain'), dart: option('define|enable-experiment|packages', 'D'), flutter: option('dart-define.*|target', 't'),
  xcodebuild: option('project|workspace|xcconfig|derivedDataPath|toolchain'),
  docker: IMAGE_OPTIONS, podman: IMAGE_OPTIONS,
  kubectl: CLUSTER_OPTIONS, helm: CLUSTER_OPTIONS, terraform: CLUSTER_OPTIONS, tofu: CLUSTER_OPTIONS, pulumi: CLUSTER_OPTIONS,
  aws: CLOUD_OPTIONS, gcloud: CLOUD_OPTIONS, az: CLOUD_OPTIONS, doctl: CLOUD_OPTIONS,
  fly: HOSTING_OPTIONS, flyctl: HOSTING_OPTIONS, vercel: HOSTING_OPTIONS, netlify: HOSTING_OPTIONS, wrangler: HOSTING_OPTIONS, heroku: HOSTING_OPTIONS, supabase: HOSTING_OPTIONS, firebase: HOSTING_OPTIONS,
  apt: option('option|config-file|target-release|allow-.*', '[oct]'), pacman: option('hookdir|config|root|sysroot|dbpath|overwrite', 'r'),
  nix: option('expr|file|impure|option|arg|argstr|override-input|extra-experimental-features', '[fEI]'),
  systemctl: option('host|machine|root|image|user', '[HM]'),
};
/** Names with the options of another one. */
const SAME_OPTIONS: Readonly<Record<string, string>> = { gradlew: 'gradle', 'apt-get': 'apt', dnf: 'pacman', yum: 'pacman' };
/** CLIs whose verb may stand behind an option (`aws s3 --profile x rm`, `docker compose -f x up`), and what starts where a package is named. */
const VERB_ANYWHERE = new Set(['gh', 'glab', 'docker', 'podman', 'kubectl', 'helm', 'aws', 'gcloud', 'az', 'doctl', 'systemctl', 'launchctl', 'service']);
const INSTALLS = /^(?:install|i|in|ins|add|ci|get|inject|global|require|tap|link|up|update|upgrade|tool|create|init|clone|config|alias|extension|plugin)$/;

/** Whether the words behind the key say more than how the keyed command does its work. */
function decidesBehind(name: string, leading: readonly string[], behind: readonly string[]): boolean {
  if (behind.length === 0) return false;
  // `npm install a b evil`: more names than the key holds
  if (!behind[0]!.startsWith('-')) return true;
  const options = DECIDES_BY_AN_OPTION[SAME_OPTIONS[name] ?? name];
  if (behind.some(word => options?.test(word) || /^[A-Za-z_]\w*[:+?]?=/.test(word))) return true;
  // A word behind another word is no option's value
  const words = behind.filter((word, i) => !word.startsWith('-') && (INSTALLS.test(leading[0] ?? '') || (VERB_ANYWHERE.has(name) && !behind[i - 1]!.startsWith('-'))));
  return words.length > 0;
}

function exactKey(argv: readonly string[]): string {
  return `exact:${JSON.stringify(argv)}`;
}

/** curl/wget options that load more targets from somewhere the check cannot see. */
const HIDDEN_TARGET_OPTIONS = new Set(['-K', '--config', '-i', '--input-file', '-e', '--execute']);
/** Short options of both programs that take a value, which may be glued to them. */
const TAKES_A_VALUE = { curl: 'AbcCdDeEFhHKmoPQrtTuUwxXyYz', wget: 'aABDeiIloOPQRtTUwX' };

/** The options in one word: `-sdx=1` is `-s` and `-d`, whose value is `x=1`. */
function optionsOf(program: 'curl' | 'wget', word: string): string[] {
  if (word.startsWith('--') || !/^-./.test(word)) return word.startsWith('--') ? [word] : [];
  const letters = [...word.slice(1)];
  const last = letters.findIndex(letter => TAKES_A_VALUE[program].includes(letter));
  return letters.slice(0, last < 0 ? undefined : last + 1).map(letter => `-${letter}`);
}

/**
 * Options that send the call somewhere else than its address says (`--connect-to`, `--resolve`, a proxy, a socket) or load
 * a program, also shortened as both programs take them, and glued (`-xproxy:80`, `-sKfile`).
 */
const LEADS_ELSEWHERE = {
  curl: /^(?:-[Kx]$|--(?:conf|connect-to|prox|preprox|soc|res|unix|abs|doh|dns-s|eng|exp|var|url-|alt))/,
  wget: /^(?:-[ie]$|--(?:inp|exe|conf|use-a|.*proxy|bind-dns|dns-s|base))/,
};

/**
 * `scheme://[userinfo@]host[:port][/path?query#fragment]`. User info may not contain
 * `/ \ ? #`, so `https://evil.com#@allowed.com` yields evil.com, as curl sees it.
 */
const URL_WITH_SCHEME = /^[a-z][a-z0-9+.-]*:\/\/(?:[^/\\\s@?#]+@)?(\[[0-9a-f:.]+\]|[a-z0-9-]+(?:\.[a-z0-9-]+)*)(?::\d+)?(?:[/?#]\S*)?$/i;
/**
 * A schemeless operand curl would contact over http, dotted or not (`localhost/admin`).
 * Option values that look like hosts (`-o out.json`, `-X POST`) are counted too: that only
 * makes the check stricter, and the same call is remembered with the same words.
 */
const URL_WITHOUT_SCHEME = /^(?:[^/\\\s@?#]+@)?(\[[0-9a-f:.]+\]|[a-z0-9-]+(?:\.[a-z0-9-]+)*)(?::\d+)?(?:[/?#]\S*)?$/i;

function commandName(argv: readonly string[]): string {
  return (argv[0] ?? '').split('/').pop()!.toLowerCase();
}

/** Whether `argv` runs a dangerous command (`rm`, `sudo`, `git push`, ...). */
export function isDangerousArgv(argv: readonly string[]): boolean {
  const name = commandName(argv);
  if (DANGEROUS_COMMANDS.has(name)) return true;
  const sub = argv[1]?.toLowerCase();
  return sub !== undefined && DANGEROUS_COMMANDS.has(`${name} ${sub}`);
}

/**
 * The key an "Always Allow" answer may store for `command`, or `null` when the
 * command must be asked about every time.
 */
export function getBashRememberKey(command: string): string | null {
  const argv = parseSimpleCommand(command);
  if (!argv || argv.length === 0) return null;
  const name = commandName(argv);
  if (COMMAND_WRAPPERS.has(name) || isDangerousArgv(argv)) return null;

  if (KEYED_BY_LEADING_WORDS.has(name)) {
    const leading: string[] = [];
    for (const word of argv.slice(1, 1 + MAX_LEADING_WORDS)) {
      if (word.startsWith('-')) break;
      leading.push(word);
    }
    if (argv.length > 1 && leading.length === 0) return null; // a flag before the subcommand
    if (argv[1] && NEVER_REMEMBERED_SUBCOMMANDS.has(`${name} ${argv[1].toLowerCase()}`)) return null;
    if (leading.some(word => DESTRUCTIVE_WORD.test(word)) || (VERB_ANYWHERE.has(name) && argv.some(word => DESTRUCTIVE_WORD.test(word)))) return null;
    if (RUNNER_COMMANDS.has(name) || leading.some(word => RUNNER_SUBCOMMANDS.has(word.toLowerCase()))) return exactKey(argv);
    // A word with whitespace could make two different argvs share one key.
    const words = [argv[0]!, ...leading];
    if (decidesBehind(name, leading, argv.slice(words.length))) return exactKey(argv);
    return words.some(word => /\s/.test(word)) ? null : words.join(' ');
  }

  if (KEYED_BY_NAME.has(name)) return OPENERS.has(name) && !argv.slice(1).every(opensAsDocument) ? exactKey(argv) : argv[0]!;
  return exactKey(argv);
}

/** The key for a file write: the folder it writes into. */
export function getFileWriteRememberKey(filePath: string): string {
  return `write:${dirname(resolve(expandPath(filePath)))}`;
}

/**
 * The hosts a single plain curl/wget call talks to, or `null` when that cannot
 * be vouched for: any other command (a chain could reach any host), extra
 * targets read from a config or input file, or an argument that looks like a
 * URL but does not parse cleanly. Every URL-like argument counts, not just the first.
 */
export function getNetworkCommandHosts(command: string): string[] | null {
  const argv = parseSimpleCommand(command);
  if (!argv) return null;
  const name = commandName(argv);
  if (name !== 'curl' && name !== 'wget') return null;

  const hosts = new Set<string>();
  for (const arg of argv.slice(1)) {
    if (HIDDEN_TARGET_OPTIONS.has(arg.split('=', 1)[0]!) || optionsOf(name, arg).some(option => LEADS_ELSEWHERE[name].test(option))) return null;
    if (arg.startsWith('-')) {
      if (arg.includes('://')) return null; // an option carrying a URL (`--url=...`)
      continue;
    }
    let host: string | undefined;
    if (arg.includes('://') || arg.startsWith('[')) {
      host = URL_WITH_SCHEME.exec(arg)?.[1] ?? URL_WITHOUT_SCHEME.exec(arg)?.[1];
      if (!host) return null;
    } else {
      host = URL_WITHOUT_SCHEME.exec(arg)?.[1];
    }
    if (host) hosts.add(host.toLowerCase());
  }
  return [...hosts];
}

/** Options with which a call gives something away or changes something, and those with which it writes files here. */
const SENDS = {
  curl: /^(?:-[dFTQ]$|--(?:data|form|json|upload|mail|quote|post))/,
  wget: /^--(?:po|bo|me)/,
};
/** Long options of curl that only say how it reads. Any other one counts as both, since curl also takes the beginning of a name (`--dat`). */
const CURL_READS = /^--(?:silent|show-error|location|fail|fail-with-body|fail-early|include|head|get|header|user-agent|referer|user|oauth2-bearer|cookie|compressed|insecure|verbose|globoff|no-.*|max-.*|connect-timeout|retry.*|http.*|ipv[46]|tlsv1.*|proto.*|cacert|range|write-out|request|path-as-is|parallel|next|url|keepalive.*|speed-.*|limit-rate|progress-bar|styled-output)(?:=|$)/;
const CURL_SAVES = /^(?:-[oOJcD]$|--(?:output|remote-name|remote-header-name|cookie-jar|dump-header|trace|stderr|libcurl|etag-save|hsts))/;

/**
 * What a yes for this call covers, or `null` (see `getNetworkCommandHosts`): reading from its hosts, and beside it
 * `send <host>` and `save <host>` when the call does that. A yes for a page does not let a file be uploaded there.
 */
export function getNetworkCommandDomains(command: string): string[] | null {
  const hosts = getNetworkCommandHosts(command);
  if (!hosts) return null;
  const [program = '', ...args] = parseSimpleCommand(command)!;
  const name = commandName([program]) as 'curl' | 'wget';
  const options = args.flatMap(arg => optionsOf(name, arg));
  const methods = args.flatMap((arg, i) => (arg === '--request' || /^-[a-zA-Z#0-9:]*X$/.test(arg) ? args[i + 1] ?? '' : /^-[a-zA-Z#0-9:]*X(.+)$/.exec(arg)?.[1] ?? []));
  const isUnknown = name === 'curl' && options.some(option => option.startsWith('--') && !CURL_READS.test(option) && !CURL_SAVES.test(option) && !SENDS.curl.test(option));
  const isSent = isUnknown || options.some(option => SENDS[name].test(option)) || methods.some(method => !/^(?:get|head|options)$/i.test(method));
  const isSaved = name === 'curl' ? isUnknown || options.some(option => CURL_SAVES.test(option)) : !args.some((arg, i) => /^-[a-zA-Z]*O-$/.test(arg) || arg === '--spider' || arg === '--output-document=-' || (/^-[a-zA-Z]*O$/.test(arg) && args[i + 1] === '-'));
  return hosts.flatMap(host => [host, ...(isSent ? [`send ${host}`] : []), ...(isSaved ? [`save ${host}`] : [])]);
}
