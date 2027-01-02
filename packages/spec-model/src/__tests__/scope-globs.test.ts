/** The files of a task (`_Files: src/**_`): the same answer as the expression that read them before, without its slow cases (#2551). */
import { describe, expect, it } from 'bun:test';
import { globMatches, scopeMatches } from '../grammar/batch.ts';

/** The reader before #2551. */
function expressionOf(glob: string): RegExp {
  let out = ''
  for (let i = 0; i < glob.length; i++) {
    const char = glob[i]!
    if (char === '*') {
      if (glob[i + 1] === '*') {
        // `**/` matches zero or more directories; a trailing `**` matches anything.
        if (glob[i + 2] === '/') {
          out += '(?:.*/)?'
          i += 2
        } else {
          out += '.*'
          i += 1
        }
      } else out += '[^/]*'
    } else if (char === '?') out += '[^/]'
    else out += char.replace(/[.+^${}()|[\]\\]/g, '\\$&')
  }
  return new RegExp(`^${out}$`)
}

describe('the files of a task', () => {
  it('a star stays in one folder, two stars go through all, and everything else stands for itself', () => {
    const fits = (glob: string, ...paths: string[]) => paths.map((path) => scopeMatches(glob, path));
    expect(fits('src/*.ts', 'src/a.ts', 'src/a/b.ts', 'src/.ts', 'src/a.tsx')).toEqual([true, false, true, false]);
    expect(fits('src/**/*.ts', 'src/a.ts', 'src/a/b/c.ts', 'srcx/a.ts')).toEqual([true, true, false]);
    expect(fits('src/**', 'src/a', 'src/a/b/c.ts', 'src')).toEqual([true, true, false]);
    expect(fits('**/a?.ts', 'ab.ts', 'x/y/ab.ts', 'x/a.ts', 'x/a/.ts')).toEqual([true, true, false, false]);
    expect(fits('a+b (1).*', 'a+b (1).md', 'aab (1).md')).toEqual([true, false]);
  });

  it('gives the same as the expression, on 40,000 made-up pairs', () => {
    let state = 7;
    const next = (n: number) => (state = (state * 1103515245 + 12345) % 2147483648) % n;
    const word = (signs: readonly string[], length: number) => Array.from({ length: next(length) }, () => signs[next(signs.length)]!).join('');
    let fitting = 0;
    for (let i = 0; i < 40_000; i++) {
      const glob = word(['a', 'b', '/', '*', '**', '**/', '?', '.'], 7);
      const path = word(['a', 'b', '/', '.'], 8);
      const fits = globMatches(glob, path);
      if (fits !== expressionOf(glob).test(path)) expect({ glob, path, fits }).toEqual({ glob, path, fits: !fits });
      if (fits) fitting++;
    }
    expect(fitting).toBeGreaterThan(2_000);
  });

  it('many stars beside a long name take no time', () => {
    const started = performance.now();
    expect(globMatches(`${'**a'.repeat(40)}b`, 'a'.repeat(4_000))).toBe(false);
    expect(globMatches(`${'*a'.repeat(40)}b`, 'a'.repeat(4_000))).toBe(false);
    expect(performance.now() - started).toBeLessThan(1_000);
  });
});
