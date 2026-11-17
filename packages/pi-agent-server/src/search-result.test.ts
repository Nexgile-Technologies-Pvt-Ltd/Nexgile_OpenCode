import { describe, expect, it } from 'bun:test';
import { createBashToolDefinition } from '@earendil-works/pi-coding-agent';
import { isStandaloneSearch, isEmptySearchResult } from '@nexgile/core/utils';
import { withSearchResult } from './search-result';

// All shell execution is injected. These tests NEVER invoke Git or a real shell.
async function run(command: string, exitCode: number, output = '') {
  const tool = withSearchResult(createBashToolDefinition(process.cwd(), {
    operations: { exec: async (_cmd, _cwd, options) => {
      if (output) options.onData(Buffer.from(output));
      return { exitCode };
    } },
  }));
  return tool.execute('test', { command }, undefined, undefined, undefined as any);
}
describe('empty searches', () => {
  for (const command of ['git grep -n -e "missing" HEAD -- src', 'git grep -n -e "first_number" -e "FiniteFloat" --all -- src', 'rg -n "absent" src', "grep -n 'a|b' file.txt"]) {
    it(`recognizes no matches: ${command}`, async () => {
      const result = await run(command, 1);
      expect(result.isError).toBe(false);
      expect((result as any).structuredContent.exit_code).toBe(1);
      expect(JSON.stringify(result.content)).toContain('No matches found');
      expect(isEmptySearchResult('Bash', { command }, '(no output)\n\nCommand exited with code 1')).toBe(true);
    });
  }
  for (const command of ['git grep x | sort', 'git grep x && false', 'git grep x 2>/dev/null', 'git grep -q x', 'grep -s x missing', 'rg --no-messages x', 'git -c alias.grep=x grep x', 'python -c "exit(1)"', 'git grep "$(danger)"', 'git grep x\nfalse']) {
    it(`preserves other failures: ${command}`, async () => {
      expect(isStandaloneSearch(command)).toBe(false);
      expect((await run(command, 1)).isError).toBe(true);
    });
  }
  it('preserves real diagnostics and fatal exit codes', async () => {
    for (const [code, out] of [[1, 'warning: incomplete'], [2, 'bad regex'], [128, 'fatal: invalid ref'], [2, '']] as const) {
      expect((await run('git grep missing', code, out)).isError).toBe(true);
      expect(isEmptySearchResult('Bash', { command: 'git grep missing' }, out)).toBe(false);
    }
    expect((await run('git grep found', 0, 'file:1:found')).isError).not.toBe(true);
  });
});
