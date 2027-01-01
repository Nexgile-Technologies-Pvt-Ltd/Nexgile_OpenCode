/**
 * Every simple command a shell string would run, for safety checks that must see
 * past chains, pipes, subshells, `$(...)`, `if`/`for` bodies and `sh -c '...'`.
 *
 * Unlike `parseSimpleCommand` (which refuses anything but one plain command), this
 * collects all commands, so a check like "does this delete files?" cannot be
 * dodged with `true && rm -rf x` or `echo $(rm x)`. When the parser fails (some
 * valid bash it does not know), a plain tokenizer splits on `; & | && || newline`
 * instead: good enough to find command names and path arguments.
 *
 * Used by the Guarded-mode screener (`guarded-rules.ts`), the always-ask class
 * (`always-ask.ts`) and folder confinement.
 */

import { tmpdir } from 'node:os';
import { parseBash } from '../bash-parse.ts';

export interface ShellRedirect {
  /** `>`, `>>`, `<`, `>|`, `&>` ... */
  op: string;
  target: string;
}

export interface ShellCommand {
  /** Command name followed by its arguments, quotes removed. */
  argv: string[];
  /** File redirections attached to this command. */
  redirects: ShellRedirect[];
  /** The command's output is piped into the next command of a pipeline. */
  pipesTo?: ShellCommand;
  /** Run in the background (`cmd &`): the line goes on without waiting for it. */
  background?: boolean;
}

/** Shells whose `-c` argument is another script. */
const SHELLS = new Set(['sh', 'bash', 'zsh', 'dash', 'ksh', 'fish', 'pwsh', 'powershell', 'cmd', 'cmd.exe', 'powershell.exe', 'pwsh.exe']);

const MAX_DEPTH = 4;

interface Node {
  type?: string;
  [key: string]: unknown;
}

function wordText(node: unknown): string | null {
  if (!node || typeof node !== 'object') return null;
  const text = (node as Node).text;
  return typeof text === 'string' ? text : null;
}

/** Strip one layer of matching quotes left on words that carry expansions (`"$f"`). */
export function unquote(text: string): string {
  if (text.length >= 2 && ((text.startsWith('"') && text.endsWith('"')) || (text.startsWith("'") && text.endsWith("'")))) {
    return text.slice(1, -1);
  }
  return text;
}

function fromCommandNode(node: Node): ShellCommand | null {
  const name = wordText(node.name);
  if (!name) return null;
  const argv = [unquote(name)];
  const redirects: ShellRedirect[] = [];
  for (const item of (Array.isArray(node.suffix) ? node.suffix : []) as Node[]) {
    if (item?.type === 'Redirect') {
      const op = (item.op as Node | undefined)?.text;
      const target = wordText(item.file);
      if (typeof op === 'string' && target) redirects.push({ op, target: unquote(target) });
      continue;
    }
    const text = wordText(item);
    if (text !== null && item?.type === 'Word') argv.push(unquote(text));
  }
  for (const item of (Array.isArray(node.prefix) ? node.prefix : []) as Node[]) {
    if (item?.type === 'Redirect') {
      const op = (item.op as Node | undefined)?.text;
      const target = wordText(item.file);
      if (typeof op === 'string' && target) redirects.push({ op, target: unquote(target) });
    }
  }
  return { argv, redirects, ...(node.async === true ? { background: true } : {}) };
}

/** Walk the whole AST (any node type), collecting Command nodes in source order. */
function walk(node: unknown, out: ShellCommand[], depth: number): void {
  if (!node || typeof node !== 'object') return;
  if (Array.isArray(node)) {
    for (const child of node) walk(child, out, depth);
    return;
  }
  const n = node as Node;
  // `a | b &`, `(cd x && npm start) &`, `while …; done &`: every command inside runs in the background
  if (n.async === true && n.type !== 'Command') {
    const before = out.length;
    walk({ ...n, async: false }, out, depth);
    for (const cmd of out.slice(before)) cmd.background = true;
    return;
  }
  if (n.type === 'Pipeline' && Array.isArray(n.commands)) {
    let previous: ShellCommand | undefined;
    for (const child of n.commands as Node[]) {
      const before = out.length;
      walk(child, out, depth);
      const first = out[before];
      if (previous && first) previous.pipesTo = first;
      previous = out[out.length - 1] ?? previous;
    }
    return;
  }
  if (n.type === 'Command') {
    const cmd = fromCommandNode(n);
    if (cmd) {
      out.push(cmd);
      expandNestedScript(cmd, out, depth);
    }
  }
  for (const [key, value] of Object.entries(n)) {
    if (key === 'loc' || key === 'type' || key === 'text') continue;
    // A Command's own name/suffix were read above; their expansions are walked here.
    walk(value, out, depth);
  }
}

/** The script in the arguments of `sh -c '<script>'`, `bash -lc '<script>'` or `eval '<script>'`, or null for any other command. */
export function nestedScript(argv: readonly string[]): string | null {
  const name = commandBaseName(argv[0] ?? '');
  if (name === 'eval') return argv.slice(1).join(' ');
  if (!SHELLS.has(name)) return null;
  // -c, -lc, -ic, /c (cmd.exe), -Command / -c (PowerShell)
  const at = argv.findIndex((arg, i) => i > 0 && (/^-[a-z]*c$/i.test(arg) || /^\/c$/i.test(arg) || /^-command$/i.test(arg)));
  return at < 0 ? null : argv.slice(at + 1).join(' ');
}

/** The command in a command's arguments runs too. */
function expandNestedScript(cmd: ShellCommand, out: ShellCommand[], depth: number): void {
  if (depth >= MAX_DEPTH) return;
  const argv = unwrapCommand(cmd.argv).argv;
  const script = nestedScript(argv);
  if (script) out.push(...collectInner(script, depth + 1));
  const name = commandBaseName(argv[0] ?? '');
  // `bash <<< "git push"`
  for (const { op, target } of SHELLS.has(name) ? cmd.redirects : []) if (op.startsWith('<') && /\s/.test(target)) out.push(...collectInner(target, depth + 1));
  const given = name === 'find' ? givenToFind(argv) : name === 'git' ? givenToGit(argv) : [];
  for (const inner of given) {
    if (typeof inner === 'string') out.push(...collectInner(inner, depth + 1));
    else {
      const command: ShellCommand = { argv: inner, redirects: [] };
      out.push(command);
      expandNestedScript(command, out, depth + 1);
    }
  }
}

/** What `find` runs for each file: `find . -name '*.orig' -exec rm {} \;` */
function givenToFind(argv: readonly string[]): string[][] {
  const commands: string[][] = [];
  for (let i = 1; i < argv.length; i++) {
    if (!/^-(?:exec|ok)(?:dir)?$/.test(argv[i]!)) continue;
    const end = argv.findIndex((word, at) => at > i && (word === ';' || (word === '+' && argv[at - 1] === '{}')));
    const command = argv.slice(i + 1, end < 0 ? undefined : end);
    if (command.length > 0) commands.push(command);
    i += command.length;
  }
  return commands;
}

/** What git runs for somebody: an alias that the line itself gives (`git -c alias.p=push p`), and what it is handed (`submodule foreach`, `bisect run`, `rebase -x`). A text is a script. */
function givenToGit(argv: readonly string[]): (string | string[])[] {
  const aliases = new Map<string, string>();
  let at = 1;
  while (at < argv.length && argv[at]!.startsWith('-')) {
    const alias = argv[at] === '-c' ? /^alias\.([^=]+)=(.*)$/is.exec(argv[at + 1] ?? '') : null;
    if (alias) aliases.set(alias[1]!.toLowerCase(), alias[2]!);
    at += SUBCOMMAND_VALUE_OPTIONS.git!.has(argv[at]!) ? 2 : 1;
  }
  const rest = argv.slice(at + 1);
  const alias = aliases.get((argv[at] ?? '').toLowerCase());
  if (alias !== undefined) return [alias.startsWith('!') ? `${alias.slice(1)} ${rest.join(' ')}` : ['git', ...alias.split(/\s+/).filter(Boolean), ...rest]];
  const after = (word: string): string[] => { const from = rest.indexOf(word); return from < 0 ? [] : rest.slice(from + 1); };
  if (argv[at] === 'submodule') return [after('foreach').filter((word, i) => i > 0 || !/^(?:-q|--quiet|--recursive)$/.test(word)).join(' ')].filter(Boolean);
  if (argv[at] === 'bisect') return [after('run')].filter((command) => command.length > 0);
  if (argv[at] !== 'rebase') return [];
  return rest.flatMap((word, i) => (word === '-x' || word === '--exec' ? [rest[i + 1] ?? ''] : /^(?:--exec=|-x.)/.test(word) ? [word.replace(/^(?:--exec=|-x)/, '')] : [])).filter(Boolean);
}

function collectInner(raw: string, depth: number): ShellCommand[] {
  const out: ShellCommand[] = [];
  const script = normalizeAmpersandRedirects(withPlainQuotes(raw));
  try {
    walk(parseBash(script), out, depth);
  } catch {
    for (const cmd of tokenizeFallback(script)) {
      out.push(cmd);
      expandNestedScript(cmd, out, depth);
    }
  }
  return out;
}

const SAID_BY_ESCAPE: Readonly<Record<string, string>> = { a: '\x07', b: '\b', e: '\x1B', E: '\x1B', f: '\f', n: '\n', r: '\r', t: '\t', v: '\v' };
const unescaped = (text: string): string => text.replace(/\\(?:x([0-9a-fA-F]{1,2})|u([0-9a-fA-F]{1,4})|U([0-9a-fA-F]{1,8})|([0-7]{1,3})|([\s\S]))/g, (_, hex, short, long, octal, sign) => {
  if (sign !== undefined) return SAID_BY_ESCAPE[sign] ?? sign;
  const code = octal !== undefined ? parseInt(octal, 8) : parseInt(hex ?? short ?? long, 16);
  return code > 0 && code <= 0x10ffff ? String.fromCodePoint(code) : '';
});

/** `$'pu\x73h'` and `$"push"` of Bash as quotes that the parser reads: `'push'` and `"push"`. */
export function withPlainQuotes(script: string): string {
  if (!/\$['"]/.test(script)) return script;
  let out = '';
  let quote: '"' | "'" | null = null;
  for (let i = 0; i < script.length; i++) {
    const ch = script[i]!;
    if (ch === '\\' && quote !== "'") { out += ch + (script[i + 1] ?? ''); i++; continue; }
    if (quote === null && ch === '$' && script[i + 1] === '"') continue;
    const ansi = quote === null && ch === '$' ? /^\$'((?:\\[\s\S]|[^'\\])*)'/.exec(script.slice(i)) : null;
    if (ansi) { out += `'${unescaped(ansi[1]!).replaceAll("'", String.raw`'\''`)}'`; i += ansi[0].length - 1; continue; }
    if (ch === quote) quote = null;
    else if (quote === null && (ch === '"' || ch === "'")) quote = ch;
    out += ch;
  }
  return out;
}

/**
 * A line without the signs that only the shell reads (`me""rge`, `pu\sh`, `$'push'`), for a first look at whether a word stands in it at all. What the line does, `collectShellCommands`
 * says.
 */
export const withoutQuotes = (command: string): string => withPlainQuotes(command).replace(/\\\r?\n|["'\\]/g, '');
/** A word that only the shell can read: `$WORD`, `$(echo push)`, `{push,}`. */
export const isOpenWord = (word: string): boolean => /[$`]|\{[^}]*,/.test(word);

/**
 * Bash's `&>file`, `&>>file` (stdout and stderr to a file) and `|&` (pipe both), outside quotes,
 * as the parser reads them: `>file`, `>>file`, `|`. The parser has no `&>` and would otherwise
 * read `cmd &>log` as `cmd &` (background) followed by a lost `>log`.
 */
export function normalizeAmpersandRedirects(script: string): string {
  if (!script.includes('&')) return script;
  let out = '';
  let quote: '"' | "'" | null = null;
  for (let i = 0; i < script.length; i++) {
    const ch = script[i]!;
    if (quote) {
      if (ch === '\\' && quote === '"') { out += ch + (script[i + 1] ?? ''); i++; continue; }
      if (ch === quote) quote = null;
      out += ch;
      continue;
    }
    if (ch === '\\') { out += ch + (script[i + 1] ?? ''); i++; continue; }
    if (ch === "'" || ch === '"') { quote = ch; out += ch; continue; }
    const prev = script[i - 1];
    // `&>` (not the `>&` of `2>&1`, not `&&>`)
    if (ch === '&' && script[i + 1] === '>' && prev !== '>' && prev !== '<' && prev !== '&') { out += ' '; continue; }
    if (ch === '&' && prev === '|' && script[i - 2] !== '|') { out += ' '; continue; }
    out += ch;
  }
  return out;
}

/** Split a command line the parser rejected: `; & | && || newline` separate commands. */
function tokenizeFallback(command: string): ShellCommand[] {
  const commands: ShellCommand[] = [];
  let current: string[] = [];
  let redirects: ShellRedirect[] = [];
  let pendingRedirect: string | null = null;
  const flush = () => {
    if (current.length > 0) commands.push({ argv: current, redirects });
    current = [];
    redirects = [];
    pendingRedirect = null;
  };
  // A redirect is read before a separator, so the `&` of `2>&1` / `>&2` is not taken for `cmd &`
  const tokenRe = /\s*(?:(\d*[<>]&(?=[\d-])|\d*>>?|<)|(&&|\|\||[;&|\n])|'([^']*)'|"((?:\\.|[^"\\])*)"|((?:\\.|[^\s;&|<>'"])+))/g;
  let match: RegExpExecArray | null;
  while ((match = tokenRe.exec(command)) !== null) {
    if (match[0].trim() === '' && !match[2]) break;
    if (match[2]) {
      const background = match[2] === '&' && current.length > 0;
      flush();
      if (background) commands[commands.length - 1]!.background = true;
      continue;
    }
    if (match[1]) { pendingRedirect = match[1].replace(/^\d+/, ''); continue; }
    // Bash quote removal: inside "..." a backslash quotes only $ ` " \ ; outside quotes any character
    const word = match[3]
      ?? (match[4] !== undefined ? match[4].replace(/\\([$`"\\])/g, '$1') : undefined)
      ?? (match[5] ?? '').replace(/\\(.)/g, '$1');
    if (pendingRedirect) {
      redirects.push({ op: pendingRedirect, target: word });
      pendingRedirect = null;
      continue;
    }
    current.push(word);
  }
  flush();
  return commands;
}

/**
 * All simple commands `command` would run (including nested `sh -c` scripts and
 * command substitutions), in source order. Never throws.
 */
export function collectShellCommands(command: string): ShellCommand[] {
  if (!command.trim()) return [];
  const { script, scripts } = separateHeredocs(command);
  return [...collectInner(script, 0), ...scripts.flatMap(body => collectInner(body, 1))];
}

/** A here-document's start: `<<EOF`, `<<-EOF`, `<<'EOF'`, `<< "EOF"` (not a `<<<` here-string). */
const HEREDOC_START = /(?<!<)<<(-?)[ \t]*(['"]?)([A-Za-z_][\w.-]*)\2/g;
/** Words that make a here-document's body a script that runs: a shell or `eval`/`source` reads it. */
const RUNS_STDIN = new RegExp(`(?:^|[\\s;&|(])(?:${[...SHELLS].map(s => s.replace(/[.]/g, '\\.')).join('|')}|eval|source|xargs)(?=$|[\\s;&|)])`, 'i');

/**
 * Here-documents are the command's input, not more commands: `git commit -F - <<'EOF'` with a
 * message naming `/api/todos`, or `python - <<'PY'` with code, used to be read line by line as
 * commands (a write to `/api/todos`). The bodies come out of the line; a body that a shell on that
 * line runs (`bash <<EOF`, `cat <<EOF | sh`, `ssh host bash <<EOF`) is returned to be read as a
 * script, so nothing it runs is hidden. A here-document whose end line never comes is left alone.
 * Exported for tests.
 */
export function separateHeredocs(command: string): { script: string; scripts: string[] } {
  if (!command.includes('<<')) return { script: command, scripts: [] };
  const lines = command.split('\n');
  const kept: string[] = [];
  const scripts: string[] = [];
  for (let i = 0; i < lines.length; i++) {
    const line = lines[i]!;
    const starts = [...line.matchAll(HEREDOC_START)];
    if (starts.length === 0) { kept.push(line); continue; }
    // Each here-document's body follows the line, in order, up to its end word.
    let next = i + 1;
    const bodies: string[] = [];
    let closed = true;
    const substitutions: string[] = [];
    for (const start of starts) {
      const stripTabs = start[1] === '-';
      const quoted = start[2] !== '';
      const word = start[3]!;
      const body: string[] = [];
      let found = false;
      for (; next < lines.length; next++) {
        const text = stripTabs ? lines[next]!.replace(/^\t+/, '') : lines[next]!;
        if (text === word) { found = true; next++; break; }
        body.push(lines[next]!);
      }
      if (!found) { closed = false; break; }
      bodies.push(body.join('\n'));
      // An unquoted end word expands the body: its `$(...)` and backquotes run.
      if (!quoted) substitutions.push(...commandSubstitutions(body.join('\n')));
    }
    if (!closed) { kept.push(line); continue; }
    kept.push(line.replace(HEREDOC_START, ' '));
    if (RUNS_STDIN.test(line)) scripts.push(...bodies);
    else scripts.push(...substitutions);
    i = next - 1;
  }
  return { script: kept.join('\n'), scripts };
}

/** `rm`, `/bin/rm`, `RM.EXE` → `rm` (lowercase, no directory, no `.exe`). */
export function commandBaseName(word: string): string {
  return (word.split(/[\\/]/).pop() ?? '').toLowerCase().replace(/\.exe$/, '');
}

/** Commands that run the command in their arguments (`sudo rm x` runs `rm x`). */
const WRAPPERS = new Set([
  'sudo', 'doas', 'pkexec', 'su', 'run0', 'env', 'nohup', 'time', 'timeout', 'nice', 'ionice', 'stdbuf',
  'command', 'builtin', 'exec', 'xargs', 'caffeinate', 'unbuffer', 'chpst', 'setsid', 'flock', 'watch', 'busybox',
]);

/** Options of wrappers that take a value (`timeout -s KILL 5 rm x`, `sudo -u root rm`). */
const WRAPPER_VALUE_OPTIONS = new Set(['-u', '-g', '-s', '-k', '-n', '-p', '-C', '-I', '-d', '-L', '-P', '--signal', '--user', '--group']);

/**
 * The command a wrapper chain ends up running: `sudo -u x nice -n 5 rm -rf y`
 * → `{ wrappers: ['sudo', 'nice'], argv: ['rm', '-rf', 'y'] }`.
 */
export function unwrapCommand(argv: readonly string[]): { wrappers: string[]; argv: string[] } {
  const wrappers: string[] = [];
  let rest = [...argv];
  for (let guard = 0; guard < 8 && rest.length > 0; guard++) {
    const name = commandBaseName(rest[0]!);
    if (!WRAPPERS.has(name)) break;
    wrappers.push(name);
    let i = 1;
    while (i < rest.length) {
      const arg = rest[i]!;
      if (name === 'env' && /^[A-Za-z_][A-Za-z0-9_]*=/.test(arg)) { i++; continue; }
      if (arg === '--') { i++; break; }
      if (!arg.startsWith('-')) {
        // timeout's duration and nice's adjustment come before the command
        if ((name === 'timeout') && /^\d+(\.\d+)?[smhd]?$/.test(arg)) { i++; continue; }
        break;
      }
      if (WRAPPER_VALUE_OPTIONS.has(arg)) i += 2;
      else i++;
    }
    rest = rest.slice(i);
  }
  return { wrappers, argv: rest };
}

/**
 * Options of a program that stand before or between its subcommands and take the next word as
 * their value. Without them `git -C ../b push --force` reads as the subcommand `../b`, and
 * neither a rule nor a risk for `git push` sees it.
 */
const SUBCOMMAND_VALUE_OPTIONS: Readonly<Record<string, ReadonlySet<string>>> = {
  git: new Set(['-C', '-c', '--git-dir', '--work-tree', '--namespace', '--super-prefix', '--config-env', '--attr-source']),
  gh: new Set(['-R', '--repo', '--hostname']),
  glab: new Set(['-R', '--repo', '--hostname']),
  docker: new Set(['-c', '--context', '-H', '--host', '--config', '-l', '--log-level', '--tlscacert', '--tlscert', '--tlskey', '-f', '--file', '-p', '--project-name', '--project-directory', '--profile', '--env-file']),
  podman: new Set(['-c', '--connection', '--url', '--identity', '--log-level', '--root', '--runroot', '--storage-driver']),
  kubectl: new Set(['-n', '--namespace', '--context', '--cluster', '--kubeconfig', '-s', '--server', '--user', '--token', '--as', '--as-group', '--request-timeout', '-v']),
  oc: new Set(['-n', '--namespace', '--context', '--cluster', '--kubeconfig', '-s', '--server', '--user', '--token', '--as', '--as-group', '--request-timeout', '-v']),
  helm: new Set(['-n', '--namespace', '--kube-context', '--kubeconfig', '--kube-apiserver', '--kube-token', '--registry-config', '--repository-config']),
  aws: new Set(['--profile', '--region', '--output', '--endpoint-url', '--query', '--color', '--ca-bundle', '--cli-read-timeout', '--cli-connect-timeout']),
  gcloud: new Set(['--project', '--account', '--configuration', '--format', '--verbosity', '--impersonate-service-account', '--billing-project', '--flags-file']),
  gsutil: new Set(['-o', '-h', '-u', '-i']),
  az: new Set(['--subscription', '-o', '--output', '--query']),
  doctl: new Set(['-t', '--access-token', '-u', '--api-url', '-c', '--config', '--context', '-o', '--output']),
  hcloud: new Set(['--context', '--config', '--endpoint', '--log-file']),
  pulumi: new Set(['-C', '--cwd', '--color', '-v', '--verbose', '--profiling', '--tracing']),
  eksctl: new Set(['-v', '--verbose', '-C', '--color', '--profile', '-r', '--region']),
  npm: new Set(['--prefix', '-C', '-w', '--workspace', '--registry', '--userconfig', '--cache', '--loglevel']),
  pnpm: new Set(['--dir', '-C', '-F', '--filter', '--registry', '--loglevel']),
  yarn: new Set(['--cwd']),
  bun: new Set(['--cwd', '-c', '--config', '--env-file']),
  cargo: new Set(['-C', '--config', '--color', '-Z']),
  poetry: new Set(['-C', '--directory', '-P', '--project']),
  hatch: new Set(['-e', '--env', '-p', '--project', '--config', '--data-dir', '--cache-dir']),
  vercel: new Set(['--cwd', '-S', '--scope', '-T', '--team', '-t', '--token', '-A', '--local-config', '-Q', '--global-config']),
  netlify: new Set(['--auth', '--filter']),
  fly: new Set(['-a', '--app', '-c', '--config', '-t', '--access-token']),
  flyctl: new Set(['-a', '--app', '-c', '--config', '-t', '--access-token']),
  wrangler: new Set(['-c', '--config', '-e', '--env', '--cwd', '--env-file']),
  firebase: new Set(['-P', '--project', '-c', '--config', '--account', '--token']),
  heroku: new Set(['-a', '--app', '-r', '--remote', '-t', '--team']),
  systemctl: new Set(['-H', '--host', '-M', '--machine', '-t', '--type', '-p', '--property']),
};

/** Is this word an option of the program, and does the word after it belong to it? */
export function optionLength(argv: readonly string[], at: number): 0 | 1 | 2 {
  const word = argv[at] ?? '';
  const name = commandBaseName(argv[0] ?? '');
  // `cargo +nightly publish` names the toolchain
  if (!word.startsWith('-') && !(name === 'cargo' && word.startsWith('+'))) return 0;
  return Object.hasOwn(SUBCOMMAND_VALUE_OPTIONS, name) && SUBCOMMAND_VALUE_OPTIONS[name]!.has(word) ? 2 : 1;
}

/**
 * A command as a rule names it: the program without its folder, then its subcommand, without the
 * options in between: `/usr/bin/git -C ../b push -f` → `git push -f`. Only for programs whose
 * options are known; every other command keeps its words.
 */
export function plainCommand(argv: readonly string[]): string[] {
  const program = argv[0];
  if (program === undefined) return [];
  const name = commandBaseName(program);
  const head = /^(?:[/\\]|[A-Za-z]:[/\\])/.test(program) ? name : program;
  let at = 1;
  if (Object.hasOwn(SUBCOMMAND_VALUE_OPTIONS, name)) {
    for (let length = optionLength(argv, at); length > 0; length = optionLength(argv, at)) at += length;
  }
  // Options and nothing else (`git --version`) are the command
  return [head, ...argv.slice(at < argv.length ? at : 1)];
}

/** Device files commands write to as a matter of course; never a path in a folder. */
const DEVICE_TARGETS = new Set(['/dev/null', '/dev/stdout', '/dev/stderr', '/dev/stdin', '/dev/tty', '/dev/zero', '/dev/random', '/dev/urandom']);

/**
 * No file but a connection that Bash opens, here to a port of this machine: `(echo > /dev/tcp/localhost/3306)` asks whether a database
 * answers. A cloud run asked about it "Writes outside the connected folders", with nobody there to answer (#1117). Another host still asks.
 * The port may be the variable of a loop over ports: whatever it holds, nothing below `/dev/tcp/localhost` is a file, as no such folder is there.
 */
const LOCAL_PORT = /^\/dev\/(?:tcp|udp)\/(?:localhost|127(?:\.\d{1,3}){3}|0\.0\.0\.0|::1)\/(?:\d{1,5}|\$\w+|\$\{\w+\})$/;

/** `2>/dev/null`, `>/dev/stderr`, `>nul` (cmd/Git Bash on Windows), `/dev/fd/3`, `/dev/tcp/localhost/5432`. */
export function isDeviceTarget(word: string): boolean {
  return DEVICE_TARGETS.has(word) || /^\/dev\/fd\/\d+$/.test(word) || LOCAL_PORT.test(word) || /^nul$/i.test(word);
}

/**
 * A path word as the shell that runs it means it. On Windows the Bash tool is
 * Git Bash (MSYS), where `/c/x` and `/cygdrive/c/x` are `C:\x` and `/tmp` is the
 * user's temp folder; Node's path functions read `/c/x` as `C:\c\x` (Windows QA
 * run, item 5). Other words, and every word on other systems, come back as given.
 */
export function shellPathToNative(word: string, platform: NodeJS.Platform = process.platform, tempDir: string = tmpdir()): string {
  if (platform !== 'win32') return word;
  const drive = /^\/(?:cygdrive\/)?([a-zA-Z])(\/.*)?$/.exec(word);
  if (drive) return `${drive[1]!.toUpperCase()}:${(drive[2] ?? '/').replace(/\//g, '\\')}`;
  const tmp = /^\/tmp(\/.*)?$/.exec(word);
  if (tmp) return `${tempDir.replace(/[\\/]+$/, '')}${(tmp[1] ?? '').replace(/\//g, '\\')}`;
  return word;
}

/** The commands inside `$(...)` and backquotes of an expanded text (balanced, nested ones kept whole). */
function commandSubstitutions(text: string): string[] {
  const found: string[] = [];
  for (let i = 0; i < text.length; i++) {
    if (text[i] === '\\') { i++; continue; }
    if (text[i] === '$' && text[i + 1] === '(' && text[i + 2] !== '(') {
      let depth = 0;
      for (let j = i + 1; j < text.length; j++) {
        if (text[j] === '\\') { j++; continue; }
        if (text[j] === '(') depth++;
        else if (text[j] === ')' && --depth === 0) { found.push(text.slice(i + 2, j)); i = j; break; }
      }
    } else if (text[i] === '`') {
      const end = text.indexOf('`', i + 1);
      if (end > i) { found.push(text.slice(i + 1, end)); i = end; }
    }
  }
  return found;
}
