import { afterEach, beforeEach, expect, it } from 'bun:test';
import { spawn, type ChildProcessWithoutNullStreams } from 'node:child_process';
import { mkdirSync, mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { removeFolder } from '../../shared/src/utils/remove-folder.ts';

/**
 * What a person saves in a file stays when the agent writes it from what it read before: in the same turn, and on the next day, when the engine was started again. Drives src/index.ts over
 * its JSONL protocol as the host does, against a local endpoint that asks for the tools.
 */

const WAIT_MS = 20_000;
const CHANGED = 'has changed since you last read or wrote it';

let root = '';
let child: ChildProcessWithoutNullStreams | null = null;
let endpoint: ReturnType<typeof Bun.serve> | null = null;

beforeEach(() => {
  root = mkdtempSync(join(tmpdir(), 'pi-seen-files-'));
  mkdirSync(join(root, 'plans'));
});
afterEach(async () => {
  child?.kill();
  child = null;
  endpoint?.stop(true);
  endpoint = null;
  await removeFolder(root);
});

it('asks for another look before it takes away what a person saved, also after the engine was started again', async () => {
  const file = join(root, 'page.html');
  const write = (content: string) => ({ name: 'write', arguments: { path: file, content } });
  const read = { name: 'read', arguments: { path: file } };
  /** What some models do when `write` said no. */
  const command = (text: string) => ({ name: 'bash', arguments: { command: `cat > '${file}' <<'EOF'\n${text}EOF` } });
  /** What happens beside the agent before it gets to its next call, and that call. */
  const steps: Array<{ saved?: string; call: { name: string; arguments: object } | null }> = [
    { saved: 'first\n', call: read },
    { saved: 'first, of the person\n', call: write('of the agent\n') },
    { call: read },
    { call: write('first, of the person, of the agent\n') },
    { call: null },
    // on the next day
    { saved: 'of the person again\n', call: write('of the agent again\n') },
    { call: command('of the agent again\n') },
    { call: read },
    { call: command('of both\n') },
    { call: write('of both, and more\n') },
    { call: null },
  ];
  let at = 0;
  let answers: string[] = [];
  const stands: string[] = [];
  endpoint = Bun.serve({
    hostname: '127.0.0.1',
    port: 0,
    async fetch(request) {
      const body = await request.json() as { messages?: Array<{ role: string; content: unknown }> };
      answers = (body.messages ?? []).filter(m => m.role === 'tool').map(m => JSON.stringify(m.content));
      if (at > 0) stands.push(readFileSync(file, 'utf8'));
      const { saved, call } = steps[at] ?? { call: null };
      at++;
      if (saved !== undefined) writeFileSync(file, saved);
      const chunk = (delta: Record<string, unknown>, finish: string | null) =>
        `data: ${JSON.stringify({ id: 'c1', object: 'chat.completion.chunk', created: 1, model: 'endpoint-model', choices: [{ index: 0, delta, finish_reason: finish }] })}\n\n`;
      const delta = call
        ? { role: 'assistant', content: null, tool_calls: [{ index: 0, id: `call_${at}`, type: 'function', function: { name: call.name, arguments: JSON.stringify(call.arguments) } }] }
        : { role: 'assistant', content: 'Done.' };
      return new Response(chunk(delta, null) + chunk({}, call ? 'tool_calls' : 'stop') + 'data: [DONE]\n\n', { headers: { 'content-type': 'text/event-stream' } });
    },
  });

  const asked: string[] = [];
  const turn = async (message: string) => {
    const engine = spawn(process.execPath, [join(import.meta.dir, 'index.ts')], {
      cwd: root,
      env: { PATH: process.env.PATH, HOME: root, TMPDIR: root, USERPROFILE: root, TEMP: root, TMP: root, SYSTEMROOT: process.env.SYSTEMROOT },
      stdio: ['pipe', 'pipe', 'pipe'],
    });
    child = engine;
    engine.stderr.on('data', () => {});
    const send = (out: object) => engine.stdin.write(`${JSON.stringify(out)}\n`);
    const said = new Set<string>();
    let rest = '';
    engine.stdout.on('data', (data: Buffer) => {
      const lines = (rest + data.toString()).split('\n');
      rest = lines.pop() ?? '';
      for (const line of lines) {
        if (!line.startsWith('{')) continue;
        const got = JSON.parse(line) as { type: string; requestId?: string; toolName?: string; event?: { type?: string } };
        if (got.type === 'pre_tool_use_request') {
          asked.push(got.toolName!);
          send({ type: 'pre_tool_use_response', requestId: got.requestId, action: 'allow' });
        }
        said.add(got.event?.type ?? got.type);
      }
    });
    const heard = async (what: string) => {
      for (const end = Date.now() + WAIT_MS; !said.has(what); await Bun.sleep(5)) if (Date.now() > end) throw new Error(`no ${what}: ${JSON.stringify(answers)}`);
    };
    send({
      type: 'init', apiKey: '', cwd: root, thinkingLevel: 'off', workspaceRootPath: root, sessionId: 'seen-files-test', sessionPath: join(root, 'session'), workingDirectory: root,
      plansFolderPath: join(root, 'plans'), providerType: 'pi_compat', authType: 'api_key_with_endpoint', baseUrl: `http://127.0.0.1:${endpoint!.port}/v1`,
      customEndpoint: { api: 'openai-completions' }, customModels: ['endpoint-model'], model: 'endpoint-model',
      piAuthProvider: 'openai', piAuth: { provider: 'openai', credential: { type: 'api_key', key: 'sk-test-endpoint-key' } },
    });
    await heard('ready');
    send({ type: 'prompt', id: message, message, systemPrompt: 'You are a test.' });
    await heard('agent_end');
    const ended = new Promise(resolve => engine.once('exit', resolve));
    engine.kill();
    await ended;
  };

  await turn('Make the page');
  expect(stands).toEqual(['first\n', 'first, of the person\n', 'first, of the person\n', 'first, of the person, of the agent\n']);
  expect(answers).toHaveLength(4);
  expect(answers[1]).toContain(CHANGED);
  expect(answers[2]).toContain('first, of the person');
  // nobody was asked about the change that was refused
  expect(asked).toEqual(['Read', 'Read', 'Write']);

  await turn('Make it again');
  expect(stands.slice(5)).toEqual([...Array(3).fill('of the person again\n'), 'of both\n', 'of both, and more\n']);
  expect(answers.slice(4).map(text => text.includes(CHANGED))).toEqual([true, true, false, false, false]);
  expect(answers[5]).toContain('The command was not run');
  expect(asked.slice(3)).toEqual(['Read', 'Bash', 'Write']);
}, WAIT_MS * 3);
