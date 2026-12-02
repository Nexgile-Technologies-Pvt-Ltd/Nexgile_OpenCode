/**
 * Tests for SessionPersistenceQueue in sessions/persistence-queue.ts
 *
 * Key behavior: Writes to the same session must be serialized to prevent
 * race conditions when rapid successive flushes write to the same .tmp file.
 */
import { describe, it, expect, beforeEach, afterEach } from 'bun:test';
import { mkdirSync, rmSync, existsSync, readFileSync, writeFileSync } from 'fs';
import { join } from 'path';
import { tmpdir } from 'os';
import { SessionPersistenceQueue, getHeaderMetadataSignature } from '../src/sessions/persistence-queue.ts';
import type { StoredSession } from '../src/sessions/types.ts';

// Create a minimal stored session for testing
function createTestSession(
  id: string,
  workspaceRootPath: string,
  sdkSessionId?: string
): StoredSession {
  return {
    id,
    workspaceRootPath,
    createdAt: Date.now(),
    lastUsedAt: Date.now(),
    lastMessageAt: Date.now(),
    messages: [],
    sdkSessionId,
  };
}

describe('SessionPersistenceQueue', () => {
  let testDir: string;
  let queue: SessionPersistenceQueue;

  beforeEach(() => {
    // Create a unique test directory
    testDir = join(tmpdir(), `persistence-queue-test-${Date.now()}`);
    mkdirSync(testDir, { recursive: true });
    // Create sessions subdirectory structure
    mkdirSync(join(testDir, 'sessions', 'test-session'), { recursive: true });
    // Use 0ms debounce for immediate writes in tests
    queue = new SessionPersistenceQueue(0);
  });

  afterEach(() => {
    // Clean up test directory
    if (existsSync(testDir)) {
      rmSync(testDir, { recursive: true, force: true });
    }
  });

  it('writes session to disk', async () => {
    const session = createTestSession('test-session', testDir, 'sdk-123');
    queue.enqueue(session);
    await queue.flush('test-session');

    const filePath = join(testDir, 'sessions', 'test-session', 'session.jsonl');
    expect(existsSync(filePath)).toBe(true);

    const content = readFileSync(filePath, 'utf-8');
    const header = JSON.parse(content.split('\n')[0]);
    expect(header.sdkSessionId).toBe('sdk-123');
  });

  it('serializes concurrent flushes for the same session', async () => {
    // This test verifies the fix for the race condition where
    // clearSessionForRecovery() + onSdkSessionIdUpdate() would
    // both flush rapidly and corrupt each other's writes.

    // Simulate the problematic sequence:
    // 1. First write with sdkSessionId = undefined (clearing)
    const session1 = createTestSession('test-session', testDir, undefined);
    queue.enqueue(session1);
    const flush1 = queue.flush('test-session');

    // 2. Second write with new sdkSessionId (before first completes)
    const session2 = createTestSession('test-session', testDir, 'new-thread-id');
    queue.enqueue(session2);
    const flush2 = queue.flush('test-session');

    // Wait for both to complete
    await Promise.all([flush1, flush2]);

    // The final file should have the NEWER data (new-thread-id)
    const filePath = join(testDir, 'sessions', 'test-session', 'session.jsonl');
    const content = readFileSync(filePath, 'utf-8');
    const header = JSON.parse(content.split('\n')[0]);

    // Before the fix, this could randomly be undefined due to race condition
    expect(header.sdkSessionId).toBe('new-thread-id');
  });

  it('allows parallel writes to different sessions', async () => {
    // Different sessions should write in parallel without blocking each other
    mkdirSync(join(testDir, 'sessions', 'session-a'), { recursive: true });
    mkdirSync(join(testDir, 'sessions', 'session-b'), { recursive: true });

    const sessionA = createTestSession('session-a', testDir, 'id-a');
    const sessionB = createTestSession('session-b', testDir, 'id-b');

    queue.enqueue(sessionA);
    queue.enqueue(sessionB);

    // Flush both in parallel
    await Promise.all([
      queue.flush('session-a'),
      queue.flush('session-b'),
    ]);

    // Both should be written correctly
    const contentA = readFileSync(
      join(testDir, 'sessions', 'session-a', 'session.jsonl'),
      'utf-8'
    );
    const contentB = readFileSync(
      join(testDir, 'sessions', 'session-b', 'session.jsonl'),
      'utf-8'
    );

    expect(JSON.parse(contentA.split('\n')[0]).sdkSessionId).toBe('id-a');
    expect(JSON.parse(contentB.split('\n')[0]).sdkSessionId).toBe('id-b');
  });

  // The watcher reads session.jsonl 300 ms after a change (Windows). Its read of our previous write
  // landed inside the generated-title write (signature recorded, rename not done), saw the first
  // message as the name, took it as external and put it back at the end of the turn.
  it('counts the header a write is replacing as its own until that write lands', async () => {
    const id = 'test-session';
    queue.enqueue({ ...createTestSession(id, testDir), name: '/computer-use open Calculator…' });
    await queue.flush(id);
    const firstMessage = queue.getLastWrittenSignature(id)!;

    queue.enqueue({ ...createTestSession(id, testDir), name: 'Computer Use for Calculations' });
    const writing = queue.flush(id);
    // Writes run in turn per session (upstream v0.16 `serialize`): this one starts a microtask later
    await Promise.resolve();
    // Mid-write: the title's header is recorded, and the file still holds the earlier one, ours too
    const titled = queue.getLastWrittenSignature(id)!;
    expect(titled).not.toBe(firstMessage);
    expect(queue.isOwnSignature(id, titled)).toBe(true);
    expect(queue.isOwnSignature(id, firstMessage)).toBe(true);

    await writing;
    // Landed: the earlier header is gone from the file, so seeing it again would be someone else's write
    expect(queue.isOwnSignature(id, firstMessage)).toBe(false);
    expect(queue.isOwnSignature(id, titled)).toBe(true);
    const header = JSON.parse(readFileSync(join(testDir, 'sessions', id, 'session.jsonl'), 'utf-8').split('\n')[0]);
    expect(header.name).toBe('Computer Use for Calculations');
  });

  it('still keeps a name changed outside the app (another instance, a script)', async () => {
    const id = 'test-session';
    const filePath = join(testDir, 'sessions', id, 'session.jsonl');
    queue.enqueue({ ...createTestSession(id, testDir), name: 'Mine' });
    await queue.flush(id);

    const lines = readFileSync(filePath, 'utf-8').split('\n');
    const external = { ...JSON.parse(lines[0]!), name: 'Renamed elsewhere' };
    writeFileSync(filePath, [JSON.stringify(external), ...lines.slice(1)].join('\n'));
    expect(queue.isOwnSignature(id, getHeaderMetadataSignature(external))).toBe(false);

    // The next write of the same chat keeps the outside name
    queue.enqueue({ ...createTestSession(id, testDir), name: 'Mine', sdkSessionId: 'later' });
    await queue.flush(id);
    const header = JSON.parse(readFileSync(filePath, 'utf-8').split('\n')[0]);
    expect(header.name).toBe('Renamed elsewhere');
    expect(header.sdkSessionId).toBe('later');
  });
});
