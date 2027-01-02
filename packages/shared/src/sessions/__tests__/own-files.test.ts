/**
 * What the runner of a cloud workspace writes and reads in the folder of a chat, where the commands of the chat write too (#2305): under none of its names it
 * follows a link that a command left there.
 */
import { afterEach, beforeEach, describe, expect, it } from 'bun:test';
import { lstatSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import type { StoredMessage } from '@nexgile/core/types';
import { cloudDenyList, setCloudDenyList } from '../../agent/core/cloud-path-guard.ts';
import { beginCheckpointTurn, captureFileBeforeEdit } from '../../checkpoints/store.ts';
import { saveLargeResponse } from '../../utils/large-response.ts';
import { readSessionHeader, readSessionHeaderAsync, readSessionJsonl, readSessionMessages, rewriteSessionHeader, writeSessionJsonl } from '../jsonl.ts';
import { SessionPersistenceQueue } from '../persistence-queue.ts';
import { getSessionFilePath, savePlanToFile } from '../storage.ts';
import type { StoredSession } from '../types.ts';

const FORCED = 'NEXGILE_SANDBOX_REQUIRED';
const before = process.env[FORCED];
const SETTINGS = '{"runner":"its own"}';
let root: string;
let settings: string;
let file: string;

const chat = (id: string, said = 'hello'): StoredSession => ({
  id, workspaceRootPath: root, name: id, createdAt: 1, lastUsedAt: 1, messages: [{ id: 'm1', type: 'user', content: said, timestamp: 1 } as StoredMessage],
} as StoredSession);

beforeEach(() => {
  process.env[FORCED] = '1';
  root = mkdtempSync(join(tmpdir(), 'chat-own-'));
  settings = join(root, 'config', 'config.json');
  mkdirSync(dirname(settings));
  writeFileSync(settings, SETTINGS);
  file = getSessionFilePath(root, 'a');
  mkdirSync(dirname(file), { recursive: true });
  setCloudDenyList(cloudDenyList({ dataDir: join(root, 'data'), configDir: dirname(settings), homeDir: join(root, 'home') }));
});
afterEach(() => {
  setCloudDenyList(null);
  if (before === undefined) delete process.env[FORCED]; else process.env[FORCED] = before;
  rmSync(root, { recursive: true, force: true });
});

describe.skipIf(process.platform === 'win32')('the files of a chat in a cloud workspace', () => {
  const saves: Array<[string, string, () => unknown]> = [
    ['the chat as it is saved at once', '.tmp', () => writeSessionJsonl(file, chat('a'))],
    ['the chat as it is saved later', '.tmp', async () => { const queue = new SessionPersistenceQueue(1); queue.enqueue(chat('a')); await queue.flush('a'); }],
    ['its first line', '.header.tmp', () => rewriteSessionHeader(file, { name: 'new' })],
  ];
  for (const [name, ending, save] of saves) {
    for (const [what, put] of [['a link', (path: string) => symlinkSync(settings, path)], ['a folder', (path: string) => mkdirSync(join(path, 'deep'), { recursive: true })]] as Array<[string, (path: string) => void]>) {
      it(`${name}: whole, and not over ${what} of a command`, async () => {
        writeSessionJsonl(file, chat('a', 'before'));
        put(`${file}${ending}`);
        await save();
        expect(readFileSync(settings, 'utf8')).toBe(SETTINGS);
        expect(lstatSync(file).isFile()).toBe(true);
        expect(readSessionJsonl(file)?.messages).toHaveLength(1);
      });
    }
  }

  it('is not another chat when a command made it a link to that one', async () => {
    const other = getSessionFilePath(root, 'b');
    mkdirSync(dirname(other), { recursive: true });
    writeSessionJsonl(other, chat('b', 'of somebody else'));
    symlinkSync(other, file);
    expect(readSessionJsonl(file)).toBeNull();
    expect(readSessionMessages(file)).toEqual([]);
    expect(readSessionHeader(file)).toBeNull();
    expect(await readSessionHeaderAsync(file)).toBeNull();
    expect(await rewriteSessionHeader(file, { name: 'x' })).toBe(false);
    // The next save makes it the chat again
    writeSessionJsonl(file, chat('a'));
    expect(readSessionHeader(file)?.id).toBe('a');
    expect(readSessionHeader(other)?.id).toBe('b');
    delete process.env[FORCED];
    rmSync(file);
    symlinkSync(other, file);
    expect(readSessionHeader(file)?.id).toBe('b');
  });

  it('keeps a plan and the copy of a file from before a turn beside it, and neither over a link', async () => {
    const session = dirname(file);
    mkdirSync(join(session, 'plans'), { recursive: true });
    symlinkSync(settings, join(session, 'plans', 'p.md'));
    expect(() => savePlanToFile(root, 'a', { id: 'p', title: 'P', steps: [], createdAt: 1, updatedAt: 1 } as never, 'p')).toThrow('not available');
    const edited = join(root, 'edited.txt');
    writeFileSync(edited, 'what a command wrote');
    await beginCheckpointTurn(session, 'turn-1');
    const blobs = join(session, 'checkpoints', 'turn-1', 'blobs');
    mkdirSync(blobs, { recursive: true });
    // Every name that a clock could give
    for (let i = 0, now = Date.now(); i < 3_000; i++) symlinkSync(settings, join(blobs, `0.bin.${process.pid}.${now + i}.tmp`));
    expect(await captureFileBeforeEdit(session, 'turn-1', edited, 'Write')).toBe('captured');
    expect(readFileSync(settings, 'utf8')).toBe(SETTINGS);
    expect(readFileSync(join(blobs, '0.bin'), 'utf8')).toBe('what a command wrote');
  });

  it('keeps two long answers of one moment apart, and writes over nothing', () => {
    const session = dirname(file);
    const kept = Array.from({ length: 5 }, (_, i) => saveLargeResponse(session, 'tool', 'same', `answer ${i}`)!);
    expect(new Set(kept.map(one => one.absolutePath)).size).toBe(5);
    expect(kept.map(one => readFileSync(one.absolutePath, 'utf8'))).toEqual(['answer 0', 'answer 1', 'answer 2', 'answer 3', 'answer 4']);
  });
});
