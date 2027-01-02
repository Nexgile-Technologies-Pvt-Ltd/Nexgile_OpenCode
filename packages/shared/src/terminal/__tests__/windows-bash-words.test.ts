/**
 * Git Bash reads the words that it is started with in a way of its own. What a hook, a check or a setup command says must arrive there letter for letter: on Windows
 * the real bash is asked, everywhere else the words are read here as its runtime reads them (seen with Git for Windows 2.56).
 */
import { describe, expect, it } from 'bun:test';
import { spawnSync } from 'node:child_process';
import { existsSync } from 'node:fs';
import { wordsForWindowsBash } from '../windows-bash.ts';

const BASH = 'C:\\Program Files\\Git\\bin\\bash.exe';

/** Bash finds nothing of this name. */
const NO_PROGRAM = String.raw`printf\ %s\\`;
const LINES = [
  String.raw`printf %s 'a\\.b'`, String.raw`printf %s 'a\.b'`, String.raw`printf %s 'a\b\\\c\\\\'`, String.raw`printf %s "x \\\$(echo RUN)"`, String.raw`printf %s 'q"\\"z\"' "end\\"`, String.raw`printf %s 'tail\\'`,
  NO_PROGRAM, "printf '%s' 'a\nb\\\\'", String.raw`printf %s 'C:\new\"x' "say \"hi\""`, `printf %s ''`, 'true', String.raw`printf %s \\\\server\\share`, `printf %s 'ü 日本 🚀 \\\\'`,
  // Longer than it takes in one word, with what a cut could break at its edge
  `printf %s '${'x\\\\"y '.repeat(2_500)}'`, `printf %s '${'日'.repeat(9_000)}'`,
];

/** How Node writes one word into a command line (the rules of the C runtime). */
function written(word: string): string {
  if (word === '') return '""';
  if (!/[ \t"]/.test(word)) return word;
  return `"${word.replace(/(\\*)"/g, '$1$1\\"').replace(/(\\+)$/, '$1$1')}"`;
}

/** And how the runtime of Git Bash reads it back: of `\\` and `\"` the second sign, and nothing behind 8,000 bytes. */
function read(line: string): string {
  const inner = /^"([^]*)"$/.exec(line)?.[1];
  return inner === undefined ? line : Buffer.from(inner.replace(/\\([\\"])/g, '$1')).subarray(0, 8_000).toString();
}

/** What bash then runs: the line, or its parts put together. */
function lineOf([, script = '', , ...parts]: string[]): string {
  return parts.length === 0 ? script.slice(1) : parts.map(part => part.slice(1)).join('');
}

describe('what Git Bash is started with', () => {
  it.each(LINES)('arrives as it is: %s', line => {
    const words = wordsForWindowsBash(BASH, ['-c', line], 'win32');
    expect(lineOf(words.map(word => read(written(word))))).toBe(line);
  });

  it('comes with its options, and a word beside a line is written in the same way', () => {
    expect(wordsForWindowsBash(BASH, ['-eo', 'pipefail', '-c', String.raw`grep 'a\\.b' x`], 'win32')).toEqual(['-eo', 'pipefail', '-c', String.raw` grep 'a\\\\.b' x`]);
    expect(wordsForWindowsBash(BASH, ['-c', 'exec "$@"', 'bash', 'grep', String.raw`a \\.b`, String.raw`C:\x`], 'win32')).toEqual(['-c', 'exec "$@"', 'bash', 'grep', String.raw`a \\\\.b`, String.raw`C:\\x`.replace('\\\\', '\\')]);
    expect(wordsForWindowsBash(BASH, [], 'win32')).toEqual([]);
  });

  it('is left alone for every other program and system', () => {
    const words = ['-c', String.raw`grep 'a\\.b' x`];
    for (const file of ['C:\\Windows\\System32\\bash.exe', 'C:\\Users\\ada\\AppData\\Local\\Microsoft\\WindowsApps\\bash.exe', 'C:\\Program Files\\nodejs\\node.exe', 'powershell.exe', 'C:\\tools\\mybash.exe']) expect(wordsForWindowsBash(file, words, 'win32')).toEqual(words);
    for (const platform of ['linux', 'darwin'] as const) expect(wordsForWindowsBash('/bin/bash', words, platform)).toEqual(words);
    for (const file of ['bash.exe', 'bash', 'C:/Program Files/Git/bin/bash.exe', 'C:\\Program Files\\Git\\usr\\bin\\sh.exe']) expect(wordsForWindowsBash(file, words, 'win32')).not.toEqual(words);
  });

  it.skipIf(process.platform !== 'win32' || !existsSync(BASH))('is what the real one runs', () => {
    for (const line of LINES.filter(one => one !== NO_PROGRAM)) {
      const run = spawnSync(BASH, wordsForWindowsBash(BASH, ['-c', `${line}; printf '|%s' "$#" "\${p-none}"`]), { encoding: 'utf8', input: '', timeout: 20_000 });
      const expected = line.length > 2_000 ? line.slice("printf %s '".length, -1) : undefined;
      expect([line.slice(0, 60), run.stdout.endsWith('|0|none')]).toEqual([line.slice(0, 60), true]);
      if (expected) expect(run.stdout.slice(0, -'|0|none'.length) === expected).toBe(true);
      if (line.includes('RUN')) expect(run.stdout).toBe(String.raw`x \$(echo RUN)|0|none`);
      if (line.includes(String.raw`a\\.b`)) expect(run.stdout).toBe(String.raw`a\\.b|0|none`);
    }
  });
});
