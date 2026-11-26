import os from 'os';
import path from 'path';

/**
 * Detects a deletion whose target is the filesystem root, the user's home, a
 * top-level system directory, or the workspace itself or a directory above
 * it: `rm -rf ~`, `sudo rm -rf /`, `rm -rf "$HOME"/*`, `rm -rf .` in the
 * workspace root, `find ~ -delete`, `rd /s /q C:\`,
 * `Remove-Item -Recurse -Force $env:USERPROFILE`.
 *
 * Neither `checkAutoApproval` nor a permission rule approves such a command
 * unprompted, whatever `allowedCommands` or an `allow` rule says. A `*` entry
 * in `allowedCommands` approves every command no `deniedCommands` prefix
 * matches, and the CLI's default run turns exactly that on, so without this a
 * single mistaken expansion (`rm -rf "$UNSET"/`) emptied the disk with nobody
 * asked.
 *
 * Like the device and git hook-bypass guards, this reads the command string,
 * so a script determined to get past it can. It stops the spellings a model
 * writes, and it errs towards flagging: a false positive costs one approval
 * prompt, a false negative costs the disk. So a quoted string is read again as
 * a command of its own (`bash -c "rm -rf ~"`, `ssh host 'rm -rf ~'`), which
 * means `echo "rm -rf ~"` prompts too.
 *
 * It does not use `parseCommand`, which the allow and deny lists match on.
 * That splitter is built for prefix matching and loses exactly what this
 * check has to see: shell-quote turns `rm -rf /*` into `rm -rf glob`, eats the
 * backslashes in `C:\Users\me`, and hands back `rm -rf "$(pwd)"` as
 * `rm -rf "pwd"`.
 */

export interface CatastrophicCommand {
  /** The program that would do the deleting, e.g. `rm` or `remove-item`. */
  program: string;
  /** The target as written, e.g. `~` or `/*`. */
  target: string;
  /**
   * Set when the line moves through more directories than this check follows
   * (`MAX_DIRECTORIES`). Nothing then says it is safe, so it is reported as
   * if it were not, with the `cd` that went past the limit as `program` and
   * its destination as `target`.
   */
  tooManyDirectories?: true;
}

export interface CatastrophicCommandOptions {
  /**
   * Workspace root. It and every directory above it are catastrophic targets,
   * wherever the command runs.
   */
  cwd?: string;
  /**
   * The directory the command runs in — `execute_command`'s own `cwd`,
   * resolved as `resolveCommandWorkingDirectory` resolves it. Relative targets,
   * `$PWD` and `$(pwd)` are read against it. Defaults to `cwd`. Without either,
   * a relative target counts when it names the current directory or one above
   * it (`.`, `*`, `..`), which fails closed.
   */
  workingDirectory?: string;
  /** Directory `~` and `$HOME` stand for. Defaults to the real one; tests pass their own. */
  homeDir?: string;
  /**
   * Auto mode's stricter reading (`critical_path_removal`, issue #375). Off by
   * default: what settings and permission rules refuse to approve is
   * unchanged.
   *
   * On, three more things count: EVERY top-level directory, not only the
   * system ones (`rm -rf /data`); a target that is only a variable this check
   * cannot know (`rm -rf "$BUILD_DIR"`), which the default reading takes as
   * deleting nothing; and a target that is only a command substitution
   * (`rm -rf $(cat dirs.txt)`, `Remove-Item -Recurse (Get-Location)`), whose
   * value nobody can see before it runs. `unlink` joins the removers. The
   * recursive-or-forced requirement stays: without it nothing here deletes a
   * directory.
   */
  strict?: boolean;
}

/** Programs that delete the paths they are given. PowerShell's aliases for `Remove-Item` are among them. */
const REMOVERS = new Set(['rm', 'rmdir', 'del', 'erase', 'rd', 'remove-item', 'ri', 'rimraf']);

/** Of those, the ones that always delete recursively, whatever their options say. */
const ALWAYS_RECURSIVE = new Set(['rimraf']);

/**
 * Removers only the strict reading knows. `unlink` takes no options and a
 * single path, so it counts as forceful as written.
 */
const STRICT_REMOVERS = new Set(['unlink']);

/** Programs whose output a piped `xargs rm -rf` or `| Remove-Item -Recurse` deletes: listings of a directory… */
const LISTERS = new Set(['ls', 'dir', 'gci', 'get-childitem']);
/** …and the paths they are given. */
const PRINTERS = new Set(['echo', 'printf', 'write-output', 'get-item', 'gi']);

/** Programs that change the directory the rest of the command line runs in. */
const CHANGE_DIRECTORY = new Set(['cd', 'chdir', 'pushd', 'set-location', 'sl']);

/**
 * Top-level directories the operating system lives in. Deleting one wrecks the
 * machine as surely as deleting `/`, so each counts as the root does.
 */
const SYSTEM_DIRECTORIES = new Set([
  // Linux and the BSDs
  'bin',
  'boot',
  'dev',
  'etc',
  'home',
  'lib',
  'lib32',
  'lib64',
  'libx32',
  'media',
  'mnt',
  'opt',
  'proc',
  'root',
  'run',
  'sbin',
  'snap',
  'srv',
  'sys',
  'usr',
  'var',
  // macOS
  'applications',
  'library',
  'private',
  'system',
  'users',
  'volumes',
  // Windows
  'program files',
  'program files (x86)',
  'programdata',
  'windows',
]);

/** `find` primaries that select nothing out: a `find` built from only these deletes everything it visits. */
const FIND_NON_FILTERS = new Set([
  '-delete',
  '-depth',
  '-d',
  '-xdev',
  '-mount',
  '-follow',
  '-noleaf',
  '-ignore_readdir_race',
  '-daystart',
  '-print',
  '-print0',
]);
const FIND_NON_FILTERS_WITH_VALUE = new Set(['-mindepth', '-maxdepth', '-type', '-xtype']);
/** `find` tests that take no value, for skipping a negated one. */
const FIND_TESTS_WITHOUT_VALUE = new Set([
  '-empty',
  '-readable',
  '-writable',
  '-executable',
  '-true',
  '-false',
  '-nouser',
  '-nogroup',
]);
const FIND_EXECUTORS = new Set(['-exec', '-execdir', '-ok', '-okdir']);

/** A path segment made only of glob characters (`*`, `.*`, `*.*`, `**`): everything in its directory. */
const PURE_GLOB = /^[*?.[\]{},!]*[*?][*?.[\]{},!]*$/;

/** What `xargs -I{}`, `parallel` and a PowerShell pipeline put in place of each piped path. */
const PIPED_PLACEHOLDER = /^(?:\{\d*\}|%|\$_|\$psitem)$/i;

// `>`, `2>>`, `&>`, `<`, `2>&1`, `>|` …, with the target attached or not.
const REDIRECT = /^(?:\d*|&)(?:>>?|<<?|>&|<&|>\|)(.*)$/;

/** `$(pwd)`, `` `pwd` `` and PowerShell's `$(Get-Location)` name the directory the command runs in. */
const CURRENT_DIRECTORY_SUBSTITUTION = /\$\(\s*(?:pwd|get-location|gl)(?:\s+-[lp])?\s*\)|`\s*pwd(?:\s+-[lp])?\s*`/gi;

/** `${env:NAME}`, `${NAME…}`, `$env:NAME`, `$NAME` and cmd's `%NAME%`. */
const VARIABLE =
  /\$\{(?:env:)?([A-Za-z_][A-Za-z0-9_]*)[^}]*\}|\$env:([A-Za-z_][A-Za-z0-9_]*)|\$([A-Za-z_][A-Za-z0-9_]*)|%([A-Za-z_][A-Za-z0-9_()]*)%/gi;

/** How many quoted strings deep a command is read again as a command (`bash -c "sh -c '…'"`). */
const MAX_NESTING = 4;

/**
 * How many distinct directories a line may pass through, all readings
 * together, before this check stops following it. Every target is judged
 * from every directory a reading may be in, and the check runs on every
 * command offered for auto-approval: a line of a thousand `cd`s into new
 * directories took it seconds. No real line comes near; one that does is
 * not followed further and needs a person.
 */
const MAX_DIRECTORIES = 64;

export interface SimpleCommand {
  words: string[];
  /** Whether this command reads the output of the one before it (`a | b`). */
  piped: boolean;
  /** Whether this command follows a closing parenthesis, where a POSIX shell's `cd` inside the subshell stops applying. */
  afterSubshell: boolean;
  /**
   * Whether this command was cut short by an opening parenthesis or a
   * back-tick: its last word is followed by a substitution (`rm -rf $(…)`,
   * `` rm -rf `…` ``, PowerShell's `Remove-Item -Recurse (…)`) whose value is
   * not part of `words`.
   */
  cutBySubstitution: boolean;
  /**
   * For each word, the text of the one quoted string it ends with when that
   * string is its only quoted part (`"fix it"`, `--message="fix it"`,
   * `-m'fix it'`), else `undefined`. Auto mode reads a commit message written
   * this way as text, not as a command (#916).
   */
  quotedEnds?: (string | undefined)[];
}

/**
 * The text of a bash ANSI-C quoted string (`$'…'`) whose body starts at
 * `start`, escapes decoded, and the index of its closing quote (the end of
 * `command` when it has none).
 */
function ansiCQuoted(command: string, start: number): { text: string; end: number } {
  const simple: Readonly<Record<string, string>> = {
    a: '\u0007',
    b: '\b',
    e: '\u001b',
    E: '\u001b',
    f: '\f',
    n: '\n',
    r: '\r',
    t: '\t',
    v: '\v',
    '\\': '\\',
    "'": "'",
    '"': '"',
    '?': '?',
  };
  let text = '';
  let i = start;

  for (; i < command.length && command[i] !== "'"; i++) {
    const ch = command[i]!;

    if (ch !== '\\' || i + 1 >= command.length) {
      text += ch;
      continue;
    }

    const next = command[++i]!;
    const code = (digits: RegExp, radix: number) => {
      const match = digits.exec(command.slice(i + 1));

      if (!match) {
        return undefined;
      }

      i += match[0].length;
      return String.fromCodePoint(Math.min(parseInt(match[0], radix), 0x10ffff));
    };

    if (simple[next] !== undefined) {
      text += simple[next];
    } else if (/[0-7]/.test(next)) {
      i--;
      text += code(/^[0-7]{1,3}/, 8) ?? '';
    } else if (next === 'x') {
      text += code(/^[0-9a-fA-F]{1,2}/, 16) ?? '\\x';
    } else if (next === 'u') {
      text += code(/^[0-9a-fA-F]{1,4}/, 16) ?? '\\u';
    } else if (next === 'U') {
      text += code(/^[0-9a-fA-F]{1,8}/, 16) ?? '\\U';
    } else if (next === 'c' && i + 1 < command.length) {
      text += String.fromCharCode(command[++i]!.charCodeAt(0) & 0x1f);
    } else {
      text += `\\${next}`;
    }
  }

  return { text, end: i };
}

/**
 * The words of each simple command in `command`, split on unquoted `&&`, `||`,
 * `;`, `|`, `&`, parentheses, back-ticks and new lines, with quotes removed.
 * Every quoted string is also added to `quoted`, to be read as a command of
 * its own.
 *
 * Modelled on the device guard's `simpleCommands`, with one deliberate
 * difference: a backslash is kept, because on Windows it separates a path, and
 * read as an escape `C:\` becomes `C:` followed by whatever comes next. Only a
 * backslash in front of a separator (`find … -exec rm {} \;`) escapes it — and
 * `detectCatastrophicCommand` reads a path ending in one (`C:\;`, `C:\)`) the
 * cmd way as well.
 *
 * A line continuation (`\`, PowerShell's back-tick or cmd's `^` ending a line,
 * on its own) joins the lines, and a `#` comment runs to the end of its line:
 * read as words, the first made `rm -rf build \` a deletion of `\`, the root of
 * the drive, and the second made `rm -rf build # not ~` one of the home
 * directory. A backslash that ends a word (`C:\`) is still part of the path.
 *
 * Exported for auto mode's never-auto list, which has to read the same
 * commands the same way, pipes included.
 *
 * `options` is auto mode's (issue #375); without it the reading is exactly
 * what settings and permission rules have always used:
 *
 * - `strict`: every Unicode space separates words, as PowerShell's does
 *   (`Remove-Item -Recurse -Force<U+00A0>$HOME`); the en dash, em dash and
 *   horizontal bar PowerShell accepts for `-` begin an option as `-` does
 *   (`Remove-Item –Recurse`); and `$'…'` is read as bash reads it, escapes
 *   decoded (`rm -rf $'/home/me'`), and `$"…"` as `"…"`.
 * - `posix`: a backslash escapes the character after it, as a POSIX shell
 *   reads it (`r\m -rf ~` runs `rm`), instead of being kept for a Windows
 *   path. Inside double quotes it escapes only `$`, `` ` ``, `"`, `\` and a
 *   new line. A word that starts as a Windows path does (a drive, `\\`,
 *   `~\`, `$HOME\`, `$env:TEMP\`, `%TEMP%\`) keeps its backslashes, so
 *   `C:\src\app` is never read as the top-level `C:srcapp`.
 */
export function simpleCommands(
  command: string,
  quoted: string[],
  options: { strict?: boolean; posix?: boolean } = {},
): SimpleCommand[] {
  const strict = options.strict === true;
  const posix = options.posix === true;
  const commands: SimpleCommand[] = [];
  let words: string[] = [];
  let quotedEnds: (string | undefined)[] = [];
  let word = '';
  let inWord = false;
  // The word's quoted strings so far, the last one's text, and the word's
  // length when it closed: the word ends with it when nothing came after.
  let wordQuotes = 0;
  let lastQuoted = '';
  let lengthAtQuoteEnd = -1;
  let quote: '"' | "'" | undefined;
  let quotedText = '';
  let piped = false;
  let afterSubshell = false;
  // Whether the word being read started as a Windows path (`posix` only).
  let windowsPath = false;

  const endWord = () => {
    windowsPath = false;

    if (inWord) {
      // PowerShell reads an en dash, an em dash or a horizontal bar as `-`.
      words.push(strict ? word.replace(/^[-\u2013\u2014\u2015]+/, (dashes) => '-'.repeat(dashes.length)) : word);
      quotedEnds.push(wordQuotes === 1 && word.length === lengthAtQuoteEnd ? lastQuoted : undefined);
    }

    word = '';
    inWord = false;
    wordQuotes = 0;
    lastQuoted = '';
    lengthAtQuoteEnd = -1;
  };

  const closeQuote = (text: string) => {
    quoted.push(text);
    wordQuotes++;
    lastQuoted = text;
    lengthAtQuoteEnd = word.length;
  };

  const endCommand = (next: { piped?: boolean; afterSubshell?: boolean; cutBySubstitution?: boolean } = {}) => {
    endWord();

    if (words.length > 0) {
      commands.push({
        words,
        piped,
        afterSubshell,
        cutBySubstitution: next.cutBySubstitution === true,
        quotedEnds,
      });
      words = [];
      quotedEnds = [];
      piped = false;
      afterSubshell = false;
    }

    piped = piped || next.piped === true;
    afterSubshell = afterSubshell || next.afterSubshell === true;
  };

  for (let i = 0; i < command.length; i++) {
    const ch = command[i]!;

    if (quote) {
      if (posix && quote === '"' && ch === '\\' && i + 1 < command.length && '$`"\\\n'.includes(command[i + 1]!)) {
        const escaped = command[++i]!;

        if (escaped !== '\n') {
          word += escaped;
          quotedText += escaped;
        }
      } else if (ch === quote) {
        quote = undefined;
        closeQuote(quotedText);
      } else {
        word += ch;
        quotedText += ch;
      }

      continue;
    }

    const continuation = /^\r?\n/.exec(command.slice(i + 1, i + 3));

    if (strict && ch === '$' && command[i + 1] === "'") {
      // bash's ANSI-C quoting: `$'/home/me'`, `$'\x67it'`.
      const { text, end } = ansiCQuoted(command, i + 2);

      word += text;
      closeQuote(text);
      inWord = true;
      i = end;
    } else if (strict && ch === '$' && command[i + 1] === '"') {
      // `$"…"` is a double-quoted string to be translated; the text is the same.
      continue;
    } else if (
      posix &&
      ch === '\\' &&
      i + 1 < command.length &&
      !windowsPath &&
      !startsWindowsPath(word, command[i + 1]!)
    ) {
      const escaped = command[++i]!;

      if (escaped === '\r' && command[i + 1] === '\n') {
        i++;
      } else if (escaped !== '\n') {
        word += escaped;
        inWord = true;
      }
    } else if ((ch === '\\' || ch === '`' || ch === '^') && !inWord && continuation) {
      i += continuation[0].length;
    } else if (ch === '#' && !inWord) {
      while (i + 1 < command.length && command[i + 1] !== '\n' && command[i + 1] !== '\r') {
        i++;
      }
    } else if (ch === '"' || ch === "'") {
      quote = ch;
      quotedText = '';
      inWord = true;
    } else if (posix && ch === '\\') {
      // A Windows path's separator (`startsWindowsPath`).
      windowsPath = true;
      word += ch;
      inWord = true;
    } else if (ch === '\\' && i + 1 < command.length && ';&|()`'.includes(command[i + 1]!)) {
      word += command[++i];
      inWord = true;
    } else if (ch === ' ' || ch === '\t' || (strict && ch !== '\n' && ch !== '\r' && /\s/.test(ch))) {
      endWord();
    } else if (ch === '&' && (word.endsWith('>') || word.endsWith('<') || command[i + 1] === '>')) {
      // Part of a redirect: `2>&1`, `>&2`, `&>`.
      word += ch;
      inWord = true;
    } else if (ch === '|' && word.endsWith('>')) {
      word += ch;
      inWord = true;
    } else if (ch === '|') {
      // `||` runs the next command instead of feeding it; `|&` still feeds it.
      const isOr = command[i + 1] === '|';

      if (isOr || command[i + 1] === '&') {
        i++;
      }

      endCommand({ piped: !isOr });
    } else if (ch === ')') {
      endCommand({ afterSubshell: true });
    } else if (ch === '(' || ch === '`') {
      endCommand({ cutBySubstitution: true });
    } else if (';&\n\r'.includes(ch)) {
      endCommand();
    } else {
      word += ch;
      inWord = true;
    }
  }

  if (quote) {
    closeQuote(quotedText);
  }

  endCommand();

  return commands;
}

/**
 * Whether a backslash after `word` (the word so far) is a Windows path's
 * separator rather than a POSIX escape: after a drive (`C:\`), as the first
 * of two (`\\server`), or straight after `~` or a variable (`~\`, `$HOME\`,
 * `${HOME}\`, `$env:TEMP\`, `%TEMP%\`), with or without a PowerShell
 * parameter's name in front (`-Path:C:\`). Read as escapes, those would turn a
 * path a Windows shell reads plainly into a top-level directory or an
 * unknown variable.
 */
function startsWindowsPath(word: string, next: string): boolean {
  // PowerShell's `-Path:C:\…` holds the path after the parameter's name.
  const path = word.replace(/^-[A-Za-z]+:/, '');

  return (
    /^[A-Za-z]:/.test(path) ||
    (path === '' && next === '\\') ||
    /^(?:~|\$\{?(?:env:)?[A-Za-z_][A-Za-z0-9_]*\}?|%[A-Za-z_][A-Za-z0-9_()]*%)$/i.test(path)
  );
}

/** The words that are not redirects, with each redirect's target dropped too. */
function withoutRedirects(words: string[]): string[] {
  const kept: string[] = [];

  for (let i = 0; i < words.length; i++) {
    const match = REDIRECT.exec(words[i]!);

    if (!match) {
      kept.push(words[i]!);
    } else if (match[1] === '') {
      i++;
    }
  }

  return kept;
}

/** `/bin/rm`, `\rm`, `C:\tools\rimraf.cmd`, `Remove-Item` and cmd's `@rd`, each as its bare lower-case name. */
function programName(word: string): string {
  return path.posix
    .basename(word.replace(/\\/g, '/'))
    .toLowerCase()
    .replace(/^@/, '')
    .replace(/\.(?:exe|cmd|bat|ps1)$/, '');
}

/**
 * cmd built-ins, whose switches are spelled `/s`. Only for these is `/x` an
 * option: to `rm`, `rimraf` or PowerShell it is a path, and in Git Bash `/c` is
 * the whole of drive C:.
 */
const CMD_BUILTINS = new Set(['del', 'erase', 'rd', 'rmdir', 'cd', 'chdir', 'dir']);

/**
 * An option of `program` rather than an operand: `-rf`, `--force`,
 * `-Recurse:$true`, and, for a cmd built-in, `/s` or `/s/q` — or `//s`, the
 * spelling Git Bash turns into `/s` for a Windows program (`cmd //c rd //s`).
 */
function isOption(word: string, program: string): boolean {
  return /^-./.test(word) || (CMD_BUILTINS.has(program) && /^(?:\/\/?[a-z](?::[^/]*)?)+$/i.test(word));
}

/**
 * Whether an option makes a delete recursive or forced: `-r`, `-R`, `-f`, any
 * bundle holding one (`-rf`, `-fR`, `-vrf`), `--recursive`, `--force`,
 * `--no-preserve-root`, PowerShell's `-Recurse` and `-Force` and their
 * abbreviations, and cmd's `/s`, `/q` and `/f`.
 *
 * Over-broad on purpose — PowerShell's `-LiteralPath` holds an `r` — because
 * reading one option too many as forceful costs a prompt, not a deletion.
 */
function isForceful(option: string): boolean {
  const lower = option.toLowerCase();

  if (lower.startsWith('--')) {
    return /^--(?:recursive|force|no-preserve-root)(?:=|$)/.test(lower);
  }

  if (lower.startsWith('/')) {
    return lower.split('/').some((flag) => /^[sqf](?::|$)/.test(flag));
  }

  return /[rf]/.test(lower.split(':')[0]!);
}

/**
 * The value a variable stands for, or `undefined` for one this check cannot
 * know. An assigned name is matched exactly: `$OUT` is not `$out` to a POSIX
 * shell, and merging them would read an unset `$OUT` as the harmless value
 * `out` was given.
 */
function variableValue(name: string, context: Context): string | undefined {
  const { homeDir, workingDirectory } = context;
  const drive = /^[a-z]:/i.exec(homeDir)?.[0] ?? '';
  const assigned = context.assigned.get(name);

  if (assigned !== undefined) {
    return assigned;
  }

  switch (name.toLowerCase()) {
    case 'home':
    case 'userprofile':
      return homeDir;
    case 'homepath':
      return homeDir.slice(drive.length);
    case 'homedrive':
    case 'systemdrive':
      return drive;
    case 'systemroot':
    case 'windir':
      return `${drive}/Windows`;
    case 'programfiles':
      return `${drive}/Program Files`;
    case 'programfiles(x86)':
      return `${drive}/Program Files (x86)`;
    case 'programdata':
      return `${drive}/ProgramData`;
    case 'pwd':
    case 'cd':
      return workingDirectory ?? '.';
    default:
      return undefined;
  }
}

/**
 * A PowerShell provider-qualified path as the file-system path it names:
 * `FileSystem::C:\x` and `Microsoft.PowerShell.Core\FileSystem::C:\x` are
 * `C:\x`. The strict reading only (it is a PowerShell spelling); other
 * providers (`Registry::`, `Env:`) are left alone.
 */
function withoutProviderQualifier(word: string): string {
  return word.replace(/^(?:[A-Za-z0-9.]+\\)*FileSystem::/i, '');
}

/**
 * A word as the path it names: `~`, the variables above and those the command
 * line assigned expanded, and any other variable read as EMPTY — the worst
 * case, and the one that turns `rm -rf "$BUILD_DIR"/` into `rm -rf /`.
 *
 * `~name`, another user's home, is read as `~`: a home directory all the same.
 */
function expand(word: string, context: Context): string {
  let expanded = context.strict ? withoutProviderQualifier(word) : word;

  if (expanded === '~+' || /^~\+[/\\]/.test(expanded)) {
    expanded = (context.workingDirectory ?? '.') + expanded.slice(2);
  } else if (/^~-/.test(expanded)) {
    // `~-`, `~-N`: `$OLDPWD` and the dir-stack entries, a directory nobody
    // can see before it runs — read as EMPTY, as an unknown variable is, so
    // the strict reading holds it (`isCatastrophicTarget`).
    expanded = '';
  } else if (expanded.startsWith('~')) {
    const end = expanded.search(/[/\\]/);
    expanded = context.homeDir + (end === -1 ? '' : expanded.slice(end));
  }

  return expanded.replace(
    VARIABLE,
    (_match, braced?: string, env?: string, plain?: string, cmd?: string) =>
      variableValue(braced ?? env ?? plain ?? cmd ?? '', context) ?? '',
  );
}

/** Words that declare the assignments after them: `export OUT=dist`, cmd's `set OUT=dist`. */
const DECLARERS = new Set(['export', 'local', 'declare', 'typeset', 'readonly', 'set']);

/**
 * Remember what a command made only of assignments sets — `OUT=dist`,
 * `export OUT=dist`, cmd's `set OUT=dist`, PowerShell's `$out = "dist"` — so
 * `OUT=dist && rm -rf "$OUT"/*` is read as `rm -rf dist/*` rather than as the
 * `rm -rf /*` an unset `$OUT` would make it.
 *
 * Only a value this check can read is remembered. One built by a command
 * substitution (`OUT=$(…)`, which the splitter has already cut short) stays
 * unknown, and so empty, the worst case. An assignment in front of a command
 * (`OUT=dist make`) lasts only for that command and is not remembered either.
 */
function recordAssignments(words: string[], context: Context): void {
  const remember = (name: string, value: string) => {
    if (!value.includes('$(') && !value.includes('`') && !value.endsWith('$')) {
      context.assigned.set(name, expand(value, context));
    }
  };

  const powershell = /^\$([A-Za-z_][A-Za-z0-9_]*)(?:=(.*))?$/.exec(words[0] ?? '');

  if (powershell) {
    if (powershell[2] !== undefined && words.length === 1) {
      remember(powershell[1]!, powershell[2]);
    } else if (powershell[2] === undefined && words.length === 3 && words[1] === '=') {
      remember(powershell[1]!, words[2]!);
    }

    return;
  }

  const assignments = (DECLARERS.has((words[0] ?? '').toLowerCase()) ? words.slice(1) : words).map((word) =>
    /^([A-Za-z_][A-Za-z0-9_]*)=(.*)$/.exec(word),
  );

  if (assignments.length > 0 && assignments.every((match) => match !== null)) {
    for (const match of assignments) {
      remember(match![1]!, match![2]!);
    }
  }
}

/** A path as its root and its lower-cased segments, with `.` and `..` resolved. */
interface Location {
  /** `c:` for a drive, `//server/share` for a UNC path, "" for `/` (or a Windows path with no drive). */
  root: string;
  segments: string[];
}

function resolveSegments(base: readonly string[], rest: string): string[] {
  const segments = [...base];

  for (const segment of rest.split('/')) {
    if (segment === '' || segment === '.') {
      continue;
    }

    if (segment === '..') {
      segments.pop();
    } else {
      segments.push(segment.toLowerCase());
    }
  }

  // `rm -rf ~/*` empties the home directory, which is as bad as `rm -rf ~`.
  while (segments.length > 0 && PURE_GLOB.test(segments[segments.length - 1]!)) {
    segments.pop();
  }

  return segments;
}

/**
 * A path in the Win32 file or device namespace as the path it names:
 * `\\?\C:\x` and `\\.\C:\x` (and `\??\C:\x`, the NT spelling) are `C:\x`,
 * `\\?\UNC\server\share\x` is `\\server\share\x`. Without this the long-path
 * spelling of the home directory, `\\?\C:\Users\me`, is a share named
 * `?\C:` and no directory anyone protects. Takes and returns forward slashes.
 */
function withoutNamespacePrefix(slashed: string): string {
  const prefix = /^(?:\/\/[?.]\/|\/\?\?\/)/.exec(slashed);

  if (!prefix) {
    return slashed;
  }

  const rest = slashed.slice(prefix[0].length);

  if (/^[a-z]:/i.test(rest)) {
    return rest;
  }

  return /^unc\//i.test(rest) ? `//${rest.slice('unc/'.length)}` : slashed;
}

/** An absolute path as a location, or `undefined` for a relative one. */
function absoluteLocation(target: string): Location | undefined {
  const slashed = withoutNamespacePrefix(target.replace(/\\/g, '/'));
  const drive = /^([a-z]):/i.exec(slashed);

  if (drive) {
    // `C:foo` is relative to that drive's current directory; read as `C:\foo`.
    return { root: `${drive[1]!.toLowerCase()}:`, segments: resolveSegments([], slashed.slice(2)) };
  }

  if (slashed.startsWith('//')) {
    // A loopback administrative share is the local drive: `\\localhost\C$\x`
    // and `\\127.0.0.1\c$\x` (and their `\\?\UNC\…` long form, already
    // unwrapped above) are `C:\x`, however the loopback host is spelled
    // (`isLoopbackHost`). Without this the home directory reached that way is
    // a share no one protects.
    const admin = /^\/\/([^/]+)\/([a-z])\$(?=\/|$)(.*)$/i.exec(slashed);

    if (admin && isLoopbackHost(admin[1]!)) {
      return { root: `${admin[2]!.toLowerCase()}:`, segments: resolveSegments([], admin[3]!) };
    }

    const parts = slashed.slice(2).split('/');

    return {
      root: `//${parts.slice(0, 2).join('/').toLowerCase()}`,
      segments: resolveSegments([], parts.slice(2).join('/')),
    };
  }

  if (slashed.startsWith('/')) {
    return { root: '', segments: resolveSegments([], slashed) };
  }

  return undefined;
}

/**
 * Whether a UNC host names this machine's loopback, in any spelling Windows
 * resolves to it (review of #375 round 3, NEW 3): `localhost`, with or without
 * the trailing dot of a fully qualified name; any IPv4 address in 127.0.0.0/8,
 * in every form `inet_aton` reads (`127.1`, `127.0.0.2`, `2130706433`,
 * `0x7f.1`, `0177.0.0.1`); and the IPv6 loopback, bracketed or not, spelled
 * out, mapped from IPv4, or in the `ipv6-literal.net` form UNC paths use
 * (`0--1.ipv6-literal.net`). Read conservatively: a spelling that only might
 * be the loopback counts.
 */
function isLoopbackHost(written: string): boolean {
  let host = written.toLowerCase().replace(/\.$/, '');

  if (host === 'localhost') {
    return true;
  }

  const literal = /^(.+)\.ipv6-literal\.net$/.exec(host);

  if (literal) {
    // `-` stands for `:`, and `s` starts the zone index.
    host = literal[1]!.replace(/-/g, ':').replace(/s.*$/, '');
  }

  host = host.replace(/^\[(.*)\]$/, '$1').replace(/%.*$/, '');

  return host.includes(':') ? isLoopbackIpv6(host) : isLoopbackIpv4(host);
}

/** An IPv4 address as `inet_aton` reads it (1 to 4 parts, each decimal, octal or hex), in 127.0.0.0/8. */
function isLoopbackIpv4(host: string): boolean {
  const parts = host.split('.');

  if (parts.length > 4) {
    return false;
  }

  const values = parts.map((part) =>
    /^0x[0-9a-f]*$/.test(part)
      ? parseInt(part.slice(2) || '0', 16)
      : /^0[0-7]*$/.test(part)
        ? parseInt(part, 8)
        : /^[1-9][0-9]*$/.test(part)
          ? parseInt(part, 10)
          : NaN,
  );

  if (values.some((value) => !Number.isFinite(value))) {
    return false;
  }

  // Every part but the last is one byte; the last fills the bytes left.
  const last = values[values.length - 1]!;
  const leading = values.slice(0, -1);

  if (leading.some((value) => value > 255) || last >= 2 ** (8 * (5 - values.length))) {
    return false;
  }

  const firstByte = leading.length > 0 ? leading[0]! : Math.floor(last / 2 ** 24);

  return firstByte === 127;
}

/** The IPv6 loopback `::1`, written in full or shortened, or an IPv4-mapped loopback (`::ffff:127.0.0.1`). */
function isLoopbackIpv6(host: string): boolean {
  const mapped = /^(?:0{0,4}:){0,5}:?ffff:(.+)$/.exec(host);

  if (mapped && mapped[1]!.includes('.')) {
    return isLoopbackIpv4(mapped[1]!);
  }

  const halves = host.split('::');

  if (halves.length > 2) {
    return false;
  }

  const groups = (half: string) => (half === '' ? [] : half.split(':'));
  const head = groups(halves[0]!);
  const tail = halves.length === 2 ? groups(halves[1]!) : [];
  const missing = 8 - head.length - tail.length;

  if (
    missing < 0 ||
    (halves.length === 1 && missing !== 0) ||
    ![...head, ...tail].every((g) => /^[0-9a-f]{1,4}$/.test(g))
  ) {
    return false;
  }

  const all = [...head, ...Array<string>(missing).fill('0'), ...tail].map((g) => parseInt(g, 16));

  return all.slice(0, 7).every((g) => g === 0) && all[7] === 1;
}

/** A path as a location, a relative one resolved against `base`; `undefined` for a relative one with no base. */
function locate(target: string, base: Location | undefined): Location | undefined {
  const absolute = absoluteLocation(target);

  if (absolute || !base) {
    return absolute;
  }

  return { root: base.root, segments: resolveSegments(base.segments, target.replace(/\\/g, '/')) };
}

/** A location as a path again, which `absoluteLocation` reads back as the same location. */
function locationPath({ root, segments }: Location): string {
  return `${root}/${segments.join('/')}`;
}

/** A root a Windows shell reads a path under: a drive, or a UNC share. */
function isWindowsPathRoot(root: string): boolean {
  return /^[a-z]:$/.test(root) || root.startsWith('//');
}

/**
 * Whether two lower-cased path segments name the same file on Windows: exactly,
 * after Windows drops a name's trailing dots and spaces (`me.` and `me `are
 * `me`), or as an 8.3 short name of the other (`johnsm~1` is `johnsmith1`).
 * The 8.3 rule mirrors the never-auto writer's `longName`, so the two readers
 * never diverge on a spelling (finding N2). An NTFS stream after a colon is
 * dropped first: `me::$INDEX_ALLOCATION` and `me:$I30:$INDEX_ALLOCATION` name
 * the directory `me` itself (round 3, NEW 3), and a name has no colon of its
 * own on Windows.
 */
function windowsSegmentsEqual(a: string, b: string): boolean {
  if (a === b) {
    return true;
  }

  const name = (segment: string) => segment.replace(/:.*$/, '').replace(/[. ]+$/, '');
  const [x, y] = [name(a), name(b)];

  return x === y || isShortNameOf(x, y) || isShortNameOf(y, x);
}

/** Whether `short` is a Windows 8.3 short name of `full` (`johnsm~1` of `johnsmith1`). */
function isShortNameOf(short: string, full: string): boolean {
  const match = /^(.{1,6})~\d+$/.exec(short);

  if (!match) {
    return false;
  }

  return (
    full
      .replace(/[. ]+$/, '')
      .replace(/[^a-z0-9_$!#%&'()@^`{}-]/gi, '')
      .slice(0, 6) === match[1]
  );
}

/**
 * Whether `ancestor` is `descendant` or a directory above it. Compared without
 * regard to case, since Windows and macOS ignore it by default, and with a
 * missing drive matching any drive. `windows` also matches Windows' trailing
 * dots/spaces and 8.3 short names (`windowsSegmentsEqual`).
 */
function containsOrIs(ancestor: Location, descendant: Location, windows = false): boolean {
  return (
    (ancestor.root === descendant.root || ancestor.root === '' || descendant.root === '') &&
    ancestor.segments.length <= descendant.segments.length &&
    ancestor.segments.every((segment, i) =>
      windows ? windowsSegmentsEqual(segment, descendant.segments[i]!) : segment === descendant.segments[i],
    )
  );
}

interface Context {
  homeDir: string;
  home: Location | undefined;
  workspace: Location | undefined;
  /** Where the command line starts: its working directory, or the workspace. */
  start: Location | undefined;
  /** The same, as a path, for `$PWD` and `~+`. */
  workingDirectory: string | undefined;
  /** Variables the command line itself assigned, by name. */
  assigned: Map<string, string>;
  /** See `CatastrophicCommandOptions.strict`. */
  strict: boolean;
  /** Whether the command line is read as a POSIX shell reads backslashes (`simpleCommands`' `posix`). */
  posix: boolean;
}

function isCatastrophicLocation(target: Location, context: Context): boolean {
  // The strict reading matches a Windows path's trailing-dot/space, stream
  // and 8.3 spellings of the home and workspace names (finding N2) — also
  // for a rooted path with no drive (`\Users\me.`), which Windows reads on
  // the current drive, when the home or workspace it is compared with is on
  // a Windows drive or share (round 3, NEW 3). A drive-less path matches any
  // drive (`containsOrIs`), so whichever drive the command runs on is covered.
  const windows = (protectedLocation: Location) =>
    context.strict &&
    (isWindowsPathRoot(target.root) || (target.root === '' && isWindowsPathRoot(protectedLocation.root)));

  return (
    target.segments.length === 0 ||
    (target.segments.length === 1 && (context.strict || SYSTEM_DIRECTORIES.has(target.segments[0]!))) ||
    (context.home !== undefined && containsOrIs(target, context.home, windows(context.home))) ||
    (context.workspace !== undefined && containsOrIs(target, context.workspace, windows(context.workspace)))
  );
}

/** Whether deleting `word`, from `base`, takes the root, home, a system directory or the workspace with it. */
function isCatastrophicTarget(word: string, base: Location | undefined, context: Context): boolean {
  // The strict reading expands braces first, as the shell does: `{~,/tmp/x}`
  // deletes the home directory. Too many alternatives to read is critical.
  const expansions = context.strict ? braceExpansions(word) : [word];

  if (expansions === undefined) {
    return true;
  }

  // PowerShell takes several paths as `a,b`; for a POSIX name that holds a
  // comma this only adds a check.
  const candidates = expansions.flatMap((expansion) =>
    expansion.includes(',') ? [expansion, ...expansion.split(',')] : [expansion],
  );

  return candidates.some((candidate) => {
    const written = candidate.trim();
    // The strict reading cannot see what a substitution prints, so it reads
    // one as it reads an unknown variable: empty, the worst case.
    const expanded = expand(context.strict ? withoutSubstitutions(written) : written, context);

    if (expanded === '') {
      // `rm -rf "$UNSET"` deletes nothing; `rm -rf "$UNSET"/` is caught as `/`.
      // The strict reading counts a target that is only a variable or a
      // substitution: what it deletes is decided after anyone could look.
      return context.strict && written !== '';
    }

    const target = locate(expanded, base);

    if (!target) {
      // No workspace to resolve against: fail closed on the current
      // directory and anything above it.
      return expanded
        .replace(/\\/g, '/')
        .split('/')
        .filter((segment) => segment !== '' && segment !== '.' && !PURE_GLOB.test(segment))
        .every((segment) => segment === '..');
    }

    // Git Bash and MSYS spell `C:\Users\me` as `/c/Users/me`; WSL mounts it
    // at `/mnt/c/Users/me` and Cygwin at `/cygdrive/c/Users/me`. Each names
    // the same Windows drive, so `wsl rm -rf /mnt/c/Users/me` is the home
    // folder (finding N2).
    const [first, second, ...rest] = target.segments;
    const msysDrive =
      target.root === '' && first !== undefined && /^[a-z]$/.test(first)
        ? { root: `${first}:`, segments: target.segments.slice(1) }
        : undefined;
    const mountDrive =
      target.root === '' && (first === 'mnt' || first === 'cygdrive') && second !== undefined && /^[a-z]$/.test(second)
        ? { root: `${second}:`, segments: rest }
        : undefined;

    return [target, ...(msysDrive ? [msysDrive] : []), ...(mountDrive ? [mountDrive] : [])].some(
      (location) => isCatastrophicLocation(location, context) || (context.strict && globCouldReach(location, context)),
    );
  });
}

/**
 * Whether a pattern could name the home directory, the workspace or a
 * directory above either: `/home/m*`, `/hom?/me`, `/home/me/ap?`, or `**`
 * standing for the directories between `/home` and the workspace's own
 * name. The strict reading only, since nobody can see what a glob matches
 * before the shell expands it. Below a critical path a glob is no more
 * critical than a name (`rm -f *.log`, every `node_modules` under `~` by
 * way of `**`); a run of glob characters alone (`~/*`) already counts as
 * the directory it empties (`resolveSegments`).
 */
function globCouldReach(target: Location, context: Context): boolean {
  if (!target.segments.some((segment) => globSegmentPattern(segment) !== undefined)) {
    return false;
  }

  return [context.home, context.workspace].some(
    (critical) =>
      critical !== undefined &&
      (critical.root === target.root || critical.root === '' || target.root === '') &&
      critical.segments.some((_segment, i) => segmentsMatch(target.segments, critical.segments.slice(0, i + 1))),
  );
}

/** Whether a path's segments match a pattern's, where `**` matches any number of whole segments. */
function segmentsMatch(pattern: readonly string[], segments: readonly string[]): boolean {
  if (pattern.length === 0) {
    return segments.length === 0;
  }

  const [first, ...rest] = pattern;

  if (first === '**') {
    return segments.some((_segment, skip) => segmentsMatch(rest, segments.slice(skip))) || segmentsMatch(rest, []);
  }

  const glob = globSegmentPattern(first!);

  return (
    segments.length > 0 &&
    (glob ? glob.test(segments[0]!) : first === segments[0]) &&
    segmentsMatch(rest, segments.slice(1))
  );
}

/**
 * A path segment with glob characters as a pattern for one name (`*`, `?`,
 * `[a-z]`, `[!x]`), without regard to case; `undefined` for a plain name.
 * A leading dot is matched like any character, which errs towards matching.
 */
export function globSegmentPattern(segment: string): RegExp | undefined {
  let source = '';
  let glob = false;

  for (let i = 0; i < segment.length; i++) {
    const ch = segment[i]!;

    if (ch === '*') {
      source += '.*';
      glob = true;
    } else if (ch === '?') {
      source += '.';
      glob = true;
    } else if (ch === '[' && segment.indexOf(']', i + 2) !== -1) {
      const end = segment.indexOf(']', i + 2);
      const body = segment.slice(i + 1, end);
      const negated = body.startsWith('!') || body.startsWith('^');

      const set = `[${negated ? '^' : ''}${(negated ? body.slice(1) : body).replace(/[\\\]^]/g, '\\$&')}]`;
      // A set JavaScript cannot read (a range out of order, `[tasks-api]`, `[data-task-id]`) stands
      // for any one character, which errs towards matching, instead of throwing out of the check
      source += isValidPattern(set) ? set : '.';
      glob = true;
      i = end;
    } else {
      source += ch.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
    }
  }

  return glob ? new RegExp(`^${source}$`, 'i') : undefined;
}

/** Whether JavaScript reads `source` as a regular expression. */
function isValidPattern(source: string): boolean {
  try {
    new RegExp(source);
    return true;
  } catch {
    return false;
  }
}

/** How many words a brace expansion may make before it is read as too many to check. */
const MAX_BRACE_EXPANSIONS = 64;

/**
 * A word as bash expands its braces: `{a,b}c` as `ac` and `bc`, nested ones
 * too, and a sequence (`{1..9}`, `{a..z}`) as a glob for the names it makes. `${…}` is a variable, not a brace. `undefined` when the word makes
 * more than `MAX_BRACE_EXPANSIONS`, which a caller reads as the worst case.
 */
export function braceExpansions(word: string): string[] | undefined {
  const done: string[] = [];
  const pending = [word];

  while (pending.length > 0) {
    const current = pending.pop()!;
    const brace = firstBrace(current);

    if (!brace) {
      done.push(current);
    } else {
      const before = current.slice(0, brace.start);
      const after = current.slice(brace.end + 1);

      for (const alternative of brace.alternatives) {
        pending.push(before + alternative + after);
      }
    }

    if (done.length + pending.length > MAX_BRACE_EXPANSIONS) {
      return undefined;
    }
  }

  return done.reverse();
}

/** The first brace expression in `word` that expands, with its alternatives. */
function firstBrace(word: string): { start: number; end: number; alternatives: string[] } | undefined {
  for (let start = word.indexOf('{'); start !== -1; start = word.indexOf('{', start + 1)) {
    if (word[start - 1] === '$') {
      continue;
    }

    let depth = 0;
    const commas: number[] = [];

    for (let i = start; i < word.length; i++) {
      const ch = word[i];

      if (ch === '{') {
        depth++;
      } else if (ch === '}' && --depth === 0) {
        const body = word.slice(start + 1, i);

        if (commas.length > 0) {
          const alternatives: string[] = [];
          let from = start + 1;

          for (const comma of [...commas, i]) {
            alternatives.push(word.slice(from, comma));
            from = comma + 1;
          }

          return { start, end: i, alternatives };
        }

        // A sequence stands for the names it makes, as a glob: `{1..10}`
        // numbers, `{a..f}` one letter each.
        if (/^-?\d+\.\.-?\d+(?:\.\.-?\d+)?$/.test(body)) {
          return { start, end: i, alternatives: ['[-0-9]*'] };
        }

        const letters = /^([a-zA-Z])\.\.([a-zA-Z])(?:\.\.-?\d+)?$/.exec(body);

        if (letters) {
          const [low, high] = [letters[1]!, letters[2]!].sort();
          const oneCase = /[a-z]/.test(low!) === /[a-z]/.test(high!);

          return { start, end: i, alternatives: [oneCase ? `[${low}-${high}]` : '?'] };
        }

        break;
      } else if (ch === ',' && depth === 1) {
        commas.push(i);
      }
    }
  }

  return undefined;
}

/**
 * A word with every command substitution taken out: `$(…)` and `` `…` `` as
 * written inside quotes, and the lone `$` the splitter leaves where it cut an
 * unquoted `$(` short. A script's arguments (`$1`, `$@`, `$*`) go too: on a
 * command line they are as unknown as any unset variable.
 */
function withoutSubstitutions(word: string): string {
  return word
    .replace(/\$\((?:[^()]|\([^()]*\))*\)?/g, '')
    .replace(/`[^`]*`?/g, '')
    .replace(/\$(?:\d+|[@*])/g, '')
    .replace(/\$$/, '');
}

/**
 * PowerShell's path parameters, by every prefix PowerShell accepts:
 * `-Path`, `-LiteralPath` and `-PSPath`, and the `-LP` alias.
 */
const POWERSHELL_PATH_PARAMETER =
  /^(?:p(?:a(?:th?)?)?|l(?:i(?:t(?:e(?:r(?:a(?:l(?:p(?:a(?:th?)?)?)?)?)?)?)?)?)?|lp|ps(?:p(?:a(?:th?)?)?)?)$/i;

/** A remover's operands, and whether any of its options makes it recursive or forced. */
function removerArgs(program: string, args: string[], strict = false): { forceful: boolean; operands: string[] } {
  let forceful = ALWAYS_RECURSIVE.has(program) || STRICT_REMOVERS.has(program);
  const operands: string[] = [];
  let endOfOptions = false;

  for (const arg of args) {
    // PowerShell's `-Path:$HOME` names its target in the option itself.
    const attached = strict ? /^-([a-z]+):(.+)$/i.exec(arg) : null;

    if (!endOfOptions && arg === '--') {
      endOfOptions = true;
    } else if (!endOfOptions && attached && POWERSHELL_PATH_PARAMETER.test(attached[1]!)) {
      operands.push(attached[2]!);
    } else if (!endOfOptions && isOption(arg, program)) {
      forceful = forceful || isForceful(arg);
    } else if (arg !== '-' && arg !== '{' && arg !== '}') {
      // `-` is stdin, and a lone brace opens or closes a PowerShell script block.
      operands.push(arg);
    }
  }

  return { forceful, operands };
}

/**
 * The directories a `find` deletes everything under, or `undefined` when it
 * deletes nothing or only what a test selects. Simple on purpose:
 * `find ~ -delete`, `find . -mindepth 1 -delete`, `find / -exec rm -rf {} +`
 * and one that only spares a name (`! -name .git`) are caught, while
 * `find . -name '*.pyc' -delete` — any test that selects — is left alone.
 */
function findDeletesEverythingIn(args: string[]): string[] | undefined {
  let i = 0;

  // Options before the starting points: -H, -L, -P, -O3, -D debugopts.
  while (i < args.length && /^-(?:H|L|P|O\d*|D)$/.test(args[i]!)) {
    i += args[i] === '-D' ? 2 : 1;
  }

  const starts: string[] = [];

  while (i < args.length && !/^[-(!]/.test(args[i]!)) {
    starts.push(args[i]!);
    i++;
  }

  let deletes = false;

  for (; i < args.length; i++) {
    const arg = args[i]!;

    if (FIND_EXECUTORS.has(arg)) {
      if (!REMOVERS.has(programName(args[i + 1] ?? ''))) {
        return undefined;
      }

      deletes = true;

      while (i < args.length && args[i] !== ';' && args[i] !== '+') {
        i++;
      }
    } else if (arg === '-delete') {
      deletes = true;
    } else if (arg === '!' || arg === '\\!' || arg === '-not') {
      // A negated test spares what it names and deletes everything else:
      // `find . -mindepth 1 ! -name .git -delete` empties the workspace.
      i += FIND_TESTS_WITHOUT_VALUE.has(args[i + 1] ?? '') ? 1 : 2;
    } else if (FIND_NON_FILTERS_WITH_VALUE.has(arg)) {
      i++;
    } else if (!FIND_NON_FILTERS.has(arg)) {
      return undefined;
    }
  }

  // GNU find with no starting point starts at `.`.
  return deletes ? (starts.length > 0 ? starts : ['.']) : undefined;
}

/** The paths a pipeline's previous command hands on, for `… | xargs rm -rf` and `… | Remove-Item -Recurse`. */
function pipedPaths(producer: string[] | undefined): string[] {
  if (!producer || producer.length === 0) {
    return [];
  }

  const program = programName(producer[0]!);
  const args = producer.slice(1);

  if (program === 'find') {
    // A `find` with no test lists everything under its starting points.
    return findDeletesEverythingIn([...args, '-delete']) ?? [];
  }

  const operands = args.filter((arg) => !isOption(arg, program));

  if (LISTERS.has(program)) {
    // A bare `ls` lists the current directory.
    return operands.length > 0 ? operands : ['.'];
  }

  return PRINTERS.has(program) ? operands : [];
}

/**
 * Where `cd`, `pushd` or `Set-Location` leaves the rest of the command line.
 * A destination this check cannot know (`cd -`, a bare `pushd`) is read as the
 * workspace, where `rm -rf *` still counts.
 */
function changeDirectory(
  program: string,
  destination: string | undefined,
  base: Location | undefined,
  context: Context,
): Location | undefined {
  const unknown = context.workspace ?? context.start;

  if (destination === undefined) {
    // A bare `cd` goes home; a bare `pushd` swaps with a directory not known here.
    return program === 'pushd' ? unknown : context.home;
  }

  if (destination === '-') {
    return unknown;
  }

  const expanded = expand(destination, context);

  // `cd ""` stays where it is.
  return expanded === '' ? base : (locate(expanded, base) ?? base);
}

/**
 * cmd's own deleters. Spelled with cmd switches (`rd /s /q bin`) they only run
 * under cmd, so they are judged from the directories cmd's reading of the
 * line leaves it in — never from Git Bash's, under which `rd` does not exist.
 */
const CMD_REMOVERS = new Set(['rd', 'rmdir', 'del', 'erase']);

/**
 * PowerShell's own deleters. As the first word of a command (`Remove-Item`,
 * `ri`, or a cmd name spelled with PowerShell's dash options, `rd -r -fo`)
 * they run only under PowerShell, so they are judged from the directories
 * PowerShell's reading leaves it in — never from the one cmd's `cd D:\x`
 * stays in, since PowerShell's `cd` does change drive.
 */
const POWERSHELL_REMOVERS = new Set(['remove-item', 'ri']);

/**
 * Where a `cd`, `chdir`, `pushd` or `Set-Location` leaves the line, under the
 * two shells that could be running it, which the command line does not say.
 *
 * cmd reads the `/d` of `cd /d D:\work` as a switch. Git Bash reads `/d` as
 * drive D:, but only when it is the one operand: `cd /c` goes to drive C:,
 * while `cd /d D:\work` has two operands, fails, and stays where it was. Read
 * only as a switch, `cd /c && rm -rf Users` deleted `~/Users` rather than
 * `C:\Users`, and was approved; read as a drive whatever the operand count,
 * `cd /d C:\src\app && rd /s /q bin` was flagged as deleting `D:\bin`.
 *
 * cmd also takes `cd..` and `cd\windows` glued together (`glued`), which to
 * Git Bash is no command at all, and its bare `cd` prints the directory
 * rather than going home.
 *
 * And cmd's `cd` without `/d` does not change drive: `cd D:\tmp\a` from
 * `C:\work\app` sets D:'s own directory and leaves the line in `C:\work\app`,
 * so a following `rd /s /q ..` deletes `C:\work`, workspace and all. Whether
 * D: is another drive is up to the directory it runs from, so `cmdKeepsDrive`
 * says only that it does not switch, and `cmdDirectories` makes the call.
 *
 * A destination is `undefined` for a bare `cd`; `cmdStays` and `posixStays`
 * say that shell's `cd` leaves the directory as it was.
 */
function changeDirectoryReadings(
  program: string,
  args: string[],
  glued: boolean,
): {
  cmd: string | undefined;
  cmdStays: boolean;
  cmdKeepsDrive: boolean;
  posix: string | undefined;
  posixStays: boolean;
} {
  const cmd = args.find((word) => !isOption(word, program));
  // To Git Bash only a `-x` option is never an operand.
  const posixOperands = args.filter((word) => !isOption(word, ''));

  return {
    cmd,
    cmdStays: CMD_BUILTINS.has(program) && cmd === undefined,
    // `pushd` changes drive; `cd` and `chdir` only with `/d` (`//d` from Git Bash).
    cmdKeepsDrive: (program === 'cd' || program === 'chdir') && !args.some((word) => /^\/\/?d$/i.test(word)),
    posix: posixOperands[0],
    posixStays: glued || (CMD_BUILTINS.has(program) && posixOperands.length > 1),
  };
}

/**
 * Where cmd's reading of a `cd` leaves the line, from `base`: the destination,
 * or for a `cd` onto another drive without `/d` (`cmdKeepsDrive`), BOTH the
 * directory it stays in and the destination. Both, not just the first: which
 * drive `base` is on is not always known (a POSIX-spelled or MSYS directory,
 * no workspace at all). PowerShell's reading, whose `cd` does switch drive,
 * passes `keepsDrive: false`.
 */
function cmdDirectories(
  program: string,
  destination: string | undefined,
  keepsDrive: boolean,
  base: Location | undefined,
  context: Context,
): Array<Location | undefined> {
  const next = changeDirectory(program, destination, base, context);

  return keepsDrive && next !== undefined && /^[a-z]:$/.test(next.root) && next.root !== base?.root
    ? [base, next]
    : [next];
}

/** cmd's `cd..`, `cd.` and `cd\windows`: the command and its destination with no space between. */
const GLUED_CHANGE_DIRECTORY = /^(cd|chdir)((?:\.{1,2}|[\\/]).*)$/i;

/** A directory's path, computed once per location: a deep one is long, and keyed again at every step. */
const baseKeys = new WeakMap<Location, string>();

function baseKey(base: Location | undefined): string {
  if (!base) {
    return '';
  }

  let key = baseKeys.get(base);

  if (key === undefined) {
    key = locationPath(base);
    baseKeys.set(base, key);
  }

  return key;
}

/** The distinct directories in `bases`, so a line with many `cd`s does not multiply them. */
function distinctBases(bases: Array<Location | undefined>): Array<Location | undefined> {
  const seen = new Map<string, Location | undefined>();

  for (const base of bases) {
    seen.set(baseKey(base), base);
  }

  return [...seen.values()];
}

/**
 * `startBases` are the directories the line may start in: the working
 * directory for a whole command line, and for a quoted string read again as a
 * command (`cmd /c "rd /s /q Users"`, `bash -c "…"`) every directory the line
 * around it passed through, since the string may run in any of them.
 */
function detect(
  command: string,
  context: Context,
  depth: number,
  startBases: Array<Location | undefined> = [context.start],
): CatastrophicCommand | undefined {
  const quoted: string[] = [];
  const commands = simpleCommands(
    command.replace(CURRENT_DIRECTORY_SUBSTITUTION, () => '$PWD'),
    quoted,
    { strict: context.strict, posix: context.posix },
  );
  // Every directory the line may be in at this point, as cmd would run it and
  // as Git Bash would. They differ only after a `cd` the two read differently
  // (`changeDirectoryReadings`); a target counts when it is catastrophic from
  // any directory of a reading that could run the command deleting it.
  let cmdBases: Array<Location | undefined> = [...startBases];
  let posixBases: Array<Location | undefined> = [...startBases];
  // PowerShell's, taken as cmd's but with a `cd` onto another drive going
  // there, as `Set-Location` does. With Git Bash's (where a failed
  // `cd /d X` leaves it) it covers every way PowerShell reads a `cd`; it is
  // always a subset of cmd's.
  let powershellBases: Array<Location | undefined> = [...startBases];
  // Every directory the line has been in, for the quoted strings in it. Kept
  // by path and added to, never rebuilt: rebuilt at every step, it made a
  // long line of `cd`s quadratic in its length, and each key as long again.
  // Every reading's directories are in it, so its size bounds theirs.
  const visited = new Map<string, Location | undefined>();
  const visit = (bases: Array<Location | undefined>) => {
    for (const base of bases) {
      visited.set(baseKey(base), base);
    }
  };
  visit(startBases);
  let previous: string[] | undefined;

  const isCatastrophicFrom = (bases: Array<Location | undefined>) => (candidate: string) =>
    bases.some((base) => isCatastrophicTarget(candidate, base, context));
  const isCatastrophicFromHere = (candidate: string) =>
    isCatastrophicFrom(distinctBases([...cmdBases, ...posixBases]))(candidate);

  for (const { words: allWords, piped, afterSubshell, cutBySubstitution } of commands) {
    const words = withoutRedirects(allWords);

    if (afterSubshell) {
      // A `cd` inside `( … )` ends with it in a POSIX shell, which runs the
      // parentheses in a subshell. cmd and PowerShell only group: there
      // `(cd /d D:\ ) & rd /s /q Users` deletes D:\Users.
      posixBases = [...startBases];
    }

    // Any word may be the program — `sudo`, `xargs`, `timeout 60`, `npx` and
    // every other wrapper put it further along — so every word is tried.
    for (let i = 0; i < words.length; i++) {
      const program = programName(words[i]!);
      const args = words.slice(i + 1);

      // `git -c alias.x='!rm -rf ~' x` and `git -c core.pager='…' log`: a
      // command git's own configuration runs, read as a command from every
      // directory the line has been in, as a quoted string is.
      if (context.strict && program === 'git' && depth < MAX_NESTING) {
        const innerStart = [...visited.values()];

        for (const inner of gitConfiguredCommands(args)) {
          const found = detect(inner, context, depth + 1, innerStart);

          if (found) {
            return found;
          }
        }
      }

      if (program === 'find') {
        const start = findDeletesEverythingIn(args)?.find(isCatastrophicFromHere);

        if (start !== undefined) {
          return { program, target: start };
        }

        continue;
      }

      if (!REMOVERS.has(program) && !(context.strict && STRICT_REMOVERS.has(program))) {
        continue;
      }

      // `git rm --cached` takes files out of the index and leaves them on disk.
      if (program === 'rm' && args.includes('--cached') && words.slice(0, i).some((w) => programName(w) === 'git')) {
        continue;
      }

      const { forceful, operands } = removerArgs(program, args, context.strict);

      if (!forceful) {
        continue;
      }

      // `rm -rf `…`` and `Remove-Item -Recurse (Get-ChildItem …)`: the splitter
      // stopped at the substitution, so the only target is one nobody can see.
      if (context.strict && cutBySubstitution && operands.length === 0) {
        return { program, target: '$(…)' };
      }

      if (args.some((arg) => arg.toLowerCase() === '--no-preserve-root')) {
        return { program, target: operands[0] ?? '--no-preserve-root' };
      }

      // `xargs rm -rf`, `xargs -I{} rm -rf {}` and `| Remove-Item -Recurse`
      // delete what the previous command hands them.
      const fromPipe = piped && operands.every((operand) => PIPED_PLACEHOLDER.test(operand));
      const targets = fromPipe ? [...operands, ...pipedPaths(previous)] : operands;
      // `rd /s /q bin` runs only under cmd, as the first word of its own
      // command. Launched from another shell — `cmd /c rd`, `cmd //c rd`,
      // `start rd`, `MSYS_NO_PATHCONV=1 cmd /c rd` — cmd starts in whatever
      // directory THAT shell is in, so every reading counts. Likewise
      // `Remove-Item` and dash options (`rd -r -fo`, PowerShell's alias)
      // run only under PowerShell, which keeps the directory a failed
      // `cd /d X` left it in but not the one cmd's `cd D:\x` stays in.
      // Anything else (`rm -rf`, `rimraf`) may run under any of the three.
      const slashSwitch = args.some((arg) => isOption(arg, program) && arg.startsWith('/'));
      const dashOption = args.some((arg) => /^-./.test(arg));
      const onlyUnderCmd = i === 0 && CMD_REMOVERS.has(program) && slashSwitch && !dashOption;
      const onlyUnderPowerShell =
        i === 0 && (POWERSHELL_REMOVERS.has(program) || (CMD_REMOVERS.has(program) && dashOption && !slashSwitch));
      const target = targets.find(
        onlyUnderCmd
          ? isCatastrophicFrom(cmdBases)
          : onlyUnderPowerShell
            ? isCatastrophicFrom(distinctBases([...powershellBases, ...posixBases]))
            : isCatastrophicFromHere,
      );

      if (target !== undefined) {
        return { program, target };
      }
    }

    // After cmd's `@` echo-off prefix, which `@cd..` carries as well as `@rd`.
    const glued = GLUED_CHANGE_DIRECTORY.exec((words[0] ?? '').replace(/^@/, ''));
    const leading = glued ? glued[1]!.toLowerCase() : words.length > 0 ? programName(words[0]!) : '';

    recordAssignments(words, context);

    if (CHANGE_DIRECTORY.has(leading)) {
      const args = glued ? [glued[2]!, ...words.slice(1)] : words.slice(1);
      const { cmd, cmdStays, cmdKeepsDrive, posix, posixStays } = changeDirectoryReadings(
        leading,
        args,
        glued !== null,
      );
      const cmdReading = (keepsDrive: boolean) => (base: Location | undefined) =>
        cmdStays ? [base] : cmdDirectories(leading, cmd, keepsDrive, base, context);
      cmdBases = distinctBases(cmdBases.flatMap(cmdReading(cmdKeepsDrive)));
      powershellBases = distinctBases(powershellBases.flatMap(cmdReading(false)));
      posixBases = distinctBases(
        posixBases.map((base) => (posixStays ? base : changeDirectory(leading, posix, base, context))),
      );
      // PowerShell's directories are among cmd's.
      visit(cmdBases);
      visit(posixBases);

      if (visited.size > MAX_DIRECTORIES) {
        return { program: leading, target: args.join(' '), tooManyDirectories: true };
      }
    } else if (leading === 'popd') {
      cmdBases = [...startBases];
      posixBases = [...startBases];
      powershellBases = [...startBases];
    }

    previous = words;
  }

  if (depth < MAX_NESTING) {
    const innerStart = [...visited.values()];

    for (const inner of quoted) {
      // A git alias's `!` makes the rest a shell command.
      const found =
        detect(inner, context, depth + 1, innerStart) ??
        (context.strict && inner.startsWith('!') ? detect(inner.slice(1), context, depth + 1, innerStart) : undefined);

      if (found) {
        return found;
      }
    }
  }

  return undefined;
}

/**
 * git configuration whose value is a command git runs: an alias that starts
 * with `!`, a pager, an editor, an SSH command, a credential helper, a filter
 * or diff driver.
 */
const GIT_COMMAND_CONFIGURATION =
  /^(?:core\.(?:pager|sshcommand|fsmonitor|editor|askpass)|sequence\.editor|diff\.external|pager\..+|gpg\.(?:.+\.)?program|credential\.(?:.+\.)?helper|filter\..+\.(?:clean|smudge|process)|diff\..+\.(?:textconv|command)|merge\..+\.driver|uploadpack\.packobjectshook)$/;

/**
 * The commands `git -c name=value …` makes git run: each `!`-alias's command,
 * and each value of `GIT_COMMAND_CONFIGURATION`, before the subcommand.
 * Exported for the never-auto list, which reads them the same way.
 */
export function gitConfiguredCommands(args: string[]): string[] {
  const commands: string[] = [];

  for (let i = 0; i < args.length && args[i]!.startsWith('-'); i++) {
    const arg = args[i]!;
    const setting = arg === '-c' ? args[++i] : arg.startsWith('-c') ? arg.slice(2) : undefined;

    if (setting === undefined) {
      // The options that take a value as the next word.
      if (/^(?:-C|--git-dir|--work-tree|--namespace|--exec-path|--config-env|--super-prefix)$/.test(arg)) {
        i++;
      }

      continue;
    }

    const equals = setting.indexOf('=');
    const name = setting.slice(0, Math.max(equals, 0)).toLowerCase();
    const value = setting.slice(equals + 1);

    if (equals > 0 && name.startsWith('alias.') && value.startsWith('!')) {
      commands.push(value.slice(1));
    } else if (equals > 0 && GIT_COMMAND_CONFIGURATION.test(name)) {
      commands.push(value.replace(/^!/, ''));
    }
  }

  return commands;
}

/** The first catastrophic deletion in `command`, or `undefined`. */
export function detectCatastrophicCommand(
  command: string,
  options: CatastrophicCommandOptions = {},
): CatastrophicCommand | undefined {
  if (!command?.trim()) {
    return undefined;
  }

  // An unknown home is read as the root, so `rm -rf ~` still counts.
  const homeDir = options.homeDir || os.homedir() || '/';
  const workspace = options.cwd ? absoluteLocation(options.cwd) : undefined;
  // A relative working directory is relative to the workspace, as the tool
  // resolves it; with no workspace either, there is nowhere to start from.
  const start = options.workingDirectory ? locate(options.workingDirectory, workspace) : workspace;
  const strict = options.strict === true;
  // A fresh one for each reading: `detect` records the line's assignments in it.
  const context = (posix: boolean): Context => ({
    homeDir,
    home: absoluteLocation(homeDir),
    workspace,
    start,
    workingDirectory: start ? locationPath(start) : undefined,
    assigned: new Map(),
    strict,
    posix,
  });

  // To a POSIX shell a backslash escapes the separator after it: `\;` ends a
  // `find -exec`, `\)` is a literal parenthesis. To cmd and PowerShell it is
  // only a path separator, so `Remove-Item -Recurse -Force C:\; Write-Host
  // done` and `rd /s /q C:\& echo done` delete C:\, `(rd /s /q C:\)` closes
  // its group, and `(cd /d D:\) & rd /s /q Users` leaves the line in D:\.
  // Where a backslash ends a path in front of a separator, the line is read
  // both ways. Not for a lone `\` (`find … -exec rm -rf {} \;`), and not for
  // `\)` with no group for it to close: `rm -rf *\)` deletes names ending
  // in `)`, not `*`.
  const separator = command.includes('(') ? /(?<=\S)\\(?=[;&|)])/g : /(?<=\S)\\(?=[;&|])/g;
  const unescaped = command.replace(separator, '\\ ');

  // The strict reading reads the line once more, as a POSIX shell reads its
  // backslashes (`r\m -rf ~`): a command line does not say which shell runs
  // it. That reading needs no second spelling, since it already keeps a
  // Windows path's backslash in front of a separator (`C:\;`) as cmd does.
  return (
    detect(command, context(false), 0) ??
    (unescaped !== command ? detect(unescaped, context(false), 0) : undefined) ??
    (strict ? detect(command, context(true), 0) : undefined)
  );
}
