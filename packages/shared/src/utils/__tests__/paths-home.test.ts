import { describe, expect, it } from 'bun:test';
import { homedir } from 'node:os';
import { join, resolve } from 'node:path';
import { expandPath, toPortablePath } from '../paths.ts';

const windows = process.platform === 'win32';
const work = join(homedir(), 'work', 'shop');

describe('paths that are written from the home folder', () => {
  it('come back as they were, also when they were made portable twice', () => {
    for (const path of [homedir(), work, join(homedir(), 'a b', '~', 'c')]) {
      const once = toPortablePath(path);
      expect(once.startsWith('~')).toBe(true);
      expect(toPortablePath(once)).toBe(once);
      expect(expandPath(once)).toBe(path);
      expect(expandPath(toPortablePath(toPortablePath(once)))).toBe(path);
    }
  });

  it('leave a path outside of the home folder alone', () => {
    const outside = windows ? 'D:\\data\\shop' : '/srv/data/shop';
    expect(toPortablePath(toPortablePath(outside))).toBe(outside);
    expect(expandPath(outside)).toBe(outside);
  });

  it('on Windows, `~\\` is the home folder too, as an older version wrote it; elsewhere it is a name', () => {
    expect(expandPath('~\\work\\shop')).toBe(windows ? work : resolve('~\\work\\shop'));
    expect(toPortablePath('~\\work')).toBe(windows ? '~/work' : '~\\work');
  });
});
