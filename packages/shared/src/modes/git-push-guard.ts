/**
 * The Shipper's push rule (MSH-02): it never pushes to a protected branch. The
 * Coding Agent's Shipper prompt says so ("NEVER commit directly to main / master /
 * develop", push the feature branch); here the mode check also refuses such a push,
 * so a model that ignores the prompt cannot ship to main.
 *
 * A `git push` is refused when it forces (`-f`, `--force`, `--force-with-lease`,
 * `--force-if-includes`, a `+` refspec), pushes every branch or mirrors (`--all`,
 * `--branches`, `--mirror`), deletes (`--delete`, `-d`, a `:branch` refspec), or names
 * a protected branch as its destination. With no refspec (or `HEAD`), the destination
 * is the branch checked out in the working directory.
 *
 * Like the Coding Agent's git guards it reads the command line to stop mistakes, not
 * as a sandbox: a script or an alias that pushes is not seen.
 */

import { existsSync, readFileSync, statSync } from '../utils/guarded-fs.ts';
import { dirname, join, resolve } from 'node:path';

/** Branches the Shipper never pushes to. */
export const PROTECTED_BRANCHES: readonly string[] = ['main', 'master', 'develop'];

/** Options of `git push` that take a value as the next word. */
const VALUE_OPTIONS = new Set(['--repo', '--receive-pack', '--exec', '-o', '--push-option', '--signed']);

/** Split a command line into words, keeping quoted text together (no expansion). */
function splitWords(command: string): string[] {
  const words: string[] = [];
  let current = '';
  let quote: '"' | "'" | null = null;
  let has = false;
  for (const ch of command) {
    if (quote) {
      if (ch === quote) quote = null;
      else current += ch;
      continue;
    }
    if (ch === '"' || ch === "'") {
      quote = ch;
      has = true;
      continue;
    }
    if (/\s/.test(ch)) {
      if (has || current) words.push(current);
      current = '';
      has = false;
      continue;
    }
    current += ch;
    has = true;
  }
  if (has || current) words.push(current);
  return words;
}

/** The simple commands of a command line (split at `&&`, `||`, `;`, `|` and newlines). */
function simpleCommands(command: string): string[] {
  return command.split(/&&|\|\||[;|\n]/).map(part => part.trim()).filter(Boolean);
}

/** The words after `git … push` (git's own options skipped), or null when it is not a push. */
function gitPushArgs(words: string[]): string[] | null {
  let i = 0;
  // Leading variable assignments (`GIT_SSH=… git push`)
  while (i < words.length && /^[A-Za-z_][A-Za-z0-9_]*=/.test(words[i]!)) i++;
  const program = words[i]?.split(/[\\/]/).pop()?.replace(/\.exe$/i, '');
  if (program !== 'git') return null;
  i++;
  while (i < words.length && words[i]!.startsWith('-')) {
    // `-C <dir>`, `-c <name=value>`, `--git-dir <dir>` take a value
    if (['-C', '-c', '--git-dir', '--work-tree', '--namespace'].includes(words[i]!)) i++;
    i++;
  }
  if (words[i] !== 'push') return null;
  return words.slice(i + 1);
}

/** The branch a refspec pushes to (`src:dst` → dst, `src` → src), without `refs/heads/`. */
function refspecDestination(refspec: string): string {
  const spec = refspec.replace(/^\+/, '');
  const dst = spec.includes(':') ? spec.slice(spec.indexOf(':') + 1) : spec;
  return dst.replace(/^refs\/heads\//, '');
}

/** The branch checked out in `dir` (read from `.git/HEAD`), or undefined. */
export function currentGitBranch(dir: string | undefined): string | undefined {
  if (!dir) return undefined;
  let current = resolve(dir);
  for (;;) {
    const gitPath = join(current, '.git');
    if (existsSync(gitPath)) {
      try {
        let gitDir = gitPath;
        if (statSync(gitPath).isFile()) {
          // A worktree or submodule: `.git` is a file naming the git dir
          const match = /^gitdir:\s*(.+)$/m.exec(readFileSync(gitPath, 'utf-8'));
          if (!match) return undefined;
          gitDir = resolve(current, match[1]!.trim());
        }
        const head = readFileSync(join(gitDir, 'HEAD'), 'utf-8').trim();
        const ref = /^ref:\s*refs\/heads\/(.+)$/.exec(head);
        return ref ? ref[1] : undefined;
      } catch {
        return undefined;
      }
    }
    const parent = dirname(current);
    if (parent === current) return undefined;
    current = parent;
  }
}

/**
 * Why a command's `git push` is refused, or null when it pushes nothing protected.
 * `currentBranch` is the branch a push without a destination goes to.
 */
export function protectedPushReason(command: string, currentBranch?: string): string | null {
  for (const part of simpleCommands(command)) {
    const args = gitPushArgs(splitWords(part));
    if (!args) continue;
    const positional: string[] = [];
    for (let i = 0; i < args.length; i++) {
      const arg = args[i]!;
      if (arg === '--') {
        positional.push(...args.slice(i + 1));
        break;
      }
      if (arg.startsWith('-')) {
        const name = arg.split('=')[0]!;
        if (name.startsWith('--force') || (!arg.startsWith('--') && /^-[a-zA-Z]*f/.test(arg))) {
          return 'it force-pushes';
        }
        if (name === '--all' || name === '--branches' || name === '--mirror') return `it pushes every branch (${name})`;
        if (name === '--delete' || name === '-d') return 'it deletes a remote branch';
        if (VALUE_OPTIONS.has(name) && !arg.includes('=')) i++;
        continue;
      }
      positional.push(arg);
    }
    // positional[0] is the remote; the rest are refspecs
    const refspecs = positional.slice(1);
    if (refspecs.length === 0 || refspecs.every(spec => spec === 'HEAD')) {
      if (currentBranch && PROTECTED_BRANCHES.includes(currentBranch)) {
        return `it pushes the checked-out branch, ${currentBranch}`;
      }
      continue;
    }
    for (const spec of refspecs) {
      if (spec.startsWith('+')) return 'it force-pushes';
      if (spec.startsWith(':')) return 'it deletes a remote branch';
      const destination = refspecDestination(spec);
      const target = destination === 'HEAD' ? currentBranch : destination;
      if (target && PROTECTED_BRANCHES.includes(target)) return `it pushes to ${target}`;
    }
  }
  return null;
}
