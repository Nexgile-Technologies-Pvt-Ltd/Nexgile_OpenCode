import { describe, expect, it } from 'bun:test';
import { HIDDEN_WORK_TOLD_EVERY_MS, ModelPulse } from '../model-pulse.ts';
import { PiEventAdapter } from '../pi/event-adapter.ts';
import { ClaudeEventAdapter } from '../claude/event-adapter.ts';

const said = (message: string) => ({ type: 'status', message, statusType: 'model_at_work' });

describe('ModelPulse', () => {
  it('says nothing about a short step, and speaks again while a long one lasts', () => {
    const pulse = new ModelPulse();
    expect(pulse.piece('writing', 1000)).toBeUndefined();
    expect(pulse.piece('writing', 1000 + HIDDEN_WORK_TOLD_EVERY_MS - 1)).toBeUndefined();
    expect(pulse.piece('writing', 1000 + HIDDEN_WORK_TOLD_EVERY_MS)).toEqual(said('writing') as never);
    expect(pulse.piece('writing', 1001 + HIDDEN_WORK_TOLD_EVERY_MS)).toBeUndefined();
    expect(pulse.piece('writing', 1000 + 2 * HIDDEN_WORK_TOLD_EVERY_MS)).toEqual(said('writing') as never);
    expect(pulse.end()).toEqual(said('') as never);
    expect(pulse.end()).toBeUndefined();
  });

  it('starts again when thinking turns into writing', () => {
    const pulse = new ModelPulse();
    pulse.piece('thinking', 0);
    expect(pulse.piece('writing', HIDDEN_WORK_TOLD_EVERY_MS)).toBeUndefined();
    expect(pulse.end()).toBeUndefined();
  });
});

/** Runs `step` as if so much time had passed since the test began. */
function later<T>(ms: number, step: () => T): T {
  const real = Date.now;
  const now = real() + ms;
  Date.now = () => now;
  try {
    return step();
  } finally {
    Date.now = real;
  }
}

describe('what the chat hears of a model that writes a long tool call', () => {
  it('Pi: that it writes, then the step, and an empty turn stays an empty turn', () => {
    const adapter = new PiEventAdapter();
    adapter.startTurn();
    const send = (event: unknown) => [...adapter.adaptEvent(event as never)] as Array<{ type: string }>;
    const piece = () => send({ type: 'message_update', assistantMessageEvent: { type: 'toolcall_delta', contentIndex: 0, delta: '{"content":"' } });
    expect(piece()).toEqual([]);
    expect(later(HIDDEN_WORK_TOLD_EVERY_MS + 1, piece)).toEqual([said('writing')]);
    const ended = send({ type: 'message_end', message: { role: 'assistant', stopReason: 'stop', content: [] } });
    expect(ended[0]).toEqual(said(''));
    expect(send({ type: 'agent_end' }).map(event => event.type)).toEqual(['typed_error', 'complete']);
  });

  it('Claude: that it thinks, until its first word', async () => {
    const adapter = new ClaudeEventAdapter({ mapSDKError: async () => { throw new Error('not asked') } });
    adapter.startTurn();
    const send = (event: unknown) => adapter.adapt({ type: 'stream_event', event, parent_tool_use_id: null } as never);
    const thought = () => send({ type: 'content_block_delta', delta: { type: 'thinking_delta', thinking: 'hm' } });
    expect(await thought()).toEqual([]);
    expect(await later(HIDDEN_WORK_TOLD_EVERY_MS + 1, thought)).toEqual([said('thinking')] as never);
    expect((await send({ type: 'content_block_delta', delta: { type: 'text_delta', text: 'So' } }))[0]).toEqual(said('') as never);
  });
});
