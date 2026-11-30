/**
 * Tests for listSessionsAsync (#1113): parity with the sync listSessions for
 * healthy sessions, resilience (skip unreadable without throwing), ordering,
 * and empty-for-missing-dir.
 */
import { afterEach, describe, expect, it } from 'bun:test';
import { existsSync, mkdtempSync, mkdirSync, readFileSync, renameSync, rmSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { listSessions, listSessionsAsync } from '../storage.ts';
import { replaceSessionFile, replaceSessionFileSync } from '../jsonl.ts';

const tempDirs: string[] = [];

afterEach(() => {
  for (const dir of tempDirs.splice(0)) {
    try { rmSync(dir, { recursive: true, force: true }); } catch { /* ignore */ }
  }
});

function makeWorkspace(): string {
  const root = mkdtempSync(join(tmpdir(), 'ws-list-async-'));
  tempDirs.push(root);
  return root;
}

function writeSession(root: string, id: string, lastUsedAt: number, body?: string): void {
  const dir = join(root, 'sessions', id);
  mkdirSync(dir, { recursive: true });
  const header = {
    id,
    workspaceRootPath: root,
    createdAt: 1,
    lastUsedAt,
    messageCount: 0,
    tokenUsage: { inputTokens: 0, outputTokens: 0, totalTokens: 0, contextTokens: 0, costUsd: 0 },
  };
  writeFileSync(join(dir, 'session.jsonl'), body ?? `${JSON.stringify(header)}\n`, 'utf-8');
}

describe('listSessionsAsync()', () => {
  it('returns [] for a workspace with no sessions dir', async () => {
    const root = makeWorkspace();
    expect(await listSessionsAsync(root)).toEqual([]);
  });

  it('matches the sync listSessions for healthy sessions, newest first', async () => {
    const root = makeWorkspace();
    writeSession(root, 's-old', 100);
    writeSession(root, 's-new', 300);
    writeSession(root, 's-mid', 200);

    const asyncResult = await listSessionsAsync(root);
    const syncResult = listSessions(root);

    expect(asyncResult.map(s => s.id)).toEqual(['s-new', 's-mid', 's-old']);
    expect(asyncResult.map(s => s.id)).toEqual(syncResult.map(s => s.id));
  });

  it('skips a corrupt session.jsonl without throwing or dropping healthy ones', async () => {
    const root = makeWorkspace();
    writeSession(root, 's-good', 100);
    writeSession(root, 's-corrupt', 200, '{ not valid json\n');

    const result = await listSessionsAsync(root);
    expect(result.map(s => s.id)).toEqual(['s-good']);
  });

  it('ignores a session directory with no session.jsonl', async () => {
    const root = makeWorkspace();
    writeSession(root, 's-good', 100);
    mkdirSync(join(root, 'sessions', 's-empty'), { recursive: true });

    const result = await listSessionsAsync(root);
    expect(result.map(s => s.id)).toEqual(['s-good']);
  });

  it('respects the concurrency option (still returns every session)', async () => {
    const root = makeWorkspace();
    for (let i = 0; i < 10; i++) writeSession(root, `s-${i}`, i);
    const result = await listSessionsAsync(root, { concurrency: 2 });
    expect(result).toHaveLength(10);
  });
});

// DSK-13: a session's file was removed before its new copy was moved in, so a process killed between the two kept
// only `session.jsonl.tmp`, and the next start deleted it with the chat in it
describe('what a write cut off leaves', () => {
  const file = (root: string, id: string) => join(root, 'sessions', id, 'session.jsonl');

  /** The session as the write left it: only its new copy, `session.jsonl.tmp`. */
  function onlyTheCopy(root: string, id: string, lastUsedAt: number): void {
    writeSession(root, id, lastUsedAt);
    renameSync(file(root, id), `${file(root, id)}.tmp`);
  }

  for (const [name, list] of [['listSessionsAsync', listSessionsAsync], ['listSessions', listSessions]] as const) {
    it(`${name} keeps a chat whose only copy is its .tmp: the copy becomes its file`, async () => {
      const root = makeWorkspace();
      writeSession(root, 's-good', 100);
      onlyTheCopy(root, 's-cut', 200);

      expect((await list(root)).map(s => s.id)).toEqual(['s-cut', 's-good']);
      expect(existsSync(file(root, 's-cut'))).toBe(true);
      expect(existsSync(`${file(root, 's-cut')}.tmp`)).toBe(false);
    });

    it(`${name} drops a .tmp beside the file, and a .tmp without the file whose header line was cut off`, async () => {
      const root = makeWorkspace();
      writeSession(root, 's-good', 100);
      writeFileSync(`${file(root, 's-good')}.tmp`, '{"id":"s-good","lastUsedAt":999');
      mkdirSync(join(root, 'sessions', 's-torn'), { recursive: true });
      writeFileSync(`${file(root, 's-torn')}.tmp`, '{"id":"s-torn","workspaceRoo');
      const before = readFileSync(file(root, 's-good'), 'utf-8');

      expect((await list(root)).map(s => s.id)).toEqual(['s-good']);
      expect(readFileSync(file(root, 's-good'), 'utf-8')).toBe(before);
      expect(existsSync(`${file(root, 's-good')}.tmp`)).toBe(false);
      expect(existsSync(`${file(root, 's-torn')}.tmp`)).toBe(false);
      expect(existsSync(file(root, 's-torn'))).toBe(false);
    });
  }

  for (const [name, replace] of [['replaceSessionFile', replaceSessionFile], ['replaceSessionFileSync', replaceSessionFileSync]] as const) {
    it(`${name} moves the copy over the file, and keeps the file when there is no copy`, async () => {
      const root = makeWorkspace();
      writeSession(root, 's1', 100);
      writeFileSync(`${file(root, 's1')}.tmp`, 'new\n');
      await replace(`${file(root, 's1')}.tmp`, file(root, 's1'));
      expect(readFileSync(file(root, 's1'), 'utf-8')).toBe('new\n');
      expect(existsSync(`${file(root, 's1')}.tmp`)).toBe(false);

      // Its copy gone (taken by a listing that settled it): the file stays, where it used to be removed first
      let failed: unknown = null;
      try { await replace(`${file(root, 's1')}.tmp`, file(root, 's1')); } catch (error) { failed = error; }
      expect((failed as NodeJS.ErrnoException | null)?.code).toBe('ENOENT');
      expect(readFileSync(file(root, 's1'), 'utf-8')).toBe('new\n');
    });
  }
});
