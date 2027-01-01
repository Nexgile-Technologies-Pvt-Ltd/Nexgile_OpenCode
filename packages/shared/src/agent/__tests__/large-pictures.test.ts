/** A picture that is too large for the model is read from a smaller copy, after every rule about the file has spoken. */
import { afterAll, beforeAll, describe, expect, it } from 'bun:test';
import { mkdtempSync, realpathSync, rmSync, truncateSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';
import type { SdkAutomationCallback } from '../../automations/index.ts';
import type { ClaudeAgent } from '../claude-agent.ts';
import { withPictureThatFits } from '../claude-agent/turn-control.ts';
import { blockWithReason } from '../mode-manager.ts';

let cwd = '';
let asked: string[] = [];
beforeAll(() => {
  cwd = realpathSync(mkdtempSync(join(tmpdir(), 'large-pictures-')));
  for (const [name, size] of [['large.png', 6_000_000], ['small.png', 10], ['large.txt', 6_000_000]] as const) {
    writeFileSync(join(cwd, name), '');
    truncateSync(join(cwd, name), size);
  }
});
afterAll(() => rmSync(cwd, { recursive: true, force: true }));

const ALLOWED = { continue: true };
const changedTo = (file_path: string) => ({ continue: true, hookSpecificOutput: { hookEventName: 'PreToolUse', updatedInput: { file_path } } });

async function read(path: string, answer: object = ALLOWED, smaller: string | null = '/copy.png', tool = 'Read') {
  asked = [];
  const agent = { config: { onImageResize: async (file: string) => { asked.push(file); return smaller; } } } as unknown as ClaudeAgent;
  const inner = (async () => answer) as unknown as SdkAutomationCallback;
  return await withPictureThatFits.call(agent, cwd, inner)({ hook_event_name: 'PreToolUse', tool_name: tool, tool_input: { file_path: path }, tool_use_id: 'a' } as never, 'a', { signal: new AbortController().signal });
}

describe('a large picture', () => {
  it('is read from a smaller copy, however its path is written', async () => {
    for (const path of ['large.png', join(cwd, 'large.png'), pathToFileURL(join(cwd, 'large.png')).href, 'x/../large.png']) {
      expect(await read(path)).toMatchObject(changedTo('/copy.png'));
      expect(asked).toEqual([join(cwd, 'large.png')]);
    }
  });

  it('that no rule allows is not opened: it once went around every one of them', async () => {
    for (const answer of [blockWithReason('outside'), { continue: false, decision: 'block', reason: 'No' }]) {
      expect(await read('large.png', answer)).toBe(answer as never);
      expect(asked).toEqual([]);
    }
  });

  it('is the one that the rules let through, not the one that was asked for', async () => {
    expect(await read('small.png', changedTo(join(cwd, 'large.png')))).toMatchObject(changedTo('/copy.png'));
    expect(await read('large.png', changedTo(join(cwd, 'small.png')))).toEqual(changedTo(join(cwd, 'small.png')));
  });

  it('is refused when there is no smaller copy', async () => {
    expect(JSON.stringify(await read('large.png', ALLOWED, null))).toContain('Image too large (5.7MB)');
  });

  it('is nothing else', async () => {
    for (const path of ['small.png', 'nowhere.png', 'large.txt', '']) expect(await read(path)).toBe(ALLOWED as never);
    expect(await read('large.png', ALLOWED, null, 'Write')).toBe(ALLOWED as never);
    expect(asked).toEqual([]);
  });
});
