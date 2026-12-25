/**
 * What a side request used (a title, `call_llm`) reaches whoever meters usage: no turn's usage holds it, so an
 * organisation's usage page and its cost limit missed it (dev223, #1119).
 */
import { afterEach, describe, expect, it } from 'bun:test';
import { PiAgent } from '../pi-agent.ts';
import type { BackendConfig } from '../backend/types.ts';
import { reportSideUsage, setSideUsageListener, withSideUsage, type SideUsage } from '../side-usage.ts';

const heard: SideUsage[] = [];
afterEach(() => {
  setSideUsageListener(null);
  heard.length = 0;
});

describe('side usage', () => {
  it('Pi: each request says what it used, also when nobody waits for its answer any more', () => {
    setSideUsageListener((usage) => heard.push(usage));
    const agent = new PiAgent({
      provider: 'pi',
      workspace: { id: 'ws-test', name: 'Test Workspace', rootPath: '/tmp/craft-agent-test' },
      session: { id: 'title-session-test', workspaceRootPath: '/tmp/craft-agent-test', createdAt: 1, lastUsedAt: 1 },
      connectionSlug: 'no-such-connection',
      isHeadless: true,
    } as unknown as BackendConfig);
    const tokens = { input: 210, output: 900, cacheRead: 64, cacheWrite: 0 };
    (agent as any).handleLine(JSON.stringify({ type: 'side_usage', model: 'small-model', tokens, costUsd: 0.004 }));
    expect(heard).toEqual([{ sessionId: 'title-session-test', connectionSlug: 'no-such-connection', model: 'small-model', tokens, costUsd: 0.004 }]);
    agent.destroy();
  });

  it("Claude: the SDK's result says it, and every message goes on unchanged", async () => {
    setSideUsageListener((usage) => heard.push(usage));
    const messages = [
      { type: 'assistant', message: { content: [] } },
      { type: 'result', subtype: 'error_max_turns', usage: { input_tokens: 12, output_tokens: 30, cache_read_input_tokens: 100, cache_creation_input_tokens: null }, total_cost_usd: 0.02 },
    ];
    async function* stream() { yield* messages; }
    const passed: unknown[] = [];
    for await (const message of withSideUsage(stream(), { session: { id: 's1' } }, 'claude-small')) passed.push(message);
    expect(passed).toEqual(messages);
    expect(heard).toEqual([{ sessionId: 's1', model: 'claude-small', tokens: { input: 12, output: 30, cacheRead: 100, cacheWrite: 0 }, costUsd: 0.02 }]);
  });

  it('a request that used nothing is no usage, and without a listener nothing happens', () => {
    const nothing = { input: 0, output: 0, cacheRead: 0, cacheWrite: 0 };
    reportSideUsage({}, 'm', { ...nothing, input: 5 }, 0.1);
    setSideUsageListener((usage) => heard.push(usage));
    reportSideUsage({}, 'm', nothing, 0);
    expect(heard).toEqual([]);
  });
});
