import { afterEach, beforeEach, expect, it } from 'bun:test';
import { spawn, type ChildProcessWithoutNullStreams } from 'node:child_process';
import { mkdirSync, mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

/**
 * #594: a Stop while a tool the main process runs is still running (a browser takeover waits for the person), then a
 * new message at once. The aborted run waited for that tool, so the new prompt was queued behind it as a follow-up the
 * aborted run never took, and the run's end, when the tool came back, reached the host as the end of the new turn: the
 * message never asked the model and got no answer. Drives src/index.ts over its JSONL protocol against a local
 * OpenAI-compatible endpoint; the tool's answer never comes, as when the person never ends the takeover.
 */

const serverPath = join(import.meta.dir, 'index.ts');
const WAIT_MS = 20_000;
const TOOL = 'mcp__session__wait_for_person';

let scratchDir: string;
let child: ChildProcessWithoutNullStreams | null = null;
let endpoint: ReturnType<typeof Bun.serve> | null = null;

beforeEach(() => {
  scratchDir = mkdtempSync(join(tmpdir(), 'pi-abort-prompt-'));
  mkdirSync(join(scratchDir, 'plans'), { recursive: true });
});

afterEach(async () => {
  child?.kill();
  child = null;
  endpoint?.stop(true);
  endpoint = null;
  // On Windows a stopped server process can hold a file in the folder for a moment (EBUSY)
  for (let attempt = 0; ; attempt++) {
    try {
      rmSync(scratchDir, { recursive: true, force: true });
      return;
    } catch (error) {
      if (attempt >= 30) throw error;
      await Bun.sleep(100);
    }
  }
});

function sse(chunks: unknown[]): Response {
  const body = [...chunks.map(chunk => `data: ${JSON.stringify(chunk)}\n\n`), 'data: [DONE]\n\n'].join('');
  return new Response(body, { status: 200, headers: { 'content-type': 'text/event-stream' } });
}

const chunk = (delta: Record<string, unknown>, finish: string | null, extra: Record<string, unknown> = {}) =>
  ({ id: 'c1', object: 'chat.completion.chunk', created: 1, model: 'endpoint-model', choices: [{ index: 0, delta, finish_reason: finish }], ...extra });
const usage = { usage: { prompt_tokens: 3, completion_tokens: 4, total_tokens: 7 } };

/** The server, ready for a prompt. `asked` is what the model heard, for the words of a failure. */
async function startServer(asked: string[]) {
  let output = '';
  child = spawn(process.execPath, [serverPath], {
    cwd: scratchDir,
    env: { PATH: process.env.PATH, HOME: scratchDir, TMPDIR: scratchDir, USERPROFILE: scratchDir, TEMP: scratchDir, TMP: scratchDir, SYSTEMROOT: process.env.SYSTEMROOT },
    stdio: ['pipe', 'pipe', 'pipe'],
  });
  child.stdout.on('data', (data: Buffer) => { output += data.toString(); });
  child.stderr.on('data', () => {});
  const send = (message: object) => child!.stdin.write(`${JSON.stringify(message)}\n`);
  /** The messages the server wrote from `from` on. */
  const messages = (from = 0) => output.slice(from).split('\n').filter(line => line.startsWith('{')).map(line => JSON.parse(line) as Record<string, any>);
  async function waitFor<T>(what: () => T | undefined | false, label: string): Promise<T> {
    const deadline = Date.now() + WAIT_MS;
    while (Date.now() < deadline) {
      const found = what();
      if (found) return found;
      await Bun.sleep(10);
    }
    throw new Error(`timed out waiting for ${label}; model asked: ${JSON.stringify(asked)}; output:\n${output.slice(-3000)}`);
  }

  send({
    type: 'init',
    apiKey: '',
    cwd: scratchDir,
    thinkingLevel: 'off',
    workspaceRootPath: scratchDir,
    sessionId: 'abort-then-prompt-test',
    sessionPath: join(scratchDir, 'session'),
    workingDirectory: scratchDir,
    plansFolderPath: join(scratchDir, 'plans'),
    providerType: 'pi_compat',
    authType: 'api_key_with_endpoint',
    baseUrl: `http://127.0.0.1:${endpoint!.port}/v1`,
    customEndpoint: { api: 'openai-completions' },
    customModels: ['endpoint-model'],
    model: 'endpoint-model',
    piAuthProvider: 'openai',
    piAuth: { provider: 'openai', credential: { type: 'api_key', key: 'sk-test-endpoint-key' } },
  });
  await waitFor(() => messages().some(m => m.type === 'ready'), 'ready');
  return { send, messages, waitFor, written: () => output.length };
}

it('a prompt right after an abort is asked once the aborted run ended, and the aborted run\'s end is not sent', async () => {
  // The model: the first message calls the tool; anything else is answered in words
  const asked: string[] = [];
  endpoint = Bun.serve({
    hostname: '127.0.0.1',
    port: 0,
    async fetch(request) {
      const body = await request.json() as { messages?: Array<{ role: string; content: unknown }> };
      const lastUser = [...(body.messages ?? [])].reverse().find(m => m.role === 'user');
      const text = typeof lastUser?.content === 'string' ? lastUser.content : JSON.stringify(lastUser?.content ?? '');
      const toolAnswered = (body.messages ?? []).some(m => m.role === 'tool');
      asked.push(text.includes('second message') ? 'second' : toolAnswered ? 'first, after the tool' : 'first');
      if (text.includes('first message') && !toolAnswered) {
        return sse([
          chunk({ role: 'assistant', tool_calls: [{ index: 0, id: 'call_1', type: 'function', function: { name: TOOL, arguments: '{}' } }] }, null),
          chunk({}, 'tool_calls', usage),
        ]);
      }
      return sse([chunk({ role: 'assistant', content: 'Answer to the second message.' }, null), chunk({}, 'stop', usage)]);
    },
  });

  const { send, messages, waitFor, written } = await startServer(asked);
  send({ type: 'register_tools', tools: [{ name: TOOL, description: 'Waits until the person hands back the browser.', inputSchema: { type: 'object', properties: {} } }] });

  send({ type: 'prompt', id: 'turn-1', message: 'The first message', systemPrompt: 'You are a test.' });
  // The tool is allowed (each approval request it makes), then runs in the main process
  const allowed = new Set<string>();
  await waitFor(() => {
    for (const request of messages().filter(m => m.type === 'pre_tool_use_request' && !allowed.has(m.requestId))) {
      allowed.add(request.requestId);
      send({ type: 'pre_tool_use_response', requestId: request.requestId, action: 'allow' });
    }
    return messages().find(m => m.type === 'tool_execute_request');
  }, 'the tool to run in the main process');

  // Stop, and the next message at once; the tool never answers
  const stoppedAt = written();
  send({ type: 'abort' });
  send({ type: 'prompt', id: 'turn-2', message: 'The second message', systemPrompt: 'You are a test.' });

  await waitFor(() => asked.includes('second'), 'the second message to reach the model');
  const after = await waitFor(() => {
    const events = messages(stoppedAt).filter(m => m.type === 'event').map(m => m.event as Record<string, any>);
    return events.some(e => e.type === 'agent_end') ? events : undefined;
  }, 'the second turn to end');
  // The first event after the Stop starts the second message's run: nothing of the aborted run ends it
  expect(after[0]!.type).toBe('agent_start');
  expect(after.filter(e => e.type === 'agent_end')).toHaveLength(1);
  expect(JSON.stringify(after)).toContain('Answer to the second message.');
  expect(asked).toEqual(['first', 'second']);
}, WAIT_MS * 3);

it('a prompt that is stopped before the model was asked does not begin, and the next one does', async () => {
  const asked: string[] = [];
  endpoint = Bun.serve({
    hostname: '127.0.0.1',
    port: 0,
    async fetch(request) {
      const body = await request.json() as { messages?: Array<{ role: string; content: unknown }> };
      asked.push(JSON.stringify(body.messages?.filter(m => m.role === 'user').map(m => m.content)));
      return sse([chunk({ role: 'assistant', content: 'An answer.' }, null), chunk({}, 'stop', usage)]);
    },
  });
  const { send, messages, waitFor, written } = await startServer(asked);
  // The first prompt of a chat makes its session first. The Stop comes meanwhile
  send({ type: 'prompt', id: 'turn-1', message: 'The first message', systemPrompt: 'You are a test.' });
  send({ type: 'abort' });
  await Bun.sleep(1_500);
  expect(asked).toEqual([]);
  // Nobody hears of a run that did not begin
  expect(messages().filter(m => m.type === 'event' && /agent_start|agent_end/.test(m.event.type))).toEqual([]);

  const from = written();
  send({ type: 'prompt', id: 'turn-2', message: 'The second message', systemPrompt: 'You are a test.' });
  await waitFor(() => messages(from).some(m => m.type === 'event' && m.event.type === 'agent_end'), 'the second turn to end');
  expect(asked).toHaveLength(1);
  expect(asked[0]).toContain('The second message');
  expect(asked[0]).not.toContain('The first message');
}, WAIT_MS * 2);

it('a prompt that is stopped at any moment of its first ones ends there', async () => {
  const asked: string[] = [];
  endpoint = Bun.serve({
    hostname: '127.0.0.1',
    port: 0,
    async fetch(request) {
      const body = await request.json() as { messages?: Array<{ role: string; content: unknown }> };
      asked.push(JSON.stringify(body.messages?.findLast(m => m.role === 'user')?.content));
      await Bun.sleep(150);
      return sse([chunk({ role: 'assistant', content: `Answer ${asked.length}.` }, null), chunk({}, 'stop', usage)]);
    },
  });
  const { send, messages, waitFor, written } = await startServer(asked);
  send({ type: 'prompt', id: 'first', message: 'Begin', systemPrompt: 'You are a test.' });
  await waitFor(() => messages().some(m => m.type === 'event' && m.event.type === 'agent_end'), 'the first turn to end');
  const from = written();
  for (let i = 0; i < 40; i++) {
    send({ type: 'prompt', id: `turn-${i}`, message: `Message ${i}`, systemPrompt: 'You are a test.' });
    await Bun.sleep(i / 4);
    send({ type: 'abort' });
    await Bun.sleep(5);
  }
  await Bun.sleep(600);
  expect(messages(from).filter(m => JSON.stringify(m).includes('Answer'))).toEqual([]);
}, WAIT_MS * 2);
