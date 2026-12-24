import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it } from 'bun:test';
import { mkdtempSync, rmSync } from 'node:fs';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { toolMetadataStore } from '../interceptor-common.ts';

type Interceptor = typeof import('../unified-network-interceptor.ts');
let mod: Interceptor;

const encoder = new TextEncoder();
const decoder = new TextDecoder();

async function run(processor: TransformStream<Uint8Array, Uint8Array>, chunks: string[]): Promise<string> {
  const input = new ReadableStream<Uint8Array>({
    start(controller) {
      for (const chunk of chunks) controller.enqueue(encoder.encode(chunk));
      controller.close();
    },
  });
  const reader = input.pipeThrough(processor).getReader();
  let out = '';
  while (true) {
    const { value, done } = await reader.read();
    if (done) break;
    if (value) out += decoder.decode(value, { stream: true });
  }
  return out + decoder.decode();
}

/** The `data:` payloads of an SSE text, parsed */
function events(out: string): any[] {
  return out.split('\n')
    .filter(line => line.startsWith('data: ') && line.slice(6).trim() !== '[DONE]')
    .map(line => JSON.parse(line.slice(6)));
}

const data = (payload: unknown) => `data: ${JSON.stringify(payload)}\n\n`;

// The request DeepSeek answered: Pi's bash tool, with the app's metadata fields first
const chatRequest = {
  tools: [
    {
      type: 'function',
      function: {
        name: 'bash',
        parameters: { type: 'object', properties: { _displayName: {}, _intent: {}, command: {}, timeout: {} }, required: ['_displayName', '_intent', 'command'] },
      },
    },
    {
      type: 'function',
      function: { name: 'mcp__db__get', parameters: { type: 'object', properties: { _displayName: {}, _intent: {}, _id: {}, id: {} } } },
    },
  ],
};

describe('a tool argument written with the metadata underscore (`_command`)', () => {
  let sessionDir: string;

  beforeAll(async () => {
    process.env.NEXGILE_INTERCEPTOR_DISABLE_AUTO_INSTALL = '1';
    mod = await import('../unified-network-interceptor.ts');
  });
  afterAll(() => {
    delete process.env.NEXGILE_INTERCEPTOR_DISABLE_AUTO_INSTALL;
  });
  beforeEach(() => {
    sessionDir = mkdtempSync(join(tmpdir(), 'interceptor-underscore-'));
    toolMetadataStore.setSessionDir(sessionDir);
  });
  afterEach(() => {
    toolMetadataStore._clearForTesting();
    rmSync(sessionDir, { recursive: true, force: true });
  });

  it('reads the tool property names of all three request shapes', () => {
    expect([...mod.toolPropertyNamesOf(chatRequest).get('bash')!]).toEqual(['_displayName', '_intent', 'command', 'timeout']);
    const anthropic = mod.toolPropertyNamesOf({ tools: [{ name: 'Bash', input_schema: { properties: { command: {} } } }] });
    expect([...anthropic.get('Bash')!]).toEqual(['command']);
    const responses = mod.toolPropertyNamesOf({ tools: [{ type: 'function', name: 'shell', parameters: { properties: { cmd: {} } } }] });
    expect([...responses.get('shell')!]).toEqual(['cmd']);
    expect(mod.toolPropertyNamesOf({}).size).toBe(0);
    expect(mod.toolPropertyNamesOf(null).size).toBe(0);
  });

  it('puts `_x` back as `x` only when the tool has `x`, has no `_x`, and the input has no `x`', () => {
    const props = mod.toolPropertyNamesOf(chatRequest);
    const input: Record<string, unknown> = { _command: 'npm audit --json', timeout: 120 };
    mod.restoreUnderscoredArgs(input, props.get('bash'));
    expect(input).toEqual({ command: 'npm audit --json', timeout: 120 });

    // The tool's own `_id` stays, and an `x` the input has is never overwritten
    const db: Record<string, unknown> = { _id: 'a1' };
    mod.restoreUnderscoredArgs(db, props.get('mcp__db__get'));
    expect(db).toEqual({ _id: 'a1' });
    const both: Record<string, unknown> = { command: 'ls', _command: 'rm -rf x' };
    mod.restoreUnderscoredArgs(both, props.get('bash'));
    expect(both).toEqual({ command: 'ls', _command: 'rm -rf x' });

    // A field the tool does not have, or an unknown tool, is left as it is
    const other: Record<string, unknown> = { _cwd: '/tmp' };
    mod.restoreUnderscoredArgs(other, props.get('bash'));
    mod.restoreUnderscoredArgs(other, props.get('nope'));
    expect(other).toEqual({ _cwd: '/tmp' });
  });

  it('Chat Completions (DeepSeek): the bash call reaches the tool with `command`', async () => {
    const args = JSON.stringify({ _displayName: 'Audit', _intent: 'Run the audit', _command: 'npm audit --json', timeout: 120 });
    const sse = [
      data({ choices: [{ index: 0, delta: { tool_calls: [{ index: 0, id: 'call_1', type: 'function', function: { name: 'bash', arguments: args.slice(0, 30) } }] } }] }),
      data({ choices: [{ index: 0, delta: { tool_calls: [{ index: 0, function: { arguments: args.slice(30) } }] } }] }),
      data({ choices: [{ index: 0, finish_reason: 'tool_calls', delta: {} }] }),
      'data: [DONE]\n\n',
    ];
    const out = await run(mod.createOpenAiSseStrippingStream(mod.toolPropertyNamesOf(chatRequest)), sse);
    const call = events(out).flatMap(e => e.choices?.[0]?.delta?.tool_calls ?? [])[0];
    expect(JSON.parse(call.function.arguments)).toEqual({ command: 'npm audit --json', timeout: 120 });

    // Without the request's tools nothing is renamed (as before)
    const plain = await run(mod.createOpenAiSseStrippingStream(), sse);
    const unchanged = events(plain).flatMap(e => e.choices?.[0]?.delta?.tool_calls ?? [])[0];
    expect(JSON.parse(unchanged.function.arguments)).toEqual({ _command: 'npm audit --json', timeout: 120 });
  });

  // DeepSeek called `_displayName` itself, 24 times in one task, each a failed row in the chat
  describe('a call to a metadata field instead of a tool', () => {
    const call = (index: number, id: string, name: string, args: string) => data({ choices: [{ index: 0, delta: { tool_calls: [{ index, id, type: 'function', function: { name, arguments: args } }] } }] });
    const end = [data({ choices: [{ index: 0, finish_reason: 'tool_calls', delta: {} }] }), 'data: [DONE]\n\n'];
    const names = (out: string) => events(out).flatMap(e => e.choices?.[0]?.delta?.tool_calls ?? []).map((c: any) => c.function.name);
    const tools = () => mod.toolPropertyNamesOf(chatRequest);

    it('is left out beside the calls the model meant', async () => {
      const out = await run(mod.createOpenAiSseStrippingStream(tools()), [
        call(0, 'call_0', '_displayName', '{}'),
        call(1, 'call_1', 'bash', JSON.stringify({ _displayName: 'List', _intent: 'List files', command: 'ls' })),
        call(2, 'call_2', '_intent', ''),
        ...end,
      ]);
      expect(names(out)).toEqual(['bash']);
      expect(events(out).at(-1).choices[0].finish_reason).toBe('tool_calls');
    });

    it('stays when it is the only call, so the turn goes on, and when a tool really has that name', async () => {
      expect(names(await run(mod.createOpenAiSseStrippingStream(tools()), [call(0, 'call_0', '_displayName', '{}'), ...end]))).toEqual(['_displayName']);
      const own = mod.toolPropertyNamesOf({ tools: [...chatRequest.tools, { type: 'function', function: { name: '_intent', parameters: { properties: { x: {} } } } }] });
      expect(names(await run(mod.createOpenAiSseStrippingStream(own), [call(0, 'c0', '_intent', '{"x":1}'), call(1, 'c1', 'bash', '{"command":"ls"}'), ...end]))).toEqual(['_intent', 'bash']);
    });

    it('its result tells the model to call the tool itself; other results stay as they are', () => {
      const body = {
        ...structuredClone(chatRequest),
        messages: [
          { role: 'user', content: 'Build it' },
          { role: 'assistant', content: null, tool_calls: [{ id: 'a', type: 'function', function: { name: '_displayName', arguments: '{}' } }] },
          { role: 'tool', tool_call_id: 'a', content: 'Tool _displayName not found' },
          { role: 'assistant', content: null, tool_calls: [{ id: 'b', type: 'function', function: { name: 'bash', arguments: '{"command":"ls"}' } }] },
          { role: 'tool', tool_call_id: 'b', content: 'main.go' },
        ],
      };
      const sent = mod.openAiAdapter.injectMetadataIntoHistory(body) as unknown as typeof body;
      expect(sent.messages.filter(m => m.role === 'tool').map(m => m.content)).toEqual([mod.METADATA_CALL_RESULT, 'main.go']);
    });
  });

  it('Anthropic: the restored input is what the tool gets', async () => {
    const tools = mod.toolPropertyNamesOf({ tools: [{ name: 'Bash', input_schema: { properties: { _displayName: {}, _intent: {}, command: {} } } }] });
    const sse = [
      'event: content_block_start\n',
      data({ type: 'content_block_start', index: 0, content_block: { type: 'tool_use', id: 'toolu_1', name: 'Bash' } }),
      'event: content_block_delta\n',
      data({ type: 'content_block_delta', index: 0, delta: { type: 'input_json_delta', partial_json: JSON.stringify({ _intent: 'List', _displayName: 'Ls', _command: 'ls' }) } }),
      'event: content_block_stop\n',
      data({ type: 'content_block_stop', index: 0 }),
    ];
    const out = await run(mod.createAnthropicSseStrippingStream(tools), sse);
    const delta = events(out).find(e => e.type === 'content_block_delta');
    expect(JSON.parse(delta.delta.partial_json)).toEqual({ command: 'ls' });
  });

  // DeepSeek called `dev_server` and Pi answered "Tool dev_server not found": Pi registers the
  // app's tools as `mcp__session__<name>`
  it('a bare app tool name is the session tool, only when no tool has that name', () => {
    const tools = mod.toolPropertyNamesOf({ tools: [
      { type: 'function', function: { name: 'mcp__session__dev_server', parameters: { properties: { action: {} } } } },
      { type: 'function', function: { name: 'read', parameters: { properties: { path: {} } } } },
      { type: 'function', function: { name: 'mcp__session__read', parameters: { properties: { x: {} } } } },
    ] });
    expect(mod.resolveToolCallName('dev_server', tools)).toBe('mcp__session__dev_server');
    expect(mod.resolveToolCallName('mcp__session__dev_server', tools)).toBe('mcp__session__dev_server');
    // A real tool of that name wins, and an unknown name stays for Pi to report
    expect(mod.resolveToolCallName('read', tools)).toBe('read');
    expect(mod.resolveToolCallName('nope', tools)).toBe('nope');
    expect(mod.resolveToolCallName('dev_server', undefined)).toBe('dev_server');
  });

  it('the bare name is corrected in each stream', async () => {
    const request = { tools: [{ type: 'function', function: { name: 'mcp__session__dev_server', parameters: { properties: { _displayName: {}, _intent: {}, action: {}, command: {} } } } }] };
    const tools = mod.toolPropertyNamesOf(request);
    const args = JSON.stringify({ _intent: 'Start', _displayName: 'Start', action: 'start', command: 'npm start' });

    const chat = await run(mod.createOpenAiSseStrippingStream(tools), [
      data({ choices: [{ index: 0, delta: { tool_calls: [{ index: 0, id: 'call_1', type: 'function', function: { name: 'dev_server', arguments: args } }] } }] }),
      data({ choices: [{ index: 0, finish_reason: 'tool_calls', delta: {} }] }),
      'data: [DONE]\n\n',
    ]);
    const call = events(chat).flatMap(e => e.choices?.[0]?.delta?.tool_calls ?? [])[0];
    expect(call.function.name).toBe('mcp__session__dev_server');
    expect(JSON.parse(call.function.arguments)).toEqual({ action: 'start', command: 'npm start' });

    const anthropic = await run(mod.createAnthropicSseStrippingStream(mod.toolPropertyNamesOf({ tools: [{ name: 'mcp__session__dev_server', input_schema: { properties: { action: {} } } }] })), [
      'event: content_block_start\n',
      data({ type: 'content_block_start', index: 0, content_block: { type: 'tool_use', id: 'toolu_1', name: 'dev_server' } }),
    ]);
    expect(events(anthropic)[0].content_block.name).toBe('mcp__session__dev_server');

    const responsesTools = mod.toolPropertyNamesOf({ tools: [{ type: 'function', name: 'mcp__session__dev_server', parameters: { properties: { action: {} } } }] });
    const responses = events(await run(mod.createOpenAiResponsesSseStrippingStream(responsesTools), [
      data({ type: 'response.output_item.added', item: { type: 'function_call', call_id: 'c1', name: 'dev_server', arguments: '' } }),
      data({ type: 'response.output_item.done', item: { type: 'function_call', call_id: 'c1', name: 'dev_server', arguments: '{"action":"list"}' } }),
    ]));
    expect(responses.map(e => e.item.name)).toEqual(['mcp__session__dev_server', 'mcp__session__dev_server']);
  });

  it('Responses: both argument events are restored, the name taken from the call that started', async () => {
    const tools = mod.toolPropertyNamesOf({ tools: [{ type: 'function', name: 'shell', parameters: { properties: { _displayName: {}, _intent: {}, cmd: {} } } }] });
    const args = JSON.stringify({ _intent: 'Run', _displayName: 'Run', _cmd: 'npm test' });
    const sse = [
      data({ type: 'response.output_item.added', item: { type: 'function_call', call_id: 'c1', name: 'shell', arguments: '' } }),
      data({ type: 'response.function_call_arguments.done', call_id: 'c1', arguments: args }),
      data({ type: 'response.output_item.done', item: { type: 'function_call', call_id: 'c1', name: 'shell', arguments: args } }),
    ];
    const out = events(await run(mod.createOpenAiResponsesSseStrippingStream(tools), sse));
    expect(JSON.parse(out.find(e => e.type === 'response.function_call_arguments.done').arguments)).toEqual({ cmd: 'npm test' });
    expect(JSON.parse(out.find(e => e.type === 'response.output_item.done').item.arguments)).toEqual({ cmd: 'npm test' });
  });
});
