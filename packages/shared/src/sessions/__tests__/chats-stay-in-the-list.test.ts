/** A chat that is in no list is lost for its person, although all of it is on the disk (#2305). Each of these left one out, or its last messages. */
import { afterEach, describe, expect, it } from 'bun:test';
import { mkdtempSync, mkdirSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { basename, join } from 'node:path';
import { tmpdir } from 'node:os';
import { resolveSessionWorkingDirectory } from '../../../../session-tools-core/src/source-helpers.ts';
import { listSessions, listSessionsAsync, loadSession, saveSession } from '../storage.ts';
import { readSessionHeader, readSessionHeaderAsync, writeSessionJsonl } from '../jsonl.ts';
import { sessionPersistenceQueue } from '../persistence-queue.ts';
import { brokenFiles } from '../../utils/broken-files.ts';
import type { StoredSession } from '../types.ts';

const folders: string[] = [];
afterEach(() => { for (const dir of folders.splice(0)) rmSync(dir, { recursive: true, force: true }); });
const newRoot = (): string => { const root = mkdtempSync(join(tmpdir(), 'chats-stay-')); folders.push(root); return root; };

const fileOf = (root: string, id: string) => join(root, 'sessions', id, 'session.jsonl');
const said = (n: number) => ({ id: `m${n}`, type: n % 2 ? 'assistant' : 'user', content: `Text ${n}`, timestamp: 1_000 + n });
const headerOf = (root: string, id: string, more: object = {}) => ({
  id, workspaceRootPath: root, name: 'The offer for the school', createdAt: 900, lastUsedAt: 1_004, permissionMode: 'safe', workingDirectory: '/work/school',
  labels: ['urgent'], messageCount: 4, tokenUsage: { inputTokens: 7, outputTokens: 1, totalTokens: 8, contextTokens: 7, costUsd: 0.5 }, ...more,
});
function write(root: string, id: string, lines: unknown[]): string {
  mkdirSync(join(root, 'sessions', id), { recursive: true });
  const text = lines.map(line => `${typeof line === 'string' ? line : JSON.stringify(line)}\n`).join('');
  writeFileSync(fileOf(root, id), text);
  return text;
}
const both = async (root: string) => [listSessions(root), await listSessionsAsync(root)];

describe('a chat whose first line is long', () => {
  it.each([8_100, 8_192, 8_300, 40_000, 3_000_000])('is in the list and opens: a summary of %i characters that it goes on from', async (size) => {
    const root = newRoot();
    // Signs of three bytes: a part that ends within one must not spoil it
    const transferredSessionSummary = '語'.repeat(size / 2) + 'x'.repeat(size / 2);
    write(root, 'chat', [headerOf(root, 'chat', { transferredSessionSummary }), said(0), said(1)]);
    for (const list of await both(root)) expect(list.map(s => [s.id, s.name])).toEqual([['chat', 'The offer for the school']]);
    expect(readSessionHeader(fileOf(root, 'chat'))?.transferredSessionSummary === transferredSessionSummary).toBe(true);
    expect((await readSessionHeaderAsync(fileOf(root, 'chat')))?.transferredSessionSummary === transferredSessionSummary).toBe(true);
    expect(loadSession(root, 'chat')?.messages).toHaveLength(2);
    expect(resolveSessionWorkingDirectory(root, 'chat')).toBe('/work/school');
  });
});

it('a program that is busy while it reads the chats leaves none of them out', async () => {
  const root = newRoot();
  for (let n = 0; n < 40; n++) write(root, `chat-${n}`, [headerOf(root, `chat-${n}`), said(0)]);
  const list = listSessionsAsync(root, { perFileTimeoutMs: 100 });
  for (let turn = 0; turn < 12; turn++) {
    await new Promise(next => setImmediate(next));
    const until = performance.now() + 150;
    while (performance.now() < until) { /* busy with something else */ }
  }
  expect(await list).toHaveLength(40);
});

it('a list that is read while a chat is saved takes nothing away from that chat', async () => {
  const root = newRoot();
  const session = { ...headerOf(root, '270102-a-chat'), messages: [] } as unknown as StoredSession;
  for (let n = 0; n < 12; n++) {
    session.messages.push({ ...said(n), content: 'x'.repeat(200_000) } as never);
    const saved = saveSession(session);
    const reading = setInterval(() => listSessions(root), 0);
    await Promise.all([saved, ...Array.from({ length: 5 }, () => listSessionsAsync(root))]);
    clearInterval(reading);
    expect(loadSession(root, '270102-a-chat')?.messages).toHaveLength(n + 1);
  }
});

const kept = (root: string) => readdirSync(join(root, 'sessions', 'chat')).filter(name => name.startsWith('session.jsonl.broken-'));
/** What the person is told of it, with the copy's name. */
const told = (root: string) => brokenFiles().filter(({ file }) => file === fileOf(root, 'chat')).map(({ copy }) => copy && basename(copy));

describe('a chat whose first line is broken', () => {
  const cases: [string, (header: string) => string, { name?: string; mode?: string; messages?: number }][] = [
    ['is cut off in the middle of its name', header => header.slice(0, header.indexOf('for the')), {}],
    ['is cut off after its name', header => header.slice(0, header.indexOf('"labels"') - 1), { name: 'The offer for the school', mode: 'safe' }],
    ['is cut off in its list of labels', header => header.slice(0, header.indexOf('urgent')), { name: 'The offer for the school', mode: 'safe' }],
    ['ends in zeros', header => header.slice(0, header.indexOf('"messageCount"')).padEnd(header.length, '\0'), { name: 'The offer for the school', mode: 'safe' }],
    ['is full of zeros', header => '\0'.repeat(header.length), {}],
    ['is null', () => 'null', {}],
    ['is an empty list', () => '[]', {}],
    ['holds nothing', () => '{}', {}],
    ['is a message, because that of the chat went', () => JSON.stringify(said(-1)), { messages: 5 }],
  ];

  it.each(cases)('%s: it is in the list with its messages, and the file of before is kept', async (_, breakIt, { name, mode, messages = 4 }) => {
    for (const way of [listSessions, listSessionsAsync]) {
      const root = newRoot();
      write(root, 'other', [headerOf(root, 'other'), said(0)]);
      const before = write(root, 'chat', [breakIt(JSON.stringify(headerOf(root, 'chat'))), said(0), said(1), said(2), said(3)]);
      const list = await way(root);
      expect(list.map(s => s.id).sort()).toEqual(['chat', 'other']);
      expect(list.find(s => s.id === 'chat')).toMatchObject({ workspaceRootPath: root, lastUsedAt: expect.any(Number), createdAt: name ? 900 : expect.any(Number), messageCount: messages });
      expect(list.find(s => s.id === 'chat')?.name).toBe(name);
      expect(list.find(s => s.id === 'chat')?.permissionMode).toBe(mode as never);
      expect(loadSession(root, 'chat')?.messages.map(m => m.content).slice(-4)).toEqual(['Text 0', 'Text 1', 'Text 2', 'Text 3']);
      expect(kept(root)).toHaveLength(1);
      expect(readFileSync(join(root, 'sessions', 'chat', kept(root)[0]!), 'utf-8')).toBe(before);
      expect(told(root)).toEqual(kept(root));
      // It is whole now: the next start changes nothing
      const now = readFileSync(fileOf(root, 'chat'), 'utf-8');
      expect(await way(root)).toHaveLength(2);
      expect(readFileSync(fileOf(root, 'chat'), 'utf-8')).toBe(now);
      expect(kept(root)).toHaveLength(1);
    }
  });

  it('is left as it is when nothing in it can be read', async () => {
    for (const text of ['', '\0'.repeat(500), '{"id":"cha', 'null\n5\n{}\n']) {
      const root = newRoot();
      write(root, 'chat', []);
      writeFileSync(fileOf(root, 'chat'), text);
      for (const list of await both(root)) expect(list).toEqual([]);
      expect(readFileSync(fileOf(root, 'chat'), 'utf-8')).toBe(text);
      expect(readdirSync(join(root, 'sessions', 'chat'))).toEqual(['session.jsonl']);
    }
  });
});

describe('a line between the messages that is no message', () => {
  const ways = { 'the chat\'s next message': (chat: StoredSession) => saveSession(chat), 'another program': async (chat: StoredSession) => writeSessionJsonl(fileOf(chat.workspaceRootPath, 'chat'), chat) };

  it.each(Object.entries(ways))('leaves the others to be read, and the file stays as it was when %s is saved', async (_, save) => {
    const root = newRoot();
    write(root, 'whole', [headerOf(root, 'whole'), said(0)]);
    write(root, 'chat', [headerOf(root, 'chat'), said(0), 'null', '5', '{}', '[]', '"x"', '{"id":"m', '\0\0\0', said(1)]);
    const chat = loadSession(root, 'chat')!;
    expect(chat.messages.map(m => m.content)).toEqual(['Text 0', 'Text 1']);
    expect(told(root)).toEqual([undefined]);

    // A new mark writes the first line only: the others go along as they are, so nothing is kept twice, however often that happens
    for (const isFlagged of [true, false, true]) {
      await sessionPersistenceQueue.patchHeader(root, 'chat', () => ({ isFlagged }));
      expect([kept(root), told(root), readSessionHeader(fileOf(root, 'chat'))?.isFlagged]).toEqual([[], [undefined], isFlagged]);
      loadSession(root, 'chat');
    }
    const before = readFileSync(fileOf(root, 'chat'), 'utf-8');
    expect(before).toContain('\0\0\0');

    await save({ ...loadSession(root, 'chat')!, messages: [...chat.messages, said(2) as never] });
    await save({ ...loadSession(root, 'chat')!, messages: [...chat.messages, said(2) as never, said(3) as never] });
    expect(kept(root)).toHaveLength(1);
    expect(readFileSync(join(root, 'sessions', 'chat', kept(root)[0]!), 'utf-8')).toBe(before);
    expect(loadSession(root, 'chat')?.messages).toHaveLength(4);
    expect(told(root)).toEqual(kept(root));
    expect(brokenFiles().some(({ file }) => file === fileOf(root, 'whole'))).toBe(false);
  });
});
