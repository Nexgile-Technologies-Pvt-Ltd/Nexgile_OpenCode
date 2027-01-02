/**
 * A new file is on the disk before it takes the place of the one before (#2305): without that, a power cut leaves the file empty or full of zeros under its name.
 * In a process of its own: `on-disk.ts` is replaced by one that looks at what stands there when it is asked.
 */
import { afterAll, beforeEach, expect, mock, test } from 'bun:test';
import { mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

const dir = mkdtempSync(join(tmpdir(), 'on-disk-'));
process.env.NEXGILE_CONFIG_DIR = join(dir, 'config');
afterAll(() => rmSync(dir, { recursive: true, force: true }));
const file = join(dir, 'chat', 'session.jsonl');

/** For each wait: what stood under the name of the file, and beside it. */
let waits: Array<{ before: string; beside: string[] }> = [];
const look = (): void => {
  const names = readdirSync(join(dir, 'chat'));
  waits.push({ before: readFileSync(file, 'utf-8'), beside: names.filter(name => name !== 'session.jsonl').map(name => readFileSync(join(dir, 'chat', name), 'utf-8')) });
};
mock.module('../on-disk.ts', () => ({ onDiskSync: look, onDisk: async () => look() }));

const { atomicWriteFileSync, saveFileSync } = await import('../files.ts');
const { rewriteSessionHeader, readSessionHeader, writeSessionJsonl } = await import('../../sessions/jsonl.ts');
const { sessionPersistenceQueue } = await import('../../sessions/persistence-queue.ts');

const session = (name: string) => ({
  id: 'chat', name, workspaceRootPath: dir, createdAt: 1, lastUsedAt: 2, messages: [{ id: 'm1', type: 'user', content: 'hello', timestamp: 1 }],
  tokenUsage: { inputTokens: 0, outputTokens: 0, totalTokens: 0, contextTokens: 0, costUsd: 0 },
}) as never;

beforeEach(() => {
  rmSync(join(dir, 'chat'), { recursive: true, force: true });
  mkdirSync(join(dir, 'chat'), { recursive: true });
  writeFileSync(file, 'before');
  waits = [];
});

test.each([['atomicWriteFileSync', atomicWriteFileSync], ['saveFileSync', saveFileSync]])('%s', (_, save) => {
  save(file, 'after');
  expect(waits).toEqual([{ before: 'before', beside: ['after'] }]);
  expect(readFileSync(file, 'utf-8')).toBe('after');
});

test('a chat that is written at once, and its first line', async () => {
  const waited = () => waits.map(({ before, beside }) => [before.match(/"name":"(\w+)"/)?.[1] ?? before, ...beside.map(text => text.match(/"name":"(\w+)"/)?.[1]), beside.every(text => text.includes('hello'))]);
  writeSessionJsonl(file, session('First'));
  expect(waited()).toEqual([['before', 'First', true]]);
  waits = [];
  await rewriteSessionHeader(file, { name: 'Second' });
  // All of it, not only the line that changed
  expect(waited()).toEqual([['First', 'Second', true]]);
  expect(readSessionHeader(file)?.name).toBe('Second');
});

test('a chat that is written by the queue', async () => {
  const folder = join(dir, 'sessions', 'chat');
  mkdirSync(folder, { recursive: true });
  sessionPersistenceQueue.enqueue(session('Third'));
  await sessionPersistenceQueue.flush('chat');
  expect(waits).toHaveLength(1);
});
