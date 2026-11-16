import { describe, expect, it } from 'bun:test';
import { createBashToolDefinition, createReadToolDefinition } from '@earendil-works/pi-coding-agent';
import { isConflictMarkerSearch, withConflictMarkerResult } from './conflict-marker-result';

const marker = 'git grep -n -I -e "^<<<<<<< " -e "^>>>>>>> " -e "^=======$"';

// Exercise the real SDK output formatter with an in-memory shell. No Git process is started.
async function run(command: string, exitCode: number, output = '') {
  const calls: string[] = [];
  const tool = withConflictMarkerResult(createBashToolDefinition(process.cwd(), {
    operations: { exec: async (actual, _cwd, options) => {
      calls.push(actual);
      if (output) options.onData(Buffer.from(output));
      return { exitCode };
    } },
  }));
  const result = await tool.execute('probe', { command }, undefined, undefined, undefined as any);
  expect(calls).toEqual([command]);
  return result;
}

describe('conflict-marker search outcomes', () => {
  it('treats empty exit 1 as no matches and preserves the original exit code', async () => {
    for (const command of [marker, `${marker} -- "src/file with spaces.py"`]) {
      const result = await run(command, 1);
      expect(result.isError).toBe(false);
      expect((result as any).structuredContent.exit_code).toBe(1);
      expect(result.content).toContainEqual({ type: 'text', text: 'No conflict markers found (exit code 1 means no matches for this search).' });
    }
  });

  it('retains matches as successful output for the agent to resolve', async () => {
    const result = await run(marker, 0, 'src/file.py:7:<<<<<<< HEAD\n');
    expect(result.isError).not.toBe(true);
    expect(JSON.stringify(result.content)).toContain('<<<<<<< HEAD');
    expect(JSON.stringify(result.content)).not.toContain('No conflict markers found');
  });

  it('does not hide repository errors, warnings, or other exit codes', async () => {
    for (const [code, output] of [[128, 'fatal: not a git repository'], [2, 'invalid pattern'], [1, 'warning: search incomplete'], [7, '']] as const) {
      expect((await run(marker, code, output)).isError).toBe(true);
    }
  });

  it('does not change failing tests, ordinary searches, compound commands, or redirects', async () => {
    for (const command of ['python -m unittest', 'git grep missing', `${marker} && python -m unittest`, `${marker} ; false`, `${marker} | other`, `${marker} 2>/dev/null`, `${marker} -- "$(other)"`]) {
      expect(isConflictMarkerSearch(command)).toBe(false);
      expect((await run(command, 1)).isError).toBe(true);
    }
  });

  it('leaves other tools alone', () => {
    const read = createReadToolDefinition(process.cwd());
    expect(withConflictMarkerResult(read)).toBe(read);
  });

  it('keeps thrown errors such as timeouts and cancellations', async () => {
    const base = createBashToolDefinition(process.cwd());
    const tool = withConflictMarkerResult({ ...base, execute: async () => { throw new Error('Command timed out'); } });
    await expect(tool.execute('probe', { command: marker }, undefined, undefined, {} as any)).rejects.toThrow('Command timed out');
  });
});
