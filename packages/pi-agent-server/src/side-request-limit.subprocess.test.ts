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

/** The answer of one `llm_query` whose model streams `chunks` (or never answers). */
async function ask(chunks: unknown[] | 'silence', query: Record<string, unknown> = {}): Promise<Record<string, any>> {
  endpoint = Bun.serve({
    hostname: '127.0.0.1',
    port: 0,
    idleTimeout: 0,
    fetch: () => chunks === 'silence'
      ? new Response(new ReadableStream({ start() {} }), { headers: { 'content-type': 'text/event-stream' } })
      : new Response([...chunks.map(c => `data: ${JSON.stringify(c)}\n\n`), 'data: [DONE]\n\n'].join(''), { headers: { 'content-type': 'text/event-stream' } }),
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
    customEndpoint: { api: 'openai-completions' }, customModels: ['endpoint-model'], model: 'endpoint-model',
    piAuthProvider: 'openai', piAuth: { provider: 'openai', credential: { type: 'api_key', key: 'sk-test-endpoint-key' } },
  });
  await waitFor('ready');
  send({ type: 'llm_query', id: 'q1', request: { prompt: 'What went wrong?' }, ...query });
  return waitFor('llm_query_result');
}

it('says so when the model thought until its output limit and wrote nothing', async () => {
  const answer = await ask([chunk({ role: 'assistant', reasoning_content: 'Let me look at each step…' }, null), chunk({}, 'length')]);
  expect(answer.result).toBeNull();
  expect(answer.errorMessage).toContain('reached its output limit before it answered');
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
