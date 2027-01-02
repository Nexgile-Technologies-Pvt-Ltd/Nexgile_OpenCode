import { afterEach, beforeEach, expect, it } from 'bun:test';
import { spawn, type ChildProcessWithoutNullStreams } from 'node:child_process';
import { mkdirSync, mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { removeFolder } from '../../shared/src/utils/remove-folder.ts';

/**
 * #2305: the provider's computer fails in the middle of an answer and says so inside of the stream, with the status 200. Drives src/index.ts over its
 * JSONL protocol as the host does, against a local OpenAI-compatible endpoint.
 */

const serverPath = join(import.meta.dir, 'index.ts');
const chunk = (delta: Record<string, unknown>, finish: string | null) =>
  `data: ${JSON.stringify({ id: 'c1', object: 'chat.completion.chunk', created: 1, model: 'endpoint-model', choices: [{ index: 0, delta, finish_reason: finish }] })}\n\n`;
const HALF = chunk({ role: 'assistant', content: '' }, null) + chunk({ content: 'I begin to ' }, null);
const WHOLE = chunk({ role: 'assistant', content: '' }, null) + chunk({ content: 'Here is the whole answer.' }, null) + chunk({}, 'stop') + 'data: [DONE]\n\n';
const FAULT = `data: ${JSON.stringify({ error: { message: 'The server had an error while processing your request', type: 'server_error' } })}\n\n`;

let folder: string;
let child: ChildProcessWithoutNullStreams | null = null;
let endpoint: ReturnType<typeof Bun.serve> | null = null;

beforeEach(() => {
  folder = mkdtempSync(join(tmpdir(), 'pi-asks-again-'));
  mkdirSync(join(folder, 'plans'), { recursive: true });
});

afterEach(async () => {
  child?.kill();
  child = null;
  endpoint?.stop(true);
  endpoint = null;
  await removeFolder(folder);
});

/** The answers of the model, one for each request; what the host hears of the turn. */
async function turn(answers: string[]): Promise<{ requests: number; ends: string[] }> {
  let requests = 0;
  endpoint = Bun.serve({
    hostname: '127.0.0.1',
    port: 0,
    fetch: () => new Response(answers[Math.min(requests++, answers.length - 1)], { status: 200, headers: { 'content-type': 'text/event-stream' } }),
  });
  const program = spawn(process.execPath, [serverPath], { cwd: folder, env: { ...process.env, HOME: folder, USERPROFILE: folder }, stdio: ['pipe', 'pipe', 'pipe'] });
  child = program;
  program.stderr.resume();
  const send = (message: object) => program.stdin.write(`${JSON.stringify(message)}\n`);
  const ends: string[] = [];
  let rest = '';
  await new Promise<void>((done, failed) => {
    program.on('exit', () => failed(new Error(`the engine ended: ${ends.join(' | ')}`)));
    program.stdout.on('data', (data: Buffer) => {
      const lines = (rest + data.toString()).split('\n');
      rest = lines.pop() ?? '';
      for (const line of lines) {
        if (!line.startsWith('{')) continue;
        const message = JSON.parse(line) as { type: string; event?: { type: string; willRetry?: boolean; message?: { role: string; stopReason: string; errorMessage?: string; content: { text?: string }[] } } };
        if (message.type === 'ready') send({ type: 'prompt', id: 't1', message: 'Hello.', systemPrompt: 'You are a test.' });
        const event = message.type === 'event' ? message.event : undefined;
        if (event?.type === 'message_end' && event.message?.role === 'assistant') ends.push(event.message.stopReason === 'error' ? `error: ${event.message.errorMessage}` : event.message.content.map((part) => part.text).join(''));
        if (event?.type === 'agent_end' && !event.willRetry) done();
      }
    });
    send({
      type: 'init', apiKey: '', cwd: folder, thinkingLevel: 'off', workspaceRootPath: folder, sessionId: 's', sessionPath: join(folder, 'session'), workingDirectory: folder,
      plansFolderPath: join(folder, 'plans'), providerType: 'pi_compat', authType: 'api_key_with_endpoint', baseUrl: `http://127.0.0.1:${endpoint!.port}/v1`,
      customEndpoint: { api: 'openai-completions' }, customModels: ['endpoint-model'], model: 'endpoint-model', piAuthProvider: 'openai',
      piAuth: { provider: 'openai', credential: { type: 'api_key', key: 'sk-test' } },
    });
  });
  program.removeAllListeners('exit');
  return { requests, ends };
}

it('the provider fails in the middle of an answer: the model is asked again, and the answer comes', async () => {
  const { requests, ends } = await turn([HALF + FAULT, WHOLE]);
  expect(requests).toBe(2);
  expect(ends).toEqual(['error: The server had an error while processing your request (server error)', 'Here is the whole answer.']);
}, 60_000);

it("the provider's filter stopped the answer: it is not asked the same again", async () => {
  const { requests, ends } = await turn([HALF + chunk({}, 'content_filter') + 'data: [DONE]\n\n', WHOLE]);
  expect(requests).toBe(1);
  expect(ends).toEqual(['error: Provider finish_reason: content_filter']);
}, 60_000);
