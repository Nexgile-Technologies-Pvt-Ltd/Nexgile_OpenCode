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

  it('skips what the app, a coordinator or GitHub sent: nobody wrote it to this chat', () => {
    const sent = (['app', 'coordinator', 'thread', 'github'] as const).map((sender, i) => ({ id: `s${i}`, type: 'user' as const, content: `For the model: call done_when_progress (${sender})`, sender }));
    expect(createSessionHeader(session(sent)).preview).toBeUndefined();
    expect(createSessionHeader(session([...sent, { id: 'm1', type: 'user', content: 'Please also add a test' }])).preview).toBe('Please also add a test');
  });

  it('has no preview when every user message is hidden', () => {
    const header = createSessionHeader(session([
      { id: 'm1', type: 'user', content: 'internal brief', hidden: true },
    ]));
    expect(header.preview).toBeUndefined();
  });
});
