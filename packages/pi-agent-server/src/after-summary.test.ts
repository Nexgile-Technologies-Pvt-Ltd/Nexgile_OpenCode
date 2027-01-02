import { describe, expect, it } from 'bun:test';
import { afterSummaryCharacters } from '../../shared/src/agent/core/after-summary.ts';
import { createAfterSummary } from './after-summary.ts';

type Sent = { requestId: string; maxChars: number };

function chat(answer: (request: Sent) => string | null | undefined, waitMs = 50) {
  const sent: Sent[] = [];
  const written: string[] = [];
  const handlers = new Map<string, (event: object) => unknown>();
  const after = createAfterSummary({
    windowOf: () => 200_000,
    append: text => { written.push(text); },
    waitMs,
    send: request => {
      sent.push(request);
      const text = answer(request);
      if (text !== undefined) queueMicrotask(() => after.handleResponse(request.requestId, text));
    },
  });
  const { factory } = after.extension as unknown as { factory: (pi: object) => void };
  factory({ on: (event: string, handler: (event: object) => unknown) => handlers.set(event, handler) });
  const stop = new AbortController();
  return {
    after, sent, written, stop,
    begins: (reason = 'threshold') => handlers.get('session_before_compact')!({ reason, signal: stop.signal }),
    ends: () => handlers.get('session_compact')!({}),
    fails: () => handlers.get('session_compact_failed')!({}),
  };
}

describe('what stands behind a summary', () => {
  it('is asked for before the summary and written after it', async () => {
    const { after, sent, written, begins, ends } = chat(() => 'The rules.');
    await begins();
    expect(sent).toEqual([expect.objectContaining({ type: 'after_summary_request', maxChars: 50_000 })]);
    expect(after.isFollowed()).toBe(true);
    expect(written).toEqual([]);
    ends();
    expect(written).toEqual(['The rules.']);
    expect([after.takeSaid(), after.takeSaid(), after.isFollowed()]).toEqual([true, false, false]);
  });

  it.each([['null', null], ['an empty text', ' \n']])('is nothing when the host answers with %s', async (_, text) => {
    const { after, written, begins, ends } = chat(() => text);
    await begins();
    ends();
    expect([written.length, after.takeSaid(), after.isFollowed()]).toEqual([0, false, false]);
  });

  it('holds the summary up only so long when the host does not answer, and a late answer changes nothing', async () => {
    const { after, sent, written, begins, ends } = chat(() => undefined);
    await begins();
    after.handleResponse(sent[0]!.requestId, 'Late.');
    ends();
    expect([written.length, after.takeSaid()]).toEqual([0, false]);
  });

  it('a stop ends the wait at once, and one that came before asks for nothing', async () => {
    const { sent, stop, begins, written, ends } = chat(() => undefined, 60_000);
    const waiting = begins();
    stop.abort();
    await waiting;
    await begins();
    ends();
    expect([sent.length, written.length]).toEqual([1, 0]);
  });

  it('a summary that failed leaves nothing for the next one', async () => {
    const answers = ['Old.', null];
    const { after, written, begins, ends, fails } = chat(() => answers.shift());
    await begins();
    fails();
    expect(after.isFollowed()).toBe(false);
    await begins();
    ends();
    expect([written.length, after.takeSaid()]).toEqual([0, false]);
  });

  it('is not asked for when a person shortens the chat', async () => {
    const { sent, begins } = chat(() => 'The rules.');
    await begins('manual');
    expect(sent).toEqual([]);
  });

  it('has a sixteenth of the window, with a floor and a ceiling', () => {
    expect([4_000, 40_000, 200_000, 2_000_000].map(afterSummaryCharacters)).toEqual([2_000, 10_000, 50_000, 60_000]);
  });
});
