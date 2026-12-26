import { afterEach, beforeEach, describe, expect, it } from 'bun:test';
import { spawn, type ChildProcessWithoutNullStreams } from 'node:child_process';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { detectSandboxBackend } from '../../shared/src/sandbox/index.ts';

/**
 * `init.keptApart`: the agent workspace of a project works for everybody in it, so a command of a chat with the Specs
 * agent sees its own session folder and none of the others. Drives src/index.ts over its JSONL protocol as the host
 * does, in the runner's forced sandbox, against a local OpenAI-compatible endpoint that asks for one command.
 */

const serverPath = join(import.meta.dir, 'index.ts');
const WAIT_MS = 20_000;
const backend = process.platform === 'linux' ? await detectSandboxBackend('linux') : { kind: null };
const bwrap = backend.kind === 'bwrap' ? describe : describe.skip;

let root: string;
let child: ChildProcessWithoutNullStreams | null = null;
let endpoint: ReturnType<typeof Bun.serve> | null = null;

/** What the model is sent as the answer of `command`, run by the session `mine`. */
async function answerOf(command: string, init: { keptApart?: boolean }): Promise<string> {
  let answer: string | undefined;
  endpoint = Bun.serve({
    hostname: '127.0.0.1',
    port: 0,
    async fetch(request) {
      const body = await request.json() as { messages?: Array<{ role: string; content: unknown }> };
      const tool = (body.messages ?? []).find(m => m.role === 'tool');
      if (tool) answer = JSON.stringify(tool.content);
      const chunk = (delta: Record<string, unknown>, finish: string | null) =>
        `data: ${JSON.stringify({ id: 'c1', object: 'chat.completion.chunk', created: 1, model: 'endpoint-model', choices: [{ index: 0, delta, finish_reason: finish }], ...(finish ? { usage: { prompt_tokens: 3, completion_tokens: 4, total_tokens: 7 } } : {}) })}\n\n`;
      const delta = tool
        ? { role: 'assistant', content: 'Done.' }
        : { role: 'assistant', content: null, tool_calls: [{ index: 0, id: 'call_1', type: 'function', function: { name: 'bash', arguments: JSON.stringify({ command }) } }] };
      return new Response(chunk(delta, null) + chunk({}, tool ? 'stop' : 'tool_calls') + 'data: [DONE]\n\n', { headers: { 'content-type': 'text/event-stream' } });
    },
  });

  const config = join(root, 'data', 'config');
  const workspace = join(config, 'workspaces', 'cloud', '.nexgile');
  const work = join(root, 'data', 'workspace');
  child = spawn(process.execPath, [serverPath], {
    cwd: work,
    env: { PATH: process.env.PATH, HOME: join(root, 'data', 'home'), NEXGILE_CONFIG_DIR: config, NEXGILE_SANDBOX_REQUIRED: '1' },
    stdio: ['pipe', 'pipe', 'pipe'],
  });
  child.stderr.on('data', () => {});
  const send = (message: object) => child!.stdin.write(`${JSON.stringify(message)}\n`);
  let ready = false;
  let ended = false;
  let rest = '';
  child.stdout.on('data', (data: Buffer) => {
    const lines = (rest + data.toString()).split('\n');
    rest = lines.pop() ?? '';
    for (const line of lines) {
      if (!line.startsWith('{')) continue;
      const message = JSON.parse(line) as { type: string; requestId?: string; event?: Record<string, unknown> };
      if (message.type === 'ready') ready = true;
      if (message.type === 'pre_tool_use_request') send({ type: 'pre_tool_use_response', requestId: message.requestId, action: 'allow' });
      if (message.event?.type === 'agent_end') ended = true;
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
    type: 'init', apiKey: '', cwd: work, thinkingLevel: 'off', workspaceRootPath: workspace,
    sessionId: 'mine', sessionPath: join(workspace, 'sessions', 'mine'), workingDirectory: work, plansFolderPath: join(workspace, 'sessions', 'mine', 'plans'),
    providerType: 'pi_compat', authType: 'api_key_with_endpoint', baseUrl: `http://127.0.0.1:${endpoint.port}/v1`,
    customEndpoint: { api: 'openai-completions' }, customModels: ['endpoint-model'], model: 'endpoint-model',
    piAuthProvider: 'openai', piAuth: { provider: 'openai', credential: { type: 'api_key', key: 'sk-test-endpoint-key' } },
    ...init,
  });
  await waitFor(() => ready, 'ready');
  send({ type: 'prompt', id: 'turn-1', message: 'Look around', systemPrompt: 'You are a test.' });
  await waitFor(() => ended && answer !== undefined, 'the end of the turn');
  return answer!;
}

bwrap('the commands of a session kept apart, under bubblewrap', () => {
  beforeEach(() => {
    // Not under /tmp: the sandbox replaces /tmp with its own private folder
    root = mkdtempSync('/var/tmp/nx-kept-apart-');
    const sessions = join(root, 'data', 'config', 'workspaces', 'cloud', '.nexgile', 'sessions');
    for (const dir of [join(sessions, 'mine', 'plans'), join(sessions, 'another-persons'), join(root, 'data', 'workspace'), join(root, 'data', 'home')]) mkdirSync(dir, { recursive: true });
    writeFileSync(join(sessions, 'mine', 'result.txt'), 'MY-OWN-RESULT');
    writeFileSync(join(sessions, 'another-persons', 'session.jsonl'), 'ANOTHER-PERSONS-CHAT');
  });

  afterEach(() => {
    child?.kill();
    child = null;
    endpoint?.stop(true);
    endpoint = null;
    rmSync(root, { recursive: true, force: true });
  });

  const look = () => {
    const sessions = join(root, 'data', 'config', 'workspaces', 'cloud', '.nexgile', 'sessions');
    return `cat ${join(sessions, 'mine', 'result.txt')}; cat ${join(sessions, 'another-persons', 'session.jsonl')}; ls ${sessions}`;
  };

  it('see its own folder and nothing of another session', async () => {
    const answer = await answerOf(look(), { keptApart: true });
    expect(answer).toContain('MY-OWN-RESULT');
    expect(answer).not.toContain('ANOTHER-PERSONS-CHAT');
  }, WAIT_MS * 3);

  it('see the others as before in a workspace of one person', async () => {
    const answer = await answerOf(look(), {});
    expect(answer).toContain('MY-OWN-RESULT');
    expect(answer).toContain('ANOTHER-PERSONS-CHAT');
  }, WAIT_MS * 3);
});
