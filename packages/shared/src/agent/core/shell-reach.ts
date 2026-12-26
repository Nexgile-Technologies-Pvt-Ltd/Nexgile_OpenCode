/**
 * How far a shell command reaches from the paths it names, for folder confinement (folder-scope.ts): whether it reads
 * the folders below them (`grep -r`, `find`) or stops there (`cat`, `ls`), which of its words is what it searches for,
 * and what the variables stand for that the line itself sets.
 */

const GREP_COMMANDS = new Set(['grep', 'egrep', 'fgrep', 'zgrep', 'ggrep']);
/** Search programs that go down into folders by themselves. */
const SEARCH_COMMANDS = new Set(['rg', 'ag', 'ack', 'ugrep', 'ug']);
const FD_COMMANDS = new Set(['fd', 'fdfind']);

/** The number an option gives, as `-maxdepth 2`, `-L2`, `--max-depth=2`; Infinity when the option is not there. */
function limitOf(args: readonly string[], options: readonly string[]): number {
  for (const [i, arg] of args.entries()) {
    for (const option of options) {
      const value = arg === option ? args[i + 1] : arg.startsWith(`${option}=`) ? arg.slice(option.length + 1)
        : /^-[A-Za-z]$/.test(option) && arg.startsWith(option) ? arg.slice(2) : undefined;
      if (value !== undefined && /^\d+$/.test(value)) return Number(value);
    }
  }
  return Infinity;
}

/** Whether one of the letters stands in a group of short options (`-rn`), or one of the long options is there. */
function hasOption(args: readonly string[], letters: RegExp, ...long: string[]): boolean {
  return args.some(arg => (/^-[A-Za-z]+$/.test(arg) && letters.test(arg)) || long.includes(arg));
}

/** How many folders below the paths it names a command reads: all of them for `grep -r`, 2 for `find -maxdepth 2`, none for `cat`. */
export function foldersReadBelow(name: string, args: readonly string[]): number {
  if (GREP_COMMANDS.has(name)) {
    return hasOption(args, /[rR]/, '--recursive', '--dereference-recursive', '--directories=recurse') ? Infinity : 0;
  }
  if (SEARCH_COMMANDS.has(name)) return limitOf(args, name === 'ag' ? ['--depth'] : ['--max-depth', '-d']);
  if (FD_COMMANDS.has(name)) return limitOf(args, ['--max-depth', '--exact-depth', '-d']);
  if (name === 'find' || name === 'gfind') return limitOf(args, ['-maxdepth']);
  if (name === 'tree') return limitOf(args, ['-L']);
  // `du -sh /` says one size and names no file
  if (name === 'du') return hasOption(args, /s/, '--summarize') ? 0 : limitOf(args, ['--max-depth', '-d']);
  if (name === 'ls' || name === 'gls') return hasOption(args, /R/, '--recursive') ? Infinity : 0;
  if (name === 'cp') return hasOption(args, /[rRa]/, '--recursive', '--archive') ? Infinity : 0;
  return 0;
}

/** Which argument is what a search looks for, not where: `/` in `grep -r / src`. Undefined when an option gives it. */
export function searchPatternIndex(name: string, args: readonly string[]): number | undefined {
  const searches = GREP_COMMANDS.has(name) || SEARCH_COMMANDS.has(name);
  if (!searches && !FD_COMMANDS.has(name)) return undefined;
  if (searches && args.some(arg => /^-[A-Za-z]*[ef]/.test(arg) || /^--(?:regexp|file|files)(?:=|$)/.test(arg))) return undefined;
  const at = args.findIndex(arg => !arg.startsWith('-'));
  return at < 0 ? undefined : at;
}

const ASSIGNMENT = /(?:^|[;&|(\n]|\b(?:export|local|readonly|then|do|else))\s*([A-Za-z_]\w*)=("[^"`]*"|'[^']*'|[^\s;&|()`"']+)/g;

/** The variables a line sets to words it holds itself: `D=~/Downloads; ls "$D"`. What a command prints is not known. */
export function literalVariables(command: string): Map<string, string> {
  const variables = new Map<string, string>();
  for (const [, name, value] of command.matchAll(ASSIGNMENT)) {
    if (value!.includes('$(')) continue;
    variables.set(name!, withVariables(value!.replace(/^(["'])(.*)\1$/s, '$2'), variables));
  }
  return variables;
}

/** The word with the line's own variables put in; others, such as `$HOME`, stay as they are. */
export function withVariables(word: string, variables: ReadonlyMap<string, string>): string {
  if (variables.size === 0 || !word.includes('$')) return word;
  return word.replace(/\$(?:\{(\w+)\}|(\w+))/g, (whole, braced: string | undefined, bare: string | undefined) => variables.get(braced ?? bare ?? '') ?? whole);
}
