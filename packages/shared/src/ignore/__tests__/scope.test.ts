/** RPO-7.2: the places one session is kept to, as the ignore checker enforces them. */
import { afterAll, beforeAll, describe, expect, it } from 'bun:test';
import { mkdirSync, mkdtempSync, realpathSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, win32 } from 'node:path';
import { AgentIgnoreChecker, filterIgnoredOutput, formatIgnoreBlockReason } from '../checker.ts';
import { getAgentIgnoreChecker } from '../loader.ts';
import { describeReadScope, scopedPlace, type AgentReadScope } from '../scope.ts';

let top: string;
let repo: string;
let own: string;

const FILES = ['README.md', 'src/main.ts', 'src/util.ts', 'src/orders/a.ts', 'src/orders/deep/b.ts', 'src/orders-old/c.ts', 'src/billing/pay.ts', 'lib/x.ts', 'lib/y.ts', 'Ünïcode/ñ.ts'];

beforeAll(() => {
  top = realpathSync(mkdtempSync(join(tmpdir(), 'nexgile-scope-')));
  repo = join(top, 'checkouts', 'acme', 'shop');
  own = join(top, 'sessions', 's1');
  for (const f of FILES) {
    mkdirSync(join(repo, f, '..'), { recursive: true });
    writeFileSync(join(repo, f), f);
  }
  mkdirSync(own, { recursive: true });
  mkdirSync(join(top, 'sessions', 's2'), { recursive: true });
  writeFileSync(join(own, 'long.txt'), 'x');
  symlinkSync(join(repo, 'src/billing/pay.ts'), join(repo, 'src/orders/pay-link.ts'));
  symlinkSync(join(repo, 'src/billing'), join(repo, 'src/orders/billing-link'));
  symlinkSync(join(repo, 'src/orders/a.ts'), join(repo, 'src/orders/same-area.ts'));
  symlinkSync(join(top, 'sessions', 's2'), join(own, 'out'));
});
afterAll(() => rmSync(top, { recursive: true, force: true }));

const scope = (places: string[], folder: string | null = repo): AgentReadScope => ({ folder, places, own: [own] });
const isDir = (rel: string) => () => /(^|\/)(src|orders|deep|billing|lib|billing-link)$/.test(rel);
const at = (s: AgentReadScope, rel: string) => scopedPlace(s, rel ? join(repo, rel) : repo, { isDir: isDir(rel) });
const inside = (s: AgentReadScope) => FILES.filter((f) => at(s, f) === 'inside');

describe('scopedPlace', () => {
  it('reads each form of a place', () => {
    expect(inside(scope(['/']))).toEqual(FILES);
    expect(inside(scope(['src/orders/']))).toEqual(['src/orders/a.ts', 'src/orders/deep/b.ts']);
    expect(inside(scope(['src/*']))).toEqual(['src/main.ts', 'src/util.ts']);
    expect(inside(scope(['*']))).toEqual(['README.md']);
    expect(inside(scope(['lib/x.ts', 'src/billing/']))).toEqual(['src/billing/pay.ts', 'lib/x.ts']);
    expect(inside(scope(['Ünïcode/']))).toEqual(['Ünïcode/ñ.ts']);
    expect(inside(scope([]))).toEqual([]);
    expect(inside(scope(['src/orders/'], null))).toEqual([]);
  });

  it('tells a folder on the way to a place, and one of which only its own files are read, from one outside', () => {
    const orders = scope(['src/orders/deep/']);
    expect(['', 'src', 'src/orders', 'src/orders/deep', 'src/billing', 'lib'].map((p) => at(orders, p))).toEqual(['above', 'above', 'above', 'inside', 'outside', 'outside']);
    expect(['', 'src', 'src/orders', 'lib'].map((p) => at(scope(['src/*']), p))).toEqual(['above', 'files', 'outside', 'outside']);
    expect(at(scope(['*']), '')).toBe('files');
    // the folders above the checkout are only on the way
    expect(scopedPlace(orders, join(top, 'checkouts'), { isDir: () => true })).toBe('above');
    expect(scopedPlace(orders, join(top, 'checkouts', 'acme', 'other'), { isDir: () => true })).toBe('outside');
    expect(scopedPlace(orders, '/etc/passwd', { isDir: () => false })).toBe('outside');
  });

  it('never takes a name that only starts like a place', () => {
    expect(at(scope(['src/orders/']), 'src/orders-old/c.ts')).toBe('outside');
    expect(at(scope(['src/orders/']), 'src/orders-old')).toBe('outside');
    expect(scopedPlace(scope(['/']), `${repo}-fork/a.ts`, { isDir: () => false })).toBe('outside');
  });

  it('follows a link to where it leads', () => {
    const orders = scope(['src/orders/']);
    expect(at(orders, 'src/orders/same-area.ts')).toBe('inside');
    expect(at(orders, 'src/orders/pay-link.ts')).toBe('outside');
    expect(at(orders, 'src/orders/billing-link/pay.ts')).toBe('outside');
    expect(scopedPlace(orders, join(own, 'out'), { isDir: () => true })).toBe('outside');
  });

  it('reads the files the session saved itself, and no other session\'s', () => {
    expect(scopedPlace(scope([], null), join(own, 'long.txt'), { isDir: () => false })).toBe('inside');
    expect(scopedPlace(scope(['/']), join(top, 'sessions', 's2'), { isDir: () => true })).toBe('outside');
  });

  it('compares without regard to case where the file system does, and reads Windows paths', () => {
    const s: AgentReadScope = { folder: 'C:\\work\\shop', places: ['src/Orders/', 'src/*'], own: [] };
    const win = (p: string, dir = false) => scopedPlace(s, p, { isDir: () => dir, nocase: true, pathApi: win32 });
    expect(win('c:\\WORK\\shop\\SRC\\orders\\a.ts')).toBe('inside');
    expect(win('C:\\work\\shop\\src\\Main.ts')).toBe('inside');
    expect(win('C:\\work\\shop\\src\\billing', true)).toBe('outside');
    expect(scopedPlace(scope(['src/Orders/']), join(repo, 'src/orders/a.ts'), { isDir: () => false })).toBe('outside');
  });
});

describe('the ignore checker with `only`', () => {
  const checker = (places: string[], content = '') =>
    new AgentIgnoreChecker({ projectRoot: repo, sources: content ? [{ label: '.nexgileignore', global: false, content }] : [], exemptRoots: [join(top, 'sessions')], internalPaths: [], protectedNames: [], nocase: false, only: scope(places) });

  it('excludes what is outside without any ignore file, also below the app\'s own folders', () => {
    const c = checker(['src/orders/']);
    expect(c.hasRules).toBe(true);
    expect(c.isIgnored('src/orders/a.ts')).toBe(false);
    expect(c.isIgnored('src/billing/pay.ts')).toBe(true);
    expect(c.isIgnored(join(top, 'sessions', 's2'))).toBe(true);
    expect(c.isIgnored(join(own, 'long.txt'))).toBe(false);
    const match = c.check('src/billing/pay.ts')!;
    expect(match).toMatchObject({ outside: true, relativePath: 'src/billing/pay.ts' });
    expect(formatIgnoreBlockReason(match, 'Read')).toBe('Blocked: Read on `src/billing/pay.ts` is outside the places this work may read. Do not try to reach it another way; continue without it.');
  });

  it('keeps the ignore files\' patterns inside the places', () => {
    const c = checker(['src/orders/'], '*.ts\n!a.ts\n');
    expect(c.isIgnored('src/orders/a.ts')).toBe(false);
    expect(c.check('src/orders/deep/b.ts')).toMatchObject({ pattern: '*.ts', source: '.nexgileignore' });
  });

  it('is carried by the snapshot, which the Pi subprocess gets as JSON', () => {
    const c = getAgentIgnoreChecker({ projectRoot: repo, settings: { files: [], globalFile: false }, only: scope(['src/*']) });
    const copy = new AgentIgnoreChecker(JSON.parse(JSON.stringify(c.snapshot)));
    expect(filterIgnoredOutput(copy, 'main.ts\norders/\nutil.ts\nbilling/', 'entries', join(repo, 'src'))).toEqual({ text: 'main.ts\nutil.ts', removed: 2 });
    // the same project without the places has a checker of its own
    expect(getAgentIgnoreChecker({ projectRoot: repo, settings: { files: [], globalFile: false } }).hasRules).toBe(false);
  });

  it('shows of a folder above only what leads to a place', () => {
    expect(filterIgnoredOutput(checker(['src/orders/deep/', 'lib/x.ts']), 'README.md\nlib/\nsrc/\nÜnïcode/', 'entries', repo).text).toBe('lib/\nsrc/');
  });

  it('strict: drops a grep line whose file is not known', () => {
    const c = checker(['src/*']);
    const out = ['src/main.ts:1:a', 'src/orders/a.ts:2:b', 'src/orders/a.ts:text without a number', '--', 'src/util.ts-3-c'].join('\n');
    expect(filterIgnoredOutput(c, out, 'grep', repo, true)).toEqual({ text: 'src/main.ts:1:a\n--\nsrc/util.ts-3-c', removed: 2 });
    expect(filterIgnoredOutput(c, out, 'grep', repo).text).toContain('text without a number');
  });
});

describe('describeReadScope', () => {
  it('names the first places, and says when there is no code to read', () => {
    expect(describeReadScope(scope(['a/', 'b/', 'c/']), 2)).toBe(`It may read only these places of ${repo}: \`a/\`, \`b/\` and 1 more.`);
    expect(describeReadScope(scope([]))).toBe('This work reads no code at all.');
    expect(describeReadScope(scope(['a/'], null))).toBe('This work reads no code at all.');
  });
});
