import { afterEach, beforeEach, expect, it } from 'bun:test';
import { spawn, type ChildProcessWithoutNullStreams } from 'node:child_process';
import { mkdirSync, mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

/**
 * #1121: the Pi SDK hands on the whole message so far, twice, with every piece of an answer. Sent to the host as it is,
 * an answer or a document of 60,000 characters was hundreds of megabytes on the pipe, and a cloud runner with 2 GB of
 * memory lost the turn. Drives src/index.ts over its JSONL protocol as the host does (packages/shared/src/agent/pi-agent),
 * against a local OpenAI-compatible endpoint.
 */

const serverPath = join(import.meta.dir, 'index.ts');
const WAIT_MS = 30_000;
const PIECE = 'abc de';
const PIECES = 3_000;

let scratchDir: string;
let child: ChildProcessWithoutNullStreams | null = null;
let endpoint: ReturnType<typeof Bun.serve> | null = null;

beforeEach(() => {
  scratchDir = mkdtempSync(join(tmpdir(), 'pi-long-answer-'));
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

it('a long answer reaches the host piece by piece, not the whole of it again with every piece', async () => {
  const chunk = (delta: Record<string, unknown>, finish: string | null, extra: Record<string, unknown> = {}) =>
    `data: ${JSON.stringify({ id: 'c1', object: 'chat.completion.chunk', created: 1, model: 'endpoint-model', choices: [{ index: 0, delta, finish_reason: finish }], ...extra })}\n\n`;
  endpoint = Bun.serve({
    hostname: '127.0.0.1',
    port: 0,
    fetch: () => new Response(
      chunk({ role: 'assistant', content: '' }, null)
        + chunk({ content: PIECE }, null).repeat(PIECES)
        + chunk({}, 'stop', { usage: { prompt_tokens: 3, completion_tokens: PIECES, total_tokens: PIECES + 3 } })
        + 'data: [DONE]\n\n',
      { status: 200, headers: { 'content-type': 'text/event-stream' } },
    ),
  });

  child = spawn(process.execPath, [serverPath], {
    cwd: scratchDir,
    env: { PATH: process.env.PATH, HOME: scratchDir, TMPDIR: scratchDir, USERPROFILE: scratchDir, TEMP: scratchDir, TMP: scratchDir, SYSTEMROOT: process.env.SYSTEMROOT },
    stdio: ['pipe', 'pipe', 'pipe'],
  });
  child.stderr.on('data', () => {});
  const send = (message: object) => child!.stdin.write(`${JSON.stringify(message)}\n`);

  let ready = false;
  let ended = false;
  let text = '';
  let whole = '';
  let streamedBytes = 0;
  let rest = '';
  child.stdout.on('data', (data: Buffer) => {
    const lines = (rest + data.toString()).split('\n');
    rest = lines.pop() ?? '';
    for (const line of lines) {
      if (!line.startsWith('{')) continue;
      const message = JSON.parse(line) as { type: string; event?: Record<string, any> };
      if (message.type === 'ready') ready = true;
      const event = message.type === 'event' ? message.event! : null;
      if (event?.type === 'message_update') {
        streamedBytes += line.length;
        if (event.assistantMessageEvent.type === 'text_delta') text += event.assistantMessageEvent.delta;
      }
      if (event?.type === 'message_end' && event.message.role === 'assistant') whole = event.message.content.map((part: { text?: string }) => part.text ?? '').join('');
      if (event?.type === 'agent_end') ended = true;
    }
  });
  async function waitFor(what: () => boolean, label: string): Promise<void> {
    const deadline = Date.now() + WAIT_MS;
    while (!what()) {
      if (Date.now() > deadline) throw new Error(`timed out waiting for ${label}`);
      await Bun.sleep(5);
    }
  }

  send({
    type: 'init',
    apiKey: '',
    cwd: scratchDir,
    thinkingLevel: 'off',
    workspaceRootPath: scratchDir,
    sessionId: 'long-answer-test',
    sessionPath: join(scratchDir, 'session'),
    workingDirectory: scratchDir,
    plansFolderPath: join(scratchDir, 'plans'),
    providerType: 'pi_compat',
    authType: 'api_key_with_endpoint',
    baseUrl: `http://127.0.0.1:${endpoint.port}/v1`,
    customEndpoint: { api: 'openai-completions' },
    customModels: ['endpoint-model'],
    model: 'endpoint-model',
    piAuthProvider: 'openai',
    piAuth: { provider: 'openai', credential: { type: 'api_key', key: 'sk-test-endpoint-key' } },
  });
  await waitFor(() => ready, 'ready');
  // U+2028 stands in a JSON line as it is, and is not the end of it: the prompt arrives whole
  send({ type: 'prompt', id: 'turn-1', message: 'Write a long text.\u2028Then end.', systemPrompt: 'You are a test.' });
  await waitFor(() => ended, 'the turn to end');

  const answer = PIECE.repeat(PIECES);
  expect(text).toBe(answer);
  expect(whole).toBe(answer);
  // each piece in its own envelope, and the text once more at its end
  expect(streamedBytes).toBeLessThan(PIECES * 300);
}, 60_000);
