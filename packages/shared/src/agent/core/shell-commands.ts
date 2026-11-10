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
function unquote(text: string): string {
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
  return { argv, redirects };
}

/** Walk the whole AST (any node type), collecting Command nodes in source order. */
function walk(node: unknown, out: ShellCommand[], depth: number): void {
  if (!node || typeof node !== 'object') return;
  if (Array.isArray(node)) {
    for (const child of node) walk(child, out, depth);
    return;
  }
  const n = node as Node;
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

/** `sh -c '<script>'`, `bash -lc '<script>'`, `eval '<script>'`: the script runs too. */
function expandNestedScript(cmd: ShellCommand, out: ShellCommand[], depth: number): void {
  if (depth >= MAX_DEPTH) return;
  const name = commandBaseName(cmd.argv[0] ?? '');
  if (name === 'eval') {
    out.push(...collectInner(cmd.argv.slice(1).join(' '), depth + 1));
    return;
  }
  if (!SHELLS.has(name)) return;
  for (let i = 1; i < cmd.argv.length; i++) {
    const arg = cmd.argv[i]!;
    // -c, -lc, -ic, /c (cmd.exe), -Command / -c (PowerShell)
    if (/^-[a-z]*c$/i.test(arg) || /^\/c$/i.test(arg) || /^-command$/i.test(arg)) {
      const script = cmd.argv.slice(i + 1).join(' ');
      if (script) out.push(...collectInner(script, depth + 1));
      return;
    }
  }
}

function collectInner(script: string, depth: number): ShellCommand[] {
  const out: ShellCommand[] = [];
  try {
    walk(parseBash(script), out, depth);
  } catch {
    out.push(...tokenizeFallback(script));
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
  const tokenRe = /\s*(?:(&&|\|\||[;&|\n])|(\d*>>?|<|&>)|'([^']*)'|"((?:\\.|[^"\\])*)"|((?:\\.|[^\s;&|<>'"])+))/g;
  let match: RegExpExecArray | null;
  while ((match = tokenRe.exec(command)) !== null) {
    if (match[0].trim() === '' && !match[1]) break;
    if (match[1]) { flush(); continue; }
    if (match[2]) { pendingRedirect = match[2].replace(/^\d+/, ''); continue; }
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
  return collectInner(command, 0);
}

/** `rm`, `/bin/rm`, `RM.EXE` → `rm` (lowercase, no directory, no `.exe`). */
export function commandBaseName(word: string): string {
  return (word.split(/[\\/]/).pop() ?? '').toLowerCase().replace(/\.exe$/, '');
}

/** Commands that run the command in their arguments (`sudo rm x` runs `rm x`). */
const WRAPPERS = new Set([
  'sudo', 'doas', 'pkexec', 'su', 'run0', 'env', 'nohup', 'time', 'timeout', 'nice', 'ionice', 'stdbuf',
  'command', 'builtin', 'exec', 'xargs', 'caffeinate', 'unbuffer', 'chpst', 'setsid', 'flock', 'watch',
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

/** Device files commands write to as a matter of course; never a path in a folder. */
const DEVICE_TARGETS = new Set(['/dev/null', '/dev/stdout', '/dev/stderr', '/dev/stdin', '/dev/tty', '/dev/zero', '/dev/random', '/dev/urandom']);

/** `2>/dev/null`, `>/dev/stderr`, `>nul` (cmd/Git Bash on Windows), `/dev/fd/3`. */
export function isDeviceTarget(word: string): boolean {
  return DEVICE_TARGETS.has(word) || /^\/dev\/fd\/\d+$/.test(word) || /^nul$/i.test(word);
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
