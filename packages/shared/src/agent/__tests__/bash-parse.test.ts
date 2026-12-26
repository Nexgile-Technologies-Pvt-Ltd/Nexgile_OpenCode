/** `parseBash`, the one reading of a shell line for the safety checks. */
import { describe, expect, it } from 'bun:test';
import { parseBash } from '../bash-parse.ts';
import { shellDeletionTargets } from '../core/always-ask.ts';
import { shellPaths } from '../core/folder-scope.ts';

/** The words of every simple command that the line runs, in order. */
function commands(node: unknown, found: string[][] = []): string[][] {
  if (Array.isArray(node)) for (const child of node) commands(child, found);
  else if (node && typeof node === 'object') {
    const n = node as { type?: string; name?: { text: string }; suffix?: { text?: string }[] };
    if (n.type === 'Command' && n.name) found.push([n.name.text, ...(n.suffix ?? []).map(word => word.text ?? '')]);
    for (const child of Object.values(node)) commands(child, found);
  }
  return found;
}

describe('parseBash: a case on the line of the word before it (#1111)', () => {
  it('reads a case right after do, then, else and {', () => {
    for (const line of [
      'for f in a b; do case $f in a) cat one;; *) cat two;; esac; done',
      'while read -r f; do case "$f" in a) cat one;; *) cat two;; esac; done',
      'if true; then case $x in a) cat one;; *) cat two;; esac; fi',
      'if [ -f a ]; then :; else case $x in a) cat one;; *) cat two;; esac; fi',
      '{ case $x in a) cat one;; *) cat two;; esac; }',
    ]) {
      const words = commands(parseBash(line)).filter(command => command[0] === 'cat');
      expect([line, words]).toEqual([line, [['cat', 'one'], ['cat', 'two']]]);
    }
  });

  it('leaves the same words alone where they are a text', () => {
    expect(commands(parseBash("grep 'if so; then case x in' notes.txt"))).toEqual([['grep', 'if so; then case x in', 'notes.txt']]);
    // A word with a variable keeps its quotes
    expect(commands(parseBash('grep "a; do case $x in" notes.txt'))).toEqual([['grep', '"a; do case $x in"', 'notes.txt']]);
    expect(commands(parseBash('echo do case two'))).toEqual([['echo', 'do', 'case', 'two']]);
  });

  it('still cannot read what is no shell line', () => {
    for (const line of ['for f in a; do case $f in a) echo', 'case x in', 'for f in a; do case $f; done']) expect(() => parseBash(line)).toThrow();
  });

  it('so what such a line deletes and writes is seen, as anywhere else', () => {
    expect(shellDeletionTargets('for f in a; do case $f in a) rm -rf build;; esac; done')).toMatchObject({ words: ['build'], opaque: false });
    expect(shellPaths('for f in a; do case $f in a) echo x > /etc/motd;; esac; done', '/work', 'linux')).toContainEqual({ path: '/etc/motd', access: 'write' });
  });
});
