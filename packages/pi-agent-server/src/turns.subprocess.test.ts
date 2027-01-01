import { afterEach, expect, it } from 'bun:test';
import { spawn, type ChildProcessWithoutNullStreams } from 'node:child_process';
import { mkdirSync, mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

/**
 * LST-4: a model asked for hundreds of commands in one message; all of them started at once, the machine had no process left, and the chat stood
 * still for ever. Drives src/index.ts over its JSONL protocol as the host does: every command runs, a few at a time.
 */

const WAIT_MS = 30_000;
const COMMANDS = 60;

let scratchDir = '';
let child: ChildProcessWithoutNullStreams | null = null;
let endpoint: ReturnType<typeof Bun.serve> | null = null;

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

it('runs every command of one message, sixteen at a time', async () => {
  scratchDir = mkdtempSync(join(tmpdir(), 'pi-turns-'));
  for (const folder of ['plans', 'at-work']) mkdirSync(join(scratchDir, folder));
  // each says how many are at work beside it
  const command = (n: number) => `mkdir at-work/${n} && ls at-work | wc -l && sleep 0.1 && rmdir at-work/${n}`;
  const answers: string[] = [];
  endpoint = Bun.serve({
    hostname: '127.0.0.1',
    port: 0,
    async fetch(request) {
      const { messages = [] } = await request.json() as { messages?: Array<{ role: string; content: unknown }> };
      const results = messages.filter(({ role }) => role === 'tool').map(({ content }) => (typeof content === 'string' ? content : (content as Array<{ text: string }>).map(({ text }) => text).join('')));
      answers.push(...results);
      const chunk = (delta: object, finish: string | null) => `data: ${JSON.stringify({ id: 'c1', object: 'chat.completion.chunk', created: 1, model: 'endpoint-model', choices: [{ index: 0, delta, finish_reason: finish }] })}\n\n`;
      const delta = results.length > 0
        ? { role: 'assistant', content: 'Done.' }
        : { role: 'assistant', content: null, tool_calls: Array.from({ length: COMMANDS }, (_, index) => ({ index, id: `call_${index}`, type: 'function', function: { name: 'bash', arguments: JSON.stringify({ command: command(index) }) } })) };
      return new Response(`${chunk(delta, null)}${chunk({}, results.length > 0 ? 'stop' : 'tool_calls')}data: [DONE]\n\n`, { headers: { 'content-type': 'text/event-stream' } });
    },
  });

  child = spawn(process.execPath, [join(import.meta.dir, 'index.ts')], {
    cwd: scratchDir,
    env: { PATH: process.env.PATH, HOME: scratchDir, TMPDIR: scratchDir, USERPROFILE: scratchDir, TEMP: scratchDir, TMP: scratchDir, SYSTEMROOT: process.env.SYSTEMROOT },
    stdio: ['pipe', 'pipe', 'pipe'],
  });
  child.stderr.on('data', () => {});
  const send = (message: object) => child!.stdin.write(`${JSON.stringify(message)}\n`);
  const seen = new Set<string>();
  let rest = '';
  child.stdout.on('data', (data: Buffer) => {
    const lines = (rest + data.toString()).split('\n');
    rest = lines.pop() ?? '';
    for (const line of lines) {
      if (!line.startsWith('{')) continue;
      const { type, requestId, event } = JSON.parse(line) as { type: string; requestId?: string; event?: { type?: string } };
      if (type === 'pre_tool_use_request') send({ type: 'pre_tool_use_response', requestId, action: 'allow' });
      seen.add(event?.type ?? type);
    }
  });
  const waitFor = async (what: string) => {
    for (const end = Date.now() + WAIT_MS; !seen.has(what);) {
      if (Date.now() > end) throw new Error(`timed out waiting for ${what}`);
      await Bun.sleep(5);
    }
  };
  send({
    type: 'init', apiKey: '', cwd: scratchDir, thinkingLevel: 'off', workspaceRootPath: scratchDir,
    sessionId: 'turns-test', sessionPath: join(scratchDir, 'session'), workingDirectory: scratchDir, plansFolderPath: join(scratchDir, 'plans'),
    providerType: 'pi_compat', authType: 'api_key_with_endpoint', baseUrl: `http://127.0.0.1:${endpoint.port}/v1`,
    customEndpoint: { api: 'openai-completions' }, customModels: ['endpoint-model'], model: 'endpoint-model',
    piAuthProvider: 'openai', piAuth: { provider: 'openai', credential: { type: 'api_key', key: 'sk-test-endpoint-key' } },
  });
  await waitFor('ready');
  send({ type: 'prompt', id: 'turn-1', message: 'Look at everything', systemPrompt: 'You are a test.' });
  await waitFor('agent_end');

  const beside = answers.map(text => Number.parseInt(text, 10));
  expect(beside).toHaveLength(COMMANDS);
  expect(beside.every(n => n >= 1)).toBe(true);
  // they do go beside each other, and never more than the sixteen
  expect(Math.max(...beside)).toBeGreaterThan(4);
  expect(Math.max(...beside)).toBeLessThanOrEqual(16);
}, WAIT_MS * 3);
