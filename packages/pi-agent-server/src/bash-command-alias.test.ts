import { describe, expect, it } from 'bun:test';
import { createBashToolDefinition, createReadToolDefinition } from '@earendil-works/pi-coding-agent';
import { validateToolArguments } from '@earendil-works/pi-ai';
import { withBashCommandAlias } from './bash-command-alias';
import { allowCraftMetadataProperties } from './craft-metadata-schema';

describe('Bash command compatibility before permission checks', () => {
  function setup() {
    const received: unknown[] = [];
    const original = createBashToolDefinition('/tmp');
    const tool = withBashCommandAlias({ ...original,
      parameters: allowCraftMetadataProperties(original.parameters),
      execute: async (_id, input) => { received.push(input); return { content: [], details: undefined }; },
    });
    const validate = (args: unknown) => validateToolArguments(tool as any, { type: 'toolCall', id: 't', name: 'bash', arguments: args } as any);
    return { original, tool, received, validate };
  }

  it('validates the observed alias and sends the canonical command to the permission wrapper', async () => {
    const { tool, received, validate, original } = setup();
    const input = { _command: 'node --test test/qa-clamp.test.js', timeout: 60, _intent: 'Run tests' };
    const args = validate(input);
    await tool.execute('t', args, undefined, undefined, {} as any);
    expect(received).toEqual([{ command: input._command, timeout: 60, _intent: 'Run tests' }]);
    expect(original.parameters.required).toContain('command');
    expect(original.parameters.properties).not.toHaveProperty('_command');
  });

  it('preserves ordinary calls and leaves non-Bash tools unchanged', async () => {
    const { tool, received, validate } = setup();
    const args = validate({ command: 'git status', timeout: 30 });
    await tool.execute('t', args, undefined, undefined, {} as any);
    expect(received).toEqual([{ command: 'git status', timeout: 30 }]);
    const read = createReadToolDefinition('/tmp');
    expect(withBashCommandAlias(read)).toBe(read);
  });

  it('rejects missing/invalid command fields and retains timeout validation', () => {
    const { validate } = setup();
    // The SDK coerces scalar numbers to strings for canonical arguments too;
    // retain that upstream behavior rather than widening this fix's scope.
    for (const args of [{}, { _command: {} }, { _command: [] }, { command: {} }, { _command: 'echo ok', timeout: 'wrong' }]) {
      expect(() => validate(args)).toThrow();
    }
  });

  it('rejects conflicting commands before invoking permission or execution', async () => {
    const { tool, received, validate } = setup();
    const args = validate({ command: 'echo safe', _command: 'different command' });
    await expect(tool.execute('t', args, undefined, undefined, {} as any)).rejects.toThrow('Conflicting');
    expect(received).toEqual([]);
  });
});
