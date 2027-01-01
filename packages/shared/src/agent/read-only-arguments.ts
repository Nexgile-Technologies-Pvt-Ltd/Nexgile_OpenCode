/**
 * What the arguments of a command that only reads can still do: write a file, or run a program.
 *
 * The Plan level allows commands by their name (`^find\b`, `^awk\b`, `^yq\b` in permissions/default.json).
 * Many of them write through an option that no redirect shows: `find -fprint out`, `awk '{print > "out"}'`,
 * `yq -i`, `git branch -D main`, `fd -x rm`. bash-validator.ts asks here for every command it is about to allow, and
 * folder-scope.ts asks here before it counts a command's files as only read.
 *
 * An inspector gets the words of one command (the name first) and answers null when they only read, or
 * why not, in words the agent and the person can use. What cannot be inspected (a script file, an unknown awk
 * option) counts as writing.
 */

export type ArgumentInspector = (commandParts: string[]) => string | null;

/**
 * Whether `arg` is the long option `name`, with a value or without, whole or cut short: GNU programs and git take
 * `--outp` for `--output`, and `sort` also `--o=file`, because no other of its options begins like that.
 */
export function isLongOption(arg: string, ...names: string[]): boolean {
  if (!/^--[A-Za-z]/.test(arg)) return false;
  const given = arg.split('=', 1)[0]!;
  return names.some(name => `--${name}`.startsWith(given));
}

interface OptionRules {
  /** One-letter options that write or run a program, wherever they stand in a group (`-Hx`) */
  short?: string;
  /** One-letter options that take a value: the rest of the group, or the next word */
  shortValues?: string;
  /** Long options (without the dashes) that write or run a program */
  long?: string[];
  /** Long options that take the next word as their value where they carry no `=` */
  longValues?: string[];
  /** How many words may follow that are no options */
  maxOperands?: number;
  /** Words that are no options and still write or run something */
  refusedOperand?: (operand: string, index: number) => boolean;
  /** What such an argument does, after the command's name and the argument: "yq -i edits files in place" */
  does: string;
}

/** Reads the words of a command by its rules: the first one that writes or runs something, with the reason. */
function inspectOptions(rules: OptionRules): ArgumentInspector {
  return ([name, ...args]) => {
    const refuse = (what: string) => `${name} ${what} ${rules.does}`;
    let operands = 0;
    let onlyOperands = false;
    for (let i = 0; i < args.length; i++) {
      const arg = args[i]!;
      if (onlyOperands || arg === '-' || !arg.startsWith('-')) {
        if (rules.refusedOperand?.(arg, operands)) return refuse(arg);
        operands++;
        if (rules.maxOperands !== undefined && operands > rules.maxOperands) return refuse(arg);
        continue;
      }
      if (arg === '--') {
        onlyOperands = true;
        continue;
      }
      if (arg.startsWith('--')) {
        if (rules.long && isLongOption(arg, ...rules.long)) return refuse(arg.split('=', 1)[0]!);
        if (!arg.includes('=') && rules.longValues?.includes(arg.slice(2))) i++;
        continue;
      }
      for (let j = 1; j < arg.length; j++) {
        const letter = arg[j]!;
        if (rules.short?.includes(letter)) return refuse(`-${letter}`);
        if (rules.shortValues?.includes(letter)) {
          if (j === arg.length - 1) i++;
          break;
        }
      }
    }
    return null;
  };
}

// ============================================================
// awk
// ============================================================

/** awk's words after which a `/` starts a pattern, not a division */
const AWK_KEYWORDS = new Set(['print', 'printf', 'return', 'in', 'if', 'while', 'for', 'do', 'else', 'delete', 'exit', 'case', 'next', 'function', 'func', 'BEGIN', 'END']);
/** Words whose brackets hold a condition: what follows the closing one is a new statement */
const AWK_CONDITIONS = new Set(['if', 'while', 'for', 'switch']);
/** Where a line that ends here goes on in the next one */
const AWK_LINE_GOES_ON = new Set([',', '{', '&&', '||', '?', ':']);

/**
 * The place after the `]` that closes the `[` at `start` of a pattern, or -1 where awks do not agree on it: some end
 * the pattern at a `/` between the brackets, and a `]` that stands first is a character for them.
 */
function endOfBracketExpression(program: string, start: number): number {
  let i = start + 1;
  if (program[i] === '^') i++;
  if (program[i] === ']') return -1;
  while (i < program.length) {
    const c = program[i]!;
    if (c === ']') return i + 1;
    if (c === '/') return -1;
    if (c === '[' && /[:.=]/.test(program[i + 1] ?? '')) {
      const close = program.indexOf(`${program[i + 1]}]`, i + 2);
      if (close === -1 || program.slice(i, close).includes('/')) return -1;
      i = close + 2;
    } else i += c === '\\' ? 2 : 1;
  }
  return -1;
}

/**
 * Why an awk program does more than print to its output, or null. awk writes with `print > file`, runs programs with
 * `|`, `|&` and `system()`, and gawk loads code and calls functions by name with `@`. A `>` is a comparison
 * everywhere but in a print that no bracket closes, so the program is read word by word.
 */
export function getUnsafeAwkProgramReason(program: string): string | null {
  const unreadable = 'awk program could not be read, so it may write files or run programs';
  let i = 0;
  let depth = 0;
  /** The bracket depth of the print statement we are in, or null */
  let printDepth: number | null = null;
  /** Whether a value stands before this place: a `/` then divides */
  let afterValue = false;
  /** The last thing that is no space: decides whether a statement goes on after a line's end */
  let last = '';
  /** For each open bracket: whether it holds a condition */
  const brackets: boolean[] = [];

  while (i < program.length) {
    const c = program[i]!;
    const two = program.slice(i, i + 2);
    if (c === ' ' || c === '\t' || c === '\r') { i++; continue; }
    if (c === '\\') {
      if (program[i + 1] === '\n') { i += 2; continue; }
      return unreadable;
    }
    if (c === '#') {
      while (i < program.length && program[i] !== '\n') i++;
      continue;
    }
    if (c === '\n') {
      if (printDepth !== null && depth === printDepth && !AWK_LINE_GOES_ON.has(last)) printDepth = null;
      afterValue = false;
      i++;
      continue;
    }
    if (c === '"') {
      i++;
      while (i < program.length && program[i] !== '"') i += program[i] === '\\' ? 2 : 1;
      if (i >= program.length) return unreadable;
      i++;
      afterValue = true;
      last = 'value';
      continue;
    }
    if (c === '/' && !afterValue) {
      i++;
      while (i < program.length && program[i] !== '/') {
        if (program[i] === '[') {
          const end = endOfBracketExpression(program, i);
          if (end === -1) return unreadable;
          i = end;
        } else i += program[i] === '\\' ? 2 : 1;
      }
      if (i >= program.length) return unreadable;
      i++;
      afterValue = true;
      last = 'value';
      continue;
    }
    const word = /^[A-Za-z_]\w*/.exec(program.slice(i, i + 200))?.[0];
    if (word) {
      if (word === 'system') return 'awk system() executes arbitrary shell commands';
      if (word === 'print' || word === 'printf') printDepth = depth;
      i += word.length;
      // `getline /x/` can be read both ways
      if (word === 'getline' && /^\s*\//.test(program.slice(i))) return unreadable;
      afterValue = !AWK_KEYWORDS.has(word);
      last = AWK_CONDITIONS.has(word) ? 'condition' : 'value';
      continue;
    }
    if (/[0-9.]/.test(c)) {
      i += /^[0-9.]+(?:[eE][+-]?\d+)?/.exec(program.slice(i))![0].length;
      afterValue = true;
      last = 'value';
      continue;
    }
    if (c === '@') return 'awk @ loads code or calls a function by its name';
    if (two === '||' || two === '&&') {
      i += 2;
      afterValue = false;
      last = two;
      continue;
    }
    if (c === '|') {
      return /^\|\s*getline\b/.test(program.slice(i))
        ? 'awk command pipes to getline execute external commands'
        : 'awk print-to-command pipes execute external commands';
    }
    if (c === '>' && printDepth !== null && depth === printDepth) {
      const target = /^>>?\s*"\/dev\/std(?:err|out)"\s*(?=[;}\n#]|$)/.exec(program.slice(i))?.[0];
      if (!target) return 'awk print > writes to a file';
      i += target.length;
      afterValue = true;
      last = 'value';
      continue;
    }
    if (two === '++' || two === '--') { i += 2; continue; }
    if (c === '{' || c === '}' || c === ';') printDepth = null;
    let closesValue = false;
    if (c === '(' || c === '[') {
      depth++;
      brackets.push(last === 'condition');
    } else if (c === ')' || c === ']') {
      depth--;
      closesValue = brackets.pop() === false;
    }
    afterValue = closesValue;
    last = c;
    i++;
  }
  return null;
}

/** awk's options that only change how it reads: everything else may load a file, write one or change files in place */
const AWK_READING_OPTION = /^(?:-[VPrcbkSNnOsM]|--(?:version|posix|re-interval|traditional|characters-as-bytes|csv|sandbox|use-lc-numeric|non-decimal-data|optimize|no-optimize|bignum))$/;

const inspectAwk: ArgumentInspector = ([name, ...args]) => {
  const programs: string[] = [];
  let programFromOption = false;
  let i = 0;
  for (; i < args.length; i++) {
    const arg = args[i]!;
    if (arg === '--') { i++; break; }
    if (arg === '-' || !arg.startsWith('-')) break;
    if (/^-[Fv]$/.test(arg) || /^--(?:field-separator|assign)$/.test(arg)) { i++; continue; }
    if (/^-[Fv]/.test(arg) || /^--(?:field-separator|assign)=/.test(arg) || AWK_READING_OPTION.test(arg)) continue;
    if (arg === '-e' || arg === '--source' || arg.startsWith('--source=')) {
      programFromOption = true;
      programs.push(arg.startsWith('--source=') ? arg.slice('--source='.length) : args[++i] ?? '');
      continue;
    }
    if (/^-f/.test(arg) || isLongOption(arg, 'file')) return `${name} -f runs a program that cannot be inspected`;
    if (/^-i/.test(arg) || isLongOption(arg, 'include')) return `${name} -i loads code and can edit files in place`;
    return `${name} ${arg.split('=', 1)[0]} can load code or write files`;
  }
  if (!programFromOption && args[i] !== undefined) programs.push(args[i]!);
  for (const program of programs) {
    const reason = getUnsafeAwkProgramReason(program);
    if (reason) return reason;
  }
  return null;
};

// ============================================================
// Single commands
// ============================================================

const FIND_RUNS = new Set(['-exec', '-execdir', '-ok', '-okdir', '-delete']);
const FIND_WRITES = new Set(['-fprint', '-fprint0', '-fprintf', '-fls']);

const inspectFind: ArgumentInspector = ([, ...args]) => {
  const runs = args.find(arg => FIND_RUNS.has(arg));
  if (runs) return `"${runs}" allows arbitrary command execution or file modification within "find"`;
  const writes = args.find(arg => FIND_WRITES.has(arg));
  return writes ? `find ${writes} writes to a file` : null;
};

const inspectLess = inspectOptions({
  short: 'oOk', shortValues: 'bhjpPtTxyz"#', long: ['log-file', 'LOG-FILE', 'lesskey-file', 'lesskey-src', 'lesskey-content'],
  // `+!command` runs a program when the file is open; a line number and a search do not
  refusedOperand: operand => operand.startsWith('+') && !/^\+(?:\d+|\/[^\n]*)$/.test(operand),
  does: 'writes a file or runs a program',
});

const inspectDate: ArgumentInspector = parts => inspectOptions({
  short: 's', shortValues: 'dfrvI', long: ['set'], longValues: ['date', 'file', 'reference'],
  // `date 010100002030` sets the clock; with -j (macOS) it only converts
  refusedOperand: operand => !operand.startsWith('+') && !parts.some(part => /^-[a-z]*j/.test(part)),
  does: 'sets the clock',
})(parts);

const inspectXmllint: ArgumentInspector = ([, ...args]) => {
  // libxml2 takes its long options with one dash as well
  const found = args.find(arg => /^--?(?:o|output|shell)$/.test(arg));
  return found ? `xmllint ${found} ${found.endsWith('shell') ? 'opens a shell that can write' : 'writes to a file'}` : null;
};

const inspectIp: ArgumentInspector = ([, object, verb]) =>
  verb === undefined || verb.startsWith('-') || ['show', 'list', 'ls', 'lst', 'get'].includes(verb) ? null : `ip ${object} ${verb} changes the network`;

const inspectAudit: ArgumentInspector = ([name, command, ...rest]) =>
  command === 'audit' && rest.some(arg => arg === 'fix' || isLongOption(arg, 'fix')) ? `${name} audit fix changes the installed packages` : null;

const inspectPip: ArgumentInspector = ([name, ...args]) =>
  // `--local` is an option of its own, `--local-l` is the short form of the other
  inspectOptions({ long: ['log', 'log-file', 'local-log', 'python'], does: 'writes a file or runs a program' })([name!, ...args.filter(arg => arg !== '--local')]);

const inspectGo: ArgumentInspector = ([, ...args]) => {
  const found = args.find((arg, i) => /^--?(?:toolexec|exec)(?:=|$)/.test(arg) || /^--?mod=mod$/.test(arg) || (/^--?mod$/.test(arg) && args[i + 1] === 'mod'));
  return found ? `go ${found.split('=', 1)[0]} runs a program or changes go.mod` : null;
};

/** tsc and `bunx tsc`: its options have no case, and `--noEmit false` writes after all */
const inspectTsc: ArgumentInspector = ([name, ...args]) => {
  const found = args.find((arg, i) => /^--?(?:generatetrace|generatecpuprofile|tsbuildinfofile|init|build|b|watch|w)$/i.test(arg)
    || (/^--?noemit$/i.test(arg) && args[i + 1]?.toLowerCase() === 'false'));
  return found ? `${name} ${found} writes files` : null;
};

const inspectPython: ArgumentInspector = ([name, ...args]) => {
  if (args[0] !== '-m' || args[1] !== 'json.tool') return null;
  return inspectOptions({ longValues: ['indent'], maxOperands: 1, does: 'is the file that json.tool writes' })([name!, ...args.slice(2)]);
};

const inspectCompose: ArgumentInspector = ([name, ...args]) => {
  if (!args.includes('config')) return null;
  const found = args.find(arg => /^-o/.test(arg) || arg.split('=', 1)[0] === '--output');
  return found ? `${name} compose config ${found.split('=', 1)[0]} writes to a file` : null;
};

/** The app's own document tools and markitdown: they print unless -o names a file */
const inspectDocumentTool = inspectOptions({ short: 'o', long: ['output'], does: 'writes to a file: leave it out and the text is printed' });

const inspectYq = inspectOptions({
  short: 'is', shortValues: 'oIp', long: ['inplace', 'in-place', 'split-exp', 'split-exp-file', 'security-enable-system-operator'], does: 'writes files or runs programs',
});

/**
 * Programs that are on the list only to say which version they are. Some go on after it: `ruby -v tool.rb` runs the file, so what stands
 * behind the question is refused for all of them.
 */
const SAYS_ITS_VERSION = /^(?:node|npm|yarn|pnpm|bun|python3?|ruby|rustc|cargo|java|dotnet|php|perl)$/i;

/** Why `node -v …` may do more than say a version, or null. Every other command of these programs is looked at elsewhere. */
export function getUnsafeVersionReason([name = '', question = '', ...more]: string[]): string | null {
  return SAYS_ITS_VERSION.test(name) && /^(?:--?version|-[vV])$/.test(question) && more.length > 0
    ? `${name} ${question} may run what stands behind it: ask for the version alone`
    : null;
}

export const READ_ONLY_ARGUMENT_INSPECTORS: Record<string, ArgumentInspector> = {
  find: inspectFind,
  awk: inspectAwk,
  gawk: inspectAwk,
  mawk: inspectAwk,
  nawk: inspectAwk,
  fd: inspectOptions({ short: 'xX', shortValues: 'deEtSocjC', long: ['exec', 'exec-batch'], does: 'runs a program for what it finds' }),
  rg: inspectOptions({ shortValues: 'ABCeEfgjmMrtT', long: ['pre', 'hostname-bin'], does: 'runs a program' }),
  ag: inspectOptions({ long: ['pager'], does: 'runs a program' }),
  ack: inspectOptions({ long: ['pager', 'output', 'ackrc'], does: 'can run a program' }),
  bat: inspectOptions({
    long: ['pager', 'generate-config-file'], refusedOperand: (operand, index) => index === 0 && operand === 'cache', does: 'runs a program or writes a file',
  }),
  fzf: inspectOptions({ long: ['bind', 'preview', 'listen', 'listen-unsafe', 'history', 'with-shell'], does: 'runs a program or writes a file' }),
  less: inspectLess,
  more: inspectLess,
  man: inspectOptions({ short: 'PHC', shortValues: 'LmMSseERTrp', long: ['pager', 'html', 'config-file'], does: 'runs a program' }),
  date: inspectDate,
  hostname: inspectOptions({ short: 'Fb', long: ['file', 'boot'], maxOperands: 0, does: 'sets the name of the computer' }),
  uniq: inspectOptions({ shortValues: 'fsw', longValues: ['skip-fields', 'skip-chars', 'check-chars'], maxOperands: 1, does: 'is the file that uniq writes' }),
  tree: inspectOptions({ short: 'oR', shortValues: 'LPIHT', long: ['output'], does: 'writes to a file' }),
  file: inspectOptions({ short: 'C', shortValues: 'efFmP', long: ['compile'], does: 'writes a compiled magic file' }),
  yq: inspectYq,
  xq: inspectYq,
  xmllint: inspectXmllint,
  ip: inspectIp,
  ss: inspectOptions({ short: 'KD', shortValues: 'fFAN', long: ['kill', 'diag'], longValues: ['family', 'filter', 'query', 'socket', 'net', 'bpf-map-id'], does: 'closes connections or writes a file' }),
  ifconfig: inspectOptions({ maxOperands: 1, does: 'changes the network' }),
  npm: inspectAudit,
  pnpm: inspectAudit,
  yarn: inspectAudit,
  pip: inspectPip,
  pip3: inspectPip,
  cargo: inspectOptions({ long: ['config'], does: 'overrides settings, which can run a program' }),
  go: inspectGo,
  tsc: inspectTsc,
  bunx: inspectTsc,
  python: inspectPython,
  docker: inspectCompose,
  'docker-compose': inspectCompose,
  kubectl: inspectOptions({ long: ['output-directory'], does: 'writes files' }),
  markitdown: inspectOptions({
    short: 'odep', shortValues: 'xmc', long: ['output', 'use-docintel', 'endpoint', 'use-plugins'], does: 'writes a file, sends the document away or runs a plugin',
  }),
  'doc-diff': inspectDocumentTool,
  'pdf-tool': inspectDocumentTool,
  'xlsx-tool': inspectDocumentTool,
  'docx-tool': inspectDocumentTool,
  'pptx-tool': inspectDocumentTool,
  'ical-tool': inspectDocumentTool,
};

// ============================================================
// Options that take a command that reads to another place
// ============================================================

/**
 * kubectl sends the credentials of its cluster to the server that it is told, and a settings file can name a program that runs to
 * sign in (`users[].user.exec`). `-s` is `--server`.
 * https://kubernetes.io/docs/reference/kubectl/generated/kubectl_options/
 * https://kubernetes.io/docs/reference/access-authn-authz/authentication/#client-go-credential-plugins
 */
const KUBECTL_ELSEWHERE: Record<string, string> = {
  kubeconfig: 'takes its settings from another file, which can run a program', kuberc: 'takes its settings from another file, which can run a program',
  server: 'sends the sign-in of the cluster to another address', s: 'sends the sign-in of the cluster to another address',
  'profile-output': 'writes a file', 'cache-dir': 'writes files', 'log-file': 'writes a file', 'log-dir': 'writes files',
};

/** Whether a group of kubectl's short options holds `-s`, as `-fs https://…` does. The first one that takes a value takes the rest of the group. */
function holdsServer(group: string, readsLogs: boolean): boolean {
  for (const letter of group.slice(1)) {
    if (letter === 's') return true;
    if (!'AwRph'.includes(letter) && !(letter === 'f' && readsLogs)) return false;
  }
  return false;
}

/** What one word of an option's name says, for a program that is not known here. Each holds as a part of a longer name, too: `--output-file`, `--plugin-dir`. */
const SETTINGS_WORDS = new Set(['config', 'conf', 'cfg', 'kubeconfig', 'kuberc', 'configuration', 'settings', 'rcfile', 'credential', 'credentials', 'plugin', 'plugins', 'extension', 'extensions']);
const RUNNING_WORDS = new Set(['exec', 'execute', 'command', 'cmd', 'shell', 'eval', 'script', 'hook', 'pager', 'editor', 'browser', 'renderer']);
const WRITING_WORDS = new Set([
  'outfile', 'write', 'save', 'download', 'upload', 'import', 'vacuum', 'rotate', 'flush', 'clear', 'clean', 'purge', 'delete', 'remove', 'rm', 'truncate', 'reset', 'inplace', 'ack', 'acknowledge', 'resolve', 'silence', 'mute',
]);
const ADDRESS_WORDS = new Set(['server', 'host', 'hostname', 'endpoint', 'url', 'uri', 'addr', 'address', 'proxy', 'apiserver', 'gateway']);
/** Whole names whose words say nothing by themselves. */
const SETTINGS_FILES = /^(?:flags|env|options|defaults|defaults-extra|init)-file$/;
const WRITTEN_FILES = /^(?:out|output|log|cache|download|profile)-(?:file|dir|directory|path|folder)$|^(?:cachedir|logdir|outdir|profile-output|part-path-prefix|in-place)$/;
/** `https://…`, `web-1.shop.test`, `10.0.0.1:80`, `[::1]` and an address written as one number; a name such as `web-1` only filters */
const ADDRESS = /[.:@[]|^(?:0x[\da-f]+|\d{8,})$/i;
/** `/tmp/x`, `./x`, `a/b`, `x.txt`; not `json`, `jsonpath={.items}` or `custom-columns=NAME:.metadata.name` */
const FILE_PATH = /^[^={]*\/|^[~.]|^[\w-]+\.\w{1,5}$/;

/** Whether `given` is `name`, or its beginning in at least four letters: many programs take an option cut short. */
const isOneOf = (words: ReadonlySet<string>, given: string): boolean => words.has(given) || (given.length >= 4 && [...words].some(word => word.startsWith(given)));

/**
 * Why the words of a command that reads take it to another place: another server, which gets its sign-in, another settings file, a
 * program that it runs, a file that it writes. The list of the read-only mode names commands by their beginning, and who reads a log
 * could be talked into the rest.
 *
 * `named`: how many words somebody wrote down for this thread (AUT-6, `readCommands`). What they wrote is theirs, also
 * `kubectl --kubeconfig ops/logs.yaml logs`; each word behind it is looked at, for every program. Absent: a pattern of the
 * read-only list, where only the programs that are known here are looked at.
 */
export function getElsewhereReason(commandParts: string[], named?: number): string | null {
  const name = commandParts[0] ?? '';
  const args = commandParts.slice(named ?? 1);
  const isKubectl = /^(?:.*\/)?(?:kubectl|oc)$/i.test(name);
  if (named === undefined && !isKubectl) return null;
  for (let i = 0; i < args.length; i++) {
    const arg = args[i]!;
    const [, dashes, option = '', inline] = /^(--?)([A-Za-z][\w.-]*)(?:=([\s\S]*))?$/.exec(arg) ?? [];
    const refuse = (does: string) => `${name} ${dashes ? `${dashes}${option}` : arg} ${does}`;
    if (isKubectl) {
      if (dashes === '--' && KUBECTL_ELSEWHERE[option]) return refuse(KUBECTL_ELSEWHERE[option]);
      if (/^-[A-Za-z]/.test(arg) && holdsServer(arg, commandParts.includes('logs'))) return `${name} -s ${KUBECTL_ELSEWHERE.s}`;
    }
    if (named === undefined) continue;

    if (/^(?:-{1,2}[\w.-]+=)?["']?[a-z][a-z\d+.-]*:\/\//i.test(arg)) return refuse('names an address or a file of its own');
    if (!dashes) {
      // `-o/tmp/x`, `-Htcp://…`
      if (/^-[A-Za-z][~./]/.test(arg)) return refuse('names a file of its own');
      if (/^-[A-Za-z]+:\/\//.test(arg)) return refuse('names an address of its own');
      if (arg.startsWith('@')) return refuse('takes what it does from a file');
      continue;
    }
    const whole = option.toLowerCase().replaceAll('_', '-');
    if (whole.startsWith('no-')) continue;
    const words = whole.split(/[-.]/);
    const has = (list: ReadonlySet<string>) => words.some(word => list.has(word)) || isOneOf(list, whole);
    const value = inline ?? args[i + 1] ?? '';
    if (dashes === '-' && option.length === 1) {
      if (option === 'o' && FILE_PATH.test(value)) return refuse('writes a file');
      if ('hH'.includes(option) && ADDRESS.test(value)) return refuse('goes to another address');
      continue;
    }
    if (has(SETTINGS_WORDS) || SETTINGS_FILES.test(whole)) return refuse('takes its settings from another place');
    if (has(RUNNING_WORDS)) return refuse('can run a program');
    if (has(WRITING_WORDS) || WRITTEN_FILES.test(whole)) return refuse('does more than read');
    if (/^out(?:put)?$/.test(whole) && FILE_PATH.test(value)) return refuse('writes a file');
    if (has(ADDRESS_WORDS) && ADDRESS.test(value)) return refuse('goes to another address');
  }
  return null;
}

// ============================================================
// git: subcommands that list and change
// ============================================================

/** What `git branch` takes when it lists. Every other option, or a name without one of the filters, changes branches. */
const GIT_BRANCH_LISTS = /^(?:-[arvqi]+|--(?:all|remotes|verbose|quiet|list|show-current|ignore-case|(?:no-)?(?:color|column|abbrev)(?:=.*)?|(?:sort|format|points-at|contains|no-contains|merged|no-merged)(?:=.*)?))$/;
const GIT_TAG_LISTS = /^(?:-[iv]+|-n\d*|--(?:list|verify|ignore-case|(?:no-)?(?:color|column)(?:=.*)?|(?:sort|format|points-at|contains|no-contains|merged|no-merged)(?:=.*)?))$/;
/** Filters after which names are patterns or commits to list, not branches or tags to make */
const GIT_LISTS_NAMES = /^(?:-l|--list|-v|--verify|--(?:points-at|contains|no-contains|merged|no-merged|sort|format)(?:=.*)?)$/;

/** Why a git subcommand that can list changes something with these arguments (those after the subcommand), or null. */
export function getChangingGitReason(subcommand: string, args: string[]): string | null {
  switch (subcommand) {
    case 'branch':
    case 'tag': {
      const lists = subcommand === 'branch' ? GIT_BRANCH_LISTS : GIT_TAG_LISTS;
      const changing = args.find(arg => arg.startsWith('-') && arg !== '-l' && !lists.test(arg));
      if (changing) return `git ${subcommand} ${changing.split('=', 1)[0]} changes a ${subcommand}`;
      const name = args.find(arg => !arg.startsWith('-'));
      // `-v` only makes `git branch` say more, and `git tag -v` checks a signature
      const filtered = args.some(arg => GIT_LISTS_NAMES.test(arg) && !(subcommand === 'branch' && arg === '-v'));
      return name && !filtered ? `git ${subcommand} ${name} creates a ${subcommand}` : null;
    }
    case 'remote': {
      const verb = args.find(arg => !arg.startsWith('-'));
      return verb && verb !== 'show' && verb !== 'get-url' ? `git remote ${verb} changes the remotes` : null;
    }
    case 'reflog': {
      const verb = args.find(arg => !arg.startsWith('-'));
      return verb && ['expire', 'delete', 'drop', 'write'].includes(verb) ? `git reflog ${verb} changes the reflog` : null;
    }
    case 'history': {
      const verb = args.find(arg => !arg.startsWith('-'));
      return verb ? `git history ${verb} rewrites commits` : null;
    }
    case 'ls-remote': {
      const program = args.find(arg => isLongOption(arg, 'upload-pack', 'exec'));
      return program ? `git ls-remote ${program.split('=', 1)[0]} runs a program` : null;
    }
    default:
      return null;
  }
}

// ============================================================
// --help
// ============================================================

/** The patterns that allow any command that asks for its help, as permissions/default.json has them */
const HELP_PATTERNS = new Set(['--help\\b', '-h\\b$']);

export function isHelpPattern(source: string): boolean {
  return HELP_PATTERNS.has(source);
}

/** Programs whose arguments name another program or script, which runs whatever comes after it */
const RUNS_ITS_ARGUMENTS = /^(?:(?:ba|z|da|k|mk|c|tc|fi|a)?sh|eval|exec|source|\.|command|builtin|env|sudo|doas|su|time|timeout|nice|ionice|nohup|setsid|stdbuf|xargs|parallel|watch|script|expect|strace|ltrace|gdb|python[\d.]*|pypy3?|node|nodejs|bun|bunx|deno|tsx|ts-node|npx|uvx|uv|pipx|ruby|perl|php|lua|rscript|java|pwsh|powershell|cmd|osascript|make|just|ssh)(?:\.exe)?$/i;
/** Programs for which -h is no question for help */
const SHORT_H_ACTS = /^(?:shutdown|halt|poweroff|reboot|init|telinit|chown|chgrp|touch|chmod)$/i;
/** Programs with subcommands: `git commit --help`, `docker compose up --help` */
const HAS_SUBCOMMANDS = /^(?:git|gh|glab|docker|docker-compose|podman|kubectl|helm|npm|pnpm|yarn|cargo|rustup|go|dotnet|pip3?|poetry|conda|gem|bundle|composer|terraform|tofu|aws|gcloud|az|flyctl|fly|heroku|vercel|netlify|wrangler|firebase|supabase|brew|apt|apt-get|systemctl|nx|turbo|prisma|alembic|flask|django-admin|ansible|vault|nexgile)$/i;

/** The commands of yarn and pnpm: every other word is a script of the project to them. `test` and `start` are scripts too. */
const OWN_COMMANDS: Record<string, ReadonlySet<string> | undefined> = {
  yarn: new Set(['access', 'add', 'audit', 'autoclean', 'bin', 'cache', 'check', 'config', 'constraints', 'create', 'dedupe', 'dlx', 'exec', 'explain', 'generate-lock-entry', 'global', 'help', 'import', 'info', 'init', 'install', 'licenses', 'link', 'list', 'login', 'logout', 'node', 'npm',
    'outdated', 'owner', 'pack', 'patch', 'patch-commit', 'plugin', 'policies', 'publish', 'rebuild', 'remove', 'run', 'search', 'set', 'stage', 'tag', 'team', 'unlink', 'unplug', 'up', 'upgrade', 'upgrade-interactive', 'version', 'versions', 'why', 'workspace', 'workspaces']),
  pnpm: new Set(['add', 'approve-builds', 'audit', 'bin', 'cat-file', 'cat-index', 'completion', 'config', 'create', 'dedupe', 'deploy', 'dlx', 'doctor', 'env', 'exec', 'fetch', 'find-hash', 'i', 'ignored-builds', 'import', 'init', 'install', 'licenses', 'link', 'list', 'ln', 'ls', 'outdated', 'pack',
    'patch', 'patch-commit', 'patch-remove', 'prune', 'publish', 'rb', 'rebuild', 'remove', 'rm', 'root', 'run', 'self-update', 'server', 'setup', 'store', 'un', 'uninstall', 'unlink', 'up', 'update', 'upgrade', 'why']),
};

/**
 * Why a command that is only allowed because it asks for help does more than that, or null. `bash -c "…" --help` runs
 * its script, `python tool.py --help` runs a file of the project, and on macOS `rm x --help` deletes x. The question
 * must therefore come right after the program, or after the words of its subcommand.
 */
export function getUnsafeHelpReason(commandParts: string[]): string | null {
  const [name = '', ...args] = commandParts;
  if (/[\\/]/.test(name)) return `${name} is a program of a folder, which runs also when it is asked for help`;
  const at = args.findIndex(arg => arg === '--help' || arg === '-h');
  if (at === -1) return 'asks for no help';
  if (args[at] === '-h' && SHORT_H_ACTS.test(name)) return `${name} -h does not ask for help`;
  if (at === 0) return null;
  if (RUNS_ITS_ARGUMENTS.test(name)) return `${name} runs what its arguments name, also with ${args[at]}`;
  const words = args.slice(0, at);
  // `npm run --help` asks npm, `npm run build --help` runs the script, and so does `docker compose exec web tool --help`
  const runs = words.slice(0, -1).some(word => /^(?:run|exec|x|dlx|workspace|foreach)$/.test(word) || (word === 'tool' && /^go$/i.test(name)));
  // `yarn build --help` is short for `yarn run build --help`
  const script = OWN_COMMANDS[name.toLowerCase()]?.has(words[0]!) === false;
  if (HAS_SUBCOMMANDS.test(name) && words.every(word => /^[a-z][a-z0-9:-]*$/i.test(word)) && !runs && !script) return null;
  return `${args[at]} must follow ${name} directly: other arguments may be carried out first`;
}
