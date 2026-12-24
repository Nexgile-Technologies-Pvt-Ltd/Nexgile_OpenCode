import { afterEach, beforeEach, expect, it } from 'bun:test';
import { spawn, type ChildProcessWithoutNullStreams } from 'node:child_process';
import { mkdirSync, mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

/**
 * A new chat's process gets several messages at once that need its session: the host turns auto-compaction on while
 * the chat's first prompt, with the tools it may use, is already on its way (the title asked for the process first).
 * Each started a session of its own, so a chat had two, the app's system prompt could be put on the one that did not
 * answer, and the first request went out with the Pi SDK's default prompt. Drives src/index.ts over its JSONL
 * protocol against a local OpenAI-compatible endpoint.
 */

const serverPath = join(import.meta.dir, 'index.ts');
const WAIT_MS = 20_000;
const SYSTEM_PROMPT = 'You are the app\'s own agent.';
const FIRST_TOOL = 'mcp__session__first_tool';
const SECOND_TOOL = 'mcp__session__second_tool';

interface ModelRequest {
  model: string;
  messages: Array<{ role: string; content: unknown }>;
  tools?: Array<{ function: { name: string } }>;
}

let scratchDir: string;
let child: ChildProcessWithoutNullStreams | null = null;
let endpoint: ReturnType<typeof Bun.serve> | null = null;
let requests: ModelRequest[] = [];
let output = '';

beforeEach(() => {
  scratchDir = mkdtempSync(join(tmpdir(), 'pi-session-start-'));
  mkdirSync(join(scratchDir, 'plans'), { recursive: true });
  requests = [];
  output = '';
  endpoint = Bun.serve({
    hostname: '127.0.0.1',
    port: 0,
    async fetch(request) {
      requests.push(await request.json() as ModelRequest);
      const chunk = (delta: object, finish: string | null, extra: object = {}) =>
        `data: ${JSON.stringify({ id: 'c1', object: 'chat.completion.chunk', created: 1, model: 'endpoint-model', choices: [{ index: 0, delta, finish_reason: finish }], ...extra })}\n\n`;
      return new Response([
        chunk({ role: 'assistant', content: 'OK' }, null),
        chunk({}, 'stop', { usage: { prompt_tokens: 3, completion_tokens: 4, total_tokens: 7 } }),
        'data: [DONE]\n\n',
      ].join(''), { status: 200, headers: { 'content-type': 'text/event-stream' } });
    },
  });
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

/** Send the messages in one write, so the process handles them all before the first session exists. */
const send = (...messages: object[]) => child!.stdin.write(messages.map(message => `${JSON.stringify(message)}\n`).join(''));
const received = () => output.split('\n').filter(line => line.startsWith('{')).map(line => JSON.parse(line) as Record<string, any>);
const ended = () => received().filter(m => m.type === 'event' && m.event.type === 'agent_end').length;

async function waitFor(what: () => boolean, label: string): Promise<void> {
  const deadline = Date.now() + WAIT_MS;
  while (Date.now() < deadline) {
    if (what()) return;
    await Bun.sleep(10);
  }
  throw new Error(`timed out waiting for ${label}; output:\n${output.slice(-3000)}`);
}

async function startServer(folder = scratchDir): Promise<void> {
  child = spawn(process.execPath, [serverPath], {
    cwd: scratchDir,
    env: { PATH: process.env.PATH, HOME: scratchDir, TMPDIR: scratchDir, USERPROFILE: scratchDir, TEMP: scratchDir, TMP: scratchDir, SYSTEMROOT: process.env.SYSTEMROOT },
    stdio: ['pipe', 'pipe', 'pipe'],
  });
  child.stdout.on('data', (data: Buffer) => { output += data.toString(); });
  child.stderr.on('data', () => {});
  send({
    type: 'init',
    apiKey: '',
    cwd: folder,
    thinkingLevel: 'off',
    workspaceRootPath: scratchDir,
    sessionId: 'session-start-test',
    sessionPath: join(scratchDir, 'session'),
    workingDirectory: folder,
    plansFolderPath: join(scratchDir, 'plans'),
    providerType: 'pi_compat',
    authType: 'api_key_with_endpoint',
    baseUrl: `http://127.0.0.1:${endpoint!.port}/v1`,
    customEndpoint: { api: 'openai-completions' },
    customModels: ['endpoint-model', 'other-model'],
    model: 'endpoint-model',
    piAuthProvider: 'openai',
    piAuth: { provider: 'openai', credential: { type: 'api_key', key: 'sk-test-endpoint-key' } },
  });
  await waitFor(() => received().some(m => m.type === 'ready'), 'ready');
}

const tool = (name: string) => ({ name, description: `The tool ${name}.`, inputSchema: { type: 'object', properties: {} } });
const systemText = (request: ModelRequest) => request.messages.filter(m => m.role === 'system' || m.role === 'developer').map(m => m.content).join('\n');
const toolNames = (request: ModelRequest) => (request.tools ?? []).map(t => t.function.name).filter(name => name.startsWith('mcp__'));

it('messages that need the session at once share one, and the first request has the app\'s system prompt and tools', async () => {
  await startServer();
  send(
    { type: 'set_auto_compaction', id: 'auto-1', enabled: true },
    { type: 'register_tools', tools: [tool(FIRST_TOOL)] },
    { type: 'prompt', id: 'turn-1', message: 'Hello', systemPrompt: SYSTEM_PROMPT },
    { type: 'ensure_session_ready', id: 'ready-1' },
  );
  await waitFor(() => ended() === 1, 'the turn to end');

  expect(requests).toHaveLength(1);
  expect(systemText(requests[0]!)).toBe(SYSTEM_PROMPT);
  expect(toolNames(requests[0]!)).toEqual([FIRST_TOOL]);
  const sessionIds = received().filter(m => m.type === 'session_id_update').map(m => m.sessionId);
  expect(sessionIds).toHaveLength(1);
  expect(received().find(m => m.type === 'ensure_session_ready_result')?.sessionId).toBe(sessionIds[0]);
  expect(received().find(m => m.type === 'set_auto_compaction_result')).toMatchObject({ success: true, enabled: true });
}, WAIT_MS * 3);

it('tools and a model that arrive while the session starts apply to the prompt behind them', async () => {
  await startServer();
  send({ type: 'register_tools', tools: [tool(FIRST_TOOL)] }, { type: 'set_auto_compaction', id: 'auto-1', enabled: true });
  // Sent in turn while the session is being made, so some of them come after it took its tools and model
  for (let i = 0; i < 40 && !received().some(m => m.type === 'session_id_update'); i++) {
    send({ type: 'register_tools', tools: [tool(FIRST_TOOL), tool(`${SECOND_TOOL}_${i}`)] });
    await Bun.sleep(1);
  }
  send(
    { type: 'register_tools', tools: [tool(FIRST_TOOL), tool(SECOND_TOOL)] },
    { type: 'set_model', model: 'other-model' },
    { type: 'prompt', id: 'turn-1', message: 'Hello', systemPrompt: SYSTEM_PROMPT },
  );
  await waitFor(() => ended() === 1, 'the turn to end');

  expect(requests).toHaveLength(1);
  expect(systemText(requests[0]!)).toBe(SYSTEM_PROMPT);
  expect(toolNames(requests[0]!)).toEqual([FIRST_TOOL, SECOND_TOOL]);
  expect(requests[0]!.model).toBe('other-model');

  // The chat goes on in the same session: the next request has the first turn
  send(
    { type: 'register_tools', tools: [tool(FIRST_TOOL)] },
    { type: 'prompt', id: 'turn-2', message: 'And again', systemPrompt: SYSTEM_PROMPT },
  );
  await waitFor(() => ended() === 2, 'the second turn to end');
  expect(requests[1]!.messages.filter(m => m.role !== 'system' && m.role !== 'developer').map(m => m.role)).toEqual(['user', 'assistant', 'user']);
  expect(toolNames(requests[1]!)).toEqual([FIRST_TOOL]);
}, WAIT_MS * 3);

it('a chat whose folder was changed goes on with its history, in the new folder', async () => {
  await startServer();
  send({ type: 'prompt', id: 'turn-1', message: 'Hello', systemPrompt: SYSTEM_PROMPT });
  await waitFor(() => ended() === 1, 'the turn to end');
  child!.kill();
  output = '';

  const otherFolder = join(scratchDir, 'worktree');
  mkdirSync(otherFolder);
  await startServer(otherFolder);
  send({ type: 'prompt', id: 'turn-2', message: 'And again', systemPrompt: SYSTEM_PROMPT });
  await waitFor(() => ended() === 1, 'the second turn to end');
  expect(requests[1]!.messages.filter(m => m.role !== 'system' && m.role !== 'developer').map(m => m.role)).toEqual(['user', 'assistant', 'user']);
}, WAIT_MS * 3);
