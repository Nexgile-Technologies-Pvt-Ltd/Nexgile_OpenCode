import { describe, expect, test } from 'bun:test';
import { PERMISSION_ARGUMENT_MAX_CHARS, permissionArguments } from '../permission-arguments.ts';

describe('permissionArguments', () => {
  test('a connector\'s call says what it would do, in the order of the call', () => {
    expect(permissionArguments('mcp__fs__write_file', 'mcp_mutation', {
      path: '/data/workspace/note.txt',
      content: 'first line\nsecond line',
      overwrite: true,
      tags: ['a', 'b'],
    })).toEqual([
      { name: 'path', value: '/data/workspace/note.txt' },
      { name: 'content', value: 'first line\nsecond line' },
      { name: 'overwrite', value: 'true' },
      { name: 'tags', value: '["a","b"]' },
    ]);
  });

  test('an API call shows its body', () => {
    expect(permissionArguments('api_tracker', 'api_mutation', { method: 'POST', path: '/issues', params: { title: 'x' } })?.at(-1))
      .toEqual({ name: 'params', value: '{"title":"x"}' });
  });

  test('the app\'s own notes on a call are not arguments', () => {
    expect(permissionArguments('mcp__fs__write_file', 'mcp_mutation', { _intent: 'Save a note', _displayName: 'Write' })).toBeUndefined();
  });

  test('a long value is cut and says how much is missing', () => {
    const [only] = permissionArguments('mcp__fs__write_file', 'mcp_mutation', { content: 'x'.repeat(PERMISSION_ARGUMENT_MAX_CHARS + 7) })!;
    expect(only!.value).toHaveLength(PERMISSION_ARGUMENT_MAX_CHARS);
    expect(only!.more).toBe(7);
  });

  test('arguments past the last one shown are named', () => {
    const many = Object.fromEntries(Array.from({ length: 42 }, (_, i) => [`arg${i}`, 'v']));
    const shown = permissionArguments('mcp__fs__write_file', 'mcp_mutation', many)!;
    expect(shown).toHaveLength(41);
    expect(shown.at(-1)).toEqual({ name: '…', value: 'arg40, arg41', more: 2 });
  });

  test('a command, an edit and a web page keep the card they have', () => {
    expect(permissionArguments('Bash', 'bash', { command: 'ls' })).toBeUndefined();
    expect(permissionArguments('Write', 'file_write', { file_path: 'a', content: 'b' })).toBeUndefined();
    expect(permissionArguments('WebFetch', 'mcp_mutation', { url: 'https://example.com' })).toBeUndefined();
  });
});
