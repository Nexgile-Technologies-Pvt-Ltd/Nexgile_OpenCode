/**
 * Stall watchdog (QA 2026-11-10, item 12): a spec task step whose turn made no progress stayed
 * "Running" for an hour. A step whose first turn shows no agent activity for the stall limit is
 * now failed (retried within its budget) and its turn stopped.
 */
import { describe, it, expect, beforeEach, afterEach } from 'bun:test';
import { mkdtempSync, rmSync } from 'fs';
import { tmpdir } from 'os';
import { join } from 'path';
import type { CreateSessionOptions } from '@nexgile/shared/protocol';
import { parseTaskSpec, saveTaskSpec, readRunLog, type TaskSpec } from '@nexgile/shared/tasks';
import type { SessionCompletionEvent } from '../sessions/SessionManager';
import { TaskRunner, STEP_STALL_TIMEOUT_MS, type ConductorSessionHost } from './TaskRunner';

const wait = (ms: number) => new Promise<void>((r) => setTimeout(r, ms));
const STALL_MS = 100;

function specOf(raw: unknown): TaskSpec {
  const r = parseTaskSpec(raw);
  if (!r.success) throw new Error('bad fixture: ' + JSON.stringify(r.error.issues));
  return r.data;
}

/** Host with unique session ids per attempt (like SessionManager) and activity listeners. */
class Host implements ConductorSessionHost {
  private readonly listeners = new Set<(evt: SessionCompletionEvent) => void>();
  readonly activity = new Map<string, Set<() => void>>();
  readonly created: { id: string; options: CreateSessionOptions }[] = [];
  readonly sent: { sessionId: string; message: string }[] = [];
  readonly statuses: { sessionId: string; status: string }[] = [];
  readonly cancelled: string[] = [];
  readonly waitingForPerson = new Set<string>();
  private seq = 0;

  async createSession(_ws: string, options: CreateSessionOptions): Promise<{ id: string }> {
    const id = `sess-${options.name}-${++this.seq}`;
    this.created.push({ id, options });
    return { id };
  }
  async sendMessage(sessionId: string, message: string): Promise<void> {
    this.sent.push({ sessionId, message });
  }
  async setSessionStatus(sessionId: string, status: string): Promise<void> {
    this.statuses.push({ sessionId, status });
  }
  async setKanbanColumn(): Promise<void> {}
  async setTaskNodeCount(): Promise<void> {}
  async cancelProcessing(sessionId: string): Promise<void> {
    this.cancelled.push(sessionId);
  }
  onSessionComplete(listener: (evt: SessionCompletionEvent) => void): () => void {
    this.listeners.add(listener);
    return () => this.listeners.delete(listener);
  }
  onSessionActivity(sessionId: string, listener: () => void): () => void {
    let set = this.activity.get(sessionId);
    if (!set) this.activity.set(sessionId, (set = new Set()));
    set.add(listener);
    return () => {
      set!.delete(listener);
      if (set!.size === 0) this.activity.delete(sessionId);
    };
  }
  isWaitingForPerson(sessionId: string): boolean {
    return this.waitingForPerson.has(sessionId);
  }
  getSessionWorkingDirectory(): string | undefined {
    return undefined;
  }
  getSessionParentId(): string | undefined {
    return undefined;
  }

  sessionsOf(name: string): string[] {
    return this.created.filter((c) => c.options.name === name).map((c) => c.id);
  }
  emitActivity(sessionId: string): void {
    for (const l of [...(this.activity.get(sessionId) ?? [])]) l();
  }
  completeWith(sessionId: string, opts: { finalText?: string; backgroundWorkRunning?: number }): void {
    const evt: SessionCompletionEvent = { sessionId, workspaceId: 'ws', reason: 'complete', finalText: opts.finalText, backgroundWorkRunning: opts.backgroundWorkRunning };
    for (const l of [...this.listeners]) l(evt);
  }
  end(evt: Omit<SessionCompletionEvent, 'workspaceId'>): void {
    for (const l of [...this.listeners]) l({ workspaceId: 'ws', ...evt });
  }
  complete(sessionId: string, opts: { finalText?: string; reason?: SessionCompletionEvent['reason']; fromUser?: boolean } = {}): void {
    const evt: SessionCompletionEvent = { sessionId, workspaceId: 'ws', reason: opts.reason ?? 'complete', finalText: opts.finalText, fromUser: opts.fromUser };
    for (const l of [...this.listeners]) l(evt);
  }
}

describe('TaskRunner stall watchdog', () => {
  let root: string;
  let host: Host;
  beforeEach(() => {
    root = mkdtempSync(join(tmpdir(), 'conductor-stall-'));
    host = new Host();
  });
  afterEach(() => rmSync(root, { recursive: true, force: true }));

  const runner = (stallTimeoutMs: number | undefined = STALL_MS) =>
    new TaskRunner({ host, workspaceId: 'ws', workspaceRoot: root, ...(stallTimeoutMs !== undefined ? { stallTimeoutMs } : {}) });

  it('defaults to 15 minutes, above the longest terminal command timeout (600 s)', () => {
    expect(STEP_STALL_TIMEOUT_MS).toBe(15 * 60_000);
    expect(STEP_STALL_TIMEOUT_MS).toBeGreaterThan(600_000);
  });

  it('fails a step whose turn shows no activity, stops its turn and fails the run', async () => {
    saveTaskSpec(root, specOf({ id: 'st', title: 'St', goal: 'g', nodes: [{ id: 'a', prompt: 'do a' }] }));
    const r = runner();
    r.run('st', { runId: 'r1' });
    await wait(5);
    const [sid] = host.sessionsOf('a');
    expect(sid).toBeDefined();

    await wait(STALL_MS * 2);
    const snap = r.getRunState('st', 'r1')!;
    expect(snap.nodes[0]!.state).toBe('failed');
    expect(snap.status).toBe('failed');
    expect(host.cancelled).toEqual([sid!]);
    expect(host.statuses).toContainEqual({ sessionId: sid!, status: 'needs-review' });
    const finished = readRunLog(root, 'st', 'r1').find((e) => e.kind === 'node-finished');
    expect(finished).toMatchObject({ state: 'failed', sessionId: sid });
    expect((finished as { reason?: string }).reason).toContain('stalled: no progress');
    // The listener is gone
    expect(host.activity.size).toBe(0);

    // The stopped turn's completion arrives afterwards and changes nothing
    host.complete(sid!, { reason: 'interrupted' });
    await wait(5);
    expect(r.getRunState('st', 'r1')!.nodes[0]!.state).toBe('failed');
  });

  it('a step whose budget is used up waits, its time stands still, and the turn after it completes it (CTL-1)', async () => {
    saveTaskSpec(root, specOf({ id: 'money', title: 'Money', goal: 'g', nodes: [{ id: 'a', prompt: 'do a', timeout: 0.1 }, { id: 'b', prompt: 'do b with ${nodes.a.output}', depends_on: ['a'] }] }));
    const r = runner();
    r.run('money', { runId: 'r1' });
    await wait(5);
    const [sid] = host.sessionsOf('a');
    host.end({ sessionId: sid!, reason: 'error', refused: true, finalText: 'used', budgetEnd: {} as never, goesOn: true });
    await wait(250); // longer than its time, twice
    expect(r.getRunState('money', 'r1')!.nodes.map((n) => n.state)).toEqual(['running', 'pending']);
    expect(host.cancelled).toEqual([]);
    expect(host.sessionsOf('a')).toHaveLength(1);
    expect(readRunLog(root, 'money', 'r1').find((e) => e.kind === 'node-waiting')).toMatchObject({ nodeId: 'a', reason: 'budget' });
    // Cut in the middle, too
    host.end({ sessionId: sid!, reason: 'interrupted', budgetEnd: {} as never, goesOn: true });
    host.complete(sid!, { finalText: 'A is done' });
    await wait(5);
    expect(r.getRunState('money', 'r1')!.nodes.map((n) => n.state)).toEqual(['done', 'running']);
    expect(host.sent.at(-1)!.message).toContain('A is done');
  });

  it('a step that nothing goes on with fails, with the reason', async () => {
    saveTaskSpec(root, specOf({ id: 'gone', title: 'Gone', goal: 'g', nodes: [{ id: 'a', prompt: 'do a' }] }));
    const r = runner();
    r.run('gone', { runId: 'r1' });
    await wait(5);
    host.end({ sessionId: host.sessionsOf('a')[0]!, reason: 'error', refused: true, budgetEnd: {} as never });
    expect(r.getRunState('gone', 'r1')!.nodes[0]!.state).toBe('failed');
  });

  it('keeps a slow step that shows activity running, and completes it', async () => {
    saveTaskSpec(root, specOf({ id: 'slow', title: 'Slow', goal: 'g', nodes: [{ id: 'a', prompt: 'do a' }] }));
    const r = runner();
    r.run('slow', { runId: 'r1' });
    await wait(5);
    const [sid] = host.sessionsOf('a');
    for (let i = 0; i < 5; i++) {
      await wait(STALL_MS / 2);
      host.emitActivity(sid!);
    }
    expect(r.getRunState('slow', 'r1')!.nodes[0]!.state).toBe('running');
    host.complete(sid!, { finalText: 'done' });
    await wait(5);
    expect(r.getRunState('slow', 'r1')!.status).toBe('completed');
    expect(host.cancelled).toEqual([]);
    expect(host.activity.size).toBe(0);
  });

  it('retries a stalled step within its retry budget, telling the new attempt why', async () => {
    saveTaskSpec(root, specOf({ id: 'rt', title: 'Rt', goal: 'g', nodes: [{ id: 'a', prompt: 'do a', retry: { limit: 1 } }] }));
    const r = runner();
    r.run('rt', { runId: 'r1' });
    await wait(5);
    // Long enough for the first attempt to stall, not the retry
    await wait(STALL_MS + 40);
    const [first, second] = host.sessionsOf('a');
    expect(second).toBeDefined();
    expect(host.cancelled).toEqual([first!]);
    expect(host.sent.find((s) => s.sessionId === second)!.message).toContain('Previous attempt failed: stalled: no progress');
    expect(readRunLog(root, 'rt', 'r1').some((e) => e.kind === 'node-retry')).toBe(true);

    // The first attempt's stopped turn completes late: ignored, the retry is still running
    host.emitActivity(second!);
    host.complete(first!, { reason: 'interrupted' });
    await wait(5);
    expect(r.getRunState('rt', 'r1')!.nodes[0]!.state).toBe('running');

    host.complete(second!, { finalText: 'fixed' });
    await wait(5);
    expect(r.getRunState('rt', 'r1')!.status).toBe('completed');
  });

  it('does not time out a step the user stopped and is steering', async () => {
    saveTaskSpec(root, specOf({ id: 'us', title: 'Us', goal: 'g', nodes: [{ id: 'a', prompt: 'do a' }] }));
    const r = runner();
    r.run('us', { runId: 'r1' });
    await wait(5);
    const [sid] = host.sessionsOf('a');
    host.complete(sid!, { reason: 'interrupted' });
    await wait(STALL_MS * 2);
    expect(r.getRunState('us', 'r1')!.nodes[0]!.state).toBe('running');
    expect(host.cancelled).toEqual([]);
    host.complete(sid!, { finalText: 'answered', fromUser: true });
    await wait(5);
    expect(r.getRunState('us', 'r1')!.status).toBe('completed');
  });

  it('fails a stalled map item (the others carry on)', async () => {
    saveTaskSpec(
      root,
      specOf({ id: 'mp', title: 'Mp', goal: 'g', nodes: [{ id: 'each', title: 'Item', kind: 'map', for_each: 'x, y', prompt: 'do ${item}' }] }),
    );
    const r = runner();
    r.run('mp', { runId: 'r1' });
    await wait(5);
    const [one, two] = host.created.map((c) => c.id);
    host.emitActivity(one!);
    host.complete(one!, { finalText: 'x ok' });
    await wait(STALL_MS * 2);
    expect(host.cancelled).toEqual([two!]);
    const item = readRunLog(root, 'mp', 'r1').find((e) => e.kind === 'node-item-finished' && e.state === 'failed');
    expect((item as { reason?: string } | undefined)?.reason).toContain('stalled');
    expect(r.getRunState('mp', 'r1')!.status).toBe('failed');
  });

  it('is off with stallTimeoutMs 0, and when the host reports no activity', async () => {
    saveTaskSpec(root, specOf({ id: 'off', title: 'Off', goal: 'g', nodes: [{ id: 'a', prompt: 'do a' }] }));
    const r = runner(0);
    r.run('off', { runId: 'r1' });
    await wait(STALL_MS * 2);
    expect(r.getRunState('off', 'r1')!.nodes[0]!.state).toBe('running');
    expect(host.activity.size).toBe(0);
    await r.stop('off', 'r1');
  });

  it('stopping the run removes the watchdogs', async () => {
    saveTaskSpec(root, specOf({ id: 'stop', title: 'Stop', goal: 'g', nodes: [{ id: 'a', prompt: 'do a' }] }));
    const r = runner();
    r.run('stop', { runId: 'r1' });
    await wait(5);
    await r.stop('stop', 'r1');
    expect(host.activity.size).toBe(0);
    const cancelledByStop = [...host.cancelled];
    await wait(STALL_MS * 2);
    expect(host.cancelled).toEqual(cancelledByStop);
  });

  it('says so when a stalled step was waiting for someone to answer a permission prompt', async () => {
    saveTaskSpec(root, specOf({ id: 'ask', title: 'Ask', goal: 'g', nodes: [{ id: 'a', prompt: 'do a' }] }));
    const r = runner();
    r.run('ask', { runId: 'r1' });
    await wait(5);
    const [sid] = host.sessionsOf('a');
    host.waitingForPerson.add(sid!);
    await wait(STALL_MS * 2);
    const finished = readRunLog(root, 'ask', 'r1').find((e) => e.kind === 'node-finished') as { reason?: string } | undefined;
    expect(finished?.reason).toContain('stalled: waited');
    expect(finished?.reason).toContain('for someone to answer a permission prompt');
  });

  describe('node timeout (seconds)', () => {
    it('fails a step still running after its timeout, even while it shows activity', async () => {
      // 0.5 s: the activity below takes about 105 ms, and a busy runner made that more than 0.15 s (DSK-06)
      saveTaskSpec(root, specOf({ id: 'to', title: 'To', goal: 'g', nodes: [{ id: 'a', prompt: 'do a', timeout: 0.5 }] }));
      const r = runner(0); // the stall check is off: only the deadline applies
      r.run('to', { runId: 'r1' });
      await wait(5);
      const [sid] = host.sessionsOf('a');
      // A deadline does not watch activity
      expect(host.activity.size).toBe(0);
      for (let i = 0; i < 4; i++) {
        await wait(25);
        host.emitActivity(sid!);
      }
      expect(r.getRunState('to', 'r1')!.nodes[0]!.state).toBe('running');
      // Activity goes on until the deadline stops the step
      const end = Date.now() + 3_000;
      while (r.getRunState('to', 'r1')!.nodes[0]!.state === 'running' && Date.now() < end) {
        await wait(25);
        host.emitActivity(sid!);
      }
      const snap = r.getRunState('to', 'r1')!;
      expect(snap.nodes[0]!.state).toBe('failed');
      expect(snap.status).toBe('failed');
      expect(host.cancelled).toEqual([sid!]);
      const finished = readRunLog(root, 'to', 'r1').find((e) => e.kind === 'node-finished') as { reason?: string } | undefined;
      expect(finished?.reason).toBe("timed out: still running after 1 s (the step's timeout), so its turn was stopped");
    });

    it('replaces the stall check: a quiet step with a longer timeout keeps running', async () => {
      saveTaskSpec(root, specOf({ id: 'long', title: 'Long', goal: 'g', nodes: [{ id: 'a', prompt: 'do a', timeout: 600 }] }));
      const r = runner(); // stall limit 100 ms
      r.run('long', { runId: 'r1' });
      await wait(STALL_MS * 2);
      expect(r.getRunState('long', 'r1')!.nodes[0]!.state).toBe('running');
      const [sid] = host.sessionsOf('a');
      host.complete(sid!, { finalText: 'done' });
      await wait(5);
      expect(r.getRunState('long', 'r1')!.status).toBe('completed');
      expect(host.cancelled).toEqual([]);
    });

    it('covers the whole attempt, including a wait for background work', async () => {
      saveTaskSpec(root, specOf({ id: 'bg', title: 'Bg', goal: 'g', nodes: [{ id: 'a', prompt: 'do a', timeout: 0.1 }] }));
      const r = runner(0);
      r.run('bg', { runId: 'r1' });
      await wait(5);
      const [sid] = host.sessionsOf('a');
      host.completeWith(sid!, { finalText: 'started agents', backgroundWorkRunning: 2 });
      await wait(150);
      expect(r.getRunState('bg', 'r1')!.nodes[0]!.state).toBe('failed');
    });

    it('a finished step is not touched when its deadline passes', async () => {
      saveTaskSpec(root, specOf({ id: 'ok', title: 'Ok', goal: 'g', nodes: [{ id: 'a', prompt: 'do a', timeout: 0.1 }, { id: 'b', prompt: 'do b', depends_on: ['a'] }] }));
      const r = runner(0);
      r.run('ok', { runId: 'r1' });
      await wait(5);
      host.complete(host.sessionsOf('a')[0]!, { finalText: 'a done' });
      await wait(150);
      expect(r.getRunState('ok', 'r1')!.nodes[0]!.state).toBe('done');
      expect(r.getRunState('ok', 'r1')!.nodes[1]!.state).toBe('running');
      expect(host.cancelled).toEqual([]);
    });

    it('retries a timed-out step with a fresh deadline, and says when it waited on a person', async () => {
      saveTaskSpec(root, specOf({ id: 'rt', title: 'Rt', goal: 'g', nodes: [{ id: 'a', prompt: 'do a', timeout: 0.1, retry: { limit: 1 } }] }));
      const r = runner(0);
      r.run('rt', { runId: 'r1' });
      await wait(5);
      host.waitingForPerson.add(host.sessionsOf('a')[0]!);
      await wait(130);
      const [first, second] = host.sessionsOf('a');
      expect(second).toBeDefined();
      expect(host.sent.find((s) => s.sessionId === second)!.message).toContain('timed out: still waiting for someone to answer a permission prompt after 1 s');
      expect(host.cancelled).toEqual([first!]);
      await wait(130);
      expect(r.getRunState('rt', 'r1')!.status).toBe('failed');
      expect(host.cancelled).toEqual([first!, second!]);
    });

    it('a map item gets its own deadline', async () => {
      saveTaskSpec(
        root,
        specOf({ id: 'mpt', title: 'Mpt', goal: 'g', nodes: [{ id: 'each', title: 'Item', kind: 'map', for_each: 'x, y', prompt: 'do ${item}', timeout: 0.1 }] }),
      );
      const r = runner(0);
      r.run('mpt', { runId: 'r1' });
      await wait(5);
      const [one, two] = host.created.map((c) => c.id);
      host.complete(one!, { finalText: 'x ok' });
      await wait(150);
      expect(host.cancelled).toEqual([two!]);
      const item = readRunLog(root, 'mpt', 'r1').find((e) => e.kind === 'node-item-finished' && e.state === 'failed') as { reason?: string } | undefined;
      expect(item?.reason).toContain('timed out');
    });
  });
});
