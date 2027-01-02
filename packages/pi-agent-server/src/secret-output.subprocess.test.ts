import { afterEach, beforeEach, expect, it } from 'bun:test';
import { spawn, type ChildProcessWithoutNullStreams } from 'node:child_process';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { SECRET_ENV_NAMES_ENV } from '../../shared/src/agent/secret-output.ts';
import { SESSION_IDENTITY_ENV } from '../../shared/src/sandbox/session-identity.ts';
import { OWN_SECRETS_FILES, OWN_SECRETS_ROOT_ENV } from '../../shared/src/sandbox/session-secrets.ts';

/**
 * The values of the workspace's and the project's secrets are in the environment of the agent's commands. What a
 * command prints of them (`env`) must reach neither the model nor the host (the chat). Drives src/index.ts over its
 * JSONL protocol as the host does, against a local OpenAI-compatible endpoint that asks for two tools.
 */

const serverPath = join(import.meta.dir, 'index.ts');
const WAIT_MS = 20_000;
const SECRET = 'northwind-demo-A41c';
/** What somebody has for themselves (CTL-8): it came while the agent's program was running. */
const OWN = 'anna-own-key-77';
/** A sign-in to a cloud account (MCH-13). */
const SIGN_IN = [{ alg: 'RS256' }, { sub: 'org:acme-dev:repo:acme/shop-demo:branch:main', organization_id: 'one', started_by: 'person' }].map(part => Buffer.from(JSON.stringify(part)).toString('base64url')).join('.') + '.c2lnbmF0dXJl';

let scratchDir: string;
let child: ChildProcessWithoutNullStreams | null = null;
let endpoint: ReturnType<typeof Bun.serve> | null = null;

beforeEach(() => {
  scratchDir = mkdtempSync(join(tmpdir(), 'pi-secret-output-'));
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

it("answers with a secret's name instead of its value, for the model and the host, and leaves a file's text alone", async () => {
  writeFileSync(join(scratchDir, 'notes.txt'), `kept in a file: ${SECRET}\n`);
  writeFileSync(join(scratchDir, 'amazon.jwt'), SIGN_IN);
  mkdirSync(join(scratchDir, 'own'));
  const calls = [
    { name: 'bash', arguments: { command: 'echo "token=$DEPLOY_TOKEN names=[$NEXGILE_SECRET_ENV_NAMES]"' } },
    { name: 'bash', arguments: { command: 'echo "failed with $DEPLOY_TOKEN"; exit 3' } },
    { name: 'read', arguments: { path: join(scratchDir, 'notes.txt') } },
    { name: 'bash', arguments: { command: `cat ${join(scratchDir, 'amazon.jwt').replaceAll('\\', '/')}` } },
    { name: 'bash', arguments: { command: `printf '%s' '[["API_KEY","${OWN}"]]' > ${join(scratchDir, 'own', OWN_SECRETS_FILES.known)}; echo "own=${OWN} and $DEPLOY_TOKEN"` } },
  ];
  /** The tool answers the model was sent, in the order of `calls` */
  let toolTexts: string[] = [];
  endpoint = Bun.serve({
    hostname: '127.0.0.1',
    port: 0,
    async fetch(request) {
      const body = await request.json() as { messages?: Array<{ role: string; content: unknown }> };
      toolTexts = (body.messages ?? []).filter(m => m.role === 'tool').map(m => JSON.stringify(m.content));
      const call = calls[toolTexts.length];
      const chunk = (delta: Record<string, unknown>, finish: string | null) =>
        `data: ${JSON.stringify({ id: 'c1', object: 'chat.completion.chunk', created: 1, model: 'endpoint-model', choices: [{ index: 0, delta, finish_reason: finish }], ...(finish ? { usage: { prompt_tokens: 3, completion_tokens: 4, total_tokens: 7 } } : {}) })}\n\n`;
      const delta = call
        ? { role: 'assistant', content: null, tool_calls: [{ index: 0, id: `call_${toolTexts.length}`, type: 'function', function: { name: call.name, arguments: JSON.stringify(call.arguments) } }] }
        : { role: 'assistant', content: 'Done.' };
      return new Response(chunk(delta, null) + chunk({}, call ? 'tool_calls' : 'stop') + 'data: [DONE]\n\n', { headers: { 'content-type': 'text/event-stream' } });
    },
  });

  child = spawn(process.execPath, [serverPath], {
    cwd: scratchDir,
    env: {
      PATH: process.env.PATH, HOME: scratchDir, TMPDIR: scratchDir, USERPROFILE: scratchDir, TEMP: scratchDir, TMP: scratchDir, SYSTEMROOT: process.env.SYSTEMROOT,
      DEPLOY_TOKEN: SECRET, [SECRET_ENV_NAMES_ENV]: 'DEPLOY_TOKEN', [SESSION_IDENTITY_ENV]: join(scratchDir, 'cloud'), [OWN_SECRETS_ROOT_ENV]: join(scratchDir, 'own'),
    },
    stdio: ['pipe', 'pipe', 'pipe'],
  });
  child.stderr.on('data', () => {});
  const send = (message: object) => child!.stdin.write(`${JSON.stringify(message)}\n`);
  let ready = false;
  let ended = false;
  let rest = '';
  const bashEvents: string[] = [];
  child.stdout.on('data', (data: Buffer) => {
    const lines = (rest + data.toString()).split('\n');
    rest = lines.pop() ?? '';
    for (const line of lines) {
      if (!line.startsWith('{')) continue;
      const message = JSON.parse(line) as { type: string; requestId?: string; event?: Record<string, unknown> };
      if (message.type === 'ready') ready = true;
      if (message.type === 'pre_tool_use_request') send({ type: 'pre_tool_use_response', requestId: message.requestId, action: 'allow' });
      if (message.event?.type === 'agent_end') ended = true;
      if (String(message.event?.type).startsWith('tool_execution') && message.event?.toolName === 'bash') bashEvents.push(line);
    }
  });
  async function waitFor(what: () => boolean, label: string): Promise<void> {
    const deadline = Date.now() + WAIT_MS;
    while (!what()) {
      if (Date.now() > deadline) throw new Error(`timed out waiting for ${label}: ${JSON.stringify(toolTexts)}`);
      await Bun.sleep(5);
    }
  }
  send({
    type: 'init', apiKey: '', cwd: scratchDir, thinkingLevel: 'off', workspaceRootPath: scratchDir,
    sessionId: 'secret-output-test', sessionPath: join(scratchDir, 'session'), workingDirectory: scratchDir, plansFolderPath: join(scratchDir, 'plans'),
    providerType: 'pi_compat', authType: 'api_key_with_endpoint', baseUrl: `http://127.0.0.1:${endpoint.port}/v1`,
    customEndpoint: { api: 'openai-completions' }, customModels: ['endpoint-model'], model: 'endpoint-model',
    piAuthProvider: 'openai', piAuth: { provider: 'openai', credential: { type: 'api_key', key: 'sk-test-endpoint-key' } },
  });
  await waitFor(() => ready, 'ready');
  send({ type: 'prompt', id: 'turn-1', message: 'Print the environment', systemPrompt: 'You are a test.' });
  await waitFor(() => ended, 'the end of the turn');

  expect(toolTexts).toHaveLength(calls.length);
  expect(toolTexts[0]).toContain('token=[secret DEPLOY_TOKEN] names=[]');
  expect(toolTexts[1]).toContain('failed with [secret DEPLOY_TOKEN]');
  expect(toolTexts[2]).toContain(SECRET);
  expect(toolTexts[3]).toContain('[secret cloud sign-in]');
  expect(toolTexts[4]).toContain('own=[secret API_KEY] and [secret DEPLOY_TOKEN]');
  expect(bashEvents.join('\n')).toContain('[secret DEPLOY_TOKEN]');
  expect(bashEvents.join('\n')).not.toContain(SECRET);
  expect(bashEvents.join('\n') + toolTexts.join('\n')).not.toContain(SIGN_IN);
}, WAIT_MS * 3);
