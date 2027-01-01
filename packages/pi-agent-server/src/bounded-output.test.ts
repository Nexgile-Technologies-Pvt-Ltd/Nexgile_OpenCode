import { createBashToolDefinition, createLocalBashOperations } from '@earendil-works/pi-coding-agent';
import { afterEach, describe, expect, it } from 'bun:test';
import { rmSync, statSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { BoundedOutput, withBoundedOutput } from './bounded-output.ts';

/** What gets through when `chunks` are printed, with at most `head` bytes of the beginning and `tail` of the end. */
function through(chunks: ReadonlyArray<string | Buffer>, head: number, tail: number): Buffer {
  const out: Buffer[] = [];
  const output = new BoundedOutput(data => { out.push(Buffer.from(data)); }, head, tail);
  for (const chunk of chunks) output.write(Buffer.from(chunk));
  output.end();
  return Buffer.concat(out);
}
const lines = (n: number): string[] => Array.from({ length: n }, (_, i) => `line ${String(i).padStart(4, '0')}\n`);

describe('what is kept of the output of a command', () => {
  it('all of it, to the byte, up to the limit', () => {
    for (const all of [[], ['no end of a line'], lines(100), [Buffer.from([0xff, 0x00, 0xfe])]]) expect(through(all, 1_000, 100)).toEqual(Buffer.concat(all.map(one => Buffer.from(one))));
    expect(through(['x'.repeat(1_000)], 1_000, 100).toString()).toBe('x'.repeat(1_000));
  });

  it('of more, whole lines of the beginning and of the end, and what is missing is said between them and as the last line', () => {
    const said = through(lines(1_000), 105, 55).toString().split('\n');
    expect(said.slice(0, 10)).toEqual(lines(10).map(line => line.trimEnd()));
    expect(said[10]).toBe('[This command prints more than 0.0 MB. The end of it comes when it is over.]');
    expect(said[11]).toMatch(/^\[0\.0 MB were left out here\.\]$/);
    expect(said.slice(12, -2)).toEqual(lines(1_000).slice(-5).map(line => line.trimEnd()));
    expect(said.at(-2)).toBe('[This command printed 0.0 MB. 0.0 MB in the middle were not kept.]');
    // the same whatever the pieces are in which it comes
    expect(through([lines(1_000).join('')], 105, 55).toString().split('\n')).toEqual(said);
  });

  it('nothing is missing when the end begins where the beginning stops', () => {
    const said = through(lines(14), 105, 1_000).toString();
    expect(said.replace(/\[.*\]\n/, '')).toBe(lines(14).join(''));
    expect(said).not.toContain('left out');
    expect(said).not.toContain('not kept');
  });

  it('a character is never cut in two, also in one line without an end', () => {
    for (const [head, tail] of [[100, 50], [101, 51], [102, 52], [103, 49]] as const) {
      const said = through(['ü€😀'.repeat(400)], head, tail);
      expect(said.toString()).not.toContain('\uFFFD');
      expect(Buffer.from(said.toString())).toEqual(said);
    }
  });

  it('it holds no more than the end in memory', () => {
    let passed = 0;
    const output = new BoundedOutput(data => { passed += data.length; }, 1_000_000, 100_000);
    const chunk = Buffer.from('one line of a very long log\n'.repeat(2_000));
    for (let i = 0; i < 2_000; i++) output.write(chunk);
    const { tailBytes } = output as unknown as { tailBytes: number };
    expect(tailBytes).toBeLessThan(100_000 + 2 * chunk.length);
    output.end();
    expect(passed).toBeLessThan(1_101_000);
  });
});

describe.skipIf(process.platform === 'win32')("the agent's bash tool", () => {
  const files: string[] = [];
  afterEach(() => { for (const file of files.splice(0)) rmSync(file, { force: true }); });
  const run = async (command: string, timeout?: number) => {
    const tool = createBashToolDefinition(tmpdir(), { operations: withBoundedOutput(createLocalBashOperations(), 1_000_000, 200_000) });
    const got = await tool.execute('call', { command, timeout }, undefined, undefined, undefined as never).then(
      ({ content }) => (content as Array<{ text: string }>).map(({ text }) => text).join(''),
      (error: Error) => error.message,
    );
    const file = /Full output: (\/\S+?)\]/.exec(got)?.[1];
    if (file) files.push(file);
    return { got, file };
  };

  it('shows the end of 30 MB, says how much is missing, and its file is small', async () => {
    const { got, file } = await run("yes 'one line of a very long log' | head -c 30000000; echo; echo 'the end of it'");
    expect(got).toContain('the end of it\n[This command printed 30 MB. 29 MB in the middle were not kept.]');
    expect(got.length).toBeLessThan(60_000);
    expect(statSync(file!).size).toBeLessThan(1_300_000);
  });

  it('one that is stopped still says its last words', async () => {
    const { got } = await run("yes 'one line of a very long log' | head -c 3000000; echo 'before it hangs'; sleep 30", 1);
    expect(got).toContain('before it hangs\n[This command printed 3.0 MB.');
    expect(got).toContain('timed out');
  });
});
