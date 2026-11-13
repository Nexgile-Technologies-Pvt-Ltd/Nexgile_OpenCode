import { describe, expect, it } from 'bun:test';
import type { StoredSession } from '../types.ts';
import { createSessionHeader } from '../jsonl.ts';

function session(messages: StoredSession['messages']): StoredSession {
  return {
    id: 's1',
    workspaceRootPath: '/tmp/ws',
    createdAt: 1,
    lastUsedAt: 1,
    messages,
    tokenUsage: { inputTokens: 0, outputTokens: 0, totalTokens: 0, contextTokens: 0, costUsd: 0 },
  } as StoredSession;
}

describe('session header preview', () => {
  it('skips hidden messages (a thread\'s brief) and uses the first message the person sees', () => {
    const header = createSessionHeader(session([
      { id: 'm1', type: 'user', content: 'You are a thread of the project "p": internal brief', hidden: true },
      { id: 'm2', type: 'assistant', content: 'Working on it' },
      { id: 'm3', type: 'user', content: 'Please also add a test' },
    ]));
    expect(header.preview).toBe('Please also add a test');
  });

  it('has no preview when every user message is hidden', () => {
    const header = createSessionHeader(session([
      { id: 'm1', type: 'user', content: 'internal brief', hidden: true },
    ]));
    expect(header.preview).toBeUndefined();
  });
});
