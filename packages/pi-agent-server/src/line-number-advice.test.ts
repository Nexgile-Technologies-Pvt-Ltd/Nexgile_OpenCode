import { describe, expect, it } from 'bun:test';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createGrepToolDefinition, createReadToolDefinition } from '@earendil-works/pi-coding-agent';
import { LINE_NUMBER_ADVICE, withLineNumberAdvice } from './line-number-advice.ts';

describe('withLineNumberAdvice', () => {
  it('says that a read text has no line numbers, which is so, and changes nothing else', async () => {
    const dir = mkdtempSync(join(tmpdir(), 'read-advice-'));
    try {
      writeFileSync(join(dir, 'a.txt'), 'one\ntwo\nthree\n');
      const read = createReadToolDefinition(dir);
      const advised = withLineNumberAdvice(read);
      expect(advised.description).toBe(`${read.description} ${LINE_NUMBER_ADVICE}`);
      const result = await advised.execute('1', { path: 'a.txt' }, undefined, undefined, undefined as never);
      // When Pi numbers the lines one day, the advice is wrong and goes
      expect(result.content).toEqual([{ type: 'text', text: 'one\ntwo\nthree\n' }]);
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });

  it('leaves the other tools as they are', () => {
    const grep = createGrepToolDefinition(tmpdir());
    expect(withLineNumberAdvice(grep)).toBe(grep);
  });
});
