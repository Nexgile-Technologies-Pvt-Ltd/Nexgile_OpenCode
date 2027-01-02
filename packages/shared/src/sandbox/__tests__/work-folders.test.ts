import { describe, expect, it } from 'bun:test';
import { chownSync, mkdirSync, mkdtempSync, rmSync, statSync, symlinkSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { sessionGitName } from '../session-git.ts';
import { WORK_FOLDERS, workFolder, workFoldersOf } from '../work-folders.ts';

describe('the folders of the runner for its chats', () => {
  it('each user of a machine has a place of its own, and the image has the one that its checks know', () => {
    expect(workFoldersOf(10001)).toBe('/tmp/.nexgile-work');
    expect(workFoldersOf(0)).toBe('/tmp/.nexgile-work-0');
    expect(workFoldersOf(501)).not.toBe(workFoldersOf(502));
    // Windows has no number for a user
    expect(workFoldersOf(undefined)).toBe('/tmp/.nexgile-work');
    expect(WORK_FOLDERS).toBe(workFoldersOf(process.getuid?.()));
  });

  it('a socket of a command in there has a path that the system takes', () => {
    const longest = join(workFoldersOf(4_294_967_294), sessionGitName('a chat'), 'nxsbx-123456789012-AbCdEf', 'bridge', 'egress.sock');
    expect(longest.length).toBeLessThan(104);
  });

  it.skipIf(process.platform === 'win32')('is there when it is asked for, for this user alone', () => {
    const folder = workFolder('work-folders-test');
    expect(folder.startsWith(`${WORK_FOLDERS}/`)).toBe(true);
    expect(statSync(folder).mode & 0o777).toBe(0o700);
  });

  // Whoever owns the folder above swaps what lies in it, and an agent's process loads programs from there
  it.skipIf(process.platform === 'win32')('is not used when somebody else on the machine made its place first, as a folder or as a link', () => {
    const root = mkdtempSync(join(tmpdir(), 'work-folders-'));
    try {
      mkdirSync(join(root, 'of-others'), { mode: 0o777 });
      symlinkSync(join(root, 'of-others'), join(root, 'link'));
      expect(() => workFolder('agents', join(root, 'link'))).toThrow('belongs to somebody else');
      expect(workFolder('agents', join(root, 'own'))).toStartWith(join(root, 'own'));
      if (process.getuid?.() !== 0) return;
      chownSync(join(root, 'of-others'), 1234, 1234);
      expect(() => workFolder('agents', join(root, 'of-others'))).toThrow('belongs to somebody else');
    } finally {
      rmSync(root, { recursive: true, force: true });
    }
  });
});
