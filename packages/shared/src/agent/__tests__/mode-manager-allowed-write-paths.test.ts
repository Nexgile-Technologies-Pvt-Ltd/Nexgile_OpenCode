import { describe, it, expect } from 'bun:test';
import { homedir, tmpdir } from 'node:os';
import { join } from 'node:path';
import { matchesAllowedWritePath } from '../../agent/mode-manager.ts';

// Use host-native absolute paths, including the drive on Windows.
const root = join(tmpdir(), 'allowed-write-paths-test');

// The matcher is shared by Explore mode (shouldAllowToolInMode) and Ask mode
// (core/pre-tool-use.ts:shouldPromptInAskMode) since OSS #1065; both modes must
// agree on what "inside the allowlist" means.
describe('matchesAllowedWritePath', () => {
  it('matches nested paths under a /** glob', () => {
    expect(matchesAllowedWritePath(join(root, 'out', 'a', 'b.txt'), [join(root, 'out', '**')])).toBe(true);
    expect(matchesAllowedWritePath(join(root, 'out', 'a.txt'), [join(root, 'out', '**')])).toBe(true);
  });

  it('does not match a sibling directory that shares the prefix', () => {
    expect(matchesAllowedWritePath(join(root, 'output', 'a.txt'), [join(root, 'out', '**')])).toBe(false);
  });

  it('expands ~ in patterns', () => {
    expect(matchesAllowedWritePath(join(homedir(), '.nexgile', 'x.json'), ['~/.nexgile/**'])).toBe(true);
  });

  it('checks every pattern and ignores invalid ones', () => {
    expect(matchesAllowedWritePath(join(root, 'site', 'index.html'), [join(root, 'other', '**'), join(root, 'site', '**')])).toBe(true);
    expect(matchesAllowedWritePath(join(root, 'site', 'index.html'), [join(root, 'other', '**')])).toBe(false);
    expect(matchesAllowedWritePath(join(root, 'site', 'index.html'), [])).toBe(false);
  });
});
