/**
 * Tests for ClaudeEventAdapter
 *
 * Tests the SDK message → AgentEvent conversion extracted from ClaudeAgent.
 * Each test provides mock SDKMessage objects and verifies the AgentEvents produced.
 */
import { describe, it, expect, beforeEach } from 'bun:test';
import { ClaudeEventAdapter, DETACHED_TOOL_CALL_RESULT, buildWindowsSkillsDirError, claudeRetryLine, type ClaudeAdapterCallbacks } from '../backend/claude/event-adapter.ts';
import type { AgentEvent } from '@nexgile/core/types';

// Helper: create default callbacks
function createCallbacks(overrides?: Partial<ClaudeAdapterCallbacks>): ClaudeAdapterCallbacks {
  return {
    onDebug: undefined,
    mapSDKError: async (errorCode) => ({
      type: 'typed_error' as const,
      error: {
        code: 'unknown_error',
        title: 'Test Error',
        message: `Mock error for ${errorCode}`,
        details: [],
        actions: [],
        canRetry: false,
      },
    }),
    ...overrides,
  };
}

describe('ClaudeEventAdapter', () => {
  let adapter: ClaudeEventAdapter;

  beforeEach(() => {
    adapter = new ClaudeEventAdapter(createCallbacks());
    adapter.startTurn();
  });

  describe('stream_event: message_start', () => {
    it('should capture turn ID from message_start', async () => {
      const events = await adapter.adapt({
        type: 'stream_event',
        event: {
          type: 'message_start',
          message: { id: 'msg-123' },
        },
        parent_tool_use_id: null,
        session_id: 'sess-1',
      } as any);

      // No events emitted for message_start itself
      expect(events).toHaveLength(0);

      // Subsequent events should include the turn ID
      const textEvents = await adapter.adapt({
        type: 'stream_event',
        event: {
          type: 'content_block_delta',
          delta: { type: 'text_delta', text: 'hello' },
        },
        parent_tool_use_id: null,
        session_id: 'sess-1',
      } as any);

      expect(textEvents).toHaveLength(1);
      expect(textEvents[0]).toMatchObject({
        type: 'text_delta',
        text: 'hello',
        turnId: 'msg-123',
      });
    });
  });

  describe('stream_event: text_delta', () => {
    it('should emit text_delta for content_block_delta', async () => {
      const events = await adapter.adapt({
        type: 'stream_event',
        event: {
          type: 'content_block_delta',
          delta: { type: 'text_delta', text: 'Hello world' },
        },
        parent_tool_use_id: null,
        session_id: 'sess-1',
      } as any);

      expect(events).toHaveLength(1);
      expect(events[0]).toMatchObject({
        type: 'text_delta',
        text: 'Hello world',
      });
    });

    it('should include parentToolUseId from SDK message', async () => {
      const events = await adapter.adapt({
        type: 'stream_event',
        event: {
          type: 'content_block_delta',
          delta: { type: 'text_delta', text: 'nested' },
        },
        parent_tool_use_id: 'task-001',
        session_id: 'sess-1',
      } as any);

      expect(events[0]).toMatchObject({
        type: 'text_delta',
        parentToolUseId: 'task-001',
      });
    });
  });

  describe('stream_event: message_delta (text_complete)', () => {
    it('should emit text_complete when message_delta arrives with pending text', async () => {
      // First: assistant message sets pending text
      await adapter.adapt({
        type: 'assistant',
        message: {
          content: [{ type: 'text', text: 'Final answer' }],
          usage: { input_tokens: 100, cache_read_input_tokens: 0, cache_creation_input_tokens: 0 },
        },
        parent_tool_use_id: null,
        session_id: 'sess-1',
        isReplay: false,
      } as any);

      // Then: message_delta triggers text_complete
      const events = await adapter.adapt({
        type: 'stream_event',
        event: {
          type: 'message_delta',
          delta: { stop_reason: 'end_turn' },
        },
        parent_tool_use_id: null,
        session_id: 'sess-1',
      } as any);

      const textComplete = events.find(e => e.type === 'text_complete');
      expect(textComplete).toBeDefined();
      expect(textComplete).toMatchObject({
        type: 'text_complete',
        text: 'Final answer',
        isIntermediate: false,
      });
    });

    it('should set isIntermediate=true when stop_reason is tool_use', async () => {
      await adapter.adapt({
        type: 'assistant',
        message: {
          content: [{ type: 'text', text: 'Let me check...' }],
          usage: { input_tokens: 50, cache_read_input_tokens: 0, cache_creation_input_tokens: 0 },
        },
        parent_tool_use_id: null,
        session_id: 'sess-1',
        isReplay: false,
      } as any);

      const events = await adapter.adapt({
        type: 'stream_event',
        event: {
          type: 'message_delta',
          delta: { stop_reason: 'tool_use' },
        },
        parent_tool_use_id: null,
        session_id: 'sess-1',
      } as any);

      const textComplete = events.find(e => e.type === 'text_complete');
      expect(textComplete).toMatchObject({
        isIntermediate: true,
      });
    });
  });

  describe('assistant message', () => {
    it('should skip replayed messages', async () => {
      const events = await adapter.adapt({
        type: 'assistant',
        message: {
          content: [{ type: 'text', text: 'replayed' }],
          usage: { input_tokens: 100, cache_read_input_tokens: 0, cache_creation_input_tokens: 0 },
        },
        parent_tool_use_id: null,
        session_id: 'sess-1',
        isReplay: true,
      } as any);

      expect(events).toHaveLength(0);
    });

    it('should emit usage_update for non-sidechain messages', async () => {
      const events = await adapter.adapt({
        type: 'assistant',
        message: {
          content: [],
          usage: {
            input_tokens: 1000,
            cache_read_input_tokens: 500,
            cache_creation_input_tokens: 200,
          },
        },
        parent_tool_use_id: null,
        session_id: 'sess-1',
        isReplay: false,
      } as any);

      const usageEvent = events.find(e => e.type === 'usage_update');
      expect(usageEvent).toBeDefined();
      expect(usageEvent).toMatchObject({
        type: 'usage_update',
        usage: {
          inputTokens: 1700, // 1000 + 500 + 200
        },
      });
    });

    it('should prefer SDK structured context_usage for occupancy when present', async () => {
      const events = await adapter.adapt({
        type: 'assistant',
        context_usage: {
          total_tokens: 419_000,
          raw_max_tokens: 200_000,
          percentage: 210,
          over_limit: { tokens_over: 219_000, kind: 'compaction_window' },
        },
        message: {
          content: [],
          usage: { input_tokens: 1000, cache_read_input_tokens: 0, cache_creation_input_tokens: 0 },
        },
        parent_tool_use_id: null,
        session_id: 'sess-1',
        isReplay: false,
      } as any);

      expect(events.find(e => e.type === 'context_usage')).toEqual({
        type: 'context_usage',
        contextUsage: {
          usedTokens: 419_000,
          limitTokens: 200_000,
          limitKind: 'compaction',
          isEstimate: true,
          isStale: false,
          canCompact: true,
        },
      });
    });

    it('counts what the turn costs while it runs, each request once, sub-agents too (#2352)', async () => {
      const { claudeListPrice } = await import('../backend/claude/requests-so-far.ts');
      const model = 'claude-haiku-4-5-20251001';
      const price = claudeListPrice(`us.anthropic.${model}-v1:0`)!;
      expect(price).toEqual(claudeListPrice(`${model}[1m]`)!);
      expect(price.output).toBeGreaterThan(price.input);
      expect(claudeListPrice('claude-sonnet-5-6@20260901')).toEqual(claudeListPrice('claude-sonnet-5-6')!);
      expect(claudeListPrice('somebody-elses-model')).toBeUndefined();
      const usd = (input: number, output: number, cacheRead = 0) => (input * price.input + output * price.output + cacheRead * price.cacheRead) / 1_000_000;
      const said = async (message: unknown) => (await adapter.adapt(message as any)).filter(e => e.type === 'usage_update');
      const stream = (event: unknown, parent: string | null = null) => ({ type: 'stream_event', event, parent_tool_use_id: parent, session_id: 'sess-1' });
      const answer = (id: string, usage: object, parent: string | null = null) =>
        ({ type: 'assistant', message: { id, model, content: [], usage: { cache_read_input_tokens: 0, cache_creation_input_tokens: 0, ...usage } }, parent_tool_use_id: parent, session_id: 'sess-1' });

      await said(stream({ type: 'message_start', message: { id: 'msg_1' } }));
      const [first] = await said(answer('msg_1', { input_tokens: 1_000_000, output_tokens: 1 }));
      expect(first).toMatchObject({ requestId: 'msg_1', turn: { isEstimate: true, inputTokens: 1_000_000 } });
      // the same request again, now with the length of its answer
      const [whole] = await said(stream({ type: 'message_delta', delta: { stop_reason: 'tool_use' }, usage: { output_tokens: 100_000 } }));
      expect(whole).toMatchObject({ requestId: 'msg_1', usage: { inputTokens: 1_000_000 }, turn: { outputTokens: 100_000 } });
      expect(whole!.type === 'usage_update' && whole!.turn!.costUsd).toBeCloseTo(usd(1_000_000, 100_000), 6);
      // a sub-agent's request is paid for as well, and says whose it is
      const [below] = await said(answer('msg_2', { input_tokens: 10_000, output_tokens: 2_000 }, 'task-1'));
      expect(below).toMatchObject({ requestId: 'msg_2', parentToolUseId: 'task-1', usage: { inputTokens: 1_000_000 }, turn: { billedTokens: { input: 1_000_000, output: 100_000 } } });
      expect(below!.type === 'usage_update' && below!.turn!.costUsd).toBeCloseTo(usd(1_010_000, 102_000), 6);
      // two of them write at the same time: each length belongs to its own request
      await said(answer('msg_5', { input_tokens: 0, output_tokens: 0 }, 'task-1'));
      await said(answer('msg_6', { input_tokens: 0, output_tokens: 0 }, 'task-2'));
      await said(stream({ type: 'message_start', message: { id: 'msg_5' } }, 'task-1'));
      await said(stream({ type: 'message_start', message: { id: 'msg_6' } }, 'task-2'));
      const [one] = await said(stream({ type: 'message_delta', delta: {}, usage: { output_tokens: 3_000 } }, 'task-1'));
      const [other] = await said(stream({ type: 'message_delta', delta: {}, usage: { output_tokens: 1_000 } }, 'task-2'));
      expect([one, other].map(e => (e?.type === 'usage_update' ? [e.requestId, e.parentToolUseId] : null))).toEqual([['msg_5', 'task-1'], ['msg_6', 'task-2']]);
      expect(other!.type === 'usage_update' && other!.turn!.costUsd).toBeCloseTo(usd(1_010_000, 106_000), 6);
      const [second] = await said(answer('msg_3', { input_tokens: 100, cache_read_input_tokens: 1_000_000, output_tokens: 0 }));
      expect(second!.type === 'usage_update' && second!.turn!.costUsd).toBeCloseTo(usd(1_010_100, 106_000, 1_000_000), 6);
      // the next turn begins at nothing
      adapter.startTurn();
      const [next] = await said(answer('msg_4', { input_tokens: 100, output_tokens: 0 }));
      expect(next!.type === 'usage_update' && next!.turn!.costUsd).toBeCloseTo(usd(100, 0), 9);
    });

    it('a request so long that it costs more counts so while it runs, and the result says which tokens were in it (#2305)', async () => {
      const model = 'claude-haiku-5-5';
      const said = async (message: unknown) => (await adapter.adapt(message as any)).filter(e => e.type === 'usage_update');
      const answer = (id: string, usage: object, parent: string | null = null) =>
        ({ type: 'assistant', message: { id, model, content: [], usage: { cache_read_input_tokens: 0, cache_creation_input_tokens: 0, ...usage } }, parent_tool_use_id: parent, session_id: 'sess-1' });
      await said(answer('msg_1', { input_tokens: 50_000, output_tokens: 100 }));
      const [long] = await said(answer('msg_2', { input_tokens: 1_000, cache_read_input_tokens: 120_000, cache_creation_input_tokens: 10_000, cache_creation: { ephemeral_1h_input_tokens: 10_000 }, output_tokens: 200 }));
      const billedLong = [{ inputTokensAbove: 100_000, input: 1_000, output: 200, cacheRead: 120_000, cacheWrite: 10_000 }];
      expect(long).toMatchObject({ turn: { billedTokens: { input: 51_000, cacheRead: 120_000 }, billedLong } });
      // 0.10 and 0.50 for the first, 0.50, 2.50, 0.05 and, for an hour, 1.00 for the second
      expect(long!.type === 'usage_update' && long!.turn!.costUsd).toBeCloseTo((50_000 * 0.1 + 100 * 0.5 + 1_000 * 0.5 + 120_000 * 0.05 + 10_000 * 1 + 200 * 2.5) / 1_000_000, 9);
      const ended = (await adapter.adapt({ type: 'result', subtype: 'success', is_error: false, usage: { input_tokens: 51_000, output_tokens: 300, cache_read_input_tokens: 120_000, cache_creation_input_tokens: 10_000 }, total_cost_usd: 1, modelUsage: {}, session_id: 'sess-1' } as any)).find(e => e.type === 'complete');
      expect(ended).toMatchObject({ usage: { billedTokens: { input: 51_000 }, billedLong } });
    });

    it('should not emit usage_update for sidechain messages', async () => {
      const events = await adapter.adapt({
        type: 'assistant',
        message: {
          content: [],
          usage: { input_tokens: 100, cache_read_input_tokens: 0, cache_creation_input_tokens: 0 },
        },
        parent_tool_use_id: 'task-001', // sidechain
        session_id: 'sess-1',
        isReplay: false,
      } as any);

      const usageEvent = events.find(e => e.type === 'usage_update');
      expect(usageEvent).toBeUndefined();
    });

    it('should handle SDK errors via callback', async () => {
      const events = await adapter.adapt({
        type: 'assistant',
        error: 'rate_limit',
        message: { content: [], usage: {} },
        parent_tool_use_id: null,
        session_id: 'sess-1',
      } as any);

      expect(events).toHaveLength(1);
      expect(events[0]).toMatchObject({
        type: 'typed_error',
        error: {
          message: 'Mock error for rate_limit',
        },
      });
    });
  });

  describe('user message (tool results)', () => {
    it('shows a status instead of the model-directed placeholder for a detached call (SDK >=0.3.287)', async () => {
      await adapter.adapt({
        type: 'assistant',
        message: { content: [{ type: 'tool_use', id: 'toolu_wf', name: 'WebFetch', input: { url: 'https://example.com' } }], usage: {} },
        parent_tool_use_id: null,
        session_id: 'sess-1',
      } as any);
      const events = await adapter.adapt({
        type: 'user',
        message: { role: 'user', content: [{ type: 'tool_result', tool_use_id: 'toolu_wf', content: '[This call is still running. Its result will arrive in a later turn; never say you cancelled it.]' }] },
        tool_use_result: { detachedToolCall: true },
        parent_tool_use_id: null,
        session_id: 'sess-1',
      } as any);

      const result = events.find(e => e.type === 'tool_result');
      expect(result).toMatchObject({ type: 'tool_result', toolUseId: 'toolu_wf', result: DETACHED_TOOL_CALL_RESULT, isError: false });
    });

    it('should skip replayed user messages', async () => {
      const events = await adapter.adapt({
        type: 'user',
        tool_use_result: 'result data',
        parent_tool_use_id: null,
        session_id: 'sess-1',
        isReplay: true,
      } as any);

      expect(events).toHaveLength(0);
    });
  });

  describe('tool_progress', () => {
    it('should emit task_progress with elapsed time', async () => {
      const events = await adapter.adapt({
        type: 'tool_progress',
        tool_use_id: 'tool-1',
        tool_name: 'Task',
        parent_tool_use_id: 'parent-1',
        elapsed_time_seconds: 5.2,
        session_id: 'sess-1',
      } as any);

      const progressEvent = events.find(e => e.type === 'task_progress');
      expect(progressEvent).toBeDefined();
      expect(progressEvent).toMatchObject({
        type: 'task_progress',
        toolUseId: 'parent-1', // Uses parent_tool_use_id
        elapsedSeconds: 5.2,
      });
    });

    // SDK 0.3.280 sends a heartbeat every 30 s for a long tool; each one used to add a
    // "Running call_llm…" row that never finished.
    it('reports heartbeat progress on the running tool without adding a tool row', async () => {
      await adapter.adapt({
        type: 'assistant',
        message: { id: 'msg-1', content: [{ type: 'tool_use', id: 'toolu_1', name: 'mcp__session__call_llm', input: { prompt: 'x' } }] },
        parent_tool_use_id: null,
        session_id: 'sess-1',
      } as any);
      const events = await adapter.adapt({
        type: 'tool_progress',
        tool_use_id: 'toolu_1-heartbeat-0',
        tool_name: 'mcp__session__call_llm',
        parent_tool_use_id: 'toolu_1',
        elapsed_time_seconds: 30,
        session_id: 'sess-1',
      } as any);

      expect(events.filter(e => e.type === 'tool_start')).toEqual([]);
      expect(events.find(e => e.type === 'task_progress')).toMatchObject({ toolUseId: 'toolu_1', elapsedSeconds: 30 });
    });

    it('should use tool_use_id when no parent', async () => {
      const events = await adapter.adapt({
        type: 'tool_progress',
        tool_use_id: 'tool-1',
        tool_name: 'Bash',
        parent_tool_use_id: null,
        elapsed_time_seconds: 1.0,
        session_id: 'sess-1',
      } as any);

      const progressEvent = events.find(e => e.type === 'task_progress');
      expect(progressEvent).toMatchObject({
        toolUseId: 'tool-1',
      });
    });
  });

  describe('result', () => {
    it('should emit complete with usage on success', async () => {
      const events = await adapter.adapt({
        type: 'result',
        subtype: 'success',
        usage: {
          input_tokens: 1000,
          output_tokens: 500,
          cache_read_input_tokens: 200,
          cache_creation_input_tokens: 100,
        },
        total_cost_usd: 0.05,
        modelUsage: {
          'claude-opus': { contextWindow: 200000 },
        },
        session_id: 'sess-1',
      } as any);

      const completeEvent = events.find(e => e.type === 'complete');
      expect(completeEvent).toBeDefined();
      expect(completeEvent).toMatchObject({
        type: 'complete',
        usage: {
          outputTokens: 500,
          costUsd: 0.05,
          contextWindow: 200000,
        },
      });
    });

    it('reports the context window of the session agent\'s model, not of the CLI\'s helper model (COW-04)', async () => {
      await adapter.adapt({
        type: 'assistant',
        message: { model: 'claude-opus-4-8', content: [{ type: 'text', text: 'Hi' }], usage: { input_tokens: 10, cache_read_input_tokens: 0, cache_creation_input_tokens: 0 } },
        parent_tool_use_id: null,
        session_id: 'sess-1',
      } as any);
      const events = await adapter.adapt({
        type: 'result',
        subtype: 'success',
        usage: { input_tokens: 10, output_tokens: 5, cache_read_input_tokens: 0, cache_creation_input_tokens: 0 },
        total_cost_usd: 0.01,
        // The CLI's helper call came first; the 1M entry's model ran with 1M
        modelUsage: {
          'claude-opus-4-6': { outputTokens: 5, contextWindow: 200000 },
          'claude-opus-4-8': { outputTokens: 5, contextWindow: 1000000 },
        },
        session_id: 'sess-1',
      } as any);
      expect((events.find(e => e.type === 'complete') as any).usage.contextWindow).toBe(1000000);
    });

    it('reports the SDK running totals, subagent models included', async () => {
      const events = await adapter.adapt({
        type: 'result',
        subtype: 'success',
        usage: { input_tokens: 10, output_tokens: 500, cache_read_input_tokens: 0, cache_creation_input_tokens: 0 },
        total_cost_usd: 4.2,
        modelUsage: {
          'claude-opus-5-5[1m]': { outputTokens: 9000, contextWindow: 1000000 },
          'claude-sonnet-5-5': { outputTokens: 3000, contextWindow: 1000000 },
        },
        session_id: 'sess-1',
      } as any);

      const completeEvent = events.find(e => e.type === 'complete') as any;
      expect(completeEvent.usage.runningTotals).toEqual({ costUsd: 4.2, outputTokens: 12000 });
    });

    it('should emit error then complete on failure', async () => {
      const events = await adapter.adapt({
        type: 'result',
        subtype: 'error',
        errors: ['Something went wrong', 'Another error'],
        usage: {
          input_tokens: 100,
          output_tokens: 0,
          cache_read_input_tokens: 0,
          cache_creation_input_tokens: 0,
        },
        total_cost_usd: 0.01,
        modelUsage: {},
        session_id: 'sess-1',
      } as any);

      expect(events).toHaveLength(2);
      expect(events[0]).toMatchObject({
        type: 'error',
        message: 'Something went wrong, Another error',
      });
      expect(events[1]).toMatchObject({
        type: 'complete',
      });
    });

    it('should use lastAssistantUsage for accurate context display', async () => {
      // Send an assistant message first to capture per-message usage
      await adapter.adapt({
        type: 'assistant',
        message: {
          content: [{ type: 'text', text: 'test' }],
          usage: {
            input_tokens: 800,
            cache_read_input_tokens: 400,
            cache_creation_input_tokens: 100,
          },
        },
        parent_tool_use_id: null,
        session_id: 'sess-1',
        isReplay: false,
      } as any);

      // Now send result — should use the per-message usage, not cumulative
      const events = await adapter.adapt({
        type: 'result',
        subtype: 'success',
        usage: {
          input_tokens: 5000, // cumulative (should be ignored)
          output_tokens: 1000,
          cache_read_input_tokens: 2000,
          cache_creation_input_tokens: 500,
        },
        total_cost_usd: 0.10,
        modelUsage: {},
        session_id: 'sess-1',
      } as any);

      const completeEvent = events.find(e => e.type === 'complete') as any;
      // Should use lastAssistantUsage (800+400+100=1300), not cumulative (5000+2000+500=7500)
      expect(completeEvent.usage.inputTokens).toBe(1300);
      expect(completeEvent.usage.cacheReadTokens).toBe(400);
      expect(completeEvent.usage.cacheCreationTokens).toBe(100);
    });
  });

  describe('system', () => {
    it('should capture sdkTools from init message', async () => {
      await adapter.adapt({
        type: 'system',
        subtype: 'init',
        tools: ['Read', 'Write', 'Bash'],
        session_id: 'sess-1',
      } as any);

      expect(adapter.sdkTools).toEqual(['Read', 'Write', 'Bash']);
    });

    it('maps api_retry to a retry backoff with what failed and the attempt, ended by the retried reply (THR-09)', async () => {
      const backoff = await adapter.adapt({
        type: 'system', subtype: 'api_retry', attempt: 2, max_retries: 10, retry_delay_ms: 4_600, error_status: 429, error: 'rate_limit', session_id: 'sess-1',
      } as any);
      expect(backoff).toEqual([{ type: 'retry', phase: 'backoff', message: 'Rate limited (429). Retrying in 5s (attempt 2/10)...' }]);
      // Another system message does not end it; the retried request's first message does.
      expect(await adapter.adapt({ type: 'system', subtype: 'status', status: null, session_id: 'sess-1' } as any)).toEqual([]);
      const next = await adapter.adapt({ type: 'stream_event', event: { type: 'message_start', message: { id: 'm1' } }, session_id: 'sess-1' } as any);
      expect(next[0]).toEqual({ type: 'retry', phase: 'end' });
      expect((await adapter.adapt({ type: 'stream_event', event: { type: 'message_stop' }, session_id: 'sess-1' } as any)).some(e => e.type === 'retry')).toBe(false);
    });

    it('names a connection error or a missing response in the retry line (THR-09)', () => {
      expect(claudeRetryLine({ attempt: 1, max_retries: 10, retry_delay_ms: 500, error_status: null, error: 'unknown' })).toBe('Connection error. Retrying in 1s (attempt 1/10)...');
      expect(claudeRetryLine({ attempt: 1, max_retries: 1, retry_delay_ms: 0, error_status: null, error: 'unknown', no_response: { waited_ms: 1, retry_wait_ms: 2 } })).toBe('No response from the API. Retrying (attempt 1/1)...');
      expect(claudeRetryLine({ attempt: 3, error_status: 529, error: 'overloaded' })).toBe('The model is overloaded (529). Retrying (attempt 3)...');
    });

    it('should emit occupancy and info for automatic compact_boundary', async () => {
      const events = await adapter.adapt({
        type: 'system',
        subtype: 'compact_boundary',
        compact_metadata: { trigger: 'auto', pre_tokens: 50_000, post_tokens: 8_000 },
        session_id: 'sess-1',
      } as any);

      expect(events).toHaveLength(2);
      expect(events[0]).toMatchObject({
        type: 'context_usage',
        contextUsage: { usedTokens: 8_000, isStale: false },
      });
      expect(events[1]).toMatchObject({
        type: 'info',
        message: 'Compacted Conversation',
        compactionTrigger: 'auto',
      });
    });

    it('should emit status for compacting', async () => {
      const events = await adapter.adapt({
        type: 'system',
        subtype: 'status',
        status: 'compacting',
        session_id: 'sess-1',
      } as any);

      expect(events).toHaveLength(1);
      expect(events[0]).toMatchObject({
        type: 'status',
        message: 'Compacting conversation...',
      });
    });

    it('should emit task_completed for task_notification', async () => {
      adapter.startTurn();
      const events = await adapter.adapt({
        type: 'system',
        subtype: 'task_notification',
        task_id: 'agent-abc123',
        status: 'completed',
        output_file: '/tmp/task-output.txt',
        summary: 'Found 3 matching files',
        session_id: 'sess-1',
      } as any);

      expect(events).toHaveLength(1);
      expect(events[0]).toMatchObject({
        type: 'task_completed',
        taskId: 'agent-abc123',
        status: 'completed',
        outputFile: '/tmp/task-output.txt',
        summary: 'Found 3 matching files',
      });
    });

    it('should handle task_notification with failed status', async () => {
      adapter.startTurn();
      const events = await adapter.adapt({
        type: 'system',
        subtype: 'task_notification',
        task_id: 'agent-xyz',
        status: 'failed',
        output_file: '/tmp/task-error.txt',
        summary: 'Task failed with error',
        session_id: 'sess-1',
      } as any);

      expect(events).toHaveLength(1);
      expect(events[0]).toMatchObject({
        type: 'task_completed',
        taskId: 'agent-xyz',
        status: 'failed',
      });
    });

    it('should handle task_notification with stopped status', async () => {
      adapter.startTurn();
      const events = await adapter.adapt({
        type: 'system',
        subtype: 'task_notification',
        task_id: 'agent-stopped',
        status: 'stopped',
        summary: 'User stopped the task',
        session_id: 'sess-1',
      } as any);

      expect(events).toHaveLength(1);
      expect(events[0]).toMatchObject({
        type: 'task_completed',
        taskId: 'agent-stopped',
        status: 'stopped',
      });
    });

    it('should skip task_notification with missing task_id', async () => {
      adapter.startTurn();
      const events = await adapter.adapt({
        type: 'system',
        subtype: 'task_notification',
        // task_id intentionally missing
        status: 'completed',
        session_id: 'sess-1',
      } as any);

      expect(events).toHaveLength(0);
    });

    it('should default to completed for unknown task_notification status', async () => {
      adapter.startTurn();
      const events = await adapter.adapt({
        type: 'system',
        subtype: 'task_notification',
        task_id: 'agent-unknown',
        status: 'some_future_status',
        session_id: 'sess-1',
      } as any);

      expect(events).toHaveLength(1);
      expect(events[0]).toMatchObject({
        type: 'task_completed',
        taskId: 'agent-unknown',
        status: 'completed', // defaults to completed for unknown statuses
      });
    });
  });

  describe('auth_status', () => {
    it('should emit error for auth errors', async () => {
      const events = await adapter.adapt({
        type: 'auth_status',
        error: 'token expired',
        session_id: 'sess-1',
      } as any);

      expect(events).toHaveLength(1);
      expect(events[0]).toMatchObject({
        type: 'error',
        message: 'Auth error: token expired. Try running /auth to re-authenticate.',
      });
    });

    it('should not emit events when no auth error', async () => {
      const events = await adapter.adapt({
        type: 'auth_status',
        error: null,
        session_id: 'sess-1',
      } as any);

      expect(events).toHaveLength(0);
    });
  });

  describe('flushPending', () => {
    it('should flush pending text', async () => {
      // Set pending text via assistant message
      await adapter.adapt({
        type: 'assistant',
        message: {
          content: [{ type: 'text', text: 'unflushed text' }],
          usage: { input_tokens: 10, cache_read_input_tokens: 0, cache_creation_input_tokens: 0 },
        },
        parent_tool_use_id: null,
        session_id: 'sess-1',
        isReplay: false,
      } as any);

      const flushed = adapter.flushPending();
      expect(flushed).toMatchObject({
        type: 'text_complete',
        text: 'unflushed text',
        isIntermediate: false,
      });

      // Second flush should return null
      expect(adapter.flushPending()).toBeNull();
    });

    it('should return null when nothing pending', () => {
      expect(adapter.flushPending()).toBeNull();
    });
  });

  describe('unknown message types', () => {
    it('should log and return empty for unknown types', async () => {
      const debugMessages: string[] = [];
      const adapter = new ClaudeEventAdapter(createCallbacks({
        onDebug: (msg) => debugMessages.push(msg),
      }));
      adapter.startTurn();

      const events = await adapter.adapt({
        type: 'unknown_type',
        session_id: 'sess-1',
      } as any);

      expect(events).toHaveLength(0);
      expect(debugMessages.some(m => m.includes('Unhandled SDK message type'))).toBe(true);
    });
  });

  describe('tool start dedup across stream + assistant messages', () => {
    it('should re-emit tool_start with complete input when assistant follows stream', async () => {
      // Stream event arrives first with content_block_start (empty input)
      const streamEvents = await adapter.adapt({
        type: 'stream_event',
        event: {
          type: 'content_block_start',
          content_block: { type: 'tool_use', id: 'tool-dup-1', name: 'Read', input: {} },
        },
        parent_tool_use_id: null,
        session_id: 'sess-1',
      } as any);

      const streamToolStarts = streamEvents.filter(e => e.type === 'tool_start');
      expect(streamToolStarts).toHaveLength(1);
      expect(streamToolStarts[0]).toMatchObject({ toolUseId: 'tool-dup-1', toolName: 'Read', input: {} });

      // Full assistant message arrives with same tool + complete input
      const assistantEvents = await adapter.adapt({
        type: 'assistant',
        message: {
          content: [{ type: 'tool_use', id: 'tool-dup-1', name: 'Read', input: { file_path: '/test' } }],
          usage: { input_tokens: 100, cache_read_input_tokens: 0, cache_creation_input_tokens: 0 },
        },
        parent_tool_use_id: null,
        session_id: 'sess-1',
        isReplay: false,
      } as any);

      // Should re-emit with complete input (update mechanism for UI)
      const assistantToolStarts = assistantEvents.filter(e => e.type === 'tool_start');
      expect(assistantToolStarts).toHaveLength(1);
      expect(assistantToolStarts[0]).toMatchObject({
        toolUseId: 'tool-dup-1',
        toolName: 'Read',
        input: { file_path: '/test' },
      });
    });

    it('should not re-emit when assistant has no new input', async () => {
      // Stream with empty input
      await adapter.adapt({
        type: 'stream_event',
        event: {
          type: 'content_block_start',
          content_block: { type: 'tool_use', id: 'tool-noinput-1', name: 'Read', input: {} },
        },
        parent_tool_use_id: null,
        session_id: 'sess-1',
      } as any);

      // Assistant also has empty input (same as stream)
      const events = await adapter.adapt({
        type: 'assistant',
        message: {
          content: [{ type: 'tool_use', id: 'tool-noinput-1', name: 'Read', input: {} }],
          usage: { input_tokens: 50, cache_read_input_tokens: 0, cache_creation_input_tokens: 0 },
        },
        parent_tool_use_id: null,
        session_id: 'sess-1',
        isReplay: false,
      } as any);

      // No re-emit because input is still empty
      const toolStarts = events.filter(e => e.type === 'tool_start');
      expect(toolStarts).toHaveLength(0);
    });

    it('should handle multiple tools: re-emit known + emit new', async () => {
      // Stream for tool-a (empty input)
      await adapter.adapt({
        type: 'stream_event',
        event: {
          type: 'content_block_start',
          content_block: { type: 'tool_use', id: 'tool-a', name: 'Read', input: {} },
        },
        parent_tool_use_id: null,
        session_id: 'sess-1',
      } as any);

      // Assistant with tool-a (complete input) + tool-b (new)
      const events = await adapter.adapt({
        type: 'assistant',
        message: {
          content: [
            { type: 'tool_use', id: 'tool-a', name: 'Read', input: { file_path: '/a' } },
            { type: 'tool_use', id: 'tool-b', name: 'Grep', input: { pattern: 'x' } },
          ],
          usage: { input_tokens: 100, cache_read_input_tokens: 0, cache_creation_input_tokens: 0 },
        },
        parent_tool_use_id: null,
        session_id: 'sess-1',
        isReplay: false,
      } as any);

      // tool-a re-emitted with complete input + tool-b is new
      const toolStarts = events.filter(e => e.type === 'tool_start');
      expect(toolStarts).toHaveLength(2);
      expect(toolStarts[0]).toMatchObject({ toolUseId: 'tool-a', input: { file_path: '/a' } });
      expect(toolStarts[1]).toMatchObject({ toolUseId: 'tool-b', input: { pattern: 'x' } });
    });
  });

  describe('activeParentTools lifecycle', () => {
    it('should track Task tools and remove them on result', async () => {
      // Task tool start via assistant message
      await adapter.adapt({
        type: 'assistant',
        message: {
          content: [{ type: 'tool_use', id: 'task-parent-1', name: 'Task', input: { prompt: 'research' } }],
          usage: { input_tokens: 100, cache_read_input_tokens: 0, cache_creation_input_tokens: 0 },
        },
        parent_tool_use_id: null,
        session_id: 'sess-1',
        isReplay: false,
      } as any);

      expect(adapter.getActiveParentTools().has('task-parent-1')).toBe(true);

      // Task tool result via user message
      await adapter.adapt({
        type: 'user',
        message: {
          content: [{
            type: 'tool_result',
            tool_use_id: 'task-parent-1',
            content: 'Done',
          }],
        },
        parent_tool_use_id: null,
        session_id: 'sess-1',
        isReplay: false,
      } as any);

      expect(adapter.getActiveParentTools().has('task-parent-1')).toBe(false);
    });

    it('should reset activeParentTools on new turn', async () => {
      await adapter.adapt({
        type: 'assistant',
        message: {
          content: [{ type: 'tool_use', id: 'task-reset-1', name: 'Task', input: {} }],
          usage: { input_tokens: 50, cache_read_input_tokens: 0, cache_creation_input_tokens: 0 },
        },
        parent_tool_use_id: null,
        session_id: 'sess-1',
        isReplay: false,
      } as any);

      expect(adapter.getActiveParentTools().size).toBe(1);

      adapter.startTurn();
      expect(adapter.getActiveParentTools().size).toBe(0);
    });
  });

  describe('toolIndex: tool_start → tool_result matching', () => {
    it('should match tool_result to previously started tool via toolIndex', async () => {
      // Step 1: tool_start via stream event
      await adapter.adapt({
        type: 'stream_event',
        event: {
          type: 'content_block_start',
          content_block: { type: 'tool_use', id: 'bash-1', name: 'Bash', input: {} },
        },
        parent_tool_use_id: null,
        session_id: 'sess-1',
      } as any);

      // Step 2: assistant message confirms tool (deduped)
      await adapter.adapt({
        type: 'assistant',
        message: {
          content: [{ type: 'tool_use', id: 'bash-1', name: 'Bash', input: { command: 'ls' } }],
          usage: { input_tokens: 100, cache_read_input_tokens: 0, cache_creation_input_tokens: 0 },
        },
        parent_tool_use_id: null,
        session_id: 'sess-1',
        isReplay: false,
      } as any);

      // Step 3: user message with tool result
      const resultEvents = await adapter.adapt({
        type: 'user',
        message: {
          content: [{
            type: 'tool_result',
            tool_use_id: 'bash-1',
            content: 'file1.txt\nfile2.txt',
          }],
        },
        parent_tool_use_id: null,
        session_id: 'sess-1',
        isReplay: false,
      } as any);

      const toolResult = resultEvents.find(e => e.type === 'tool_result');
      expect(toolResult).toBeDefined();
      expect(toolResult).toMatchObject({
        type: 'tool_result',
        toolUseId: 'bash-1',
        toolName: 'Bash',
      });
    });

    it('should handle full multi-tool sequence: start → result → start → result', async () => {
      // Tool 1 start
      await adapter.adapt({
        type: 'assistant',
        message: {
          content: [
            { type: 'text', text: 'Let me read the file.' },
            { type: 'tool_use', id: 'read-1', name: 'Read', input: { file_path: '/test.ts' } },
          ],
          usage: { input_tokens: 100, cache_read_input_tokens: 0, cache_creation_input_tokens: 0 },
        },
        parent_tool_use_id: null,
        session_id: 'sess-1',
        isReplay: false,
      } as any);

      // Tool 1 result
      const result1Events = await adapter.adapt({
        type: 'user',
        message: {
          content: [{
            type: 'tool_result',
            tool_use_id: 'read-1',
            content: 'file contents here',
          }],
        },
        parent_tool_use_id: null,
        session_id: 'sess-1',
        isReplay: false,
      } as any);

      expect(result1Events.find(e => e.type === 'tool_result')).toMatchObject({
        toolUseId: 'read-1',
        toolName: 'Read',
      });

      // Tool 2 start
      await adapter.adapt({
        type: 'assistant',
        message: {
          content: [
            { type: 'text', text: 'Now let me search.' },
            { type: 'tool_use', id: 'grep-1', name: 'Grep', input: { pattern: 'TODO' } },
          ],
          usage: { input_tokens: 200, cache_read_input_tokens: 0, cache_creation_input_tokens: 0 },
        },
        parent_tool_use_id: null,
        session_id: 'sess-1',
        isReplay: false,
      } as any);

      // Tool 2 result
      const result2Events = await adapter.adapt({
        type: 'user',
        message: {
          content: [{
            type: 'tool_result',
            tool_use_id: 'grep-1',
            content: 'found 3 matches',
          }],
        },
        parent_tool_use_id: null,
        session_id: 'sess-1',
        isReplay: false,
      } as any);

      expect(result2Events.find(e => e.type === 'tool_result')).toMatchObject({
        toolUseId: 'grep-1',
        toolName: 'Grep',
      });
    });
  });
});

describe('buildWindowsSkillsDirError', () => {
  it('should detect Windows ENOENT skills directory error', () => {
    const result = buildWindowsSkillsDirError(
      "ENOENT: no such file or directory, scandir 'C:\\ProgramData\\ClaudeCode\\.claude\\skills'"
    );

    expect(result).not.toBeNull();
    expect(result!.type).toBe('typed_error');
    expect(result!.error.title).toBe('Windows Setup Required');
    expect(result!.error.message).toContain('C:\\ProgramData\\ClaudeCode\\.claude\\skills');
  });

  it('should return null for non-matching errors', () => {
    expect(buildWindowsSkillsDirError('Connection refused')).toBeNull();
    expect(buildWindowsSkillsDirError('ENOENT: no such file, /tmp/other')).toBeNull();
  });
});

describe('ClaudeEventAdapter manual compaction flag', () => {
  it('reports a requested manual compaction until the next turn starts (#1058)', () => {
    const adapter = new ClaudeEventAdapter(createCallbacks());
    adapter.startTurn();
    expect(adapter.isManualCompactionRequested()).toBe(false);
    adapter.expectManualCompaction();
    expect(adapter.isManualCompactionRequested()).toBe(true);
    adapter.startTurn();
    expect(adapter.isManualCompactionRequested()).toBe(false);
  });
});
