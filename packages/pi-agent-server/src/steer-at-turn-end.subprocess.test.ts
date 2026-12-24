import { afterEach, beforeEach, expect, it } from 'bun:test';
import { spawn, type ChildProcessWithoutNullStreams } from 'node:child_process';
import { mkdirSync, mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { PiSteerTracker } from '../../shared/src/agent/pi-agent/steer-tracker.ts';

/**
 * #846: a message sent while the model gives its last reply. The model reads it in the same run or, a moment later, not
 * at all: the host then takes it back and prompts with it. The Pi SDK would start another run with a message queued
 * between its last look at the queue and the end of the run, after the end the host was told of; it leaves no time for
 * one today, and this fails if a later version does. Drives src/index.ts over its JSONL protocol as the host does
 * (packages/shared/src/agent/pi-agent), against a local OpenAI-compatible endpoint.
 */

const serverPath = join(import.meta.dir, 'index.ts');
const WAIT_MS = 20_000;
/** Turns to try; each sends its message a little later after the reply than the one before. */
const TURNS = 24;
const STEP_MS = 0.5;

let scratchDir: string;
let child: ChildProcessWithoutNullStreams | null = null;
let endpoint: ReturnType<typeof Bun.serve> | null = null;

beforeEach(() => {
  scratchDir = mkdtempSync(join(tmpdir(), 'pi-steer-end-'));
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

it('a message sent as the run ends is read once, in a run the host knows of', async () => {
  /** What the person's side of each request says, oldest message first */
  const requests: string[][] = [];
  let replied = () => {};
  endpoint = Bun.serve({
    hostname: '127.0.0.1',
    port: 0,
    async fetch(request) {
      const body = await request.json() as { messages?: Array<{ role: string; content: unknown }> };
      requests.push((body.messages ?? []).filter(m => m.role === 'user')
        .map(m => typeof m.content === 'string' ? m.content : (m.content as Array<{ text?: string }>).map(part => part.text ?? '').join('')));
      const chunk = (delta: Record<string, unknown>, finish: string | null, extra: Record<string, unknown> = {}) =>
        `data: ${JSON.stringify({ id: 'c1', object: 'chat.completion.chunk', created: 1, model: 'endpoint-model', choices: [{ index: 0, delta, finish_reason: finish }], ...extra })}\n\n`;
      setTimeout(() => replied(), 0);
      return new Response(
        chunk({ role: 'assistant', content: 'Done.' }, null)
          + chunk({}, 'stop', { usage: { prompt_tokens: 3, completion_tokens: 4, total_tokens: 7 } })
          + 'data: [DONE]\n\n',
        { status: 200, headers: { 'content-type': 'text/event-stream' } },
      );
    },
  });

  child = spawn(process.execPath, [serverPath], {
    cwd: scratchDir,
    env: { PATH: process.env.PATH, HOME: scratchDir, TMPDIR: scratchDir, USERPROFILE: scratchDir, TEMP: scratchDir, TMP: scratchDir, SYSTEMROOT: process.env.SYSTEMROOT },
    stdio: ['pipe', 'pipe', 'pipe'],
  });
  child.stderr.on('data', () => {});
  const send = (message: object) => child!.stdin.write(`${JSON.stringify(message)}\n`);

  // The host's side: which steers are unread, whether a run is active, and the end of the turn
  const steers = new PiSteerTracker();
  let ready = false;
  let running = false;
  let ended = 0;
  let strayRuns = 0;
  let rest = '';
  child.stdout.on('data', (data: Buffer) => {
    const lines = (rest + data.toString()).split('\n');
    rest = lines.pop() ?? '';
    for (const line of lines) {
      if (!line.startsWith('{')) continue;
      const message = JSON.parse(line) as { type: string; event?: Record<string, unknown> };
      if (message.type === 'ready') ready = true;
      const event = message.type === 'event' ? message.event! : null;
      if (event?.type === 'queue_update') steers.queueUpdate(event.steering);
      if (event?.type === 'agent_start') {
        if (running || ended === prompts) strayRuns++;
        running = true;
      }
      if (event?.type === 'agent_end') {
        running = false;
        ended++;
      }
    }
  });
  async function waitFor(what: () => boolean, label: string): Promise<void> {
    const deadline = Date.now() + WAIT_MS;
    while (!what()) {
      if (Date.now() > deadline) throw new Error(`timed out waiting for ${label}: ${JSON.stringify({ prompts, ended, requests: requests.length })}`);
      await Bun.sleep(1);
    }
  }
  let prompts = 0;
  async function turn(message: string, meanwhile?: () => void): Promise<void> {
    replied = () => { replied = () => {}; meanwhile?.(); };
    prompts++;
    send({ type: 'prompt', id: `turn-${prompts}`, message, systemPrompt: 'You are a test.' });
    await waitFor(() => ended >= prompts, `turn ${prompts} to end`);
  }

  send({
    type: 'init',
    apiKey: '',
    cwd: scratchDir,
    thinkingLevel: 'off',
    workspaceRootPath: scratchDir,
    sessionId: 'steer-at-turn-end-test',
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

  const texts: string[] = [];
  let handedBack = 0;
  for (let i = 0; i < TURNS; i++) {
    const text = `Late message ${i}.`;
    let sent: Promise<void> | undefined;
    await turn(`Request ${i}.`, () => {
      sent = Bun.sleep(i * STEP_MS).then(() => {
        // The host steers only while the run is active; otherwise the message starts a turn of its own
        if (!running) return;
        send({ type: 'steer', message: text });
        steers.sent({ message: text, text });
        texts.push(text);
      });
    });
    await sent;
    const unread = steers.take();
    if (unread.length === 0) continue;
    handedBack++;
    send({ type: 'drop_steers', texts: unread.map(steer => steer.text) });
    await turn(unread.map(steer => steer.text).join('\n'));
  }
  await turn('The end.');

  const read = requests.at(-1)!;
  console.log(`steer at the end of a run: ${texts.length} sent, ${handedBack} handed back`);
  expect(texts.length).toBeGreaterThan(0);
  expect(texts.map(text => [text, read.filter(message => message.includes(text)).length])).toEqual(texts.map(text => [text, 1]));
  expect(strayRuns).toBe(0);
}, WAIT_MS * 4);
