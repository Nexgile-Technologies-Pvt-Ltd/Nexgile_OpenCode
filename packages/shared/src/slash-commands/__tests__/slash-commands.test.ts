import { describe, expect, it } from 'bun:test';
import { buildSubagentCommandPrompt, getSubagentCommand, parseSlashCommandText, resolveBuiltinSlashCommand, SUBAGENT_COMMANDS } from '../index.ts';

describe('parseSlashCommandText', () => {
  it('splits the name (with a plugin part) from the rest', () => {
    expect(parseSlashCommandText('/api-style use it')).toEqual({ name: 'api-style', args: 'use it' });
    expect(parseSlashCommandText('  /tools:review  42 ')).toEqual({ name: 'tools:review', args: '42' });
    expect(parseSlashCommandText('/compact')).toEqual({ name: 'compact', args: '' });
    expect(parseSlashCommandText('hello /api-style')).toBeNull();
    expect(parseSlashCommandText('/')).toBeNull();
  });
});

describe('resolveBuiltinSlashCommand (E8-6)', () => {
  it('adds a steering file to the turn as a [steering:name] reference', () => {
    expect(resolveBuiltinSlashCommand('/API-Style write the orders endpoint', ['api-style'])).toEqual({
      kind: 'steering',
      name: 'api-style',
      args: 'write the orders endpoint',
      agentMessage: '[steering:api-style] write the orders endpoint',
    });
    const bare = resolveBuiltinSlashCommand('/api-style', ['api-style']);
    expect(bare?.agentMessage).toStartWith('[steering:api-style] The user added the "api-style" steering file');
  });

  it('hands the request to a sub-agent (Kiro /context-gatherer, /general-task-execution)', () => {
    const gather = resolveBuiltinSlashCommand('/context-gatherer how are orders saved?', []);
    expect(gather?.kind).toBe('subagent');
    expect(gather?.agentMessage).toContain('<subagent_command name="context-gatherer" subagent_type="Explore">');
    expect(gather?.agentMessage).toContain('Do not change any files.');
    expect(gather?.agentMessage).toEndWith('Request: how are orders saved?');
    const run = resolveBuiltinSlashCommand('/general-task-execution rename Foo to Bar', []);
    expect(run?.agentMessage).toContain('subagent_type="general-purpose"');
    expect(run?.agentMessage).toEndWith('Task: rename Foo to Bar');
  });

  it('a steering file wins over a sub-agent command of the same name; other text is left alone', () => {
    expect(resolveBuiltinSlashCommand('/context-gatherer x', ['context-gatherer'])?.kind).toBe('steering');
    expect(resolveBuiltinSlashCommand('/unknown x', ['api-style'])).toBeNull();
    expect(resolveBuiltinSlashCommand('/plugin:cmd x', ['plugin'])).toBeNull();
    expect(resolveBuiltinSlashCommand('no slash', ['api-style'])).toBeNull();
  });

  it('asks for a task when none is given', () => {
    const command = getSubagentCommand('general-task-execution')!;
    expect(buildSubagentCommandPrompt(command, '')).toContain('ask the user what the sub-agent should do');
    expect(SUBAGENT_COMMANDS.map(c => c.id)).toEqual(['context-gatherer', 'general-task-execution']);
  });
});
