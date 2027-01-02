import { afterEach, beforeEach, expect, it } from 'bun:test';
import { spawn, type ChildProcessWithoutNullStreams } from 'node:child_process';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

/**
 * A chat that Pi shortens in the middle of a run: what the host told the agent once (the folder's rules, its task) stands right behind the summary, so the next
 * request to the model has it. Drives src/index.ts over its JSONL protocol as the host does, against a local endpoint with a model that reads one file after the other.
 */

const serverPath = join(import.meta.dir, 'index.ts');
const WAIT_MS = 25_000;
const RULES = 'Write each title in six words or fewer.';

/** So many make the chat of 40,000 tokens too long twice and more. */
const FILES = 14;

let folder: string;
let child: ChildProcessWithoutNullStreams | null = null;
let endpoint: ReturnType<typeof Bun.serve> | null = null;

beforeEach(() => {
  folder = mkdtempSync(join(tmpdir(), 'pi-after-summary-'));
  mkdirSync(join(folder, 'plans'), { recursive: true });
  for (let n = 1; n <= FILES; n++) writeFileSync(join(folder, `text-${n}.md`), Array.from({ length: 400 }, (_, line) => `Line ${line} of text ${n}: ${'what stood in it '.repeat(5)}`).join('\n'));
});

afterEach(async () => {
  child?.kill();
  child = null;
  endpoint?.stop(true);
  endpoint = null;
  // On Windows a stopped server process can hold a file in the folder for a moment (EBUSY)
  for (let attempt = 0; ; attempt++) {
    try {
      rmSync(folder, { recursive: true, force: true });
      return;
    } catch (error) {
      if (attempt >= 30) throw error;
      await Bun.sleep(100);
    }
  }
});

type Body = Record<string, any>;
const textOf = (message: Body): string => (typeof message.content === 'string' ? message.content : (message.content ?? []).map((part: Body) => part.text ?? '').join(''));
/** `sent`: what the model counts of the request, the instructions and the tools with it. Without it Pi counts the messages by itself. */
const answer = (delta: Body, finish: string, sent?: number) => new Response(
  [{ role: 'assistant', ...delta }, {}].map((part, i) => `data: ${JSON.stringify({ id: 'c1', object: 'chat.completion.chunk', created: 1, model: 'endpoint-model', choices: [{ index: 0, delta: part, finish_reason: i ? finish : null }], ...(i && sent ? { usage: { prompt_tokens: sent, completion_tokens: 1, total_tokens: sent + 1 } } : {}) })}\n\n`).join('') + 'data: [DONE]\n\n',
  { headers: { 'content-type': 'text/event-stream' } },
);

/** One run that reads `files` files. `said` is the host's answer before each summary: a text, null, or `undefined` for none at all. */
async function run(said: (asked: Body, n: number) => string | null | undefined, { files = FILES, isRefused = (_: number) => false, instructions = '' } = {}) {
  const requests: Body[] = [];
  const summaries: string[] = [];
  const asked: Body[] = [];
  let read = 0;
  const counted = (body: Body) => (instructions ? Math.ceil(JSON.stringify(body).length / 4) : undefined);
  endpoint = Bun.serve({
    hostname: '127.0.0.1',
    port: 0,
    fetch: async request => {
      const body = await request.json() as Body;
      if (textOf(body.messages[0]).includes('summarization')) {
        summaries.push(textOf(body.messages.at(-1)));
        if (isRefused(summaries.length)) return new Response('{"error":{"message":"no"}}', { status: 400 });
        return answer({ content: `Summary ${summaries.length}.` }, 'stop', counted(body));
      }
      requests.push(body);
      const sent = counted(body);
      if (read >= files) return answer({ content: 'All read.' }, 'stop', sent);
      read += 1;
      return answer({ tool_calls: [{ index: 0, id: `call-${read}`, type: 'function', function: { name: 'read', arguments: JSON.stringify({ path: `text-${read}.md` }) } }] }, 'tool_calls', sent);
    },
  });
  child = spawn(process.execPath, [serverPath], {
    cwd: folder,
    env: { PATH: process.env.PATH, HOME: folder, TMPDIR: folder, USERPROFILE: folder, TEMP: folder, TMP: folder, SYSTEMROOT: process.env.SYSTEMROOT },
    stdio: ['pipe', 'pipe', 'pipe'],
  });
  child.stderr.on('data', () => {});
  const messages: Body[] = [];
  const send = (message: object) => child!.stdin.write(`${JSON.stringify(message)}\n`);
  let rest = '';
  child.stdout.on('data', (data: Buffer) => {
    const lines = (rest + data.toString()).split('\n');
    rest = lines.pop() ?? '';
    for (const line of lines) {
      if (!line.startsWith('{')) continue;
      const message = JSON.parse(line) as Body;
      messages.push(message);
      if (message.type === 'pre_tool_use_request') send({ type: 'pre_tool_use_response', requestId: message.requestId, action: 'allow' });
      if (message.type === 'after_summary_request') {
        asked.push(message);
        const text = said(message, asked.length);
        if (text !== undefined) send({ type: 'after_summary_response', requestId: message.requestId, text });
      }
    }
  });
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
    type: 'init', apiKey: '', cwd: folder, thinkingLevel: 'off', workspaceRootPath: folder,
    sessionId: 'after-summary-test', sessionPath: join(folder, 'session'), workingDirectory: folder, plansFolderPath: join(folder, 'plans'),
    providerType: 'pi_compat', authType: 'api_key_with_endpoint', baseUrl: `http://127.0.0.1:${endpoint.port}/v1`,
    customEndpoint: { api: 'openai-completions' }, customModels: ['endpoint-model'], model: 'endpoint-model',
    piAuthProvider: 'openai', piAuth: { provider: 'openai', credential: { type: 'api_key', key: 'sk-test-endpoint-key' } },
    autoCompactWindow: 40_000,
  });
  await waitFor(m => m.type === 'ready', 'ready');
  send({ type: 'prompt', id: 'turn-1', message: 'Read the texts.', systemPrompt: instructions || 'You are a test.' });
  await waitFor(m => m.type === 'event' && m.event.type === 'agent_end' && !m.event.willRetry, 'the run to end');
  const ended = messages.filter(m => m.type === 'event' && m.event.type === 'compaction_end').map(m => m.event);
  return { requests, summaries, asked, ended, send, waitFor, used: messages.filter(m => m.type === 'side_usage') };
}

const shortened = (requests: Body[]) => requests.filter(body => body.messages.some((message: Body) => textOf(message).includes('<summary>')));

it('the next request after a summary in the middle of a run has the words of the host, once and behind it', async () => {
  const { requests, asked, ended, summaries } = await run((_, n) => `<after_summary>${RULES} (${n})</after_summary>`);
  expect(ended.length).toBeGreaterThan(1);
  expect(ended.every(event => event.isSaidAgain === true)).toBe(true);
  expect(asked).toHaveLength(ended.length);
  for (const body of shortened(requests)) {
    const texts = body.messages.map(textOf) as string[];
    const summary = texts.findIndex(text => text.includes('<summary>'));
    const told = texts.flatMap((text, at) => (text.includes(RULES) ? [at] : []));
    expect(told).toHaveLength(1);
    expect(told[0]!).toBeGreaterThan(summary);
  }
  // The model that writes the summary is told that they follow
  for (const text of summaries) expect(text).toContain('# What the assistant is told again');
}, WAIT_MS * 2);

it('where a summary comes with almost every file, the words behind the one before it are gone', async () => {
  // About 4,000 tokens: less than what stays word for word, so the words behind the last summary are among the newest messages
  for (let n = 1; n <= FILES; n++) writeFileSync(join(folder, `text-${n}.md`), `Text ${n}: ${'what stood in it '.repeat(900)}`);
  const words = `${RULES} ${'And so on. '.repeat(700)}`;
  const { requests, ended, summaries, used } = await run((_, n) => `<after_summary>${n}. ${words}</after_summary>`, { instructions: 'You are a test. '.repeat(7_600) });
  expect(ended.length).toBeGreaterThan(5);
  const told = shortened(requests).map(body => (body.messages.map(textOf) as string[]).filter(text => text.includes(RULES)).map(text => Number.parseInt(text.replace('<after_summary>', ''), 10)));
  // Always those behind the newest summary
  expect(told.every((numbers, at) => numbers.length === 1 && numbers[0]! >= (told[at - 1]?.[0] ?? 1))).toBe(true);
  expect(told.at(-1)).toEqual([ended.length]);
  // Each summary is reported with what it used: the turn pays for it
  expect(used).toHaveLength(summaries.length);
  expect(used.filter(({ model, isOfTurn, tokens }) => model !== 'endpoint-model' || isOfTurn !== true || tokens.output !== 1 || tokens.input < 1_000)).toEqual([]);
}, WAIT_MS * 2);

it('the host is told how much there may be: a sixteenth of the room of this chat', async () => {
  const { asked } = await run(() => null, { files: 7 });
  expect(asked.map(({ maxChars }) => maxChars)).toEqual(asked.map(() => 10_000));
  expect(asked.length).toBeGreaterThan(0);
}, WAIT_MS * 2);

it('a host with nothing to say changes nothing', async () => {
  const { requests, ended, summaries } = await run(() => null);
  expect(ended.length).toBeGreaterThan(1);
  expect(ended.some(event => event.isSaidAgain)).toBe(false);
  expect(shortened(requests).length).toBeGreaterThan(0);
  expect(JSON.stringify(requests)).not.toContain('after_summary');
  for (const text of summaries) expect(text).not.toContain('# What the assistant is told again');
}, WAIT_MS * 2);

it('a summary that the model refuses stops nothing: the next one is followed by the words again', async () => {
  const { requests, ended } = await run(() => RULES, { isRefused: n => n === 1 });
  expect(requests).toHaveLength(FILES + 1);
  expect(ended.map(event => [event.errorMessage !== undefined, event.isSaidAgain === true]).slice(0, 2)).toEqual([[true, false], [false, true]]);
  expect(textOf(shortened(requests)[0]!.messages.find((message: Body) => textOf(message) === RULES)!)).toBe(RULES);
}, WAIT_MS * 2);

it('a chat that a person shortens asks for nothing: their next message brings it', async () => {
  const { asked, send, waitFor } = await run(() => RULES, { files: 1 });
  expect(asked).toHaveLength(0);
  send({ type: 'compact', id: 'compact-1' });
  expect((await waitFor(m => m.type === 'compact_result', 'the shortened chat')).success).toBe(true);
  expect(asked).toHaveLength(0);
}, WAIT_MS * 2);
