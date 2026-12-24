/**
 * Ignore files in the folders below the project root (#1262): a hosted workspace works in the folder above its
 * repositories, and the ignore file of each repository holds there as it does in the repository itself.
 */
import { afterEach, beforeEach, describe, expect, it } from 'bun:test';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { buildPiIgnoreResultFilter, checkToolAgainstAgentIgnore } from '../../agent/core/ignore-guard.ts';
import { AgentIgnoreChecker, filterIgnoredOutput, type AgentIgnoreSnapshot } from '../checker.ts';
import { buildAgentIgnoreReminder, getAgentIgnoreChecker, repositoriesBelow } from '../loader.ts';

let root: string;
const put = (path: string, text = '') => {
  mkdirSync(dirname(join(root, path)), { recursive: true });
  writeFileSync(join(root, path), text);
};
const settings = { files: ['.nexgileignore'], globalFile: false };
const checker = () => getAgentIgnoreChecker({ projectRoot: root, settings });

beforeEach(() => {
  root = mkdtempSync(join(tmpdir(), 'ignore-below-'));
  for (const repo of ['shop/web', 'shop/tools/jobs']) mkdirSync(join(root, repo, '.git'), { recursive: true });
  put('shop/web/.nexgileignore', '/src/rates.ts\nsecret/\n*.md\n');
  put('shop/web/src/rates.ts', 'export const RATE = 25\n');
  put('shop/web/src/pay.ts');
  put('shop/web/secret/key.txt');
  put('shop/tools/jobs/src/rates.ts');
});
afterEach(() => rmSync(root, { recursive: true, force: true }));

describe('ignore files below the project root', () => {
  it('hold for the files of their own folder, and for no others', () => {
    const c = checker();
    expect(c.check('shop/web/src/rates.ts')).toEqual({ relativePath: 'shop/web/src/rates.ts', pattern: '/src/rates.ts', source: 'shop/web/.nexgileignore' });
    expect(c.isIgnored(join(root, 'shop/web/api/secret/key.txt'))).toBe(true);
    expect(c.isIgnored('src/rates.ts', { cwd: join(root, 'shop/web') })).toBe(true);
    for (const path of ['shop/web', 'shop/web/src', 'shop/web/src/pay.ts', 'shop/tools/jobs/src/rates.ts', 'src/rates.ts', 'secret/key.txt']) expect([path, c.isIgnored(path)]).toEqual([path, false]);
  });

  it('block the tools of the agent, and take what they hide out of a search', () => {
    const ctx = { workspaceRootPath: join(root, '..', 'app', 'workspaces', 'cloud'), workingDirectory: root };
    for (const [tool, input] of [
      ['Read', { file_path: './shop/web/src/rates.ts' }],
      ['Edit', { file_path: join(root, 'shop/web/src/rates.ts') }],
      ['Grep', { pattern: 'x', path: 'shop/web/secret' }],
      ['Bash', { command: 'cat shop/web/src/rates.ts' }],
    ] as const) {
      expect(checkToolAgainstAgentIgnore(tool, input, ctx)?.reason).toContain('excluded by shop/web/.nexgileignore');
    }
    expect(checkToolAgainstAgentIgnore('Read', { file_path: 'shop/web/src/pay.ts' }, ctx)).toBeNull();
    // the agent's own process gets the snapshot as JSON and reads the files itself
    const filter = buildPiIgnoreResultFilter('Grep', { pattern: 'RATE' }, ctx)!;
    const there = new AgentIgnoreChecker(JSON.parse(JSON.stringify(filter.snapshot)) as AgentIgnoreSnapshot);
    const found = 'shop/web/src/rates.ts:1: export const RATE = 25\nshop/web/src/pay.ts:3: RATE';
    expect(filterIgnoredOutput(there, found, filter.kind, filter.baseDir)).toEqual({ text: 'shop/web/src/pay.ts:3: RATE', removed: 1 });
  });

  it('leave the project files of a repository alone, unless a pattern names them', () => {
    expect(checker().isIgnored('shop/web/README.md')).toBe(true);
    expect(checker().isIgnored('shop/web/.nexgile/specs/pay/requirements.md')).toBe(false);
    put('shop/tools/jobs/.nexgileignore', '.nexgile/specs/\n');
    expect(checker().isIgnored('shop/tools/jobs/.nexgile/specs/pay/requirements.md')).toBe(true);
  });

  it('win over the files above them, and nothing comes back out of a folder that is ignored', () => {
    put('.nexgileignore', '*.sql\nold/\n');
    put('shop/web/db/.nexgileignore', '!schema.sql\n/dump.csv\n');
    put('old/.nexgileignore', '!kept.ts\n');
    const c = checker();
    expect(['shop/web/db/schema.sql', 'shop/web/db/seed.sql', 'shop/web/schema.sql', 'shop/web/db/dump.csv', 'old/kept.ts'].map((p) => c.isIgnored(p))).toEqual([false, true, true, true, true]);
  });

  it('are told to the model, by the repository they are in', () => {
    expect(repositoriesBelow(root)).toEqual(['shop/web', 'shop/tools/jobs']);
    expect(repositoriesBelow(join(root, 'shop/web'))).toEqual([]);
    expect(buildAgentIgnoreReminder(checker())).toContain('- shop/web/.nexgileignore: `/src/rates.ts`, `secret/`, `*.md`');
    rmSync(join(root, 'shop/web/.nexgileignore'));
    expect(buildAgentIgnoreReminder(getAgentIgnoreChecker({ projectRoot: join(root, 'shop/tools'), settings }))).toBeNull();
  });
});
