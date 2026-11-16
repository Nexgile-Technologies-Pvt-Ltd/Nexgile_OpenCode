import { describe, expect, it } from 'bun:test';
import { parseSimpleCommand, validateBashCommand } from '../bash-validator';

const probe = 'git grep -n -I -e "^<<<<<<< " -e "^>>>>>>> " -e "^=======$"';
const patterns = [{ regex: /^git\s+grep\b/, source: '^git\\s+grep\\b' }];

describe('exact conflict-marker probe parsing', () => {
  it('parses the literal dollar anchor and retains all argv and Windows paths', () => {
    for (const command of [probe, probe.replaceAll('"', "'")]) {
      expect(parseSimpleCommand(command)).toEqual(['git', 'grep', '-n', '-I', '-e', '^<<<<<<< ', '-e', '^>>>>>>> ', '-e', '^=======$']);
      expect(validateBashCommand(command, patterns).allowed).toBe(true);
      expect(validateBashCommand(command, []).allowed).toBe(false);
    }
    expect(parseSimpleCommand(probe + String.raw` -- "C:\new folder\test.py"`)?.at(-1)).toBe(String.raw`C:\new folder\test.py`);
  });

  it('keeps chains, redirects, configuration overrides and expansions subject to validation', () => {
    for (const command of [probe + ' && git reset --hard', probe + ' > result.txt', probe + ' -- "$(touch unexpected)"', probe.replace('git grep', 'git -c alias.grep=reset grep')]) {
      expect(validateBashCommand(command, patterns).allowed).toBe(false);
      expect(parseSimpleCommand(command)).toBeNull();
    }
  });
});
