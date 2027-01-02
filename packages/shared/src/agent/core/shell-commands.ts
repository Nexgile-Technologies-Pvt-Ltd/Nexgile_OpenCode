/**
 * Every simple command a shell string would run, for safety checks that must see
 * past chains, pipes, subshells, `$(...)`, `if`/`for` bodies and `sh -c '...'`.
 *
 * Unlike `parseSimpleCommand` (which refuses anything but one plain command), this
 * collects all commands, so a check like "does this delete files?" cannot be
 * dodged with `true && rm -rf x` or `echo $(rm x)`. When the parser fails (some
 * valid bash it does not know), a plain tokenizer splits on `; & | && || ( ) newline`
 * instead: good enough to find command names and path arguments.
 *
 * What only exists while the line runs stays unseen: a name in a variable (`$CMD x`), a file it
 * downloads or writes first, and what another machine runs (`ssh host '...'`).
 *
 * Used by the Guarded-mode screener (`guarded-rules.ts`), the always-ask class
 * (`always-ask.ts`) and folder confinement.
 */

import { tmpdir } from 'node:os';
import { dirname, posix, win32 } from 'node:path';
import { isNetworkPath, realPlace } from '../../utils/file-place.ts';
import { ansiCText, bashQuoteRemoval, parseBash } from '../bash-parse.ts';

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
  /** What it reads, where the line itself holds the text: a here-document, `<<< text`, `echo text | cmd` */
  input?: string;
  /** Run in the background (`cmd &`): the line goes on without waiting for it. */
  background?: boolean;
  /** `find` starts it for each file that it finds, so its `{}` is one of those. */
  startedByFind?: boolean;
}

/** Shells whose `-c` argument is another script. */
const SHELLS = new Set(['sh', 'bash', 'zsh', 'dash', 'ksh', 'mksh', 'ash', 'rbash', 'yash', 'csh', 'tcsh', 'fish', 'pwsh', 'powershell', 'cmd', 'cmd.exe', 'powershell.exe', 'pwsh.exe']);

const MAX_DEPTH = 8;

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

/** A redirect without a command of its own (`> f`, `{ } > f`) opens the file all the same: bash's own word for nothing stands for it. */
const NOTHING = ':';

function redirectsOf(items: unknown): ShellRedirect[] {
  return (Array.isArray(items) ? items as Node[] : []).flatMap(item => {
    const op = item?.type === 'Redirect' ? (item.op as Node | undefined)?.text : undefined;
    const target = typeof op === 'string' ? wordText(item.file) : null;
    return target ? [{ op: op as string, target: unquote(target) }] : [];
  });
}

function fromCommandNode(node: Node): ShellCommand | null {
  const name = wordText(node.name);
  const redirects = [...redirectsOf(node.suffix), ...redirectsOf(node.prefix)];
  if (!name && redirects.length === 0) return null;
  const argv = [name ? unquote(name) : NOTHING];
  for (const item of (Array.isArray(node.suffix) ? node.suffix : []) as Node[]) {
    const text = wordText(item);
    if (text !== null && item?.type === 'Word') argv.push(unquote(text));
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
  // `(a; b) > f`, `{ a; } > f`, `for …; done > f`: the file is opened before anything inside runs, so the first command there has it
  if (Array.isArray(n.redirections) && n.redirections.length > 0) {
    const before = out.length;
    walk({ ...n, redirections: undefined }, out, depth);
    const redirects = redirectsOf(n.redirections);
    if (out[before]) out[before].redirects.push(...redirects);
    else if (redirects.length > 0) out.push({ argv: [NOTHING], redirects });
    walk(n.redirections, out, depth);
    return;
  }
  if (n.type === 'Pipeline' && Array.isArray(n.commands)) {
    let previous: ShellCommand | undefined;
    const scripts: string[] = [];
    for (const child of n.commands as Node[]) {
      const before = out.length;
      walk(child, out, depth);
      const first = out[before];
      if (previous && first) scripts.push(...pipe(previous, first));
      previous = out[out.length - 1] ?? previous;
    }
    for (const script of scripts) collectNested(script, out, depth);
    return;
  }
  if (n.type === 'Command') {
    const cmd = fromCommandNode(n);
    if (cmd) {
      out.push(cmd);
      collectStarted(cmd, out, depth);
    }
  }
  // `${list[$(a)]}`: the parser leaves the words of an index as they are
  if (n.type === 'ParameterExpansion' && typeof n.parameter === 'string') for (const script of commandSubstitutions(n.parameter)) collectNested(script, out, depth);
  for (const [key, value] of Object.entries(n)) {
    if (key === 'loc' || key === 'type' || key === 'text') continue;
    // A Command's own name/suffix were read above; their expansions are walked here.
    walk(value, out, depth);
  }
}

/** Wrappers that give a word of theirs to a shell, and the option it stands in (`-c x`, `-qcx`, `--command=x`) or behind. */
const SCRIPT_OPTIONS: Readonly<Record<string, RegExp>> = {
  env: /^(?:-[a-zA-Z0]*?S|--split-string(?:=|$))([\s\S]*)$/,
  su: /^(?:-[a-z]*?c|--(?:session-)?command(?:=|$))([\s\S]*)$/,
  script: /^(?:-[a-z]*?c|--command(?:=|$))([\s\S]*)$/,
  flock: /^(?:-[a-z]*?c|--command(?:=|$))([\s\S]*)$/,
};

/**
 * The script in the arguments of `sh -c '<script>'`, `bash -lc '<script>'` or `eval '<script>'`, also behind a wrapper
 * (`timeout 60 bash -c '<script>'`), and in those of the wrappers that start a shell themselves. Null for any other command.
 */
export function nestedScript(argv: readonly string[]): string | null {
  for (let at: number | null = 0; at !== null && at < argv.length;) {
    const name = commandBaseName(argv[at]!);
    const first = argv[at + 1];
    if (name === 'eval') {
      let begin = at + 1;
      while (argv[begin] === 'eval' || argv[begin] === '--') begin++;
      return argv.slice(begin).join(' ');
    }
    // `trap '<script>' EXIT`; `trap - EXIT`, `trap EXIT` and `trap -p` start nothing
    if (name === 'trap') return (first === '--' ? argv[at + 2] : first?.startsWith('-') || argv.length < at + 3 ? null : first) || null;
    if (SHELLS.has(name)) return scriptOfShell(name, argv.slice(at));
    const next = wordsOfWrapper(argv, at);
    const option = Object.hasOwn(SCRIPT_OPTIONS, name) ? SCRIPT_OPTIONS[name]! : undefined;
    for (let i = at + 1; option && i < argv.length && (i <= next! || name !== 'env'); i++) {
      const value = option.exec(argv[i]!)?.[1];
      if (value !== undefined) return [...(value ? [value] : []), ...argv.slice(i + 1)].join(' ') || null;
    }
    // `watch 'a; b'` and `sg group 'a; b'` have a shell run their words
    if ((name === 'watch' || name === 'sg') && argv.slice(next!).some(word => /[\s;&|$`<>()]/.test(word))) return argv.slice(next!).join(' ');
    at = next;
  }
  return null;
}

function scriptOfShell(name: string, argv: readonly string[]): string | null {
  if (/^(?:pwsh|powershell)$/.test(name)) {
    for (let i = 1; i < argv.length; i++) {
      const option = /^[-/]([a-z]+)$/i.exec(argv[i]!)?.[1]?.toLowerCase();
      // Windows PowerShell takes words without an option for a command, the newer one for a file
      if (option === undefined) return name === 'powershell' ? argv.slice(i).join(' ') : null;
      if ('command'.startsWith(option)) return argv.slice(i + 1).join(' ');
      if (option === 'ec' || 'encodedcommand'.startsWith(option)) return Buffer.from(argv[i + 1] ?? '', 'base64').toString('utf16le');
      if ('file'.startsWith(option)) return null;
      if (/^(?:ep|ex\w*|v\w*|inp\w*|if|o\w*|w\w*|config\w*|custom\w*|settings\w*|psc\w*)$/.test(option)) i++;
    }
    return null;
  }
  if (name === 'cmd') {
    // Git Bash makes a folder of `/c`, so there it is `//c`
    for (let i = 1; i < argv.length; i++) {
      const begin = /^\/{1,2}(?:[a-z](?::\w+)?\/)*[ck]([\s\S]*)$/i.exec(argv[i]!)?.[1];
      if (begin !== undefined) return [...(begin ? [begin] : []), ...argv.slice(i + 1)].join(' ');
    }
    return null;
  }
  // All options come first, in any order: `bash -c -e '<script>'`, `bash -ce '<script>'`, `bash -o pipefail -c '<script>'`
  let isScript = false;
  let i = 1;
  for (; i < argv.length; i++) {
    const arg = argv[i]!;
    if (arg === '--' || arg === '-') { i++; break; }
    if (!/^[-+]./.test(arg)) break;
    if (arg.startsWith('--')) {
      if (arg === '--command') { isScript = true; continue; }
      if (/^--(?:rcfile|init-file|init-command)$/.test(arg)) i++;
      continue;
    }
    if (arg.startsWith('-') && arg.includes('c')) isScript = true;
    if (/[oO]$/.test(arg)) i++;
  }
  // What stands behind the script are its `$0`, `$1`, …: `sh -c 'rm "$@"' _ /x` names the file there
  return isScript ? argv.slice(i).join(' ') : null;
}

/** What a command starts with its words: the script of a shell, and what `find`, `fd` and `git` are handed to run. */
function startedWith(argv: readonly string[]): string[] {
  const script = nestedScript(argv);
  if (script) return [script];
  const { argv: words } = unwrapCommand(argv);
  const name = commandBaseName(words[0] ?? '');
  if (name === 'git') return startedByGit(words);
  const starts = name === 'find' ? /^-(?:exec|execdir|ok|okdir)$/ : name === 'fd' || name === 'fdfind' ? /^(?:-x|-X|--exec|--exec-batch)$/ : null;
  return starts ? startedByFind(words, starts) : [];
}

/** Collects what a command starts with its words. */
function collectStarted(cmd: ShellCommand, out: ShellCommand[], depth: number): void {
  const isFind = commandBaseName(unwrapCommand(cmd.argv).argv[0] ?? '') === 'find';
  for (const script of startedWith(cmd.argv)) {
    const before = out.length;
    collectNested(script, out, depth);
    if (isFind && out[before]) out[before].startedByFind = true;
  }
}

/** The commands that `find … -exec` and `fd -x` start for each file. */
function startedByFind(words: readonly string[], starts: RegExp): string[] {
  const lines: string[] = [];
  for (let i = 1; i < words.length; i++) {
    if (!starts.test(words[i]!)) continue;
    let end = i + 1;
    while (end < words.length && words[end] !== ';' && !(words[end] === '+' && words[end - 1] === '{}')) end++;
    const started = words.slice(i + 1, end);
    i = end;
    if (started.length > 0) lines.push(started.map(quoted).join(' '));
  }
  return lines;
}

/** What git runs for somebody: an alias that the line itself gives (`git -c alias.p=push p`), and what it is handed (`submodule foreach`, `bisect run`, `rebase -x`). */
function startedByGit(words: readonly string[]): string[] {
  const aliases = new Map<string, string>();
  let at = 1;
  for (let length = optionLength(words, at); length > 0; length = optionLength(words, at)) {
    const alias = words[at] === '-c' ? /^alias\.([^=]+)=([\s\S]*)$/i.exec(words[at + 1] ?? '') : null;
    if (alias) aliases.set(alias[1]!.toLowerCase(), alias[2]!);
    at += length;
  }
  const command = words[at] ?? '';
  const rest = words.slice(at + 1);
  const alias = aliases.get(command.toLowerCase());
  if (alias !== undefined) return [[alias.startsWith('!') ? alias.slice(1) : `git ${alias}`, ...rest.map(quoted)].join(' ')];
  const after = (word: string): string[] => rest.slice(rest.includes(word) ? rest.indexOf(word) + 1 : rest.length);
  if (command === 'submodule') {
    const script = after('foreach');
    while (/^(?:-q|--quiet|--recursive)$/.test(script[0] ?? '')) script.shift();
    return [script.join(' ')].filter(Boolean);
  }
  if (command === 'bisect') return [after('run').map(quoted).join(' ')].filter(Boolean);
  if (command !== 'rebase') return [];
  return rest.flatMap((word, i) => (word === '-x' || word === '--exec' ? rest[i + 1] : /^(?:--exec=|-x)([\s\S]+)$/.exec(word)?.[1]) ?? []);
}
const quoted = (word: string): string => (/^[\w./:=@%+,-]+$/.test(word) ? word : `'${word.replaceAll("'", `'\\''`)}'`);

/** Notes that one command reads what the other prints. When a shell reads a text that `echo` prints, the text is a script. */
function pipe(from: ShellCommand, to: ShellCommand): string[] {
  from.pipesTo ??= to;
  const [program = '', ...words] = unwrapCommand(from.argv).argv;
  const name = commandBaseName(program);
  const firstWord = words.findIndex(word => !/^-[neE]+$/.test(word));
  const printed = name === 'echo' ? (firstWord < 0 ? [] : [words.slice(firstWord).join(' ')])
    : name === 'printf' ? words.map(word => word.replace(/\\n/g, '\n'))
      : from.input !== undefined && (name === 'tee' || (name === 'cat' && words.every(word => word.startsWith('-')))) ? [from.input] : [];
  if (printed.length === 0) return [];
  to.input ??= printed.join('\n');
  return readsItsScript(to) ? printed : [];
}

/** A shell that gets no script and no file to run reads its commands: `| sh`, `| bash -s`, `source /dev/stdin`, `bash <(…)`. */
function readsItsScript(cmd: ShellCommand): boolean {
  const { argv } = unwrapCommand(cmd.argv);
  const name = commandBaseName(argv[0] ?? '');
  if (name !== 'source' && name !== '.' && !SHELLS.has(name)) return false;
  if (nestedScript(argv) !== null) return false;
  const file = argv.slice(1).find(arg => !/^[-+]./.test(arg));
  return file === undefined || file === '-' || file === '/dev/stdin' || file.startsWith('/dev/fd/') || argv.slice(1).some(arg => /^-[a-z]*s$/.test(arg));
}

/** Deeper than `MAX_DEPTH` a script is read as plain words, so that no number of shells hides what the last one runs. */
function collectNested(script: string, out: ShellCommand[], depth: number): void {
  out.push(...(depth < MAX_DEPTH ? collectInner(script, depth + 1) : tokenizeFallback(script, depth)));
}

function collectInner(raw: string, depth: number): ShellCommand[] {
  const inputs: Input[] = [];
  // Another number in each depth: a script inside names files of its own
  const add = (kind: Input['kind'], text: string): string => {
    const place = `/dev/fd/${63 + 100 * depth + inputs.length}`;
    inputs.push({ place, text, kind });
    return place;
  };
  const document = separateHeredocs(raw, body => add('document', body));
  const script = separateInputs(normalizeAmpersandRedirects(document.script), add);
  const out: ShellCommand[] = [];
  try {
    walk(parseBash(script), out, depth);
  } catch {
    out.push(...tokenizeFallback(script, depth));
  }
  for (const { place, text, kind } of inputs) {
    const user = out.find(cmd => cmd.argv.some(word => word.endsWith(place)) || cmd.redirects.some(({ target }) => target.endsWith(place)));
    if (kind === 'document' || kind === 'word') {
      const read = kind === 'word' ? bashQuoteRemoval(text) : text;
      if (kind === 'word') for (const substitution of commandSubstitutions(text, true)) collectNested(substitution, out, depth);
      if (!user) continue;
      user.redirects = user.redirects.filter(({ target }) => target !== place);
      user.input = read;
      const ran = [...(readsItsScript(user) ? [read] : []), ...(user.pipesTo ? pipe(user, user.pipesTo) : [])];
      // `separateHeredocs` has given the documents that a shell runs
      if (kind === 'word') for (const line of ran) collectNested(line, out, depth);
      continue;
    }
    const before = out.length;
    collectNested(text, out, depth);
    const [first, last] = [out[before], out[out.length - 1]];
    if (!user || !first) continue;
    for (const line of kind === '<' ? pipe(last!, user) : pipe(user, first)) collectNested(line, out, depth);
  }
  for (const body of document.scripts) collectNested(body, out, depth);
  return out;
}

/** The index of the quote that closes the one at `at`, or -1. In `"…"` a `$(…)` has quotes of its own. */
function endOfQuotes(text: string, at: number): number {
  const quote = text[at]!;
  if (quote === "'") return text.indexOf("'", at + 1);
  for (let i = at + 1; i < text.length; i++) {
    if (text[i] === '\\') i++;
    else if (text[i] === quote) return i;
    else if (quote === '"' && text[i] === '$' && text[i + 1] === '(') {
      const end = endOfBrackets(text, i + 1);
      if (end < 0) return -1;
      i = end;
    }
  }
  return -1;
}

/** The index of the bracket that closes the one at `at`, or -1. */
function endOfBrackets(text: string, at: number): number {
  let depth = 0;
  for (let i = at; i < text.length; i++) {
    const ch = text[i]!;
    if (ch === '\\') i++;
    else if (ch === '(') depth++;
    else if (ch === ')' && --depth === 0) return i;
    else if (ch === "'" || ch === '"' || ch === '`') {
      const end = endOfQuotes(text, i);
      if (end < 0) return -1;
      i = end;
    }
  }
  return -1;
}

/** Goes through what stands outside quotes, escapes and comments; `read` may put another text for what begins at a place. */
function replaceOutsideQuotes(script: string, read: (at: number) => { text: string; end: number } | null): string {
  let out = '';
  for (let i = 0; i < script.length; i++) {
    const ch = script[i]!;
    const found = ch === '\\' || ch === "'" || ch === '"' ? null : read(i);
    let end = i;
    if (found) {
      out += found.text;
      i = found.end;
      continue;
    }
    if (ch === '\\') end = i + 1;
    else if (ch === "'" || ch === '"') end = endOfQuotes(script, i);
    else if (ch === '#' && (i === 0 || /[\s;&|()]/.test(script[i - 1]!))) end = script.indexOf('\n', i) - 1;
    if (end < i) end = script.length - 1;
    out += script.slice(i, end + 1);
    i = end;
  }
  return out;
}

interface Input {
  /** What stands in the line in place of it, as bash names it */
  place: string;
  text: string;
  /** `<`: commands whose output is read, `>`: commands that read, `word` (after `<<<`) and `document`: a text that is read */
  kind: '<' | '>' | 'word' | 'document';
}

/** `$'pu\x73h'` and `$"push"` of bash at this place, as quotes that the parser reads: `'push'` and `"push"`. */
function plainQuotesAt(script: string, at: number): { text: string; end: number } | null {
  if (script[at] !== '$') return null;
  if (script[at + 1] === '"') return { text: '', end: at };
  if (script[at + 1] !== "'") return null;
  let end = at + 2;
  while (end < script.length && script[end] !== "'") end += script[end] === '\\' ? 2 : 1;
  return end < script.length ? { text: `'${ansiCText(script.slice(at + 2, end)).replaceAll("'", `'\\''`)}'`, end } : null;
}

/** A line whose quotes are all such that the parser reads. */
export const withPlainQuotes = (script: string): string => (/\$['"]/.test(script) ? replaceOutsideQuotes(script, at => plainQuotesAt(script, at)) : script);

/**
 * A line without the signs that only the shell reads (`me""rge`, `pu\sh`, `$'push'`), for a first look at whether a word stands in it at all. What the line does, `collectShellCommands`
 * says.
 */
export const withoutQuotes = (command: string): string => withPlainQuotes(command).replace(/\\\r?\n|["'\\]/g, '');
/** A word that only the shell can read: `$WORD`, `$(echo push)`, `{push,}`. */
export const isOpenWord = (word: string): boolean => /[$`]|\{[^}]*,/.test(word);

/** Takes out what the parser does not know: `<(a)` and `>(a)`, `<<< word`, and the quotes of `$'…'` and `$"…"`. */
function separateInputs(raw: string, add: (kind: Input['kind'], text: string) => string): string {
  return replaceOutsideQuotes(raw, at => {
    const ch = raw[at]!;
    const next = raw[at + 1];
    if (ch === '$') return plainQuotesAt(raw, at);
    if ((ch === '<' || ch === '>') && next === '(') {
      const end = endOfBrackets(raw, at + 1);
      return end < 0 ? null : { text: add(ch, raw.slice(at + 2, end)), end };
    }
    if (ch === '<' && raw.startsWith('<<<', at) && raw[at - 1] !== '<') {
      let start = at + 3;
      while (raw[start] === ' ' || raw[start] === '\t') start++;
      let end = start;
      for (; end < raw.length && !/[\s;&|<>()]/.test(raw[end]!); end++) {
        if (raw[end] === '\\') end++;
        else if (/["'`]/.test(raw[end]!) || (raw[end] === '$' && raw[end + 1] === '(')) {
          const close = raw[end] === '$' ? endOfBrackets(raw, end + 1) : endOfQuotes(raw, end);
          if (close < 0) return null;
          end = close;
        }
      }
      return { text: `< ${add('word', raw.slice(start, end))}`, end: end - 1 };
    }
    return null;
  });
}

/**
 * Bash's `&>file`, `&>>file` (stdout and stderr to a file) and `|&` (pipe both), outside quotes,
 * as the parser reads them: `>file`, `>>file`, `|`. The parser has no `&>` and would otherwise
 * read `cmd &>log` as `cmd &` (background) followed by a lost `>log`.
 */
export function normalizeAmpersandRedirects(script: string): string {
  if (!script.includes('&')) return script;
  return replaceOutsideQuotes(script, at => {
    if (script[at] !== '&') return null;
    const prev = script[at - 1];
    // `&>` (not the `>&` of `2>&1`, not `&&>`)
    const isRedirect = script[at + 1] === '>' && prev !== '>' && prev !== '<' && prev !== '&';
    return isRedirect || (prev === '|' && script[at - 2] !== '|') ? { text: ' ', end: at } : null;
  });
}

/** Words that stand before a command and run nothing themselves */
const BEFORE_A_COMMAND = new Set(['!', '{', 'do', 'then', 'else', 'elif', 'if', 'while', 'until', 'time', 'coproc']);

/** Split a command line the parser rejected: `; & | && || ( ) newline` separate commands. */
function tokenizeFallback(command: string, depth: number): ShellCommand[] {
  const commands: ShellCommand[] = [];
  const started: ShellCommand[] = [];
  const scripts: string[] = [];
  let current: string[] = [];
  let redirects: ShellRedirect[] = [];
  let pendingRedirect: string | null = null;
  let piped: ShellCommand | undefined;
  const flush = () => {
    while (current.length > 1 && (BEFORE_A_COMMAND.has(current[0]!) || /^[A-Za-z_]\w*\+?=/.test(current[0]!) || (current[0] === 'function' && current.length > 2))) current = current.slice(current[0] === 'function' ? 2 : 1);
    if (current.length === 0 && redirects.length > 0) current = [NOTHING];
    if (current.length > 0) {
      const made = { argv: current, redirects };
      commands.push(made);
      started.push(made);
      if (piped) scripts.push(...pipe(piped, made));
      piped = undefined;
    }
    current = [];
    redirects = [];
    pendingRedirect = null;
  };
  // A redirect is read before a separator, so the `&` of `2>&1` / `>&2` is not taken for `cmd &`
  const tokenRe = /[^\S\n]*(?:(\d*[<>]&(?=[\d-])|\d*>>?|<)|(&&|\|\||[;&|\n()`])|'([^']*)'|"((?:\\[\s\S]|[^"\\])*)"|(?<![^\s;&|()`])#[^\n]*|((?:\\[\s\S]|[^\s;&|<>'"()`])+))/g;
  let match: RegExpExecArray | null;
  let endOfWord = -1;
  while ((match = tokenRe.exec(command)) !== null) {
    if (match[0].trim() === '' && !match[2]) break;
    if (match[2]) {
      const background = match[2] === '&' && current.length > 0;
      flush();
      if (background) commands[commands.length - 1]!.background = true;
      if (match[2] === '|') piped = commands[commands.length - 1];
      continue;
    }
    if (match[1]) { pendingRedirect = match[1].replace(/^\d+/, ''); continue; }
    // Bash quote removal: inside "..." a backslash quotes only $ ` " \ ; outside quotes any character
    if (match[3] === undefined && match[4] === undefined && match[5] === undefined) continue; // a comment
    if (match[4]) scripts.push(...commandSubstitutions(match[4]));
    const word = match[3]
      ?? (match[4] !== undefined ? match[4].replace(/\\([$`"\\])/g, '$1') : undefined)
      ?? (match[5] ?? '').replace(/\\(.)/g, '$1');
    // `r"m"` is one word
    const isGlued = endOfWord === match.index && !/^\s/.test(match[0]);
    endOfWord = tokenRe.lastIndex;
    if (pendingRedirect) {
      redirects.push({ op: pendingRedirect, target: word });
      pendingRedirect = null;
      continue;
    }
    if (isGlued && current.length > 0) current[current.length - 1] += word;
    else current.push(word);
  }
  flush();
  if (depth < MAX_DEPTH) {
    for (const cmd of started) collectStarted(cmd, commands, depth);
    for (const script of scripts) collectNested(script, commands, depth);
  }
  return commands;
}

/**
 * All simple commands `command` would run (including nested `sh -c` scripts and
 * command substitutions), in source order. Never throws.
 */
export function collectShellCommands(command: string): ShellCommand[] {
  if (!command.trim()) return [];
  try {
    return collectInner(command, 0);
  } catch {
    // Brackets in brackets, deeper than the stack
    return tokenizeFallback(command, MAX_DEPTH);
  }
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
 * `place` names the file that stands in the line for a body. Exported for tests.
 */
export function separateHeredocs(command: string, place?: (body: string) => string): { script: string; scripts: string[] } {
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
    let at = 0;
    kept.push(line.replace(HEREDOC_START, () => (place ? `< ${place(bodies[at++]!)} ` : ' ')));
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

/**
 * Commands that run the command in their arguments (`sudo rm x` runs `rm x`): the options that take the next word as their value
 * (`timeout -s KILL 5 rm x`), and how many words of its own stand before the command (the 5).
 */
const WRAPPERS: Readonly<Record<string, { values?: string; words?: number }>> = {
  sudo: { values: '-u -g -h -p -C -D -R -r -t -T -U --user --group --host --prompt --close-from --chdir --chroot --role --type --command-timeout --other-user' },
  doas: { values: '-u -C -a' },
  pkexec: { values: '--user' },
  su: { values: '-s -g -G -w --shell --group --supp-group --whitelist-environment' },
  run0: { values: '-u -g -D -M --user --group --chdir --unit --property --description --slice --nice --setenv --machine --background' },
  env: { values: '-u -C -P -a --unset --chdir --argv0' },
  nohup: {},
  time: { values: '-f -o --format --output' },
  timeout: { values: '-s -k --signal --kill-after', words: 1 },
  nice: { values: '-n --adjustment' },
  ionice: { values: '-c -n --class --classdata' },
  stdbuf: { values: '-i -o -e --input --output --error' },
  command: {},
  builtin: {},
  exec: { values: '-a' },
  coproc: {},
  xargs: { values: '-a -d -E -I -L -n -P -s -J -R -S --arg-file --delimiter --max-lines --max-args --max-procs --max-chars --process-slot-var' },
  parallel: { values: '-j -N -n -a -I -S -L -s --jobs --max-args --max-replace-args --arg-file --colsep --joblog --sshlogin --delay --timeout --retries --workdir --tmpdir --results --halt' },
  caffeinate: { values: '-t -w' },
  unbuffer: {},
  chpst: { values: '-u -U -b -e -d -o -p -f -c -m -r -s -t -l -L -n -/' },
  setsid: {},
  flock: { values: '-w -E --timeout --wait --conflict-exit-code', words: 1 },
  watch: { values: '-n -q --interval --equexit' },
  sg: { values: '-c', words: 1 },
  script: { values: '-E -I -O -B -T -m -o --echo --log-in --log-out --log-io --log-timing --logging-format --output-limit', words: 1 },
  busybox: {},
  toybox: {},
  strace: { values: '-o -e -p -s -u -E -a -b -I -O -S -P -X -U --output --trace --string-limit --user --env --attach' },
  ltrace: { values: '-o -e -l -n -p -s -u -x -a -A -D -F -w --output' },
  setpriv: { values: '--reuid --regid --euid --egid --ruid --rgid --groups --inh-caps --ambient-caps --bounding-set --securebits --pdeathsig --selinux-label --apparmor-profile' },
  unshare: { values: '-S -G -R -w --setuid --setgid --root --wd --map-user --map-group --map-users --map-groups --propagation --setgroups --monotonic --boottime' },
  nsenter: { values: '-t -S -G -W --target --setuid --setgid --wdns' },
  chroot: { words: 1 },
  taskset: { words: 1 },
  'systemd-run': { values: '-p -u -E -M -H -D --property --unit --description --slice --setenv --machine --host --uid --gid --nice --working-directory --on-active --on-calendar --service-type' },
  prlimit: {},
  firejail: {},
};

/**
 * The command a wrapper chain ends up running: `sudo -u x nice -n 5 rm -rf y`
 * → `{ wrappers: ['sudo', 'nice'], argv: ['rm', '-rf', 'y'] }`.
 */
export function unwrapCommand(argv: readonly string[]): { wrappers: string[]; argv: string[] } {
  const wrappers: string[] = [];
  let at = 0;
  while (at < argv.length) {
    const next = wordsOfWrapper(argv, at);
    if (next === null) break;
    wrappers.push(commandBaseName(argv[at]!));
    at = next;
  }
  return { wrappers, argv: argv.slice(at) };
}

/** The option with which a wrapper starts its command in another folder. */
const FOLDER_OPTIONS: Readonly<Record<string, RegExp>> = {
  env: /^(?:-[a-zA-Z0]*?C|--chdir(?:=|$))([\s\S]*)$/,
  sudo: /^(?:-[a-zA-Z]*?D|--chdir(?:=|$))([\s\S]*)$/,
  run0: /^(?:-D|--chdir(?:=|$))([\s\S]*)$/,
  'systemd-run': /^--working-directory(?:=|$)([\s\S]*)$/,
  unshare: /^(?:-w|--wd(?:=|$))([\s\S]*)$/,
  nsenter: /^--wd(?:=|$)([\s\S]*)$/,
};

/** The folders that wrappers change to one after the other for the command they start: `env -C ../b rm x`. */
export function wrapperFolders(argv: readonly string[]): string[] {
  const folders: string[] = [];
  for (let at = 0; at < argv.length;) {
    const next = wordsOfWrapper(argv, at);
    if (next === null) break;
    const name = commandBaseName(argv[at]!);
    const option = Object.hasOwn(FOLDER_OPTIONS, name) ? FOLDER_OPTIONS[name]! : undefined;
    for (let i = at + 1; option && i < next; i++) {
      const value = option.exec(argv[i]!)?.[1];
      if (value !== undefined) folders.push(value || (argv[++i] ?? ''));
    }
    at = next;
  }
  return folders;
}

/** Where the command begins that the wrapper at `at` starts, or null when no wrapper stands there. */
function wordsOfWrapper(argv: readonly string[], at: number): number | null {
  const name = commandBaseName(argv[at]!);
  const wrapper = Object.hasOwn(WRAPPERS, name) ? WRAPPERS[name]! : null;
  // `command -v rm` only says where rm is
  if (!wrapper || (name === 'command' && /^-p?[vV]/.test(argv[at + 1] ?? ''))) return null;
  const values = wrapper.values?.split(' ') ?? [];
  let words = wrapper.words ?? 0;
  let i = at + 1;
  for (; i < argv.length; i++) {
    const arg = argv[i]!;
    if (arg === '--') { i++; break; }
    if (/^[A-Za-z_]\w*=/.test(arg) && /^(?:env|sudo|doas)$/.test(name)) continue;
    if (!arg.startsWith('-')) {
      if (words-- > 0) continue;
      break;
    }
    if (values.includes(arg)) i++;
  }
  return i;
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
 * Git Bash works out `..` before it looks for a drive, so `/usr/../c/x` is `C:\x` too, as is `/proc/cygdrive/c/x`.
 */
export function shellPathToNative(word: string, platform: NodeJS.Platform = process.platform, tempDir: string = tmpdir()): string {
  if (platform !== 'win32') return word;
  // Windows' own long form
  const long = /^[\\/]{2}[?.][\\/]([a-zA-Z]:[\\/].*)$/.exec(word);
  if (long) return long[1]!.replace(/\//g, '\\');
  const path = /^\/(?!\/)/.test(word) ? posix.normalize(word.replace(/\\/g, '/')) : word;
  const drive = /^\/(?:proc\/(?:self|\d+)\/root\/)?(?:(?:proc\/)?cygdrive\/)?([a-zA-Z])(\/.*)?$/.exec(path);
  if (drive) return `${drive[1]!.toUpperCase()}:${(drive[2] ?? '/').replace(/\//g, '\\')}`;
  const tmp = /^\/tmp(\/.*)?$/.exec(path);
  if (tmp) return `${tempDir.replace(/[\\/]+$/, '')}${(tmp[1] ?? '').replace(/\//g, '\\')}`;
  return word;
}

/** The folder that a command runs in and the top of the disk, as `/proc` names them; nobody else knows which command asks. */
const OWN_FOLDER = /^\/proc\/(?:self|thread-self|\$\$|\$BASHPID)\/cwd(?=\/|$)/;
const TOP_OF_DISK = /^\/proc\/(?:self|thread-self|\d+|\$\$|\$BASHPID|\$PPID)\/root(?=\/|$)/;

/**
 * The file that a command opens for a path word, when it runs in the folder `base`. A program goes through a link before it goes up: where `docs` is a link to
 * `/srv/wiki/docs`, `docs/../key` is `/srv/wiki/key` and no file beside `docs`. `cd` of the shell does not (`goesIn`), it takes the folder before the `/..` away.
 */
export function shellPathFrom(base: string, word: string, platform: NodeJS.Platform = process.platform, goesIn = false): string {
  const given = word.replace(OWN_FOLDER, () => base).replace(TOP_OF_DISK, '') || '/';
  const written = writtenPathFrom(base, given, platform);
  if (goesIn || platform !== process.platform || !/(?:^|[\\/])\.\.(?:[\\/]|$)/.test(given) || isNetworkPath(written)) return written;
  const [first = '', ...names] = (platform === 'win32' ? given.replace(/\\/g, '/') : given).split('/');
  const isDrive = platform === 'win32' && /^[a-z]:$/i.test(first);
  let at = first === '' ? '/' : isDrive ? `${first}/` : platform === 'win32' ? base.replace(/\\/g, '/') : base;
  if (first !== '' && !isDrive) names.unshift(first);
  for (const name of names) {
    if (name === '' || name === '.') continue;
    if (name !== '..') at = posix.join(at, name);
    // Git Bash's own folders, `/tmp` and the drives lie in `/`
    else if (platform === 'win32' && at.startsWith('/') && (shellPathToNative(at, platform) === at || posix.dirname(at) === '/')) at = posix.dirname(at);
    else {
      const folder = realPlace(writtenPathFrom(base, at, platform));
      const above = dirname(folder);
      at = platform !== 'win32' ? above : above === folder ? '/' : above.replace(/\\/g, '/');
    }
  }
  const opened = writtenPathFrom(base, at, platform);
  // The same file: in the words of the line
  return realPlace(opened) === realPlace(written) ? written : opened;
}

/**
 * The same as it is written. In Git Bash the drives lie beside each other in `/`, so from `C:\work` the word `../../d/x` is `D:\x`.
 * A path without a drive (`/x`) is on the drive of `base`, whatever drive this program was started on.
 */
function writtenPathFrom(base: string, word: string, platform: NodeJS.Platform): string {
  if (platform !== 'win32') return posix.resolve(base, word);
  const native = shellPathToNative(word, platform);
  const drive = /^([a-zA-Z]):[\\/]/.exec(base)?.[1];
  if (!drive || win32.isAbsolute(native) || /^[a-zA-Z]:/.test(native)) return win32.resolve(base, native);
  return win32.resolve(base, shellPathToNative(`/${drive}/${base.slice(3)}/${native}`, platform));
}

/** The commands inside `$(...)` and backquotes of an expanded text (balanced, nested ones kept whole). In a word with its quotes, `'…'` is no such text. */
function commandSubstitutions(text: string, isWord = false): string[] {
  const found: string[] = [];
  let inDoubleQuotes = false;
  for (let i = 0; i < text.length; i++) {
    if (text[i] === '\\') { i++; continue; }
    if (isWord && text[i] === '"') inDoubleQuotes = !inDoubleQuotes;
    if (isWord && text[i] === "'" && !inDoubleQuotes) {
      i = text.indexOf("'", i + 1);
      if (i < 0) break;
      continue;
    }
    if (text[i] === '$' && text[i + 1] === '(' && text[i + 2] !== '(') {
      const end = endOfBrackets(text, i + 1);
      // A bracket that never closes: what stands behind it runs nothing, but is read all the same
      found.push(text.slice(i + 2, end < 0 ? undefined : end));
      if (end < 0) break;
      i = end;
    } else if (text[i] === '`') {
      const end = text.indexOf('`', i + 1);
      if (end > i) { found.push(text.slice(i + 1, end)); i = end; }
    }
  }
  return found;
}
