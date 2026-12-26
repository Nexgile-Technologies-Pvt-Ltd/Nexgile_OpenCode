import { describe, expect, test } from 'bun:test';

import { DEFAULT_DECISION_LAYER_SETTINGS } from './settings.ts';
import { testDecisionConnection } from './status.ts';

describe('a key that no request can carry (#1803)', () => {
  test('is named before anything is sent, and never repeated', async () => {
    let sent = 0;
    const answer = await testDecisionConnection({
      settings: { ...DEFAULT_DECISION_LAYER_SETTINGS, provider: 'openrouter' },
      apiKey: 'or-key-\u{1F381}',
      fetch: (async () => { sent += 1; return new Response('{}'); }) as unknown as typeof fetch,
    });
    expect(answer.ok).toBe(false);
    if (answer.ok) return;
    expect(answer.failure.kind).toBe('unconfigured');
    expect(answer.failure.message).toContain('Character 8 of this key cannot be sent');
    expect(answer.failure.message).not.toContain('or-key');
    expect(sent).toBe(0);
  });
});
