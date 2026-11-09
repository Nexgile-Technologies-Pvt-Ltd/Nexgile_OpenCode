/**
 * Conductor control flow: when guards, trigger rules, route, loop, approval gates, map fan-out,
 * aggregate, and run Pause / Resume / Stop around them (semantics: @nexgile/shared/tasks schema.ts).
 */
import { describe, it, expect, beforeEach, afterEach } from 'bun:test';
import { mkdtempSync, rmSync } from 'fs';
import { tmpdir } from 'os';
import { join } from 'path';
import type { CreateSessionOptions } from '@nexgile/shared/protocol';
import { parseTaskSpec, saveTaskSpec, readRunLog, readNodeOutput, summarizeRunLog, type TaskSpec } from '@nexgile/shared/tasks';
import type { SessionCompletionEvent } from '../sessions/SessionManager';
import { TaskRunner, type ConductorSessionHost } from './TaskRunner';

const tick = async () => {
  for (let i = 0; i < 3; i++) await new Promise<void>((r) => setTimeout(r, 0));
};

function specOf(raw: unknown): TaskSpec {
  const r = parseTaskSpec(raw);
  if (!r.success) throw new Error('bad fixture: ' + JSON.stringify(r.error.issues));
  return r.data;
}

/** Mock host: session ids derive from the session name (`sess-<name>`); tests fire completions. */
class MockHost implements ConductorSessionHost {
  private readonly listeners = new Set<(evt: SessionCompletionEvent) => void>();
  readonly created: { id: string; options: CreateSessionOptions }[] = [];
  readonly sent: { sessionId: string; message: string }[] = [];
  readonly cancelled: string[] = [];

  async createSession(_ws: string, options: CreateSessionOptions) {
    const id = `sess-${options.name}`;
    this.created.push({ id, options });
    return { id };
  }
  async sendMessage(sessionId: string, message: string) {
    this.sent.push({ sessionId, message });
  }
  async setSessionStatus() {}
  async setKanbanColumn() {}
  async setTaskNodeCount() {}
  async cancelProcessing(sessionId: string) {
    this.cancelled.push(sessionId);
  }
  onSessionComplete(listener: (evt: SessionCompletionEvent) => void) {
    this.listeners.add(listener);
    return () => void this.listeners.delete(listener);
  }
  getSessionWorkingDirectory() {
    return undefined;
  }
  getSessionParentId() {
    return undefined;
  }

  names(): string[] {
    return this.created.map((c) => c.options.name!);
  }
  promptOf(name: string): string | undefined {
    return this.sent.find((s) => s.sessionId === `sess-${name}`)?.message;
  }
  complete(name: string, finalText: string, reason: SessionCompletionEvent['reason'] = 'complete') {
    const evt: SessionCompletionEvent = { sessionId: `sess-${name}`, workspaceId: 'ws', reason, finalText };
    for (const l of [...this.listeners]) l(evt);
  }
}

describe('TaskRunner control flow', () => {
  let root: string;
  let host: MockHost;
  let runner: TaskRunner;
  beforeEach(() => {
    root = mkdtempSync(join(tmpdir(), 'conductor-cf-'));
    host = new MockHost();
    runner = new TaskRunner({ host, workspaceId: 'ws', workspaceRoot: root, now: () => '2026-11-09T00:00:00.000Z' });
  });
  afterEach(() => rmSync(root, { recursive: true, force: true }));

  const save = (raw: Record<string, unknown>) => saveTaskSpec(root, specOf({ title: 'T', goal: 'g', ...raw }));
  const status = (slug: string) => runner.getRunState(slug, 'r1')!.status;
  const nodeState = (slug: string, id: string) => runner.getRunState(slug, 'r1')!.nodes.find((n) => n.id === id)!.state;

  it('when: a false guard skips the node and its all_success dependents; the run still completes', async () => {
    save({
      id: 'guard',
      params: [{ name: 'deploy', type: 'boolean', default: false }],
      nodes: [
        { id: 'build', prompt: 'build' },
        { id: 'deploy', prompt: 'deploy', depends_on: ['build'], when: '${params.deploy} == true' },
        { id: 'announce', prompt: 'announce', depends_on: ['deploy'] },
      ],
    });
    runner.run('guard', { runId: 'r1' });
    await tick();
    host.complete('build', 'built');
    await tick();
    expect(host.names()).toEqual(['build']);
    expect(nodeState('guard', 'deploy')).toBe('skipped');
    expect(nodeState('guard', 'announce')).toBe('skipped');
    expect(status('guard')).toBe('completed');
    const skipped = readRunLog(root, 'guard', 'r1').find((e) => e.kind === 'node-finished' && e.nodeId === 'deploy');
    expect(skipped).toMatchObject({ state: 'skipped', reason: 'when condition is false' });
  });

  it('when: a true guard over an upstream output lets the node run', async () => {
    save({
      id: 'guard2',
      nodes: [
        { id: 'check', prompt: 'check' },
        { id: 'fix', prompt: 'fix', depends_on: ['check'], when: 'contains(${nodes.check.output}, "broken")' },
      ],
    });
    runner.run('guard2', { runId: 'r1' });
    await tick();
    host.complete('check', 'The build is BROKEN');
    await tick();
    expect(host.names()).toEqual(['check', 'fix']);
  });

  it('route: runs the first matching branch, skips the other targets and their dependents, joins after', async () => {
    save({
      id: 'triage',
      params: [{ name: 'kind', type: 'string' }],
      nodes: [
        { id: 'classify', prompt: 'classify ${params.kind}' },
        {
          id: 'pick',
          kind: 'route',
          depends_on: ['classify'],
          routes: [
            { when: 'contains(${nodes.classify.output}, "bug")', to: 'fix' },
            { when: 'contains(${nodes.classify.output}, "feature")', to: ['design', 'estimate'] },
          ],
          default: 'reply',
        },
        { id: 'fix', prompt: 'fix it' },
        { id: 'design', prompt: 'design it' },
        { id: 'estimate', prompt: 'estimate it' },
        { id: 'reply', prompt: 'reply' },
        { id: 'test-fix', prompt: 'test the fix', depends_on: ['fix'] },
        { id: 'close', prompt: 'close', depends_on: ['test-fix', 'design', 'reply'], trigger: 'none_failed_min_one_success' },
      ],
    });
    runner.run('triage', { runId: 'r1', params: { kind: 'x' } });
    await tick();
    host.complete('classify', 'This is a feature request');
    await tick();
    // Route targets wait for the route (implicit edge); the feature branch runs both of its targets.
    expect(host.names()).toEqual(['classify', 'design', 'estimate']);
    for (const id of ['fix', 'reply', 'test-fix']) expect(nodeState('triage', id)).toBe('skipped');
    expect(readNodeOutput(root, 'triage', 'r1', 'pick')).toEqual({ text: 'design, estimate', params: { chosen: ['design', 'estimate'] } });
    expect(readRunLog(root, 'triage', 'r1').find((e) => e.kind === 'node-routed')).toMatchObject({ nodeId: 'pick', chosen: ['design', 'estimate'] });

    host.complete('design', 'D');
    host.complete('estimate', 'E');
    await tick();
    expect(host.names()).toContain('close');
    host.complete('close', 'closed');
    await tick();
    expect(status('triage')).toBe('completed');
  });

  it('route: falls back to default when no branch matches', async () => {
    save({
      id: 'route-default',
      params: [{ name: 'mode', type: 'string', default: 'slow' }],
      nodes: [
        { id: 'pick', kind: 'route', routes: [{ when: '${params.mode} == "fast"', to: 'quick' }], default: 'careful' },
        { id: 'quick', prompt: 'quick' },
        { id: 'careful', prompt: 'careful' },
      ],
    });
    runner.run('route-default', { runId: 'r1' });
    await tick();
    expect(host.names()).toEqual(['careful']);
    expect(nodeState('route-default', 'quick')).toBe('skipped');
  });

  it('trigger rules: one_success runs after the first success; all_done runs after a failure', async () => {
    save({
      id: 'triggers',
      nodes: [
        { id: 'a', prompt: 'a' },
        { id: 'b', prompt: 'b' },
        { id: 'first', prompt: 'first', depends_on: ['a', 'b'], trigger: 'one_success' },
        { id: 'cleanup', prompt: 'cleanup', depends_on: ['a', 'b'], trigger: 'all_done' },
      ],
    });
    runner.run('triggers', { runId: 'r1' });
    await tick();
    host.complete('a', 'A');
    await tick();
    expect(host.names()).toContain('first');
    expect(host.names()).not.toContain('cleanup');
    host.complete('b', '', 'error');
    await tick();
    expect(host.names()).toContain('cleanup');
    host.complete('first', 'F');
    host.complete('cleanup', 'C');
    await tick();
    // b failed, so the run fails even though everything after it ran.
    expect(status('triggers')).toBe('failed');
  });

  it('loop: re-runs in fresh sessions until `until` holds, carrying the previous reply; skips the else branch', async () => {
    save({
      id: 'fixloop',
      nodes: [
        {
          id: 'fix',
          prompt: 'Run the tests and fix them',
          loop: { until: 'contains(output, "TESTS: PASS")', max: 3, carry: 'Attempt ${iteration}, last time: ${previous}', else: 'give-up' },
        },
        { id: 'give-up', prompt: 'report', depends_on: ['fix'] },
        { id: 'ship', prompt: 'ship', depends_on: ['fix'] },
      ],
    });
    runner.run('fixloop', { runId: 'r1' });
    await tick();
    expect(host.names()).toEqual(['fix']);
    host.complete('fix', 'TESTS: FAIL (2 failing)');
    await tick();
    expect(host.names()).toEqual(['fix', 'fix (iteration 2)']);
    expect(host.promptOf('fix (iteration 2)')).toBe('Attempt 2, last time: TESTS: FAIL (2 failing)\n\nRun the tests and fix them');
    host.complete('fix (iteration 2)', 'All green.\nTESTS: PASS');
    await tick();
    expect(nodeState('fixloop', 'fix')).toBe('done');
    expect(nodeState('fixloop', 'give-up')).toBe('skipped');
    expect(host.names()).toContain('ship');
    expect(readNodeOutput(root, 'fixloop', 'r1', 'fix')).toEqual({ text: 'All green.\nTESTS: PASS', params: { iterations: 2, exhausted: false } });
    const iterations = readRunLog(root, 'fixloop', 'r1').filter((e) => e.kind === 'node-iteration-finished');
    expect(iterations.map((e) => (e.kind === 'node-iteration-finished' ? e.result : ''))).toEqual(['continue', 'satisfied']);
  });

  it('loop: when max runs out, the else branch runs and the other dependents are skipped', async () => {
    save({
      id: 'exhaust',
      nodes: [
        { id: 'fix', prompt: 'fix', loop: { until: 'contains(output, "PASS")', max: 2, else: 'give-up' } },
        { id: 'give-up', prompt: 'report', depends_on: ['fix'] },
        { id: 'ship', prompt: 'ship', depends_on: ['fix'] },
      ],
    });
    runner.run('exhaust', { runId: 'r1' });
    await tick();
    host.complete('fix', 'FAIL');
    await tick();
    host.complete('fix (iteration 2)', 'still FAIL');
    await tick();
    expect(nodeState('exhaust', 'fix')).toBe('done');
    expect(nodeState('exhaust', 'ship')).toBe('skipped');
    expect(host.names()).toContain('give-up');
    host.complete('give-up', 'reported');
    await tick();
    expect(status('exhaust')).toBe('completed');
  });

  it('loop: when max runs out without else, the node fails', async () => {
    save({ id: 'exhaust2', nodes: [{ id: 'fix', prompt: 'fix', loop: { until: 'contains(output, "PASS")', max: 1 } }] });
    runner.run('exhaust2', { runId: 'r1' });
    await tick();
    host.complete('fix', 'FAIL');
    await tick();
    expect(nodeState('exhaust2', 'fix')).toBe('failed');
    expect(status('exhaust2')).toBe('failed');
  });

  it('approval: the run waits at the gate until approved, then continues', async () => {
    save({
      id: 'gate',
      nodes: [
        { id: 'plan', prompt: 'plan' },
        { id: 'approve', kind: 'approval', depends_on: ['plan'] },
        { id: 'implement', prompt: 'implement ${nodes.plan.output}', depends_on: ['approve', 'plan'] },
      ],
    });
    runner.run('gate', { runId: 'r1' });
    await tick();
    host.complete('plan', 'PLAN');
    await tick();
    expect(nodeState('gate', 'approve')).toBe('waiting');
    expect(status('gate')).toBe('running');
    expect(host.names()).toEqual(['plan']);
    expect(() => runner.decide('gate', 'r1', 'plan', 'approved')).toThrow(/not waiting/);

    runner.decide('gate', 'r1', 'approve', 'approved', 'looks good');
    await tick();
    expect(host.names()).toEqual(['plan', 'implement']);
    // The approver's note reaches the next step; the plan is pulled in by its reference.
    expect(host.promptOf('implement')).toBe('Replies of the step this one depends on:\n\n### approve\nApproved: looks good\n\n---\n\nimplement PLAN');
    host.complete('implement', 'done');
    await tick();
    expect(status('gate')).toBe('completed');
    const log = readRunLog(root, 'gate', 'r1');
    expect(log.find((e) => e.kind === 'node-approval')).toMatchObject({ nodeId: 'approve', decision: 'approved', note: 'looks good' });
  });

  it('approval: reject fails the gate (run fails); on_reject: skip skips it (run completes)', async () => {
    save({ id: 'rej', nodes: [{ id: 'approve', kind: 'approval' }, { id: 'go', prompt: 'go', depends_on: ['approve'] }] });
    runner.run('rej', { runId: 'r1' });
    await tick();
    runner.decide('rej', 'r1', 'approve', 'rejected');
    await tick();
    expect(nodeState('rej', 'approve')).toBe('failed');
    expect(status('rej')).toBe('failed');

    save({ id: 'rej2', nodes: [{ id: 'approve', kind: 'approval', on_reject: 'skip' }, { id: 'go', prompt: 'go', depends_on: ['approve'] }] });
    runner.run('rej2', { runId: 'r1' });
    await tick();
    runner.decide('rej2', 'r1', 'approve', 'rejected', 'not now');
    await tick();
    expect(nodeState('rej2', 'approve')).toBe('skipped');
    expect(nodeState('rej2', 'go')).toBe('skipped');
    expect(status('rej2')).toBe('completed');
  });

  it('approval: `approval: true` on a session node gates its dispatch', async () => {
    save({ id: 'gated', nodes: [{ id: 'deploy', prompt: 'deploy', approval: true }] });
    runner.run('gated', { runId: 'r1' });
    await tick();
    expect(host.names()).toEqual([]);
    expect(nodeState('gated', 'deploy')).toBe('waiting');
    runner.decide('gated', 'r1', 'deploy', 'approved');
    await tick();
    expect(host.names()).toEqual(['deploy']);
  });

  it('approval: a waiting gate survives a restart and can be approved from a fresh runner', async () => {
    save({ id: 'durable', nodes: [{ id: 'approve', kind: 'approval' }, { id: 'go', prompt: 'go', depends_on: ['approve'] }] });
    runner.run('durable', { runId: 'r1', params: {} });
    await tick();
    const host2 = new MockHost();
    const runner2 = new TaskRunner({ host: host2, workspaceId: 'ws', workspaceRoot: root });
    runner2.decide('durable', 'r1', 'approve', 'approved');
    await tick();
    expect(host2.names()).toEqual(['go']);
  });

  it('map: fans out one session per item, bounded by max_parallel, and lists the item replies', async () => {
    save({
      id: 'review',
      params: [{ name: 'files', type: 'text' }],
      nodes: [
        { id: 'each', title: 'Review', kind: 'map', for_each: '${params.files}', max_parallel: 2, prompt: 'Review ${item} (${index})' },
        { id: 'merge', kind: 'aggregate', aggregate: 'concat', depends_on: ['each'] },
      ],
    });
    runner.run('review', { runId: 'r1', params: { files: 'a.ts, b.ts, c.ts' } });
    await tick();
    expect(host.names()).toEqual(['Review #1', 'Review #2']);
    expect(host.promptOf('Review #1')).toBe('Review a.ts (1)');
    host.complete('Review #1', 'A ok');
    await tick();
    expect(host.names()).toEqual(['Review #1', 'Review #2', 'Review #3']);
    host.complete('Review #3', 'C bad');
    host.complete('Review #2', 'B ok');
    await tick();
    expect(nodeState('review', 'each')).toBe('done');
    const out = readNodeOutput(root, 'review', 'r1', 'each')!;
    expect(out.params).toEqual({ items: ['A ok', 'B ok', 'C bad'], inputs: ['a.ts', 'b.ts', 'c.ts'] });
    expect(readNodeOutput(root, 'review', 'r1', 'merge')!.text).toBe('### Review #1\nA ok\n\n### Review #2\nB ok\n\n### Review #3\nC bad');
    expect(status('review')).toBe('completed');

    // The step tree shows each item with its session.
    const tree = summarizeRunLog('review', 'r1', readRunLog(root, 'review', 'r1'), null);
    expect(tree.steps.find((s) => s.id === 'each')!.items!.map((i) => [i.item, i.state])).toEqual([
      ['a.ts', 'done'],
      ['b.ts', 'done'],
      ['c.ts', 'done'],
    ]);
  });

  it('map: for_each over an upstream reply (one item per line); a failed item fails the map', async () => {
    save({
      id: 'lines',
      nodes: [
        { id: 'list', prompt: 'list the files' },
        { id: 'each', title: 'Fix', kind: 'map', for_each: '${nodes.list.output}', prompt: 'Fix ${item}', depends_on: ['list'] },
      ],
    });
    runner.run('lines', { runId: 'r1' });
    await tick();
    host.complete('list', '- one.ts\n- two.ts');
    await tick();
    expect(host.promptOf('Fix #2')).toBe('Fix two.ts');
    host.complete('Fix #1', 'fixed');
    host.complete('Fix #2', '', 'error');
    await tick();
    expect(nodeState('lines', 'each')).toBe('failed');
    expect(status('lines')).toBe('failed');
  });

  it('aggregate: vote, majority and filter are deterministic over upstream replies', async () => {
    save({
      id: 'agg',
      nodes: [
        { id: 'j1', prompt: 'judge' },
        { id: 'j2', prompt: 'judge' },
        { id: 'j3', prompt: 'judge' },
        { id: 'vote', kind: 'aggregate', aggregate: 'vote', depends_on: ['j1', 'j2', 'j3'] },
        { id: 'majority', kind: 'aggregate', aggregate: 'majority', depends_on: ['j1', 'j2', 'j3'] },
        { id: 'keep', kind: 'aggregate', aggregate: 'filter', keep: 'contains(output, "yes")', depends_on: ['j1', 'j2', 'j3'] },
      ],
    });
    runner.run('agg', { runId: 'r1' });
    await tick();
    host.complete('j1', 'Reasoning...\nANSWER: Yes');
    host.complete('j2', 'ANSWER: no');
    host.complete('j3', 'ANSWER: yes');
    await tick();
    expect(readNodeOutput(root, 'agg', 'r1', 'vote')!.text).toBe('Yes');
    expect(readNodeOutput(root, 'agg', 'r1', 'majority')!.params).toMatchObject({ winner: 'Yes', total: 3 });
    expect(readNodeOutput(root, 'agg', 'r1', 'keep')!.params).toEqual({ items: ['Reasoning...\nANSWER: Yes', 'ANSWER: yes'], dropped: 1 });
    expect(status('agg')).toBe('completed');
  });

  it('aggregate: majority without a majority fails; synthesize dispatches a session with the inputs', async () => {
    save({
      id: 'agg2',
      nodes: [
        { id: 'a', prompt: 'a' },
        { id: 'b', prompt: 'b' },
        { id: 'm', kind: 'aggregate', aggregate: 'majority', depends_on: ['a', 'b'] },
        { id: 's', kind: 'aggregate', aggregate: 'synthesize', depends_on: ['a', 'b'] },
      ],
    });
    runner.run('agg2', { runId: 'r1' });
    await tick();
    host.complete('a', 'ANSWER: x');
    host.complete('b', 'ANSWER: y');
    await tick();
    expect(nodeState('agg2', 'm')).toBe('failed');
    expect(host.names()).toContain('s');
    const prompt = host.promptOf('s')!;
    expect(prompt).toContain('### a\nANSWER: x');
    expect(prompt).toContain('### b\nANSWER: y');
    expect(prompt).toContain('Combine the results above');
  });

  it('pause holds back new map items and loop iterations; resume continues them; stop cancels in-flight items', async () => {
    save({
      id: 'pr',
      nodes: [
        { id: 'each', title: 'Item', kind: 'map', for_each: 'x, y, z', max_parallel: 1, prompt: 'do ${item}' },
      ],
    });
    runner.run('pr', { runId: 'r1' });
    await tick();
    expect(host.names()).toEqual(['Item #1']);
    runner.pause('pr', 'r1');
    host.complete('Item #1', 'one');
    await tick();
    expect(host.names()).toEqual(['Item #1']);
    expect(status('pr')).toBe('paused');
    runner.resume('pr', 'r1');
    await tick();
    expect(host.names()).toEqual(['Item #1', 'Item #2']);
    await runner.stop('pr', 'r1');
    expect(host.cancelled).toEqual(['sess-Item #2']);
    expect(status('pr')).toBe('stopped');
    const tree = summarizeRunLog('pr', 'r1', readRunLog(root, 'pr', 'r1'), null);
    expect(tree.status).toBe('stopped');
    expect(tree.steps[0]!.items!.map((i) => i.state)).toEqual(['done', 'cancelled']);
  });

  it('records the run params in the run log (shown and searched in the Workflows view)', async () => {
    save({ id: 'p', params: [{ name: 'target', type: 'string', default: 'dev' }], nodes: [{ id: 'a', prompt: '${params.target}' }] });
    runner.run('p', { runId: 'r1', params: { target: 'prod' }, verifyOnComplete: false });
    await tick();
    expect(readRunLog(root, 'p', 'r1')[0]).toMatchObject({ kind: 'run-started', params: { target: 'prod' }, verify: false });
  });
});
