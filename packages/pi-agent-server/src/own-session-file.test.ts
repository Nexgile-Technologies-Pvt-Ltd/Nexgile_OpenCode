/** What Pi keeps of a chat, in a folder that commands write too (#2305). With the real class of Pi, whose inside this depends on. */
import { afterEach, beforeEach, describe, expect, it } from 'bun:test';
import { lstatSync, mkdirSync, mkdtempSync, readFileSync, renameSync, rmSync, symlinkSync, utimesSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { SessionManager } from '@earendil-works/pi-coding-agent';
import { keepToOwnFile, newestOwnFile } from './own-session-file.ts';

const FORCED = 'NEXGILE_SANDBOX_REQUIRED';
const before = process.env[FORCED];
let root: string;
let folder: string;
let settings: string;

beforeEach(() => {
  process.env[FORCED] = '1';
  root = mkdtempSync(join(tmpdir(), 'own-session-'));
  folder = join(root, 'chat', '.pi-sessions');
  settings = join(root, 'config.json');
  mkdirSync(folder, { recursive: true });
  writeFileSync(settings, '{"its":"own"}');
});
afterEach(() => {
  if (before === undefined) delete process.env[FORCED]; else process.env[FORCED] = before;
  rmSync(root, { recursive: true, force: true });
});

const said = (manager: SessionManager, text: string) => manager.appendMessage({ role: 'user', content: text, timestamp: 1 } as never);
const texts = (path: string) => readFileSync(path, 'utf8').trim().split('\n').map(line => JSON.parse(line)).filter(entry => entry.type === 'message').map(entry => entry.message.content);

describe.skipIf(process.platform === 'win32')('the file of Pi in a cloud workspace', () => {
  it('has each message once, and goes on with it', () => {
    const manager = keepToOwnFile(SessionManager.create(root, folder));
    for (const text of ['one', 'two', 'three']) said(manager, text);
    const file = manager.getSessionFile()!;
    expect(texts(file)).toEqual(['one', 'two', 'three']);
    expect(newestOwnFile(folder)).toBe(file);
    const again = keepToOwnFile(SessionManager.open(file, folder, root));
    said(again, 'four');
    expect(texts(file)).toEqual(['one', 'two', 'three', 'four']);
  });

  for (const [name, put] of [
    ['a link to a file of the runner', (file: string) => symlinkSync(settings, file)],
    ['nothing', () => {}],
    ['a folder', (file: string) => mkdirSync(join(file, 'deep'), { recursive: true })],
  ] as Array<[string, (file: string) => void]>) {
    it(`is written whole again when a command left ${name} in its place`, () => {
      const manager = keepToOwnFile(SessionManager.create(root, folder));
      said(manager, 'one');
      const file = manager.getSessionFile()!;
      renameSync(file, join(root, 'taken'));
      put(file);
      said(manager, 'two');
      said(manager, 'three');
      expect(lstatSync(file).isFile()).toBe(true);
      expect(texts(file)).toEqual(['one', 'two', 'three']);
      expect(readFileSync(settings, 'utf8')).toBe('{"its":"own"}');
    });
  }

  it('is what Pi does without this, so a link has its lines at the end of the runner\'s file', () => {
    const manager = SessionManager.create(root, folder);
    said(manager, 'one');
    const file = manager.getSessionFile()!;
    rmSync(file);
    symlinkSync(settings, file);
    said(manager, 'two');
    expect(readFileSync(settings, 'utf8')).toContain('two');
  });

  it('is never a link when a chat goes on, also not one that leads nowhere', () => {
    const own = join(folder, 'own.jsonl');
    writeFileSync(own, '{}');
    utimesSync(own, 1, 1);
    symlinkSync(settings, join(folder, 'newer.jsonl'));
    symlinkSync(join(root, 'nowhere'), join(folder, 'gone.jsonl'));
    expect(newestOwnFile(folder)).toBe(own);
    expect(newestOwnFile(join(root, 'not-there'))).toBeNull();
  });
});
