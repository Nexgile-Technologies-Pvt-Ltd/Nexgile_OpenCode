import { describe, it, expect, beforeEach, afterEach } from 'bun:test';
import { mkdtempSync, rmSync, writeFileSync } from 'fs';
import { tmpdir } from 'os';
import { join } from 'path';
import type { CreateSessionOptions, Session } from '@nexgile/shared/protocol';
import { parseTaskSpec, saveTaskSpec, readRunLog } from '@nexgile/shared/tasks';
import type { SessionCompletionEvent } from '../sessions/SessionManager';
import type { ISessionManager } from '../handlers/session-manager-interface';
import { TaskRunner } from './TaskRunner';
import { listWorkflows, runWorkflowCommand, startWorkflow, workflowRunDetail, type WorkflowContext } from './workflows';

const tick = async () => {
  for (let i = 0; i < 3; i++) await new Promise<void>((r) => setTimeout(r, 0));
};

/** Just enough of SessionManager for the Conductor and the Workflows service. */
function fakeSessionManager() {
  const listeners = new Set<(evt: SessionCompletionEvent) => void>();
  const sessions: Session[] = [];
  const created: CreateSessionOptions[] = [];
  const sm = {
    sessions,
    created,
    async createSession(workspaceId: string, options: CreateSessionOptions = {}) {
      const id = options.parentSessionId ? `child-${options.name}` : `orch-${sessions.length + 1}`;
      created.push(options);
      const session = { id, workspaceId, taskSlug: options.taskSlug, parentSessionId: options.parentSessionId, isProcessing: false, lastMessageAt: 0 } as unknown as Session;
      sessions.push(session);
      return session;
    },
    getSessions: () => sessions,
    async sendMessage() {},
    async setSessionStatus() {},
    async setKanbanColumn() {},
    async setTaskNodeCount() {},
    async cancelProcessing() {},
    async applyTaskLabel() {
      return { labelId: 'task-1' };
    },
    async setSessionSources() {},
    onSessionComplete(l: (evt: SessionCompletionEvent) => void) {
      listeners.add(l);
      return () => void listeners.delete(l);
    },
    getSessionWorkingDirectory: () => undefined,
    getSessionParentId: (id: string) => sessions.find((s) => s.id === id)?.parentSessionId,
    complete(sessionId: string, finalText: string) {
      for (const l of [...listeners]) l({ sessionId, workspaceId: 'ws', reason: 'complete', finalText });
    },
  };
  return sm;
}

describe('Workflows service', () => {
  let root: string;
  let sm: ReturnType<typeof fakeSessionManager>;
  let ctx: WorkflowContext;
  beforeEach(() => {
    root = mkdtempSync(join(tmpdir(), 'workflows-'));
    sm = fakeSessionManager();
    const runner = new TaskRunner({ host: sm, workspaceId: 'ws', workspaceRoot: root });
    ctx = { runner, sessionManager: sm as unknown as ISessionManager, workspaceId: 'ws', workspaceRoot: root };
    const r = parseTaskSpec({
      id: 'deploy',
      title: 'Deploy',
      goal: 'deploy the app',
      params: [{ name: 'env', type: 'enum', enum: ['dev', 'prod'] }, { name: 'dry', type: 'boolean', default: true }],
      nodes: [{ id: 'go', prompt: 'deploy to ${params.env}' }, { id: 'ok', kind: 'approval', depends_on: ['go'] }],
    });
    if (!r.success) throw new Error('fixture');
    saveTaskSpec(root, r.data);
  });
  afterEach(() => rmSync(root, { recursive: true, force: true }));

  it('starts a run from a /workflow-run command with typed params under a workflow orchestrator', async () => {
    const res = await runWorkflowCommand(ctx, '/workflow-run deploy env="prod" dry=false');
    expect(res.ok).toBe(true);
    expect(res.message).toContain('Started workflow "Deploy"');
    await tick();
    const log = readRunLog(root, 'deploy', res.runId!);
    expect(log[0]).toMatchObject({ kind: 'run-started', params: { env: 'prod', dry: false }, orchestratorSessionId: 'orch-1', verify: false });
    // The orchestrator is a top-level session bound to the workflow; the step is its child.
    expect(sm.created[0]).toMatchObject({ taskSlug: 'deploy', name: 'Deploy' });
    expect(sm.created[1]).toMatchObject({ parentSessionId: 'orch-1', name: 'go' });

    // A second run while the first is active gets its own orchestrator; once idle it is reused.
    const second = await startWorkflow(ctx, 'deploy', { env: 'dev' });
    expect(second.orchestratorSessionId).toBe('orch-3');
  });

  it('reports parse and param errors without starting anything', async () => {
    expect(await runWorkflowCommand(ctx, '/workflow-run deploy env="qa"')).toEqual({
      ok: false,
      message: 'Cannot start "deploy": Param "env" must be one of dev, prod, got "qa"',
    });
    expect((await runWorkflowCommand(ctx, '/workflow-run deploy')).message).toContain('Missing required param "env"');
    expect((await runWorkflowCommand(ctx, '/workflow-run nope')).message).toBe('No workflow "nope" in this workspace (workflows: deploy).');
    expect((await runWorkflowCommand(ctx, '/workflow-run deploy env')).message).toBe('/workflow-run: Expected key="value", got "env"');
    expect(sm.created).toEqual([]);
  });

  it('refuses to start runs while "Use workflows" is off', async () => {
    writeFileSync(join(root, 'config.json'), JSON.stringify({ id: 'ws', name: 'W', slug: 'w', workflows: { enabled: false }, createdAt: 0, updatedAt: 0 }));
    expect((await runWorkflowCommand(ctx, '/workflow-run deploy env="dev"')).message).toContain('Workflows are turned off');
    await expect(startWorkflow(ctx, 'deploy', { env: 'dev' })).rejects.toThrow(/turned off/);
    expect(listWorkflows(ctx).enabled).toBe(false);
  });

  it('lists workflows with their runs, searchable by name, status and params, and shows the step tree', async () => {
    const run = await startWorkflow(ctx, 'deploy', { env: 'prod' });
    await tick();
    sm.complete('child-go', 'deployed');
    await tick();
    const list = listWorkflows(ctx);
    expect(list.enabled).toBe(true);
    expect(list.workflows.map((w) => w.slug)).toEqual(['deploy']);
    expect(list.workflows[0]!.runs[0]).toMatchObject({ runId: run.runId, status: 'running', active: true, waitingApproval: true, params: { env: 'prod', dry: true } });
    expect(listWorkflows(ctx, 'env=prod').workflows[0]!.runs).toHaveLength(1);
    expect(listWorkflows(ctx, 'completed').workflows).toEqual([]);
    expect(listWorkflows(ctx, 'deploy').workflows).toHaveLength(1);

    const detail = workflowRunDetail(ctx, 'deploy', run.runId)!;
    expect(detail.steps.map((s) => [s.id, s.state, s.output])).toEqual([
      ['go', 'done', 'deployed'],
      ['ok', 'waiting', undefined],
    ]);

    ctx.runner.decide('deploy', run.runId, 'ok', 'approved');
    await tick();
    expect(workflowRunDetail(ctx, 'deploy', run.runId)!.status).toBe('completed');

    // A run the Conductor no longer holds (restart) shows as interrupted.
    const fresh = { ...ctx, runner: new TaskRunner({ host: sm, workspaceId: 'ws', workspaceRoot: root }) };
    const other = await startWorkflow(ctx, 'deploy', { env: 'dev' });
    expect(workflowRunDetail(fresh, 'deploy', other.runId)!.status).toBe('interrupted');
  });
});
