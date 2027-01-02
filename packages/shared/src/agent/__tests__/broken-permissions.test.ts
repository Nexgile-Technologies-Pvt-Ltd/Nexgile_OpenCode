/**
 * A permissions.json that cannot be read (#2305): what it forbids is not known, so it is asked about, and is never simply open. The other rules stay as they are.
 */
import { afterEach, beforeEach, describe, expect, test } from 'bun:test';
import { mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { brokenFiles, forgetBrokenFiles } from '../../utils/broken-files.ts';
import { evaluatePermissionRules } from '../core/permission-rules.ts';
import { addPermissionRule, permissionsConfigCache, setConnectorToolRule } from '../permissions-config.ts';

let root: string;
beforeEach(() => {
  forgetBrokenFiles();
  root = mkdtempSync(join(tmpdir(), 'broken-permissions-'));
  mkdirSync(join(root, 'sources', 'linear'), { recursive: true });
});
afterEach(() => { rmSync(root, { recursive: true, force: true }); forgetBrokenFiles(); });

const own = () => join(root, 'permissions.json');
const ofSource = () => join(root, 'sources', 'linear', 'permissions.json');

const CALLS = {
  push: ['Bash', { command: 'git push origin main' }],
  list: ['Bash', { command: 'ls' }],
  edit: ['Write', { file_path: '/srv/other/a.txt', content: 'x' }],
  fetch: ['WebFetch', { url: 'https://example.com/a' }],
  remove: ['mcp__linear__delete_issue', {}],
  other: ['mcp__github__delete_repo', {}],
  read: ['Read', { file_path: '/srv/other/a.txt' }],
} as const;

/** What the rules say about each call: `-` where no rule is about it, and the mode decides. */
function decisions(): Record<keyof typeof CALLS, string> {
  permissionsConfigCache.invalidateWorkspace(root);
  permissionsConfigCache.invalidateSource(root, 'linear');
  const { rules } = permissionsConfigCache.getMergedConfig({ workspaceRootPath: root, activeSourceSlugs: ['linear', 'github'] });
  return Object.fromEntries(Object.entries(CALLS).map(([name, [tool, input]]) => [
    name, evaluatePermissionRules(tool, input, rules, { workingDirectory: join(root, 'work'), workspaceRootPath: root })?.effect ?? '-',
  ])) as Record<keyof typeof CALLS, string>;
}

const NEVER = { capability: 'shell', match: 'git push *', effect: 'deny' };
const OPEN = { push: '-', list: '-', edit: '-', fetch: '-', remove: '-', other: '-', read: '-' };
const ASKED = { push: 'ask', list: 'ask', edit: 'ask', fetch: 'ask', remove: 'ask', other: 'ask', read: '-' };

describe('a permissions.json of the workspace', () => {
  test('whole, or not there: only its rules count, and nothing is noted', () => {
    expect(decisions()).toEqual(OPEN);
    writeFileSync(own(), JSON.stringify({ rules: [NEVER] }));
    expect(decisions()).toEqual({ ...OPEN, push: 'deny' });
    writeFileSync(own(), '{}');
    expect(decisions()).toEqual(OPEN);
    expect(brokenFiles()).toEqual([]);
  });

  test.each([
    ['empty', ''],
    ['full of zeros', '\0'.repeat(200)],
    ['no JSON', 'rules: never push'],
    ['null', 'null'],
    ['a list', '[]'],
    ['a word', '"strict"'],
    ['its rules are no list', '{"rules":{"a":1}}'],
    ['cut off inside of a rule', '{"rules":[{"capability":"shell","match":"git pu'],
  ])('%s: everything that a rule can forbid is asked', (_, text) => {
    writeFileSync(own(), text);
    expect(decisions()).toEqual(ASKED);
    expect(brokenFiles().map(({ file }) => file)).toEqual([own()]);
  });

  test('cut off after a rule: that rule still forbids, the rest is asked', () => {
    writeFileSync(own(), `{"rules":[${JSON.stringify(NEVER)},{"capability":"mcp","match":"dele`);
    expect(decisions()).toEqual({ ...ASKED, push: 'deny' });
  });

  test('one rule that is none does not take the others away', () => {
    writeFileSync(own(), JSON.stringify({ rules: [{ capability: 'shell', match: 'ls', effect: 'never' }, NEVER, null] }));
    expect(decisions()).toEqual({ ...ASKED, push: 'deny' });
    writeFileSync(own(), JSON.stringify({ rules: [{ capability: 'mcp', match: 'delete_*', effect: 'allow' }], blockedTools: [7, 'WebFetch'] }));
    // An allowed tool may be the one that the unreadable entry forbade
    expect(decisions()).toEqual({ ...ASKED, fetch: 'deny' });
  });

  test('a word in the list of what may run without a question only costs that question', () => {
    writeFileSync(own(), JSON.stringify({ rules: [NEVER], allowedBashPatterns: [7, '^ls$'], allowedWritePaths: 'all' }));
    expect(decisions()).toEqual({ ...OPEN, push: 'deny' });
    expect(brokenFiles()).toEqual([]);
  });

  test('a rule whose expression has a mistake: all of its kind is asked, unless it was to allow something', () => {
    writeFileSync(own(), JSON.stringify({ rules: [{ capability: 'shell', match: 're:git (push', effect: 'deny' }] }));
    expect(decisions()).toEqual({ ...OPEN, push: 'ask', list: 'ask' });
    writeFileSync(own(), JSON.stringify({ rules: [{ capability: 'shell', match: 're:git (push', effect: 'allow' }] }));
    expect(decisions()).toEqual(OPEN);
  });

  test('nothing is written over it, and it counts again once it is whole', () => {
    writeFileSync(own(), '{"rules":[');
    decisions();
    expect(() => addPermissionRule(root, { capability: 'shell', match: 'rm *', effect: 'deny' })).toThrow('is not valid; fix it');
    expect(readFileSync(own(), 'utf-8')).toBe('{"rules":[');
    writeFileSync(own(), JSON.stringify({ rules: [NEVER] }));
    expect(decisions()).toEqual({ ...OPEN, push: 'deny' });
    expect(addPermissionRule(root, { capability: 'shell', match: 'rm *', effect: 'deny' })).toBe(true);
    expect(brokenFiles()).toEqual([]);
    expect(readdirSync(root).filter(name => name.includes('broken'))).toEqual([]);
  });
});

describe('a permissions.json of a source', () => {
  test('broken: all of that source is asked, and nothing else', () => {
    writeFileSync(own(), JSON.stringify({ rules: [NEVER] }));
    writeFileSync(ofSource(), '{"rules":[{"capability":"mcp","match":"delete_*","eff');
    expect(decisions()).toEqual({ ...OPEN, push: 'deny', remove: 'ask' });
    expect(() => setConnectorToolRule(root, 'linear', 'mcp', 'list_issues', 'allow')).toThrow('is not valid; fix it');
  });

  test('a file that cannot be opened is asked about as well', () => {
    mkdirSync(ofSource());
    expect(decisions()).toEqual({ ...OPEN, remove: 'ask' });
    // Nobody tells that it can be opened again: each call looks for itself
    rmSync(ofSource(), { recursive: true });
    const { rules } = permissionsConfigCache.getMergedConfig({ workspaceRootPath: root, activeSourceSlugs: ['linear', 'github'] });
    expect(rules.filter(({ file }) => file === ofSource())).toEqual([]);
    expect(decisions()).toEqual(OPEN);
  });
});
