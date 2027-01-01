import { createBashToolDefinition, createLocalBashOperations, type BashOperations } from '@earendil-works/pi-coding-agent';
import { afterEach, describe, expect, it } from 'bun:test';
import { readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { createSecretMask } from '../../shared/src/agent/secret-output.ts';
import { withBoundedOutput } from './bounded-output.ts';
import { withHiddenValues } from './hidden-values.ts';

const KEY = 'anna-own-key-77-demo';
const mask = createSecretMask({ API_KEY: KEY })!;

/** What comes out of a command that prints `pieces`. */
async function printed(pieces: ReadonlyArray<string | Buffer>, fails = false): Promise<Buffer> {
  const out: Buffer[] = [];
  const operations = { exec: async (_command, _cwd, { onData }) => {
    for (const piece of pieces) onData(Buffer.from(piece));
    if (fails) throw new Error('timeout:5');
    return { exitCode: 0 };
  } } satisfies BashOperations;
  await withHiddenValues(operations, mask).exec('', '/', { onData: data => { out.push(data); } }).catch(() => undefined);
  return Buffer.concat(out);
}

describe('the values of secrets in what a command prints', () => {
  it('are hidden in each piece, and where two or many pieces have a part each, also of a command that fails', async () => {
    const text = `ä one=${KEY} two=${KEY}€ end`;
    for (const fails of [false, true]) {
      expect((await printed([text], fails)).toString()).toBe('ä one=[secret API_KEY] two=[secret API_KEY]€ end');
      for (const size of [1, 2, 3, 7, 19, 20, 21]) {
        const bytes = Buffer.from(text);
        const pieces = Array.from({ length: Math.ceil(bytes.length / size) }, (_, i) => bytes.subarray(i * size, (i + 1) * size));
        expect([size, (await printed(pieces, fails)).toString()]).toEqual([size, 'ä one=[secret API_KEY] two=[secret API_KEY]€ end']);
      }
    }
  });

  it('change nothing else: a beginning of a value that goes on in another way, an end without one, and the mark of a file at its start', async () => {
    for (const pieces of [['anna-own-', 'keys are here'], ['ends with anna-own-k'], ['\uFEFFtext'], [], ['']]) expect((await printed(pieces)).toString()).toBe(pieces.join(''));
  });

  it('cost nothing where there are none', () => {
    const operations = createLocalBashOperations();
    expect(withHiddenValues(operations, null)).toBe(operations);
  });
});

describe.skipIf(process.platform === 'win32')("the agent's bash tool", () => {
  const files: string[] = [];
  afterEach(() => { for (const file of files.splice(0)) rmSync(file, { force: true }); });
  const run = async (command: string, timeout?: number) => {
    const tool = createBashToolDefinition(tmpdir(), { operations: withHiddenValues(withBoundedOutput(createLocalBashOperations()), mask) });
    const got = await tool.execute('call', { command, timeout }, undefined, undefined, undefined as never).then(
      ({ content }) => (content as Array<{ text: string }>).map(({ text }) => text).join(''),
      (error: Error) => error.message,
    );
    const file = /Full output: (\/\S+?)\]/.exec(got)?.[1];
    if (file) files.push(file);
    return { got, kept: file ? readFileSync(file, 'utf8') : '' };
  };
  const PRINT = `for i in 1 2 3; do echo "$i ${KEY}"; yes filler | head -c 30000; done; echo "last ${KEY}"`;

  it('has no value in the file of a long output, nor in what the agent sees of it', async () => {
    const { got, kept } = await run(PRINT);
    expect(got).toContain('last [secret API_KEY]');
    expect(kept.match(/\[secret API_KEY\]/g)).toHaveLength(4);
    expect(kept).not.toContain(KEY);
  });

  it('nor in that of a command that took too long', async () => {
    const { got, kept } = await run(`${PRINT}; sleep 30`, 1);
    expect(got).toContain('timed out');
    expect(got).toContain('last [secret API_KEY]');
    expect(kept.length).toBeGreaterThan(90_000);
    expect(kept).not.toContain(KEY);
  });

  it('and one long line, which is cut in the middle of a value, shows none of it', async () => {
    // Pi shows the last 50 KB of it: the cut is in the value
    const { got, kept } = await run(`printf 'x%.0s' $(seq 1 3000); printf '%s' ${KEY}; yes | tr -d '\\n' | head -c ${50 * 1024 - 10}`);
    expect(kept).toContain('x[secret API_KEY]y');
    for (let from = 0; from + 8 <= KEY.length; from++) expect(got).not.toContain(KEY.slice(from, from + 8));
  });
});
