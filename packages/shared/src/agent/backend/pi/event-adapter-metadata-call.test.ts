/**
 * DeepSeek calls `_displayName`, a field of every tool's arguments, as if it were a tool. Nothing runs and the
 * interceptor tells the model so; the chat showed "Used _displayName, 1 failed" for it.
 */
import { describe, it, expect } from 'bun:test';
import { PiEventAdapter } from './event-adapter.ts';

const start = (id: string, toolName: string, args = {}) => ({ type: 'tool_execution_start', toolCallId: id, toolName, args });
const end = (id: string, toolName: string, text: string, isError = false) => ({ type: 'tool_execution_end', toolCallId: id, toolName, isError, result: { content: [{ type: 'text', text }] } });

describe('PiEventAdapter: a call to a metadata field', () => {
  it('is not shown, and the call the model makes next is', () => {
    const adapter = new PiEventAdapter();
    adapter.startTurn();
    const seen = (event: unknown) => [...adapter.adaptEvent(event as never)].map(e => ({ type: e.type, name: (e as { toolName?: string }).toolName }));
    for (const name of ['_displayName', '_intent']) {
      expect(seen(start(name, name))).toEqual([]);
      expect(seen(end(name, name, `Tool ${name} not found`, true))).toEqual([]);
    }
    expect(seen(start('call_1', 'bash', { command: 'npm test' }))).toEqual([{ type: 'tool_start', name: 'Bash' }]);
    expect(seen(end('call_1', 'bash', 'ok'))).toMatchObject([{ type: 'tool_result' }]);
  });
});
