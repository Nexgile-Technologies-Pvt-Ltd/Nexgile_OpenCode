import { afterEach, beforeEach, expect, it } from 'bun:test';
import { spawn, type ChildProcessWithoutNullStreams } from 'node:child_process';
import { mkdirSync, mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

/**
 * #1729: Pi tells the model to keep all of the earlier summary and names no length, so the summary of a long cloud run
 * grew with each shortening, from 11,000 to 100,000 characters, until the agent had no room left to work. Drives
 * src/index.ts over its JSONL protocol as the host does, against a local endpoint with a model that obeys Pi's words:
 * it repeats the earlier summary and adds the new, unless its request names a length.
 */

const serverPath = join(import.meta.dir, 'index.ts');
const WAIT_MS = 20_000;

let scratchDir: string;
let child: ChildProcessWithoutNullStreams | null = null;
let endpoint: ReturnType<typeof Bun.serve> | null = null;

beforeEach(() => {
  scratchDir = mkdtempSync(join(tmpdir(), 'pi-summary-length-'));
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

type Body = Record<string, any>;
type Answer = string | { text: string; finish: string };

const says = (answer: Answer) => {
  const { text, finish } = typeof answer === 'string' ? { text: answer, finish: 'stop' } : answer;
  return new Response(
    [{ role: 'assistant', content: text }, {}].map((delta, i) => `data: ${JSON.stringify({ id: 'c1', object: 'chat.completion.chunk', created: 1, model: 'endpoint-model', choices: [{ index: 0, delta, finish_reason: i ? finish : null }], ...(i ? { usage: { prompt_tokens: 3, completion_tokens: 4, total_tokens: 7 } } : {}) })}\n\n`).join('') + 'data: [DONE]\n\n',
    { headers: { 'content-type': 'text/event-stream' } },
  );
};

const textOf = (message: Body): string => (typeof message.content === 'string' ? message.content : message.content.map((part: Body) => part.text ?? '').join(''));
/** What a request for a summary asks, else undefined. */
const askedOf = (body: Body): string | undefined => (textOf(body.messages[0]).includes('summarization') ? textOf(body.messages.at(-1)) : undefined);
/** The words the request allows, if it names a length. */
const allowed = (asked: string): number | undefined => {
  const said = /at most ([\d,]+) words/.exec(asked)?.[1];
  return said ? Number(said.replace(',', '')) : undefined;
};
const step = (n: number) => `- [x] Read file${n}.cs in full: ${'what stood in it '.repeat(300)}\n`;

/** A chat that is shortened after each question; `summarize` answers the requests for a summary. */
async function chat(summarize: (asked: string, n: number) => Answer, more: Body = {}) {
  const asked: string[] = [];
  const chatRequests: Body[] = [];
  endpoint = Bun.serve({
    hostname: '127.0.0.1',
    port: 0,
    fetch: async request => {
      const body = await request.json() as Body;
      const question = askedOf(body);
      if (question === undefined) {
        chatRequests.push(body);
        return says('Fine.');
      }
      asked.push(question);
      return says(summarize(question, asked.length));
    },
  });
  child = spawn(process.execPath, [serverPath], {
    cwd: scratchDir,
    env: { PATH: process.env.PATH, HOME: scratchDir, TMPDIR: scratchDir, USERPROFILE: scratchDir, TEMP: scratchDir, TMP: scratchDir, SYSTEMROOT: process.env.SYSTEMROOT },
    stdio: ['pipe', 'pipe', 'pipe'],
  });
  child.stderr.on('data', () => {});
  const messages: Body[] = [];
  let rest = '';
  child.stdout.on('data', (data: Buffer) => {
    const lines = (rest + data.toString()).split('\n');
    rest = lines.pop() ?? '';
    for (const line of lines) if (line.startsWith('{')) messages.push(JSON.parse(line));
  });
  const send = (message: object) => child!.stdin.write(`${JSON.stringify(message)}\n`);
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
    type: 'init', apiKey: '', cwd: scratchDir, thinkingLevel: 'off', workspaceRootPath: scratchDir,
    sessionId: 'summary-length-test', sessionPath: join(scratchDir, 'session'), workingDirectory: scratchDir, plansFolderPath: join(scratchDir, 'plans'),
    providerType: 'pi_compat', authType: 'api_key_with_endpoint', baseUrl: `http://127.0.0.1:${endpoint.port}/v1`,
    customEndpoint: { api: 'openai-completions' }, customModels: ['endpoint-model'], model: 'endpoint-model',
    piAuthProvider: 'openai', piAuth: { provider: 'openai', credential: { type: 'api_key', key: 'sk-test-endpoint-key' } },
    ...more,
  });
  await waitFor(m => m.type === 'ready', 'ready');
  let turn = 0;
  const ask = async (message: string) => {
    const from = messages.length;
    send({ type: 'prompt', id: `turn-${++turn}`, message, systemPrompt: 'You are a test.' });
    await waitFor(m => messages.indexOf(m) >= from && m.type === 'event' && m.event.type === 'agent_end', 'the turn to end');
  };
  return {
    asked,
    ask,
    /** The summary as the next question sends it. */
    summary: (): string => chatRequests.at(-1)!.messages.map(textOf).find((text: string) => text.includes('<summary>')) ?? '',
    async round(n: number): Promise<Body> {
      await ask(`Question ${n}.`);
      send({ type: 'compact', id: `compact-${n}` });
      return waitFor(m => m.type === 'compact_result' && m.id === `compact-${n}`, 'the shortened chat');
    },
  };
}

it('the summary of a chat that is shortened again and again keeps its size', async () => {
  // Obeys: with a length it writes that many words, without one the earlier summary and the new step
  const c = await chat((asked, n) => {
    const words = allowed(asked);
    const earlier = /<previous-summary>\n([\s\S]*?)\n<\/previous-summary>/.exec(asked)?.[1] ?? '## Done\n';
    const all = `${earlier}${step(n)}`;
    return words === undefined ? all : all.split(' ').slice(0, words).join(' ');
  });
  for (let n = 1; n <= 9; n++) expect((await c.round(n)).success).toBe(true);
  await c.ask('How far are you?');
  // 131,072 tokens of window: 6,553 for the summary
  expect(c.summary().length).toBeLessThan(6_553 * 4 * 1.5);
  expect(c.summary()).toContain('file1.cs');
}, WAIT_MS * 3);

it('each request for a summary names a length: a share of the window, or of where the chat is shortened', async () => {
  const large = await chat(() => 'Short.');
  await large.round(1);
  await large.round(2);
  expect(new Set(large.asked.map(allowed))).toEqual(new Set([3_750]));
  expect(large.asked.some(asked => asked.includes('<previous-summary>'))).toBe(true);
  // and how much can be read after it, so the next steps are parts that fit
  for (const asked of large.asked) expect(asked).toContain('can read about 18700 words');
  child?.kill();
  endpoint?.stop(true);
  const early = await chat(() => 'Short.', { autoCompactWindow: 40_000 });
  await early.round(1);
  expect(new Set(early.asked.map(allowed))).toEqual(new Set([1_150]));
}, WAIT_MS * 2);

it('a summary that is much too long all the same is shortened once more', async () => {
  const long = 'What was read. '.repeat(4_000);
  const c = await chat((_, n) => (n === 1 ? long : 'The short one.'));
  expect((await c.round(1)).success).toBe(true);
  expect(c.asked).toHaveLength(2);
  expect(c.asked[1]).toContain(long.trim());
  await c.ask('How far are you?');
  expect(c.summary()).toContain('The short one.');
  expect(c.summary()).not.toContain('What was read.');
}, WAIT_MS);

it.each([
  ['was cut off', { text: 'Half of', finish: 'length' }],
  ['is empty', ''],
  ['is no shorter', 'x'.repeat(70_000)],
] satisfies [string, Answer][])('the long summary stays when the second one %s', async (_, second) => {
  const c = await chat((__, n) => (n === 1 ? 'What was read. '.repeat(4_000) : second));
  expect((await c.round(1)).success).toBe(true);
  expect(c.asked).toHaveLength(2);
  await c.ask('How far are you?');
  expect(c.summary()).toContain('What was read.');
}, WAIT_MS);
