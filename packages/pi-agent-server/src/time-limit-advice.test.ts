import { describe, expect, it } from 'bun:test';
import { tmpdir } from 'node:os';
import { createBashToolDefinition, createGrepToolDefinition } from '@earendil-works/pi-coding-agent';
import { Value } from 'typebox/value';
import { TIME_LIMIT_ADVICE, withTimeLimitAdvice } from './time-limit-advice.ts';

describe('withTimeLimitAdvice', () => {
  it('does not say that a command has no limit, and takes the same arguments as before', () => {
    const bash = createBashToolDefinition(tmpdir());
    // When Pi's words are others one day, look whether ours are still needed
    expect(bash.parameters.properties.timeout.description).toContain('no default timeout');
    const advised = withTimeLimitAdvice(bash);
    expect(JSON.parse(JSON.stringify(advised.parameters))).toEqual({
      ...JSON.parse(JSON.stringify(bash.parameters)),
      properties: { command: expect.anything(), timeout: { type: 'number', description: TIME_LIMIT_ADVICE } },
    });
    for (const input of [{ command: 'ls' }, { command: 'ls', timeout: 5 }, { timeout: 5 }, { command: 'ls', timeout: 'long' }]) {
      expect(Value.Check(advised.parameters, input)).toBe(Value.Check(bash.parameters, input));
    }
  });

  it('leaves the other tools as they are', () => {
    const grep = createGrepToolDefinition(tmpdir());
    expect(withTimeLimitAdvice(grep)).toBe(grep);
  });
});
