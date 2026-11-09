import { describe, expect, it } from 'bun:test';
import { globToRegExp, matchesAnyGlob, matchesGlob, normalizeGlobPath } from '../glob-match.ts';

describe('matchesGlob', () => {
  it('matches basename patterns at any depth', () => {
    expect(matchesGlob('a.ts', '*.ts')).toBe(true);
    expect(matchesGlob('src/deep/a.ts', '*.ts')).toBe(true);
    expect(matchesGlob('src/a.tsx', '*.ts')).toBe(false);
  });

  it('anchors patterns that contain a slash', () => {
    expect(matchesGlob('src/a.ts', 'src/*.ts')).toBe(true);
    expect(matchesGlob('lib/src/a.ts', 'src/*.ts')).toBe(false);
    expect(matchesGlob('src/x/a.ts', 'src/*.ts')).toBe(false);
  });

  it('supports ** across directories', () => {
    expect(matchesGlob('src/a.ts', 'src/**/*.ts')).toBe(true);
    expect(matchesGlob('src/x/y/a.ts', 'src/**/*.ts')).toBe(true);
    expect(matchesGlob('src/x/y/a.ts', '**/*.ts')).toBe(true);
    expect(matchesGlob('a.ts', '**/*.ts')).toBe(true);
    expect(matchesGlob('docs/x/y', 'docs/**')).toBe(true);
  });

  it('supports ?, classes and braces', () => {
    expect(matchesGlob('a1.md', 'a?.md')).toBe(true);
    expect(matchesGlob('ab.md', 'a[0-9].md')).toBe(false);
    expect(matchesGlob('ab.md', 'a[!0-9].md')).toBe(true);
    expect(matchesGlob('x/c.tsx', '*.{ts,tsx}')).toBe(true);
    expect(matchesGlob('x/c.js', '*.{ts,tsx}')).toBe(false);
    expect(matchesGlob('src/a/b.test.ts', 'src/**/*.{test,spec}.{ts,tsx}')).toBe(true);
  });

  it('normalizes Windows separators and leading ./', () => {
    expect(normalizeGlobPath('.\\src\\a.ts')).toBe('src/a.ts');
    expect(matchesGlob('src\\a.ts', 'src/*.ts')).toBe(true);
  });

  it('anchors a leading slash at the root and ignores a trailing slash', () => {
    expect(matchesGlob('build', '/build')).toBe(true);
    expect(matchesGlob('x/build', '/build')).toBe(false);
    expect(matchesGlob('x/build', 'build/')).toBe(true);
  });

  it('escapes regex metacharacters and supports nocase', () => {
    expect(matchesGlob('a+b.md', 'a+b.md')).toBe(true);
    expect(matchesGlob('README.MD', '*.md', { nocase: true })).toBe(true);
    expect(matchesGlob('README.MD', '*.md')).toBe(false);
  });

  it('matchesAnyGlob and empty patterns', () => {
    expect(matchesAnyGlob('a.py', ['*.ts', '*.py'])).toBe(true);
    expect(matchesGlob('a.py', '')).toBe(false);
    expect(globToRegExp('*.ts')).toBe(globToRegExp('*.ts'));
  });
});
