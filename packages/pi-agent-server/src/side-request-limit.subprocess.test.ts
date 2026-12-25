import { afterEach, beforeEach, expect, it } from 'bun:test';
import { spawn, type ChildProcessWithoutNullStreams } from 'node:child_process';
import { mkdirSync, mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

/**
 * #1123: a side request (What went wrong?, a check of a thread) to a model that thinks until its output limit ends with
 * no text. The caller got an empty answer and said "The answer was not in the form asked for"; it now hears what
 * happened. Also: the request's own `deadlineMs` ends it in the subprocess. Drives src/index.ts over its JSONL protocol
 * against a local OpenAI-compatible endpoint.
 */

const serverPath = join(import.meta.dir, 'index.ts');
const WAIT_MS = 20_000;

let scratchDir: string;
/** What the last `ask` was told its requests used. */
let used: Array<Record<string, any>> = [];
let child: ChildProcessWithoutNullStreams | null = null;
let endpoint: ReturnType<typeof Bun.serve> | null = null;

beforeEach(() => {
  scratchDir = mkdtempSync(join(tmpdir(), 'pi-side-request-'));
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

const chunk = (delta: Record<string, unknown>, finish: string | null) =>
  ({ id: 'c1', object: 'chat.completion.chunk', created: 1, model: 'endpoint-model', choices: [{ index: 0, delta, finish_reason: finish }], ...(finish ? { usage: { prompt_tokens: 3, completion_tokens: 4, total_tokens: 7 } } : {}) });

const stream = (chunks: unknown[]) =>
  new Response([...chunks.map(c => `data: ${JSON.stringify(c)}\n\n`), 'data: [DONE]\n\n'].join(''), { headers: { 'content-type': 'text/event-stream' } });

/** The answer of one `llm_query` whose model streams `chunks`, never answers, or answers by the body it gets. */
async function ask(
  chunks: unknown[] | 'silence' | ((body: Record<string, unknown>) => Response),
  query: Record<string, unknown> = {},
  connection: Record<string, unknown> = {},
): Promise<Record<string, any>> {
  endpoint = Bun.serve({
    hostname: '127.0.0.1',
    port: 0,
    idleTimeout: 0,
    fetch: async request => chunks === 'silence'
      ? new Response(new ReadableStream({ start() {} }), { headers: { 'content-type': 'text/event-stream' } })
      : typeof chunks === 'function' ? chunks(await request.json() as Record<string, unknown>) : stream(chunks),
  });
  let output = '';
  child = spawn(process.execPath, [serverPath], {
    cwd: scratchDir,
    env: { PATH: process.env.PATH, HOME: scratchDir, TMPDIR: scratchDir, USERPROFILE: scratchDir, TEMP: scratchDir, TMP: scratchDir, SYSTEMROOT: process.env.SYSTEMROOT },
    stdio: ['pipe', 'pipe', 'pipe'],
  });
  child.stdout.on('data', (data: Buffer) => { output += data.toString(); });
  child.stderr.on('data', () => {});
  const send = (message: object) => child!.stdin.write(`${JSON.stringify(message)}\n`);
  async function waitFor(type: string): Promise<Record<string, any>> {
    const deadline = Date.now() + WAIT_MS;
    while (Date.now() < deadline) {
      const line = output.split('\n').slice(0, -1).find(l => l.startsWith('{') && l.includes(`"type":"${type}"`));
      if (line) return JSON.parse(line);
      await Bun.sleep(10);
    }
    throw new Error(`timed out waiting for ${type}; output:\n${output.slice(-3000)}`);
  }
  send({
    type: 'init', apiKey: '', cwd: scratchDir, thinkingLevel: 'off', workspaceRootPath: scratchDir,
    sessionId: 'side-request-test', sessionPath: join(scratchDir, 'session'), workingDirectory: scratchDir, plansFolderPath: join(scratchDir, 'plans'),
    providerType: 'pi_compat', authType: 'api_key_with_endpoint', baseUrl: `http://127.0.0.1:${endpoint.port}/v1`,
    customEndpoint: { api: 'openai-completions', ...connection }, customModels: ['endpoint-model'], model: 'endpoint-model',
    piAuthProvider: 'openai', piAuth: { provider: 'openai', credential: { type: 'api_key', key: 'sk-test-endpoint-key' } },
  });
  await waitFor('ready');
  send({ type: 'llm_query', id: 'q1', request: { prompt: 'What went wrong?' }, ...query });
  const answer = await waitFor('llm_query_result');
  used = output.split('\n').filter(l => l.includes('"type":"side_usage"')).map(l => JSON.parse(l));
  return answer;
}

it('says so when the model thought until its output limit and wrote nothing', async () => {
  const answer = await ask([chunk({ role: 'assistant', reasoning_content: 'Let me look at each step…' }, null), chunk({}, 'length')]);
  expect(answer.result).toBeNull();
  expect(answer.errorMessage).toContain('reached its output limit before it answered');
  // the model bills an answer that never came too, and no turn holds it
  expect(used).toMatchObject([{ model: 'endpoint-model', tokens: { input: 3, output: 4, cacheRead: 0, cacheWrite: 0 } }]);
}, WAIT_MS * 2);

/** The output limit of a Chat Completions body, whichever field names it. */
const limitOf = (body: Record<string, unknown>) => (body.max_completion_tokens ?? body.max_tokens) as number;
const MORE = { request: { prompt: 'What went wrong?', maxTokens: 32_768 } };

it("asks for the caller's higher limit where the model's own is only assumed", async () => {
  const asked: number[] = [];
  const answer = await ask(body => {
    asked.push(limitOf(body));
    return stream([chunk({ role: 'assistant', content: limitOf(body) === 32_768 ? 'Nothing went wrong' : 'cut' }, null), chunk({}, 'stop')]);
  }, MORE);
  expect(answer.result?.text).toBe('Nothing went wrong');
  expect(asked).toEqual([32_768]);
}, WAIT_MS * 2);

it("asks again with the model's limit when the endpoint takes no higher one", async () => {
  const asked: number[] = [];
  const answer = await ask(body => {
    asked.push(limitOf(body));
    if (limitOf(body) > 8192) return Response.json({ error: { message: 'Invalid max_tokens value, the valid range of max_tokens is [1, 8192]', type: 'invalid_request_error' } }, { status: 400 });
    return stream([chunk({ role: 'assistant', content: 'Nothing went wrong' }, null), chunk({}, 'stop')]);
  }, MORE);
  expect(answer.result?.text).toBe('Nothing went wrong');
  expect(asked).toEqual([32_768, 8192]);
}, WAIT_MS * 2);

it('never asks for more than the limit that the connection says', async () => {
  const asked: number[] = [];
  await ask(body => {
    asked.push(limitOf(body));
    return stream([chunk({ role: 'assistant', content: 'ok' }, null), chunk({}, 'stop')]);
  }, MORE, { maxTokens: 4096 });
  expect(asked).toEqual([4096]);
}, WAIT_MS * 2);

it('keeps a text that was cut at the limit', async () => {
  const answer = await ask([chunk({ role: 'assistant', content: 'The tests run with' }, null), chunk({}, 'length')]);
  expect(answer.result?.text).toBe('The tests run with');
}, WAIT_MS * 2);

it('ends a query at the time its caller gave it', async () => {
  const from = Date.now();
  const answer = await ask('silence', { deadlineMs: 700 });
  expect(answer.errorMessage).toContain('timed out');
  expect(Date.now() - from).toBeLessThan(WAIT_MS);
}, WAIT_MS * 2);
