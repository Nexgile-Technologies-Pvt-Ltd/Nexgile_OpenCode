import { afterEach, beforeEach, expect, it } from 'bun:test';
import { spawn, type ChildProcessWithoutNullStreams } from 'node:child_process';
import { mkdirSync, mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

/**
 * #1348: a model of a custom endpoint that says no output limit was asked to write 8,192 tokens at most, its thinking
 * included. A document of some pages was cut off and thrown away each time, and the summary that shortens a long
 * conversation too, until the turn had no room left. Drives src/index.ts over its JSONL protocol as the host does,
 * against a local OpenAI-compatible endpoint. The same for a side request: side-request-limit.subprocess.test.ts.
 */

const serverPath = join(import.meta.dir, 'index.ts');
const WAIT_MS = 20_000;

let scratchDir: string;
let child: ChildProcessWithoutNullStreams | null = null;
let endpoint: ReturnType<typeof Bun.serve> | null = null;

beforeEach(() => {
  scratchDir = mkdtempSync(join(tmpdir(), 'pi-output-limit-'));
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

type Body = Record<string, any>;
const limitOf = (body: Body): number => body.max_completion_tokens ?? body.max_tokens;

const says = (content: string) =>
  new Response(
    [{ role: 'assistant', content }, {}].map((delta, i) => `data: ${JSON.stringify({ id: 'c1', object: 'chat.completion.chunk', created: 1, model: 'endpoint-model', choices: [{ index: 0, delta, finish_reason: i ? 'stop' : null }], ...(i ? { usage: { prompt_tokens: 3, completion_tokens: 4, total_tokens: 7 } } : {}) })}\n\n`).join('') + 'data: [DONE]\n\n',
    { headers: { 'content-type': 'text/event-stream' } },
  );
const refuses = (message: string) => Response.json({ error: { message, type: 'invalid_request_error' } }, { status: 400 });

/** A chat on an endpoint that answers with `respond`: `ask` sends a question and gives its answer, `compact` shortens the chat. */
async function chat(respond: (body: Body) => Response, connection: Body = {}, more: Body = {}) {
  const bodies: Body[] = [];
  endpoint = Bun.serve({
    hostname: '127.0.0.1',
    port: 0,
    fetch: async request => {
      const body = await request.json() as Body;
      bodies.push(body);
      return respond(body);
    },
  });
  child = spawn(process.execPath, [serverPath], {
    cwd: scratchDir,
    env: { PATH: process.env.PATH, HOME: scratchDir, TMPDIR: scratchDir, USERPROFILE: scratchDir, TEMP: scratchDir, TMP: scratchDir, SYSTEMROOT: process.env.SYSTEMROOT },
    stdio: ['pipe', 'pipe', 'pipe'],
  });
  child.stderr.on('data', () => {});
  const messages: Body[] = [];
  let rest = '';
  child.stdout.on('data', (data: Buffer) => {
    const lines = (rest + data.toString()).split('\n');
    rest = lines.pop() ?? '';
    for (const line of lines) if (line.startsWith('{')) messages.push(JSON.parse(line));
  });
  const send = (message: object) => child!.stdin.write(`${JSON.stringify(message)}\n`);
  const waitFor = async (what: (message: Body) => boolean, label: string): Promise<Body> => {
    const deadline = Date.now() + WAIT_MS;
    for (;;) {
      const found = messages.find(what);
      if (found) return found;
      if (Date.now() > deadline) throw new Error(`timed out waiting for ${label}`);
      await Bun.sleep(5);
    }
  };
  send({
    type: 'init', apiKey: '', cwd: scratchDir, thinkingLevel: 'off', workspaceRootPath: scratchDir,
    sessionId: 'output-limit-test', sessionPath: join(scratchDir, 'session'), workingDirectory: scratchDir, plansFolderPath: join(scratchDir, 'plans'),
    providerType: 'pi_compat', authType: 'api_key_with_endpoint', baseUrl: `http://127.0.0.1:${endpoint.port}/v1`,
    customEndpoint: { api: 'openai-completions', ...connection }, customModels: ['endpoint-model'], model: 'endpoint-model',
    piAuthProvider: 'openai', piAuth: { provider: 'openai', credential: { type: 'api_key', key: 'sk-test-endpoint-key' } },
    ...more,
  });
  await waitFor(m => m.type === 'ready', 'ready');
  let turn = 0;
  return {
    limits: () => bodies.map(limitOf),
    bodies,
    async ask(message: string): Promise<{ text: string; error?: string }> {
      const from = messages.length;
      send({ type: 'prompt', id: `turn-${++turn}`, message, systemPrompt: 'You are a test.' });
      const after = (what: (m: Body) => boolean) => (m: Body) => messages.indexOf(m) >= from && what(m);
      await waitFor(after(m => m.type === 'event' && m.event.type === 'agent_end'), 'the turn to end');
      const said = messages.slice(from).filter(m => m.type === 'event' && m.event.type === 'message_end' && m.event.message.role === 'assistant').at(-1)!.event.message;
      return { text: said.content.map((part: { text?: string }) => part.text ?? '').join(''), ...(said.errorMessage ? { error: said.errorMessage } : {}) };
    },
    async compact(): Promise<Body> {
      send({ type: 'compact', id: 'compact-1' });
      return waitFor(m => m.type === 'compact_result', 'the shortened chat');
    },
  };
}

it('a chat, and the summary that shortens it, may write 32,768 tokens where nobody said a limit', async () => {
  const c = await chat(() => says('Fine.'));
  expect(await c.ask('Write the documents.')).toEqual({ text: 'Fine.' });
  expect(await c.ask('And the next one.')).toEqual({ text: 'Fine.' });
  expect((await c.compact()).success).toBe(true);
  expect(c.bodies.filter(body => JSON.stringify(body.messages[0]).includes('summarization')).length).toBeGreaterThan(0);
  expect(new Set(c.limits())).toEqual(new Set([32_768]));
}, WAIT_MS * 2);

it.each([
  'Invalid max_tokens value, the valid range of max_tokens is [1, 8192]',
  "This model's maximum context length is 32768 tokens. However, you requested 32990 tokens",
  'Request too large for model `x` on tokens per minute (TPM): Limit 30000, Requested 33000',
])('an endpoint that takes no such number is asked again with 8,192, and not a second time: %s', async (refusal) => {
  const c = await chat(body => (limitOf(body) > 8192 ? refuses(refusal) : says('Fine.')));
  expect(await c.ask('Write the documents.')).toEqual({ text: 'Fine.' });
  expect(await c.ask('And the next one.')).toEqual({ text: 'Fine.' });
  expect(c.limits()).toEqual([32_768, 8192, 8192]);
}, WAIT_MS * 2);

it('another refusal is told as it is, and changes no limit', async () => {
  let broken = true;
  const c = await chat(() => (broken ? refuses('This key is not allowed to use the model') : says('Fine.')));
  expect((await c.ask('Write the documents.')).error).toContain('not allowed to use the model');
  broken = false;
  expect(await c.ask('Again.')).toEqual({ text: 'Fine.' });
  expect(c.limits()).toEqual([32_768, 32_768]);
}, WAIT_MS * 2);

it('a limit that the connection, the model or the profile says holds, whatever it is', async () => {
  const connection = await chat(() => says('Fine.'), { maxTokens: 8192 });
  await connection.ask('Write.');
  expect(connection.limits()).toEqual([8192]);
  child?.kill();
  endpoint?.stop(true);
  const model = await chat(() => says('Fine.'), {}, { customModels: [{ id: 'endpoint-model', maxTokens: 8192 }] });
  await model.ask('Write.');
  expect(model.limits()).toEqual([8192]);
  child?.kill();
  endpoint?.stop(true);
  const profile = await chat(() => says('Fine.'), {}, { modelSettings: { customModelInfo: { maxTokens: 6000 } } });
  await profile.ask('Write.');
  expect(profile.limits()).toEqual([6000]);
}, WAIT_MS * 2);
