/** A file that is written over keeps what it had when there is no room for the new (#2305). `ulimit -f` stands for the full disk: no file may become longer than that. */
import { afterAll, describe, expect, it } from 'bun:test';
import { chmodSync, lstatSync, linkSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, statSync, symlinkSync, writeFileSync } from 'node:fs';
import { open } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { saveFileSync } from '../files.ts';
import { overwrite, overwriteFile, overwriteFileSync } from '../overwrite.ts';

const root = mkdtempSync(join(tmpdir(), 'overwrite-'));
afterAll(() => rmSync(root, { recursive: true, force: true }));
let count = 0;
const fresh = (): string => {
  const folder = join(root, String(count++));
  mkdirSync(folder);
  return folder;
};
const POSIX = process.platform !== 'win32';

const WAYS: Record<string, (path: string, text: string) => void | Promise<void>> = {
  overwriteFileSync,
  overwriteFile,
  saveFileSync,
  overwrite: async (path, text) => {
    const file = await open(path, 'r+');
    try { await overwrite(file, text); } finally { await file.close(); }
  },
};

describe.each(Object.entries(WAYS))('%s', (name, write) => {
  it.each(['', 'short', 'längere Wörter 日本', 'x'.repeat(300_000)])('puts the new text in the place of a longer and of a shorter one', async (text) => {
    for (const before of ['', 'what was there', 'y'.repeat(100_000), 'z'.repeat(400_000)]) {
      const path = join(fresh(), 'file');
      writeFileSync(path, before);
      await write(path, text);
      expect(readFileSync(path, 'utf8') === text).toBe(true);
    }
  });

  it.if(POSIX)('leaves the old text when there is no room for the new one, and nothing beside it', () => {
    const folder = fresh();
    const path = join(folder, 'file');
    const old = 'kept '.repeat(500);
    writeFileSync(path, old);
    // 8 blocks are 4 KB (8 KB in some shells); the signal that would end the program is passed over, so that the write fails as on a full disk
    const child = Bun.spawnSync(['sh', '-c', `trap '' XFSZ; ulimit -f 8; exec "$0" "$@"`, process.execPath, join(import.meta.dir, 'fixtures', 'no-room.ts'), name, path], {
      env: { ...process.env, BUN_RUNTIME_TRANSPILER_CACHE_PATH: '0' },
    });
    expect(child.stdout.toString()).toBe('EFBIG');
    expect(readFileSync(path, 'utf8')).toBe(old);
    expect(readdirSync(folder)).toEqual(['file']);
  });
});

describe('a file of the app that is saved', () => {
  it('whoever has the old one open or reads at that moment has all of it', () => {
    const folder = fresh();
    const path = join(folder, 'config.json');
    saveFileSync(path, 'old');
    linkSync(path, join(folder, 'seen'));
    saveFileSync(path, 'new');
    expect([path, join(folder, 'seen')].map(one => readFileSync(one, 'utf8'))).toEqual(['new', 'old']);
    expect(readdirSync(folder).sort()).toEqual(['config.json', 'seen']);
  });

  it.if(POSIX)('has the rights that it had, and those that a new one is given', () => {
    const folder = fresh();
    const path = join(folder, 'account.json');
    saveFileSync(path, '1', 0o600);
    expect(statSync(path).mode & 0o777).toBe(0o600);
    saveFileSync(path, '2');
    expect(statSync(path).mode & 0o777).toBe(0o600);
    chmodSync(path, 0o666);
    saveFileSync(path, '3', 0o600);
    expect(statSync(path).mode & 0o777).toBe(0o666);
  });

  it.if(POSIX)('a link that somebody made of it stays one, also to a file that is not there yet; in the cloud the file takes its place', () => {
    const folder = fresh();
    for (const name of ['there.json', 'not-yet.json']) {
      const path = join(folder, `link-${name}`);
      if (name === 'there.json') writeFileSync(join(folder, name), 'old');
      symlinkSync(name, path);
      saveFileSync(path, 'new');
      expect(lstatSync(path).isSymbolicLink()).toBe(true);
      expect(readFileSync(join(folder, name), 'utf8')).toBe('new');
    }
    const before = process.env.NEXGILE_SANDBOX_REQUIRED;
    process.env.NEXGILE_SANDBOX_REQUIRED = '1';
    try {
      saveFileSync(join(folder, 'link-there.json'), 'in the cloud');
    } finally {
      if (before === undefined) delete process.env.NEXGILE_SANDBOX_REQUIRED;
      else process.env.NEXGILE_SANDBOX_REQUIRED = before;
    }
    expect(lstatSync(join(folder, 'link-there.json')).isSymbolicLink()).toBe(false);
    expect(['there.json', 'link-there.json'].map(name => readFileSync(join(folder, name), 'utf8'))).toEqual(['new', 'in the cloud']);
  });

  it('a folder under its name is no file', () => {
    const folder = fresh();
    expect(() => saveFileSync(folder, 'x')).toThrow(/EISDIR|EPERM|EACCES/);
  });
});
