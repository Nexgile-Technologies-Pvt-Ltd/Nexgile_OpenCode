import { afterAll, describe, expect, it } from 'bun:test';
import { mkdirSync, mkdtempSync, realpathSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';
import { createEditToolDefinition, createGrepToolDefinition, createLsToolDefinition, createReadToolDefinition, createWriteToolDefinition } from '@earendil-works/pi-coding-agent';
import { asJudged, toJudge } from './known-arguments';

const read = createReadToolDefinition('/').parameters;
const write = createWriteToolDefinition('/').parameters;
const edit = createEditToolDefinition('/').parameters;

describe('a call as it is judged', () => {
  it('has one file, the one that the tool works on', () => {
    expect(toJudge('Write', { path: 'a', file_path: 'b', notebook_path: 'c', content: 'x' }, write, '/work')).toEqual({ path: 'a', file_path: 'a', content: 'x' });
    expect(toJudge('Write', { path: 'a', content: 'x' }, write, '/work')).toEqual({ path: 'a', file_path: 'a', content: 'x' });
    expect(toJudge('Read', { path: 'a', file_path: 'b', limit: 2 }, read, '/work')).toEqual({ path: 'a', limit: 2 });
    for (const [tool, schema] of [['Grep', createGrepToolDefinition('/').parameters], ['Ls', createLsToolDefinition('/').parameters]] as const) {
      // Without a path the whole folder is searched, whatever else stands there
      expect(toJudge(tool, { pattern: 'x', file_path: 'b' }, schema, '/work')).not.toHaveProperty('file_path');
    }
  });

  it('has the change that the tool makes, and no other one beside it', () => {
    const input = { path: 'a', old_string: 'one', new_string: 'two', edits: [{ oldText: '1', newText: '2', old_string: 'one', new_string: 'two' }] };
    expect(toJudge('Edit', input, edit, '/work')).toEqual({ path: 'a', file_path: 'a', edits: [{ oldText: '1', newText: '2' }] });
    expect(input.edits[0]).toHaveProperty('old_string');
  });

  it('keeps the words about the call, and everything of a tool without a schema', () => {
    expect(toJudge('Read', { path: 'a', _intent: 'Look', _displayName: 'Read', description: 'Look', __proto__: null, constructor: 'x' }, read, '/work')).toEqual({ path: 'a', _intent: 'Look', _displayName: 'Read', description: 'Look' });
    expect(toJudge('Other', { path: 'a', more: 1 }, undefined, '/work')).toEqual({ path: 'a', more: 1 });
    // Only beside the call itself do they stand for words
    expect(toJudge('Edit', { path: 'a', edits: [{ oldText: '1', newText: '2', description: 'x' }] }, edit, '/work').edits).toEqual([{ oldText: '1', newText: '2' }]);
  });
});

describe('the file of a call', () => {
  const root = realpathSync(mkdtempSync(join(tmpdir(), 'judged-file-')));
  const cwd = join(root, 'work');
  const secret = join(root, 'secret', 'key.txt');
  mkdirSync(cwd);
  mkdirSync(join(root, 'secret'));
  writeFileSync(secret, 'the secret');
  afterAll(() => rmSync(root, { recursive: true, force: true }));

  // The tool itself says what it opens: a way that it learns with an update must be known to the rules too
  it.each([
    secret, '../secret/key.txt', pathToFileURL(secret).href, pathToFileURL(secret).href.replace('key', '%6bey'), '`x`/../../secret/key.txt', '$(x)/../../secret/key.txt', '-x/../../secret/key.txt',
    // On Windows this is the drive A:
    ...(process.platform === 'win32' ? [] : ['a://../../secret/key.txt']),
    '~x/../../secret/key.txt', `${root}/secret/\`/../key.txt`,
  ])('is the one that the tool opens: %s', async (path) => {
    const tool = createReadToolDefinition(cwd);
    const textOf = async (input: Record<string, unknown>) => JSON.stringify((await tool.execute('call', input as { path: string }, undefined, undefined, {} as never)).content);
    expect(await textOf({ path })).toContain('the secret');
    const judged = toJudge('Read', { path }, tool.parameters, cwd);
    expect(judged).toEqual({ path: secret });
    expect(await textOf(asJudged(judged, tool.parameters))).toContain('the secret');
  });

  it('has the same path under both names', () => {
    expect(toJudge('Write', { path: '../secret/key.txt', content: 'x' }, write, cwd)).toEqual({ path: secret, file_path: secret, content: 'x' });
  });
});

describe('a call as it runs', () => {
  it('takes the file that was judged, under the name that the judge knows', () => {
    expect(asJudged({ path: 'a', file_path: '/x/a', content: 'x' }, write)).toEqual({ path: '/x/a', file_path: '/x/a', content: 'x' });
    expect(asJudged({ file_path: '/x/a' }, read)).toEqual({ path: '/x/a', file_path: '/x/a' });
    expect(asJudged({ path: 'a' }, read)).toEqual({ path: 'a' });
    expect(asJudged({ file_path: 'a' }, { properties: { file_path: {} } })).toEqual({ file_path: 'a' });
  });
});
