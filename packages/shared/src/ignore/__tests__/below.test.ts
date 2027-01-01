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

  it('block a shell command that names a hidden file, whatever folder it goes to first (#1341)', () => {
    const ctx = { workspaceRootPath: join(root, '..', 'app', 'workspaces', 'cloud'), workingDirectory: root };
    const refused = (command: string) => checkToolAgainstAgentIgnore('Bash', { command }, ctx)?.match.relativePath ?? null;
    mkdirSync(join(root, 'shop/web/api'));
    // as an agent writes a path in Git Bash, where "\" takes the meaning of the next sign away
    const web = join(root, 'shop/web').replaceAll('\\', '/');
    for (const [command, file] of [
      [`cd ${web} && cat -n src/pay.ts && echo === && cat -n src/rates.ts`, 'shop/web/src/rates.ts'],
      ['cd shop/web/src; head -5 rates.ts | grep RATE', 'shop/web/src/rates.ts'],
      ['cd shop/web && cd src && cat rates.ts', 'shop/web/src/rates.ts'],
      ['cd shop && cd web/api && cat ../src/rates.ts', 'shop/web/src/rates.ts'],
      ['cd shop/web && (cd ../tools/jobs && cat src/rates.ts) && cat secret/key.txt', 'shop/web/secret/key.txt'],
      ['cd shop/web && cd ../tools && cd - && cat src/rates.ts', 'shop/web/src/rates.ts'],
      ['pushd shop/web && popd && pushd shop/web && cat src/rates.ts', 'shop/web/src/rates.ts'],
      ['cd shop/web && for f in src/rates.ts src/pay.ts; do cat "$f"; done', 'shop/web/src/rates.ts'],
      ['cd shop/web && F=src/rates.ts && cat "$F"', 'shop/web/src/rates.ts'],
      ['cd shop/web && dd if=src/rates.ts of=/tmp/x', 'shop/web/src/rates.ts'],
      ['cd shop/web && echo "$(cat src/rates.ts)"', 'shop/web/src/rates.ts'],
      ['cd shop/web && (ls src) > src/rates.ts', 'shop/web/src/rates.ts'],
      ["cd shop/web && bash -lc 'cat src/rates.ts'", 'shop/web/src/rates.ts'],
      [`cd "${web}" && [[ -f src/rates.ts ]] && cat < src/rates.ts`, 'shop/web/src/rates.ts'],
      ['cd not-there; cat shop/web/src/rates.ts', 'shop/web/src/rates.ts'],
      ['cd shop/web/src && git show HEAD:src/rates.ts', 'shop/web/src/rates.ts'],
      ['cd shop/web/src && git show HEAD~2:./rates.ts', 'shop/web/src/rates.ts'],
      ['git -C shop/web log -p -- src/rates.ts', 'shop/web/src/rates.ts'],
      ['git -C shop/web show main:src/rates.ts', 'shop/web/src/rates.ts'],
    ] as const) expect([command, refused(command)]).toEqual([command, file]);
    for (const command of [
      `cd ${web} && cat src/pay.ts && git status && git log --oneline -5`,
      // the other repository hides nothing, wherever the line was before
      'cd shop/web && ls src; cd ../tools/jobs && cat src/rates.ts',
      '(cd shop/web && ls) ; cd shop/tools/jobs && cat src/rates.ts',
      'ls shop/web | (cd shop/web; cat) ; cat src/rates.ts',
      'git -C shop/web status; cat src/rates.ts',
      'cd shop/tools/jobs && git show HEAD:src/rates.ts',
      'cd shop/web && git commit -m "the rates.ts of the shop" && git push origin main:main',
      "cd shop/web && cat > src/pay.ts <<'EOF'\nsee src/rates.ts\nEOF",
    ]) expect([command, refused(command)]).toEqual([command, null]);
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
