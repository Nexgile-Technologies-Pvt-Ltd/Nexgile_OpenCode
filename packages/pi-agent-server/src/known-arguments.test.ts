import { describe, expect, it } from 'bun:test';
import { createEditToolDefinition, createGrepToolDefinition, createLsToolDefinition, createReadToolDefinition, createWriteToolDefinition } from '@earendil-works/pi-coding-agent';
import { asJudged, toJudge } from './known-arguments';

const read = createReadToolDefinition('/').parameters;
const write = createWriteToolDefinition('/').parameters;
const edit = createEditToolDefinition('/').parameters;

describe('a call as it is judged', () => {
  it('has one file, the one that the tool works on', () => {
    expect(toJudge('Write', { path: 'a', file_path: 'b', notebook_path: 'c', content: 'x' }, write)).toEqual({ path: 'a', file_path: 'a', content: 'x' });
    expect(toJudge('Write', { path: 'a', content: 'x' }, write)).toEqual({ path: 'a', file_path: 'a', content: 'x' });
    expect(toJudge('Read', { path: 'a', file_path: 'b', limit: 2 }, read)).toEqual({ path: 'a', limit: 2 });
    for (const [tool, schema] of [['Grep', createGrepToolDefinition('/').parameters], ['Ls', createLsToolDefinition('/').parameters]] as const) {
      // Without a path the whole folder is searched, whatever else stands there
      expect(toJudge(tool, { pattern: 'x', file_path: 'b' }, schema)).not.toHaveProperty('file_path');
    }
  });

  it('has the change that the tool makes, and no other one beside it', () => {
    const input = { path: 'a', old_string: 'one', new_string: 'two', edits: [{ oldText: '1', newText: '2', old_string: 'one', new_string: 'two' }] };
    expect(toJudge('Edit', input, edit)).toEqual({ path: 'a', file_path: 'a', edits: [{ oldText: '1', newText: '2' }] });
    expect(input.edits[0]).toHaveProperty('old_string');
  });

  it('keeps the words about the call, and everything of a tool without a schema', () => {
    expect(toJudge('Read', { path: 'a', _intent: 'Look', _displayName: 'Read', description: 'Look', __proto__: null, constructor: 'x' }, read)).toEqual({ path: 'a', _intent: 'Look', _displayName: 'Read', description: 'Look' });
    expect(toJudge('Other', { path: 'a', more: 1 }, undefined)).toEqual({ path: 'a', more: 1 });
    // Only beside the call itself do they stand for words
    expect(toJudge('Edit', { path: 'a', edits: [{ oldText: '1', newText: '2', description: 'x' }] }, edit).edits).toEqual([{ oldText: '1', newText: '2' }]);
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
