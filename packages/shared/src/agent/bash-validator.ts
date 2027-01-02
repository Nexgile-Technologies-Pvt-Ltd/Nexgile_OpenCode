/**
 * Bash Command Validator
 *
 * Uses bash-parser to create a proper AST and validate commands in Explore mode.
 * This enables compound commands like `git status && git log` to be allowed
 * when all parts are safe, while still blocking dangerous constructs.
 *
 * AST Node Types:
 * - Command: Simple command with name and args
 * - LogicalExpression: && (and) or || (or) chains
 * - Pipeline: Piped commands (|)
 * - Subshell: Commands in parentheses (...)
 * - Redirect: File redirections (>, >>, <)
 * - CommandExpansion: $(...) substitution
 */

import { parseBash } from './bash-parse.ts';
import { debug } from '../utils/debug.ts';
import type { CompiledBashPattern } from './mode-types.ts';
import {
  READ_ONLY_ARGUMENT_INSPECTORS, getChangingGitReason, getElsewhereReason, getUnsafeHelpReason, getUnsafeVersionReason, isHelpPattern, isLongOption, type ArgumentInspector,
} from './read-only-arguments.ts';

// ============================================================
// Types
// ============================================================

/**
 * Result of validating a bash command AST.
 * Tracks which subcommands passed/failed for detailed error messages.
 */
export interface BashValidationResult {
  allowed: boolean;
  /** Primary reason for rejection (if not allowed) */
  reason?: BashValidationReason;
  /** Individual results for compound commands */
  subcommandResults?: SubcommandResult[];
}

export interface SubcommandResult {
  /** The command text that was validated */
  command: string;
  allowed: boolean;
  reason?: string;
}

/**
 * Detailed reason why validation failed.
 * Used to generate helpful error messages.
 */
export type BashValidationReason =
  | { type: 'pipeline'; explanation: string }
  | { type: 'redirect'; op: string; explanation: string }
  | { type: 'command_expansion'; explanation: string }
  | { type: 'process_substitution'; explanation: string }
  | { type: 'parameter_expansion'; explanation: string }
  | { type: 'env_assignment'; explanation: string }
  | { type: 'unsafe_command'; command: string; explanation: string }
  | { type: 'parse_error'; error: string }
  | { type: 'compound_partial_fail'; failedCommands: string[]; passedCommands: string[] }
  | { type: 'background_execution'; explanation: string };

// ============================================================
// AST Node Types (from bash-parser)
// ============================================================

interface ASTNode {
  type: string;
}

interface WordNode extends ASTNode {
  type: 'Word';
  text: string;
  expansion?: ExpansionNode[];
}

interface CommandNode extends ASTNode {
  type: 'Command';
  name?: WordNode;
  prefix?: ASTNode[];
  suffix?: ASTNode[];
  /** True if command runs in background with & operator */
  async?: boolean;
}

interface LogicalExpressionNode extends ASTNode {
  type: 'LogicalExpression';
  op: 'and' | 'or';
  left: ASTNode;
  right: ASTNode;
}

interface PipelineNode extends ASTNode {
  type: 'Pipeline';
  commands: ASTNode[];
}

interface SubshellNode extends ASTNode {
  type: 'Subshell';
  list: CompoundListNode;
  /** What stands behind the bracket: `(echo x) > out` */
  redirections?: ASTNode[];
}

interface CompoundListNode extends ASTNode {
  type: 'CompoundList';
  commands: ASTNode[];
  redirections?: ASTNode[];
}

interface RedirectNode extends ASTNode {
  type: 'Redirect';
  op: { text: string; type: string };
  file: WordNode;
}

interface ExpansionNode {
  type: string;
  /** What `$((…))` works out */
  expression?: string;
  command?: string;
  commandAST?: ScriptNode;
}

interface ScriptNode extends ASTNode {
  type: 'Script';
  commands: ASTNode[];
}

// ============================================================
// Dangerous Argument Patterns
// ============================================================

/** Commands of sed that take nothing after them and only change or print what is read. */
const SED_PLAIN_COMMANDS = 'pP=dDnNgGhHxzF';
const SED_NOT_READ_ONLY = 'sed script contains commands that may write files or run programs (only print-style commands are allowed)';

/**
 * The place after the part of a sed script that starts at `from` and ends with `delimiter`, or -1 when it does not end.
 * With `regex`, a delimiter inside a `[…]` gives -1 too: GNU's sed before 4.9 ends the part there and the others do
 * not, so what follows is a command for one and still the pattern for another.
 * The part may hold newlines: bash-parser turns `\n` inside quotes into a real one.
 */
function endOfSedPart(script: string, from: number, delimiter: string, regex: boolean): number {
  for (let i = from; i < script.length; i++) {
    const char = script[i]!;
    if (char === delimiter) return i + 1;
    if (char === '\\') i++;
    else if (char === '[' && regex) {
      let j = i + 1;
      if (script[j] === '^') j++;
      // A `]` that comes first is one of the characters
      if (script[j] === ']') j++;
      while (j < script.length && script[j] !== ']') {
        const kind = script[j] === '[' ? script[j + 1] : undefined;
        const classEnd = kind === ':' || kind === '.' || kind === '=' ? script.indexOf(`${kind}]`, j + 2) : -1;
        j = classEnd === -1 ? j + 1 : classEnd + 2;
      }
      // Without its end, the bracket is a character like any other
      if (j < script.length) {
        if (script.slice(i, j).includes(delimiter)) return -1;
        i = j;
      }
    }
  }
  return -1;
}

/** The place after the address that starts at `at` (`3`, `$`, `0~2`, `+4`, `/x/I`, `\,x,`), `at` when there is none, -1 when it does not end. */
function endOfSedAddress(script: string, at: number): number {
  const number = /^(?:\$|[+~]?\d+(?:~\d+)?)/.exec(script.slice(at, at + 40));
  if (number) return at + number[0].length;
  const custom = script[at] === '\\';
  if (!custom && script[at] !== '/') return at;
  const delimiter = custom ? script[at + 1] : '/';
  if (delimiter === undefined || delimiter === '\n' || delimiter === '\\') return -1;
  let end = endOfSedPart(script, at + (custom ? 2 : 1), delimiter, true);
  while (end !== -1 && (script[end] === 'I' || script[end] === 'M')) end++;
  return end;
}

/**
 * Why a sed script may do more than print, or null. It is read command by command, as sed reads it: patterns that were
 * taken out of it by their look alone hid a command (`/s/w/etc/hosts` writes a file, it is no `s///`) and took an
 * address for one (`/directly/,/^$/p` holds no `y///`, but Auto asked for the "file" of that name; #1111).
 */
function getUnsafeSedScriptReason(script: string): string | null {
  let at = 0;
  const skip = (pattern: RegExp) => {
    while (at < script.length && pattern.test(script[at]!)) at++;
  };
  while (true) {
    skip(/[\s;]/);
    if (at >= script.length) return null;
    if (script[at] === '#') {
      const end = script.indexOf('\n', at);
      if (end === -1) return null;
      at = end;
      continue;
    }

    const first = endOfSedAddress(script, at);
    if (first === -1) return SED_NOT_READ_ONLY;
    if (first > at) {
      at = first;
      skip(/[ \t]/);
      if (script[at] === ',') {
        at++;
        skip(/[ \t]/);
        const second = endOfSedAddress(script, at);
        if (second === -1 || second === at) return SED_NOT_READ_ONLY;
        at = second;
      }
    }
    skip(/[\s!]/);

    const command = script[at++];
    // An address without a command does nothing: sed refuses it
    if (command === undefined) return null;
    if (command === '{' || command === '}') continue;
    if (command === 's' || command === 'y') {
      const delimiter = script[at];
      if (delimiter === undefined || delimiter === '\n' || delimiter === '\\') return SED_NOT_READ_ONLY;
      const middle = endOfSedPart(script, at + 1, delimiter, command === 's');
      const end = middle === -1 ? -1 : endOfSedPart(script, middle, delimiter, false);
      if (end === -1) return SED_NOT_READ_ONLY;
      at = end;
      if (command === 's') {
        skip(/[gpiImM\d]/);
        if (script[at] === 'e') return 'sed s///e executes the pattern space as a shell command';
        if (script[at] === 'w') return 'sed s///w writes to a file';
      }
    } else if (command === ':' || command === 'b' || command === 't' || command === 'T') {
      // A label, or a branch to one: harmless, and common in idioms of several lines (`:a;N;$!ba;s/\n/ /g`)
      skip(/[ \t]/);
      skip(/\w/);
    } else if (command === 'l' || command === 'q' || command === 'Q' || command === 'v') {
      skip(/[ \t]/);
      skip(/[\d.]/);
    } else if (!SED_PLAIN_COMMANDS.includes(command)) {
      return SED_NOT_READ_ONLY;
    }
    skip(/[ \t]/);
    if (at < script.length && !/[;\n}#]/.test(script[at]!)) return SED_NOT_READ_ONLY;
  }
}

/** What a sed command's arguments hold: its scripts with their place in `args`, and what makes the command more than a print. */
interface SedArguments {
  scripts: Array<{ index: number; text: string }>;
  /** Why it is not read-only whatever its scripts say (`-i`, `-f`): the first such option */
  reason: string | null;
}

function readSedArguments(args: string[]): SedArguments {
  const scripts: SedArguments['scripts'] = [];
  let reason: string | null = null;
  let scriptFromOption = false;
  let operands = 0;
  const addOperand = (index: number) => {
    // The first operand is the script unless -e/--expression or -f/--file supplied one; the rest are input files.
    if (!scriptFromOption && operands === 0) scripts.push({ index, text: args[index]! });
    operands++;
  };
  // BSD's `-i ''` gives the suffix as a word of its own
  const emptySuffix = (index: number) => args[index + 1] === '' && index + 1;

  for (let i = 0; i < args.length; i++) {
    const arg = args[i]!;
    if (arg === '--') {
      for (let j = i + 1; j < args.length; j++) addOperand(j);
      break;
    }
    if (arg.startsWith('--')) {
      const eq = arg.indexOf('=');
      const name = eq === -1 ? arg : arg.slice(0, eq);
      const inlineValue = eq === -1 ? undefined : arg.slice(eq + 1);
      if (isLongOption(arg, 'in-place')) reason ??= 'sed --in-place edits files';
      else if (isLongOption(arg, 'file')) {
        reason ??= 'sed --file runs a script that cannot be inspected';
        scriptFromOption = true;
        if (inlineValue === undefined) i++;
      } else if (isLongOption(arg, 'expression')) {
        scriptFromOption = true;
        const index = inlineValue === undefined ? ++i : i;
        scripts.push({ index, text: inlineValue ?? args[index] ?? '' });
      } else if (name === '--line-length' && inlineValue === undefined && /^\d+$/.test(args[i + 1] ?? '')) {
        i++;
      }
      continue;
    }
    if (arg.startsWith('-') && arg.length > 1) {
      for (let j = 1; j < arg.length; j++) {
        const flag = arg[j];
        if (flag === 'i') {
          // The rest of the word is the suffix of the backup
          reason ??= 'sed -i edits files in place';
          if (j === arg.length - 1) i = emptySuffix(i) || i;
          break;
        }
        if (flag === 'f') {
          reason ??= 'sed -f runs a script that cannot be inspected';
          scriptFromOption = true;
          if (j === arg.length - 1) i++;
          break;
        }
        if (flag === 'e') {
          scriptFromOption = true;
          const inline = arg.slice(j + 1);
          const index = inline ? i : ++i;
          scripts.push({ index, text: inline || args[index] || '' });
          break;
        }
        if (flag === 'l') {
          // GNU: -l N (line-wrap length). BSD: -l takes no value.
          if (j === arg.length - 1 && /^\d+$/.test(args[i + 1] ?? '')) i++;
          break;
        }
      }
      continue;
    }
    addOperand(i);
  }
  return { scripts, reason };
}

/**
 * sed is read-only only when it prints: -i/--in-place edits files, `w`/`W` and
 * s///w write files, `e` and s///e (GNU) run programs, and -f/--file load a
 * script that cannot be inspected. Exported for folder-scope.ts: a sed that only prints reads its files.
 */
export function getDangerousSedReason(commandParts: string[]): string | null {
  const { scripts, reason } = readSedArguments(commandParts.slice(1));
  if (reason) return reason;
  for (const script of scripts) {
    const unsafe = getUnsafeSedScriptReason(script.text);
    if (unsafe) return unsafe;
  }
  return null;
}

/**
 * Which of sed's arguments (counted from 0, without the command's name) are scripts that name no file: `/OLD/d` in
 * `sed -i '/OLD/d' src/a.ts` looks like the path of one. A script with a command that writes or runs something is
 * left out, since it can name a file (`s/a/b/w/etc/x`).
 */
export function sedScriptArguments(args: string[]): Set<number> {
  return new Set(readSedArguments(args).scripts.filter(script => getUnsafeSedScriptReason(script.text) === null).map(script => script.index));
}

/** sort writes files with -o/--output and runs a program with --compress-program. */
function getDangerousSortReason(commandParts: string[]): string | null {
  const args = commandParts.slice(1);
  // The `sort` of Windows, which cmd and PowerShell find first
  const windows = args.find(arg => /^\/o(?:u(?:t(?:p(?:ut?)?)?)?)?$/i.test(arg));
  if (windows) return `sort ${windows} writes to a file on Windows`;
  for (let i = 0; i < args.length; i++) {
    const arg = args[i]!;
    if (arg === '--') break;
    if (arg.startsWith('--')) {
      if (isLongOption(arg, 'output')) return 'sort --output writes to a file';
      if (isLongOption(arg, 'compress-program')) return 'sort --compress-program runs an external program';
      continue;
    }
    if (arg.startsWith('-') && arg.length > 1) {
      for (let j = 1; j < arg.length; j++) {
        const flag = arg[j]!;
        if (flag === 'o') return 'sort -o writes to a file';
        // These take a value: the rest of the cluster, or the next argument.
        if ('ktST'.includes(flag)) {
          if (j === arg.length - 1) i++;
          break;
        }
      }
    }
  }
  return null;
}

/** git's options before the subcommand that take the next argument as their value. */
const GIT_GLOBAL_VALUE_OPTIONS = new Set(['-C', '--git-dir', '--work-tree', '--namespace', '--super-prefix', '--list-cmds']);
/** Configuration a read-only git command may override: settings that only change how output looks. */
const GIT_OUTPUT_ONLY_SETTING = /^(color\.[\w.-]+|core\.quotepath|i18n\.[\w.-]+)=/i;

/**
 * git runs programs and writes files through options the read-only list cannot see. A
 * configuration override before the subcommand runs what it names (`-c diff.external=…`,
 * `-c core.pager=…`, `--config-env`, `--exec-path=`); `--output` writes the diff or log to a
 * file; `git grep -O` / `--open-files-in-pager` opens the matches in the program it names.
 * `git branch -D`, `git tag v9` and `git remote add` change what the same words list.
 * Overrides that only change the look of the output (`-c color.ui=never`) stay read-only.
 */
function getDangerousGitReason(commandParts: string[]): string | null {
  const args = commandParts.slice(1);
  let subcommand: string | undefined;
  for (let i = 0; i < args.length; i++) {
    const arg = args[i]!;
    const name = arg.split('=', 1)[0]!;
    if (subcommand === undefined) {
      if (!arg.startsWith('-')) {
        subcommand = arg.toLowerCase();
        const changing = getChangingGitReason(subcommand, args.slice(i + 1));
        if (changing) return changing;
        continue;
      }
      if (arg === '-c' || (arg.startsWith('-c') && !arg.startsWith('--'))) {
        const setting = arg === '-c' ? (args[++i] ?? '') : arg.slice(2);
        if (!GIT_OUTPUT_ONLY_SETTING.test(setting)) return `git -c ${setting} overrides git configuration, which can run a program`;
        continue;
      }
      if (name === '--config-env') return 'git --config-env overrides git configuration, which can run a program';
      if (name === '--exec-path' && arg.includes('=')) return 'git --exec-path= runs git programs from another folder';
      if (GIT_GLOBAL_VALUE_OPTIONS.has(arg)) i++;
      continue;
    }
    if (arg === '--') break;
    if (name === '--output') return `git ${subcommand} --output writes to a file`;
    if (subcommand === 'grep' && (isLongOption(arg, 'open-files-in-pager') || /^-[^-]*O/.test(arg))) {
      return 'git grep -O opens the matching files in a program';
    }
  }
  return null;
}

/** `gh api` long options that take a value (`--name value` or `--name=value`). */
const GH_API_VALUE_OPTIONS = new Set(['cache', 'field', 'header', 'hostname', 'input', 'jq', 'method', 'preview', 'raw-field', 'template']);
/** `gh api` short options that take a value (`-X value` or `-Xvalue`), by long name. */
const GH_API_VALUE_FLAGS: Record<string, string> = {
  F: 'field', H: 'header', X: 'method', f: 'raw-field', p: 'preview', q: 'jq', t: 'template',
};

/** Split one `gh api` option into its long name and value, consuming the next argument when needed. */
function readGhApiOption(args: string[], index: number): { name: string; value: string; next: number } | null {
  const arg = args[index]!;
  if (arg.startsWith('--')) {
    const eq = arg.indexOf('=');
    const name = eq === -1 ? arg.slice(2) : arg.slice(2, eq);
    if (!GH_API_VALUE_OPTIONS.has(name)) return null;
    return eq === -1
      ? { name, value: args[index + 1] ?? '', next: index + 1 }
      : { name, value: arg.slice(eq + 1), next: index };
  }
  // Boolean flags (-i) may be clustered in front of a value flag: -iX DELETE, -iXDELETE.
  let j = 1;
  while (j < arg.length && !(arg[j]! in GH_API_VALUE_FLAGS)) j++;
  if (j >= arg.length) return null;
  const name = GH_API_VALUE_FLAGS[arg[j]!]!;
  return j + 1 < arg.length
    ? { name, value: arg.slice(j + 1), next: index }
    : { name, value: args[index + 1] ?? '', next: index + 1 };
}

/**
 * `gh api` is read-only only for GET requests: -X/--method picks the method, and
 * -f/-F/--field/--raw-field/--input switch the default from GET to POST.
 * GraphQL always goes over POST, so it is judged by its query instead.
 */
function getDangerousGhReason(commandParts: string[]): string | null {
  if (commandParts[1] !== 'api') return null;
  const args = commandParts.slice(2);
  const methods: string[] = [];
  const fields: string[] = [];
  let usesInput = false;
  let endpoint: string | undefined;

  for (let i = 0; i < args.length; i++) {
    const arg = args[i]!;
    if (!arg.startsWith('-') || arg === '-') {
      endpoint ??= arg;
      continue;
    }
    const option = readGhApiOption(args, i);
    if (!option) continue;
    i = option.next;
    const { name, value } = option;

    if (name === 'method') methods.push(value.toUpperCase());
    else if (name === 'field' || name === 'raw-field') fields.push(value);
    else if (name === 'input') usesInput = true;
    else if (name === 'header' && /x-http-method|method-override/i.test(value)) {
      return 'gh api method-override header changes the request method';
    }
  }

  if (endpoint === 'graphql') {
    if (usesInput) return 'gh api graphql --input sends a query that cannot be inspected';
    if (fields.some(field => /^query=@/.test(field))) return 'gh api graphql reads the query from a file that cannot be inspected';
    if (fields.some(field => /\bmutation\b/i.test(field))) return 'gh api graphql mutation changes remote state';
    return null;
  }

  const mutating = methods.find(method => method !== 'GET' && method !== 'HEAD');
  if (mutating) return `gh api -X ${mutating} changes remote state`;
  if (methods.length === 0 && (fields.length > 0 || usesInput)) {
    return 'gh api sends a POST request when -f/-F/--field/--raw-field/--input are used without --method GET';
  }
  return null;
}

/**
 * Program-level argument inspectors. Some read-only tools gain write or execute
 * powers through their own arguments (`find -exec`, awk `system()`, `sed -i`,
 * `sort -o`, `gh api -X DELETE`). The shell AST cannot see these, so each
 * inspector reads the parsed argv and returns a reason when the invocation is
 * not read-only.
 *
 * Checked BEFORE the regex allowlist pattern match in validateCommand(). They
 * live in code rather than in default.json because an installed default.json
 * only ever gains patterns on upgrade (ensureDefaultPermissions), so a narrowed
 * pattern would never reach existing installs.
 */
const ARGUMENT_INSPECTORS: Record<string, ArgumentInspector> = {
  ...READ_ONLY_ARGUMENT_INSPECTORS,
  sed: getDangerousSedReason,
  gsed: getDangerousSedReason,
  sort: getDangerousSortReason,
  gsort: getDangerousSortReason,
  gh: getDangerousGhReason,
  git: getDangerousGitReason,
};

/** git's subcommands that only read, whatever words follow them, unless an option its inspector knows says otherwise. */
const GIT_READERS = new Set(['grep', 'log', 'show', 'diff', 'blame', 'annotate', 'shortlog', 'status', 'describe', 'rev-list', 'rev-parse',
  'cat-file', 'ls-files', 'ls-tree', 'merge-base', 'for-each-ref', 'diff-tree', 'diff-index', 'diff-files', 'check-ignore']);

/** Lists or prints what is in an archive: `unzip -l`, `unzip -p`, `jar tf`, `tar -tzf`. Unpacking and packing are not. */
function onlyLooksIntoArchive(name: string, args: string[]): boolean {
  if (name === 'unzip') return args.some(arg => /^-[lvtZpcqC1]*[lvtZpc][lvtZpcqC1]*$/.test(arg)) && !args.some(arg => /^-d/.test(arg));
  if (name === 'jar') return args[0] === '--list' || /^-?[tvf0M]*t[tvf0M]*$/.test(args[0] ?? '');
  if (name === 'tar' || name === 'gtar') return args[0] === '--list' || /^-?[tvfzjJahkw]*t[tvfzjJahkw]*$/.test(args[0] ?? '');
  return false;
}

/**
 * Whether a `sort`, a `git` or an archive command only reads the files its arguments name: `git grep '/api/v1'`,
 * `sort -t '/'` and `unzip -l ~/.gradle/caches/a.jar` write nothing. False for every other command: folder-scope.ts
 * knows those by name.
 */
export function onlyReadsByItsArguments(commandParts: string[]): boolean {
  const name = commandParts[0] ?? '';
  if (onlyLooksIntoArchive(name, commandParts.slice(1))) return true;
  if (name === 'sort' || name === 'gsort') return getDangerousSortReason(commandParts) === null;
  if (name !== 'git') return false;
  const args = commandParts.slice(1);
  let at = 0;
  while (args[at]?.startsWith('-')) at += GIT_GLOBAL_VALUE_OPTIONS.has(args[at]!) || args[at] === '-c' ? 2 : 1;
  return GIT_READERS.has(args[at]?.toLowerCase() ?? '') && getDangerousGitReason(commandParts) === null;
}

// ============================================================
// Validation Logic
// ============================================================

/**
 * Validate a bash command using AST analysis.
 *
 * @param command - The bash command string to validate
 * @param patterns - Compiled regex patterns for allowed commands
 * @returns Validation result with detailed reason if rejected
 */
export function validateBashCommand(
  command: string,
  patterns: readonly CompiledBashPattern[]
): BashValidationResult {
  return validateIn(command, { patterns });
}

/** What the commands of one line are held against. */
interface Rules {
  patterns: readonly CompiledBashPattern[];
  /** Files that may be written: the folder of the plans. Absent: none. */
  mayWrite?: (path: string) => boolean;
}

/**
 * Whether a line only reads, but for what it writes into the files that it may: `cat <<'EOF' > plans/a.md`. Each of its commands is held
 * against the list as in any other line, so nothing else comes along with the plan: no `git push > plans/a.md`, and no second command
 * before, behind or inside of it.
 *
 * Three things are known here that a line without such a file has no use for: a here-document, a folder that is made for the file, and
 * the line as the one text of a shell (`bash -lc "…"`).
 */
export function validateWriteTo(command: string, patterns: readonly CompiledBashPattern[], mayWrite: (path: string) => boolean): BashValidationResult {
  const line = withoutHereDocuments(textOfShell(command) ?? command);
  return line === null
    ? { allowed: false, reason: { type: 'parse_error', error: 'This here-document cannot be read for certain. Put its end word in quotes (<<\'EOF\'), and only one on a line' } }
    : validateIn(line, { patterns: [...patterns, ...PRINTS], mayWrite });
}

/** What puts words into a file, and nothing else, also where a person took them out of their list. `printf -v` sets a variable of the shell. */
const PRINTS: readonly CompiledBashPattern[] = ['^cat\\b', '^echo\\b', '^printf\\b(?!\\s+-)'].map(source => ({ regex: new RegExp(source), source }));

/**
 * The text of `bash -lc "…"`, when the line is that and nothing else. bash-parser leaves the backslash in front of a `$` and a backtick,
 * and the shell takes it away: such a text is not read.
 */
function textOfShell(command: string): string | null {
  const [shell = '', option = '', text = '', ...more] = parseSimpleCommand(command) ?? [];
  return !more.length && /^(?:\/(?:usr\/)?bin\/)?(?:ba|z)?sh$/.test(shell) && /^-l?c$/.test(option) && !/\\[$`]/.test(text) ? text : null;
}

/** Stands for a here-document while the rest of its line is read. */
const HERE = '/nexgile/here-document';

/**
 * The line without its here-documents, or null where one of them does more than hold a text, or where it is not certain that the shell
 * sees the same: bash-parser does not know them, and reads the words of a plan as commands.
 */
function withoutHereDocuments(command: string): string | null {
  if (!command.includes('<<')) return command;
  if (command.includes('<<<') || command.includes('\r') || command.includes(HERE)) return null;
  const lines = command.split('\n');
  const at = lines.findIndex(line => line.includes('<<'));
  const opening = lines[at]!;
  const [whole, dash, , quoted, plain] = /<<(-?)[ \t]*(?:(['"])([A-Za-z_]\w*)\2|([A-Za-z_]\w*))(?![^\s;|&)<>])/.exec(opening) ?? [];
  if (whole === undefined || opening.indexOf('<<') !== opening.lastIndexOf('<<') || opening.includes('\\')) return null;
  const end = lines.findIndex((line, index) => index > at && (dash ? line.replace(/^\t+/, '') : line) === (quoted ?? plain));
  if (end === -1) return null;
  // Without quotes around the word, the shell works out what stands in the text
  if (quoted === undefined && /`|\$[({[]/.test(lines.slice(at + 1, end).join('\n').replace(/\\[\\`$]/g, ''))) return null;
  const before = [...lines.slice(0, at), opening.replace(whole, () => `< ${HERE} `)].join('\n');
  // In a comment or in quotes `<<` is no here-document
  if (redirectsFrom(before, HERE) !== 1) return null;
  const rest = withoutHereDocuments(lines.slice(end + 1).join('\n'));
  return rest === null ? null : `${before}\n${rest}`;
}

/** How often a line takes its input from this file, or -1 when it cannot be read. */
function redirectsFrom(command: string, file: string): number {
  const count = (node: unknown): number => {
    if (Array.isArray(node)) return node.reduce((sum: number, one) => sum + count(one), 0);
    if (!node || typeof node !== 'object') return 0;
    const { type, op, file: from } = node as Partial<RedirectNode>;
    return (type === 'Redirect' && op?.text === '<' && from?.text === file ? 1 : 0) + count(Object.values(node));
  };
  try {
    return count(parseBash(command));
  } catch {
    return -1;
  }
}

/** `mkdir -p plans/2027`: a folder for a file that may be written. */
function makesOnly([name, ...args]: string[], mayWrite: ((path: string) => boolean) | undefined): boolean {
  if (name !== 'mkdir' || !mayWrite) return false;
  const folders = args.filter(arg => arg !== '-p' && arg !== '--parents');
  return folders.length > 0 && folders.every(folder => !folder.startsWith('-') && mayWrite(folder));
}

function validateIn(command: string, rules: Rules): BashValidationResult {
  // Parse the command into an AST
  let ast: ScriptNode;
  try {
    ast = parseBash(command) as ScriptNode;
  } catch (error) {
    debug('[BashValidator] Parse error:', error);
    return {
      allowed: false,
      reason: {
        type: 'parse_error',
        error: error instanceof Error ? error.message : String(error),
      },
    };
  }

  // Validate the AST recursively
  const subcommandResults: SubcommandResult[] = [];
  const result = validateNode(ast, rules, subcommandResults);

  return {
    ...result,
    subcommandResults: subcommandResults.length > 0 ? subcommandResults : undefined,
  };
}

/**
 * The argv of `command` when it is exactly one plain command: no `&&`/`||`/`;`/`|`
 * chains, subshells, background jobs, redirects, environment assignments or
 * expansions. `null` for anything else, including parse errors.
 *
 * For decisions about one command that must not carry over to whatever else is
 * chained onto it (Ask-mode "Always Allow").
 */
export function parseSimpleCommand(command: string): string[] | null {
  let ast: ScriptNode;
  try {
    ast = parseBash(command) as ScriptNode;
  } catch {
    return null;
  }
  if (ast.commands.length !== 1 || ast.commands[0]?.type !== 'Command') return null;
  const node = ast.commands[0] as CommandNode;
  if (node.async || !node.name || node.prefix?.length || checkWordForExpansions(node.name)) return null;

  const argv = [node.name.text];
  for (const item of node.suffix ?? []) {
    if (item.type !== 'Word' || checkWordForExpansions(item as WordNode)) return null;
    argv.push((item as WordNode).text);
  }
  return argv;
}

/**
 * Recursively validate an AST node.
 */
function validateNode(
  node: ASTNode,
  rules: Rules,
  results: SubcommandResult[]
): BashValidationResult {
  // Check for background execution (&) - always blocked as it allows
  // running commands asynchronously which could hide malicious activity
  if ((node as { async?: boolean }).async) {
    return {
      allowed: false,
      reason: {
        type: 'background_execution',
        explanation: 'Background execution (&) runs commands asynchronously which could hide malicious activity',
      },
    };
  }

  switch (node.type) {
    case 'Script':
      return validateScript(node as ScriptNode, rules, results);

    case 'Command':
      return validateCommand(node as CommandNode, rules, results);

    case 'LogicalExpression':
      return validateLogicalExpression(node as LogicalExpressionNode, rules, results);

    case 'Pipeline':
      // Validate each command in the pipeline individually.
      // If all commands are in the allowlist, the pipeline is safe.
      // e.g., `git log | head` is allowed because both commands are read-only.
      return validatePipeline(node as PipelineNode, rules, results);

    case 'Subshell':
      return validateSubshell(node as SubshellNode, rules, results);

    case 'CompoundList':
      return validateCompoundList(node as CompoundListNode, rules, results);

    default:
      // Unknown node type — fail closed. bash-parser may produce node types
      // we don't explicitly handle (If, While, For, Case, Function, etc.).
      // Block them rather than silently allowing arbitrary constructs.
      debug('[BashValidator] Unknown node type (blocked):', node.type);
      return {
        allowed: false,
        reason: {
          type: 'parse_error',
          error: `Unsupported shell construct: "${node.type}". Only simple commands, pipelines, logical expressions (&&/||), and subshells are supported in Plan mode`,
        },
      };
  }
}

/**
 * Validate a Script node (top-level).
 */
function validateScript(
  node: ScriptNode,
  rules: Rules,
  results: SubcommandResult[]
): BashValidationResult {
  for (const cmd of node.commands) {
    const result = validateNode(cmd, rules, results);
    if (!result.allowed) {
      return result;
    }
  }
  return { allowed: true };
}

/**
 * Validate a simple Command node.
 * Checks for:
 * 1. Command name matches safe patterns
 * 2. No redirects in suffix
 * 3. No command expansions in any word
 */
function validateCommand(
  node: CommandNode,
  rules: Rules,
  results: SubcommandResult[]
): BashValidationResult {
  // Build the full command string for pattern matching
  const commandParts: string[] = [];

  // Add command name
  if (node.name) {
    // Check for expansions in command name
    const expansionCheck = checkWordForExpansions(node.name);
    if (expansionCheck) {
      return { allowed: false, reason: expansionCheck };
    }
    commandParts.push(node.name.text);
  }

  // Add prefix (assignments, redirects before command)
  if (node.prefix) {
    for (const item of node.prefix) {
      if (item.type !== 'AssignmentWord') {
        const reason = redirectReason(item, rules);
        if (reason) return { allowed: false, reason };
      }

      // Block environment variable assignments in command prefix.
      // e.g., PATH=/evil ls, LD_PRELOAD=/evil/lib.so ls, FOO=bar cmd
      // These modify the command's environment, potentially enabling
      // PATH hijacking or library injection (LD_PRELOAD).
      if (item.type === 'AssignmentWord') {
        return {
          allowed: false,
          reason: {
            type: 'env_assignment',
            explanation: `Environment variable assignment "${(item as WordNode).text}" modifies command behavior (e.g., PATH hijacking, LD_PRELOAD injection)`,
          },
        };
      }
    }
  }

  // Add suffix (arguments, redirects after command)
  if (node.suffix) {
    for (const item of node.suffix) {
      if (item.type !== 'Word') {
        const reason = redirectReason(item, rules);
        if (reason) return { allowed: false, reason };
      } else {
        const word = item as WordNode;

        // Check for command expansions in arguments
        const expansionCheck = checkWordForExpansions(word);
        if (expansionCheck) {
          return { allowed: false, reason: expansionCheck };
        }

        commandParts.push(word.text);
      }
    }
  }

  const command = commandParts.join(' ');
  const refused = makesOnly(commandParts, rules.mayWrite) ? null : getCommandRefusal(commandParts, rules.patterns);
  results.push({ command, allowed: !refused, reason: refused ?? undefined });
  return refused ? { allowed: false, reason: { type: 'unsafe_command', command, explanation: refused } } : { allowed: true };
}

/**
 * Why one command, word by word as the program gets it, is not known to only read, or null. The list names commands by their beginning;
 * options that run a program or write a file (`find -exec`, `sort -o`) are looked at here, because no shell sees them.
 */
export function getCommandRefusal(commandParts: readonly string[], patterns: readonly CompiledBashPattern[]): string | null {
  const [name = ''] = commandParts;
  const words = [programName(name), ...commandParts.slice(1)];
  const argumentReason = ARGUMENT_INSPECTORS[words[0]!.toLowerCase()]?.(words) ?? getUnsafeVersionReason(words);
  if (argumentReason) return argumentReason;

  const command = commandParts.join(' ');
  let elsewhereReason: string | null = null;
  // `"ls x"` in quotes is a program of that name, not `ls`
  const matching = /^[\w.-]+\s/.test(name) ? [] : patterns.filter(pattern => {
    if (!matchesWholeNames(pattern.regex, command)) return false;
    const reason = getElsewhereReason(words, pattern.named);
    elsewhereReason ??= reason;
    return reason === null;
  });
  if (!matching.length) return elsewhereReason ?? 'Command is not in the read-only allowlist';
  // A command that is only allowed because it asks for its help (`--help` anywhere in it) must do no more than that: `bash -c "…" --help`
  // runs its script
  return matching.every(pattern => isHelpPattern(pattern.source)) ? getUnsafeHelpReason(words) : null;
}

/** `find.exe` is `find` (Git Bash on Windows), so what is known about the one holds for the other. */
export function programName(word: string): string {
  return word.replace(/\.exe$/i, '');
}

/** Programs that start another one by a name that goes on behind a dash: `git cherry-pick`, `cargo tree-x`, `bunx tsc-x`. */
const NAMES_GO_ON = /^(?:git|cargo|kubectl|oc|gh|bunx|npx)(?:\.exe)?\s/i;
/** `\b` in a pattern for the name of the program itself: not in the middle of `sort-package-json`, `host/deploy.sh` or `date.sh` */
const END_OF_PROGRAM = '\\b(?!(?<=^\\w[^\\s/\\\\]*)(?:[-/\\\\]|\\.(?!exe(?:\\s|$)|\\d)))';
/** The same, and for every other word that is no option: not in the middle of `cherry-pick` or `tsc@npm:x` */
const END_OF_NAME = `${END_OF_PROGRAM}(?!(?<=\\s[^\\s-]\\S*)[-/@])`;
const wholeNames = new WeakMap<RegExp, Map<string, RegExp>>();

/**
 * Whether a pattern of the read-only list fits this command with whole names. A pattern ends a name with `\b`, and that also ends in front
 * of a dash: `^git\s+cherry\b` fitted `git cherry-pick`, and `^host\b` a script `host/deploy.sh`.
 */
export function matchesWholeNames(pattern: RegExp, command: string): boolean {
  if (!pattern.test(command)) return false;
  const end = NAMES_GO_ON.test(command) ? END_OF_NAME : END_OF_PROGRAM;
  let made = wholeNames.get(pattern);
  if (!made) wholeNames.set(pattern, made = new Map());
  let whole = made.get(end);
  if (!whole) made.set(end, whole = new RegExp(pattern.source.replace(/(?<!\\)((?:\\\\)*)\\b/g, (_, before: string) => before + end), pattern.flags));
  return whole.test(command);
}

/**
 * Validate a LogicalExpression (&&, ||).
 * Both sides must be valid for the expression to be allowed.
 */
function validateLogicalExpression(
  node: LogicalExpressionNode,
  rules: Rules,
  results: SubcommandResult[]
): BashValidationResult {
  // Validate left side
  const leftResult = validateNode(node.left, rules, results);
  if (!leftResult.allowed) {
    return leftResult;
  }

  // Validate right side
  const rightResult = validateNode(node.right, rules, results);
  if (!rightResult.allowed) {
    return rightResult;
  }

  return { allowed: true };
}

/**
 * Validate a Pipeline node (cmd1 | cmd2 | ...).
 * Each command in the pipeline must be valid for the whole pipeline to be allowed.
 */
function validatePipeline(
  node: PipelineNode,
  rules: Rules,
  results: SubcommandResult[]
): BashValidationResult {
  for (const cmd of node.commands) {
    const result = validateNode(cmd, rules, results);
    if (!result.allowed) {
      return result;
    }
  }
  return { allowed: true };
}

/**
 * Validate a Subshell node (...).
 * The inner commands must all be valid, and what stands behind the bracket: `(echo x) > out` writes as `echo x > out` does.
 */
function validateSubshell(
  node: SubshellNode,
  rules: Rules,
  results: SubcommandResult[]
): BashValidationResult {
  const reason = firstRedirectReason(node.redirections, rules);
  return reason ? { allowed: false, reason } : validateNode(node.list, rules, results);
}

function firstRedirectReason(items: ASTNode[] | undefined, rules: Rules): BashValidationReason | null {
  for (const item of items ?? []) {
    const reason = redirectReason(item, rules);
    if (reason) return reason;
  }
  return null;
}

/**
 * Validate a CompoundList (list of commands in subshell or similar).
 */
function validateCompoundList(
  node: CompoundListNode,
  rules: Rules,
  results: SubcommandResult[]
): BashValidationResult {
  const reason = firstRedirectReason(node.redirections, rules);
  if (reason) return { allowed: false, reason };
  for (const cmd of node.commands) {
    const result = validateNode(cmd, rules, results);
    if (!result.allowed) {
      return result;
    }
  }
  return { allowed: true };
}

/**
 * Check a Word node for dangerous expansions.
 * Returns a rejection reason if found, null if safe.
 */
function checkWordForExpansions(word: WordNode): BashValidationReason | null {
  if (!word.expansion) {
    return null;
  }

  for (const exp of word.expansion) {
    if (exp.type === 'CommandExpansion') {
      return {
        type: 'command_expansion',
        explanation: `Command substitution $(...) executes embedded commands (found in: ${word.text})`,
      };
    }

    // Process substitution <(...) or >(...)
    // bash-parser may represent these differently, check for common patterns
    if (exp.type === 'ProcessSubstitution') {
      return {
        type: 'process_substitution',
        explanation: `Process substitution executes commands (found in: ${word.text})`,
      };
    }

    // Parameter expansion ($VAR, ${VAR}, ${VAR:-default}) can make commands
    // behave unpredictably based on environment state.
    // e.g., `cat $HOME/.ssh/id_rsa` reads sensitive files via expansion.
    if (exp.type === 'ParameterExpansion') {
      return {
        type: 'parameter_expansion',
        explanation: `Variable expansion \${...} makes command behavior dependent on environment state (found in: ${word.text})`,
      };
    }

    // `$((1 + 1))` only counts. With a name in it, the shell works out what the name holds, and an index runs what stands
    // in it: `$((x[$(rm a)]))`. What this does not know is refused too.
    if (exp.type !== 'ArithmeticExpansion' || !/^[\d\s+\-*/%()<>=!&|^~?:,]*$/.test(exp.expression ?? 'x')) {
      return {
        type: 'parameter_expansion',
        explanation: `This expansion can run a command or depends on the environment (found in: ${word.text})`,
      };
    }
  }

  return null;
}

/**
 * Safe input redirect operators that don't write to files.
 */
const SAFE_INPUT_REDIRECTS = new Set([
  '<',    // Input redirect - read-only
  '<&',   // Duplicate input file descriptor
]);

/** Operators that write the file behind them, and only that. */
const WRITING_REDIRECTS = new Set(['>', '>>', '>|']);

/**
 * Why a part of a command that is no word is refused, or null. Besides redirects this is what bash-parser does not know, as the `<<` of a
 * here-document: it reads the lines of the text as commands and leaves out those with a `#` in front, of which the shell runs each `$(…)`.
 */
function redirectReason(item: ASTNode, rules: Rules): BashValidationReason | null {
  const { type, op, file, text } = item as Partial<RedirectNode> & { text?: string };
  if (type !== 'Redirect' || !op || !file) return { type: 'redirect', op: text ?? '?', explanation: getRedirectExplanation(text ?? '?') };
  const expansion = checkWordForExpansions(file);
  if (expansion) return expansion;
  if (isRedirectSafe(item as RedirectNode) || (rules.mayWrite && WRITING_REDIRECTS.has(op.text) && rules.mayWrite(file.text))) return null;
  return { type: 'redirect', op: op.text, explanation: getRedirectExplanation(op.text) };
}

/**
 * Check if a redirect is safe (read-only or to /dev/null).
 *
 * Safe redirects:
 * - Input redirects: <, <&
 * - Output redirects to /dev/null (e.g., >/dev/null, 2>/dev/null)
 * - File descriptor duplication (e.g., 2>&1) - just duplicates, doesn't write to file
 */
function isRedirectSafe(redirect: RedirectNode): boolean {
  const op = redirect.op.text;

  // Input redirects are always safe (read-only)
  if (SAFE_INPUT_REDIRECTS.has(op)) {
    return true;
  }

  const target = redirect.file?.text;

  // Output redirects to /dev/null are safe
  if (target === '/dev/null') {
    return true;
  }

  // File descriptor duplication (e.g., 2>&1) is safe - it just redirects to another fd
  // These have targets like "1", "2" (file descriptor numbers)
  if (op === '>&' && target && /^\d+$/.test(target)) {
    return true;
  }

  return false;
}

/**
 * Get explanation for a redirect operator.
 */
function getRedirectExplanation(op: string): string {
  const explanations: Record<string, string> = {
    '>': 'overwrites file contents',
    '>>': 'appends to file',
    '>&': 'redirects file descriptors',
    '>|': 'forces overwrite (clobber)',
    '<<': 'here-document could inject arbitrary content',
  };

  return explanations[op] || `redirect operator "${op}" modifies file I/O`;
}

/**
 * Check if the command string contains dangerous control characters.
 *
 * Note: Newlines and carriage returns are NOT blocked here because bash-parser
 * correctly parses them as command separators, and the AST validation will
 * check each command individually. Only null bytes are blocked as they could
 * cause issues at lower levels (C bindings, string handling).
 */
export function hasControlCharacters(command: string): { char: string; explanation: string } | null {
  const dangerous: Record<string, string> = {
    '\x00': 'Null byte can truncate strings unexpectedly',
  };

  for (const char of command) {
    if (dangerous[char]) {
      return { char: '\\0', explanation: dangerous[char] };
    }
  }

  return null;
}
