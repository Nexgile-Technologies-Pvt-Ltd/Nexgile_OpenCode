/**
 * The paths a shell line names, each with the folder it is relative to, for the agent ignore files (ignore-guard.ts).
 *
 * The folder matters as much as the path: a hosted workspace works in the folder above its repositories, so nearly
 * every command there is `cd <repository> && cat <file>` (#1341). The line is read in order, `cd` and `pushd` move the
 * commands after them, and a subshell, a part of a pipeline or a `$(…)` moves nobody else. Where the folder is not
 * certain (`cd` into one that is not there yet, `cd -`, `popd`), each folder it may be counts.
 *
 * Best effort: what a command builds while it runs (`cat "$FILE"`, `cat *`, `find -exec`) names no path.
 */

import { existsSync } from 'node:fs';
import { homedir } from 'node:os';
import { resolve } from 'node:path';
import { findGitRepositoryRoot } from '../../prompts/developer-context.ts';
import { isDirectory } from '../../utils/paths.ts';
import { parseBash } from '../bash-parse.ts';
import { changedDirectory } from './folder-scope.ts';
import { collectShellCommands, commandBaseName, nestedScript, normalizeAmpersandRedirects, separateHeredocs, shellPathFrom, shellPathToNative, unquote, unwrapCommand } from './shell-commands.ts';

export interface ShellPathArgument {
  path: string;
  /** The folder a relative `path` starts at. */
  cwd: string;
  /** The program that is given it (`cat`), without its folder; none for the target of a redirect or a loop's list. */
  program?: string;
}

interface ShellAstNode {
  type?: string;
  text?: unknown;
  [key: string]: unknown;
}

/** Commands whose word arguments are text, not paths. */
const TEXT_ONLY_COMMANDS = new Set(['echo', 'printf']);
/** How deep scripts in scripts (`bash -c "bash -c …"`) are read. */
const MAX_DEPTH = 4;
/** How many folders a line may be in at once, so that a long script of `cd`s into new folders stays quick. */
const MAX_FOLDERS = 8;

class ShellLine {
  private readonly found = new Map<string, ShellPathArgument>();
  /** Where the line may be now; the last one is the most likely. */
  private folders: string[];
  /** Every folder it was in, for `cd -` and `popd`. */
  private readonly visited: Set<string>;
  private program: string | undefined;

  constructor(cwd: string, private readonly platform: NodeJS.Platform) {
    this.folders = [cwd];
    this.visited = new Set(this.folders);
  }

  get paths(): ShellPathArgument[] {
    return [...this.found.values()];
  }

  read(command: string, depth = 0): void {
    const { script, scripts } = separateHeredocs(command);
    let ast: unknown;
    try {
      ast = parseBash(normalizeAmpersandRedirects(script));
    } catch {
      // Valid bash that the parser does not know: the commands as a plain tokenizer finds them
      for (const { argv, redirects } of collectShellCommands(script)) this.command(argv, redirects.map((redirect) => redirect.target));
    }
    if (ast) this.walk(ast, depth);
    if (depth < MAX_DEPTH) for (const body of scripts) this.apart(() => this.read(body, depth + 1));
  }

  /** What runs in a shell of its own: a `cd` there moves nobody else. */
  private apart(run: () => void): void {
    const before = this.folders;
    run();
    this.folders = before;
  }

  private walk(node: unknown, depth: number): void {
    if (!node || typeof node !== 'object') return;
    if (Array.isArray(node)) {
      for (const child of node) this.walk(child, depth);
      return;
    }
    const n = node as ShellAstNode;
    if (n.type === 'Command') return this.commandNode(n, depth);
    if (n.type === 'Subshell') {
      this.apart(() => this.walk(n.list, depth));
      return this.walk(n.redirections, depth);
    }
    if (n.type === 'Pipeline') return (n.commands as unknown[]).forEach((part) => this.apart(() => this.walk(part, depth)));
    if (n.type === 'Word') return this.word(n, depth);
    for (const [key, value] of Object.entries(n)) if (key !== 'loc' && key !== 'type') this.walk(value, depth);
  }

  /** A word outside a command (a `for`'s list, the target of a redirect) and the commands in it. */
  private word(n: ShellAstNode, depth: number): void {
    if (typeof n.text === 'string') this.name(n.text);
    this.apart(() => this.walk(n.expansion, depth));
  }

  private commandNode(n: ShellAstNode, depth: number): void {
    const parts = [n.prefix, n.suffix].flatMap((list) => (Array.isArray(list) ? (list as ShellAstNode[]) : []));
    const textOf = (type: string) => parts.flatMap((part) => (part.type === type && typeof part.text === 'string' ? [part.text] : []));
    const program = n.name as ShellAstNode | undefined;
    for (const part of [...parts, ...(program ? [program] : [])]) {
      if (part.type === 'Redirect') this.walk(part.file, depth);
      else this.apart(() => this.walk(part.expansion, depth));
    }
    const argv = [typeof program?.text === 'string' ? program.text : '', ...textOf('Word')];
    const script = depth < MAX_DEPTH ? nestedScript(argv) : null;
    if (script !== null) this.apart(() => this.read(script, depth + 1));
    this.command(argv, textOf('AssignmentWord'));
  }

  /** One command: its arguments, and `others` (redirect targets, assignments), then where it leaves the line. */
  private command(argv: string[], others: string[]): void {
    const program = commandBaseName(argv[0] ?? '');
    let words = [...others, ...(argv[0]?.includes('=') ? [argv[0]] : [])];
    const folders = this.folders;
    this.program = commandBaseName(unwrapCommand(argv).argv[0] ?? '') || undefined;
    if (program === 'git') {
      let rest = argv.slice(1);
      for (; rest[0] === '-C' && rest[1]; rest = rest.slice(2)) {
        this.name(rest[1]);
        this.folders = this.folders.map((folder) => shellPathFrom(folder, rest[1]!, this.platform));
      }
      words = [...words, ...rest];
      for (const word of rest) this.revision(word);
    } else if (!TEXT_ONLY_COMMANDS.has(program)) {
      words = [...words, ...argv.slice(1)];
    }
    for (const word of words) this.name(word);
    this.program = undefined;
    this.folders = folders;
    this.move(program, argv);
  }

  /** Git's `<revision>:<path>` (`git show HEAD:src/a.ts`): the path starts at the repository, one with `./` at the folder. */
  private revision(word: string): void {
    const path = word.includes('://') ? undefined : /^(?::[0-3]:|[^:]*:)([^:]+)$/.exec(word)?.[1];
    if (!path) return;
    for (const folder of this.folders) this.keep(path, /^\.{1,2}\//.test(path) ? folder : findGitRepositoryRoot(folder) ?? folder);
  }

  private move(program: string, argv: string[]): void {
    const to = changedDirectory(argv, this.folders.at(-1)!, this.platform);
    if (to) this.folders = isDirectory(to) ? [to] : [...this.folders.slice(1 - MAX_FOLDERS), to];
    else if (program === 'popd' || (program === 'cd' && argv.includes('-'))) this.folders = [...this.visited].slice(-MAX_FOLDERS);
    for (const folder of this.folders) this.visited.add(folder);
  }

  /** Keeps a word that is a path, or that names something that is there. */
  private name(raw: string): void {
    const value = /^[\w.-]+=(.+)$/s.exec(raw)?.[1];
    // `--file=b.txt`, `KEY=secrets/a`, `if=a.img`; any other option names nothing
    if (!value && raw.startsWith('-')) return;
    let word = unquote(value ?? raw).replace(/^(?:\$HOME|\$\{HOME\})(?=\/|$)/, homedir());
    // Git Bash on Windows: `/c/x` is C:\x
    word = shellPathToNative(word, this.platform);
    if (!word || word.includes('$') || word.includes('`') || word.includes('://')) return;
    const looksLikePath = !/\s/.test(word) && (/[/.*?[]/.test(word) || word.startsWith('~'));
    for (const cwd of this.folders) {
      if (looksLikePath || existsSync(resolve(cwd, word))) this.keep(word, cwd);
      // Through a link and up again, a program opens another file than the word says
      if (word.includes('..')) {
        const opened = shellPathFrom(cwd, word.replace(/^~(?=\/|$)/, homedir()), this.platform);
        if (opened !== resolve(cwd, word)) this.keep(opened, cwd);
      }
    }
  }

  private keep(path: string, cwd: string): void {
    this.found.set(`${this.program ?? ''}\0${cwd}\0${path}`, { path, cwd, ...(this.program ? { program: this.program } : {}) });
  }
}

/** The paths `command` names as arguments, redirect targets or values, when it starts in `cwd`. `platform` is for tests. */
export function shellPathArguments(command: string, cwd: string, platform: NodeJS.Platform = process.platform): ShellPathArgument[] {
  const line = new ShellLine(cwd, platform);
  line.read(command);
  return line.paths;
}
