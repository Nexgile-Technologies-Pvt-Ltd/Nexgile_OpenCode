import { describe, expect, it } from 'bun:test';
import { IgnoreMatcher, matchIgnoreRules, normalizeRelativePath, parseIgnoreFile, parseIgnoreLine } from '../matcher.ts';

const m = (content: string, options: { nocase?: boolean } = {}) => IgnoreMatcher.fromContent(content, options);

describe('parseIgnoreFile', () => {
  it('skips blank lines and comments, keeps line numbers and source', () => {
    const rules = parseIgnoreFile('# comment\n\n*.log\n   \n  # not a comment? (leading spaces are part of the pattern)\n', { source: '.nexgileignore' });
    expect(rules.map((r) => r.pattern)).toEqual(['*.log', '  # not a comment? (leading spaces are part of the pattern)']);
    expect(rules[0]!.line).toBe(3);
    expect(rules[0]!.source).toBe('.nexgileignore');
  });

  it('handles CRLF line endings and a UTF-8 BOM', () => {
    const rules = parseIgnoreFile('﻿secret.txt\r\n*.key\r\n');
    expect(rules.map((r) => r.pattern)).toEqual(['secret.txt', '*.key']);
    expect(m('﻿secret.txt\r\n').ignores('secret.txt')).toBe(true);
  });

  it('removes trailing spaces unless escaped', () => {
    expect(parseIgnoreLine('foo.txt   ')!.pattern).toBe('foo.txt');
    expect(m('foo.txt   ').ignores('foo.txt')).toBe(true);
    expect(m('foo\\ ').ignores('foo ')).toBe(true);
    expect(m('foo\\ ').ignores('foo')).toBe(false);
  });

  it('treats \\# and \\! as literal first characters', () => {
    expect(m('\\#notes').ignores('#notes')).toBe(true);
    expect(m('\\!important').ignores('!important')).toBe(true);
    expect(m('\\!important').ignores('important')).toBe(false);
  });

  it('flags negation, directory-only and anchoring', () => {
    const neg = parseIgnoreLine('!keep.log')!;
    expect(neg.negate).toBe(true);
    const dir = parseIgnoreLine('build/')!;
    expect(dir.dirOnly).toBe(true);
    expect(dir.anchored).toBe(false);
    expect(parseIgnoreLine('/root.txt')!.anchored).toBe(true);
    expect(parseIgnoreLine('doc/frotz')!.anchored).toBe(true);
    expect(parseIgnoreLine('frotz')!.anchored).toBe(false);
  });

  it('drops patterns that cannot match', () => {
    expect(parseIgnoreLine('/')).toBeNull();
    expect(parseIgnoreLine('!')).toBeNull();
    expect(parseIgnoreLine('#x')).toBeNull();
    expect(parseIgnoreLine('')).toBeNull();
  });
});

describe('gitignore matching', () => {
  it('matches a name without a slash at any depth', () => {
    const matcher = m('*.log\nsecret.txt');
    expect(matcher.ignores('a.log')).toBe(true);
    expect(matcher.ignores('logs/deep/b.log')).toBe(true);
    expect(matcher.ignores('secret.txt')).toBe(true);
    expect(matcher.ignores('src/secret.txt')).toBe(true);
    expect(matcher.ignores('a.log.txt')).toBe(false);
    expect(matcher.ignores('secret.txt.bak')).toBe(false);
  });

  it('anchors patterns with a leading or middle slash', () => {
    const matcher = m('/TODO\ndoc/frotz');
    expect(matcher.ignores('TODO')).toBe(true);
    expect(matcher.ignores('sub/TODO')).toBe(false);
    expect(matcher.ignores('doc/frotz')).toBe(true);
    expect(matcher.ignores('a/doc/frotz')).toBe(false);
  });

  it('matches directories only for a trailing slash, and everything inside them', () => {
    const matcher = m('secrets/');
    expect(matcher.ignores('secrets', true)).toBe(true);
    expect(matcher.ignores('secrets', false)).toBe(false); // a FILE named secrets
    expect(matcher.ignores('secrets/token.txt')).toBe(true);
    expect(matcher.ignores('app/secrets/token.txt')).toBe(true);
    expect(matcher.ignores('secrets-not/token.txt')).toBe(false);
  });

  it('`frotz/` matches frotz and a/frotz as directories (gitignore example)', () => {
    const matcher = m('frotz/');
    expect(matcher.ignores('frotz', true)).toBe(true);
    expect(matcher.ignores('a/frotz', true)).toBe(true);
    expect(matcher.ignores('a/frotz/b.c')).toBe(true);
  });

  it('`doc/frotz/` matches doc/frotz but not a/doc/frotz (gitignore example)', () => {
    const matcher = m('doc/frotz/');
    expect(matcher.ignores('doc/frotz', true)).toBe(true);
    expect(matcher.ignores('doc/frotz/x.md')).toBe(true);
    expect(matcher.ignores('a/doc/frotz', true)).toBe(false);
  });

  it('`foo/*` matches foo/test.json and foo/bar but not foo/bar/hello.c by itself', () => {
    const rules = parseIgnoreFile('foo/*');
    // Without the parent-folder rule, foo/bar/hello.c is not matched by `foo/*` directly...
    expect(rules[0]!.regex.test('foo/bar/hello.c')).toBe(false);
    expect(rules[0]!.regex.test('foo/test.json')).toBe(true);
    // ...but it is ignored because its parent foo/bar is.
    expect(matchIgnoreRules(rules, 'foo/bar/hello.c')).toMatchObject({ ignored: true });
  });

  it('supports ** forms', () => {
    const leading = m('**/foo');
    expect(leading.ignores('foo')).toBe(true);
    expect(leading.ignores('a/b/foo')).toBe(true);

    const leadingPath = m('**/foo/bar');
    expect(leadingPath.ignores('foo/bar')).toBe(true);
    expect(leadingPath.ignores('x/foo/bar')).toBe(true);
    expect(leadingPath.ignores('x/foo/baz')).toBe(false);

    const trailing = m('abc/**');
    expect(trailing.ignores('abc/x')).toBe(true);
    expect(trailing.ignores('abc/x/y/z')).toBe(true);
    expect(trailing.ignores('abc', true)).toBe(false);

    const middle = m('a/**/b');
    expect(middle.ignores('a/b')).toBe(true);
    expect(middle.ignores('a/x/b')).toBe(true);
    expect(middle.ignores('a/x/y/b')).toBe(true);
    expect(middle.ignores('a/xb')).toBe(false);

    // Other consecutive asterisks are plain `*` (do not cross `/`)
    const plain = m('a**b');
    expect(plain.ignores('axxb')).toBe(true);
    expect(plain.ignores('ax/xb')).toBe(false);
  });

  it('supports ?, character classes, ranges and negated classes', () => {
    expect(m('file?.txt').ignores('file1.txt')).toBe(true);
    expect(m('file?.txt').ignores('file10.txt')).toBe(false);
    expect(m('*.[oa]').ignores('x.o')).toBe(true);
    expect(m('*.[oa]').ignores('x.c')).toBe(false);
    expect(m('log[0-9].txt').ignores('log7.txt')).toBe(true);
    expect(m('log[!0-9].txt').ignores('logx.txt')).toBe(true);
    expect(m('log[!0-9].txt').ignores('log7.txt')).toBe(false);
    expect(m('log[^0-9].txt').ignores('log7.txt')).toBe(false);
    expect(m('a[!b]c').ignores('a/c')).toBe(false); // classes never match `/`
    expect(m('x[[:digit:]]').ignores('x5')).toBe(true);
    expect(m('[]]x').ignores(']x')).toBe(true);
    expect(m('a[').ignores('a[')).toBe(true); // unterminated class is literal
  });

  it('escapes regex metacharacters', () => {
    expect(m('a+b(c).txt').ignores('a+b(c).txt')).toBe(true);
    expect(m('a.txt').ignores('abtxt')).toBe(false);
    expect(m('\\*literal').ignores('*literal')).toBe(true);
    expect(m('\\*literal').ignores('xliteral')).toBe(false);
  });

  it('applies "last match wins" with negation', () => {
    const matcher = m('*.log\n!important.log');
    expect(matcher.ignores('debug.log')).toBe(true);
    expect(matcher.ignores('important.log')).toBe(false);
    const reverse = m('!important.log\n*.log');
    expect(reverse.ignores('important.log')).toBe(true);
  });

  it('cannot re-include a file whose parent folder is excluded (gitignore rule)', () => {
    const matcher = m('build/\n!build/keep.txt');
    expect(matcher.ignores('build/keep.txt')).toBe(true);
    // Re-including the folder content needs the folder itself not to be excluded
    const ok = m('build/*\n!build/keep.txt');
    expect(ok.ignores('build/keep.txt')).toBe(false);
    expect(ok.ignores('build/other.txt')).toBe(true);
  });

  it('`/*` + `!/foo` + `/foo/*` + `!/foo/bar` (gitignore example) keeps only foo/bar', () => {
    const matcher = m('/*\n!/foo\n/foo/*\n!/foo/bar');
    expect(matcher.ignores('foo/bar', true)).toBe(false);
    expect(matcher.ignores('foo/bar/x.txt')).toBe(false);
    expect(matcher.ignores('foo/baz')).toBe(true);
    expect(matcher.ignores('other')).toBe(true);
  });

  it('ignores the parent rule for negated parents', () => {
    const matcher = m('logs/\n!logs/');
    expect(matcher.ignores('logs/a.txt')).toBe(false);
  });

  it('matches case-insensitively only when asked', () => {
    expect(m('Secrets/').ignores('secrets/a.txt')).toBe(false);
    expect(m('Secrets/', { nocase: true }).ignores('secrets/a.txt')).toBe(true);
  });

  it('reports the deciding rule', () => {
    const matcher = IgnoreMatcher.fromContent('*.key\nsecrets/', { source: '.nexgileignore' });
    const decision = matcher.test('secrets/a.txt');
    expect(decision.ignored).toBe(true);
    expect(decision.rule?.pattern).toBe('secrets/');
    expect(decision.rule?.source).toBe('.nexgileignore');
    expect(matcher.test('readme.md')).toEqual({ ignored: false });
  });

  it('add() appends rules with higher precedence', () => {
    const base = m('*.log');
    expect(base.add('!a.log').ignores('a.log')).toBe(false);
    expect(base.ignores('a.log')).toBe(true);
  });
});

describe('normalizeRelativePath', () => {
  it('normalizes separators and leading/trailing slashes', () => {
    expect(normalizeRelativePath('./a\\b/')).toBe('a/b');
    expect(normalizeRelativePath('/a//b')).toBe('a/b');
  });
});
