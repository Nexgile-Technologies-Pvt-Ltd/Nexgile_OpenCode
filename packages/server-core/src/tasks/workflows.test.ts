import { describe, it, expect, beforeEach, afterEach } from 'bun:test';
import { mkdtempSync, rmSync, writeFileSync } from 'fs';
import { tmpdir } from 'os';
import { join } from 'path';
import type { CreateSessionOptions, Session } from '@nexgile/shared/protocol';
import { parseTaskSpec, saveTaskSpec, readRunLog } from '@nexgile/shared/tasks';
import type { SessionCompletionEvent } from '../sessions/SessionManager';
import type { ISessionManager } from '../handlers/session-manager-interface';
import { TaskRunner } from './TaskRunner';
import { listWorkflows, runTask, runWorkflowCommand, startWorkflow, workflowRunDetail, type WorkflowContext } from './workflows';

const tick = async () => {
  for (let i = 0; i < 3; i++) await new Promise<void>((r) => setTimeout(r, 0));
};

/** Just enough of SessionManager for the Conductor and the Workflows service. */
function fakeSessionManager() {
  const listeners = new Set<(evt: SessionCompletionEvent) => void>();
  const sessions: Session[] = [];
  const created: CreateSessionOptions[] = [];
  const folders = new Map<string, string>();
  const sm = {
    sessions,
    created,
    folders,
    updateWorkingDirectory(sessionId: string, path: string) {
      folders.set(sessionId, path);
    },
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
    getSessionWorkingDirectory: (id: string) => folders.get(id),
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
    const res = await runWorkflowCommand(ctx, '/workflow-run deploy env="prod" dry=false', { folder: 'C:/work/app' });
    expect(res.ok).toBe(true);
    expect(res.message).toContain('Started workflow "Deploy"');
    expect(res.message).toContain('in C:/work/app');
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

  // /workflow-run fix-until-tests-pass, typed in a project's chat, ran its steps with no folder: they
  // searched the computer for a project to run "npm test" in. A workflow without its own cwd now runs
  // in the chat's folder, and with no folder anywhere it is refused.
  it("runs a workflow without its own cwd in the chat's folder, and refuses one with no folder anywhere", async () => {
    const started = await runWorkflowCommand(ctx, '/workflow-run deploy env="dev"', { folder: 'C:/work/app' });
    expect(started.ok).toBe(true);
    expect(sm.folders.get('orch-1')).toBe('C:/work/app');
    await tick();
    expect(sm.created[1]).toMatchObject({ parentSessionId: 'orch-1', name: 'go' });

    const refused = await runWorkflowCommand(ctx, '/workflow-run deploy env="dev"');
    expect(refused.ok).toBe(false);
    expect(refused.message).toContain('names no folder to work in');
    expect(refused.message).toContain('this chat has no project folder');
    expect(sm.created).toHaveLength(2);

    // A workflow with its own cwd keeps it, whatever the chat's folder
    const r = parseTaskSpec({ id: 'pinned', title: 'Pinned', goal: 'g', cwd: 'C:/elsewhere', nodes: [{ id: 'a', prompt: 'x' }] });
    if (!r.success) throw new Error('fixture');
    saveTaskSpec(root, r.data);
    const pinned = await runWorkflowCommand(ctx, '/workflow-run pinned', { folder: 'C:/work/app' });
    expect(pinned.ok).toBe(true);
    expect(pinned.message).toContain('in C:/elsewhere');
    expect(sm.created.find(o => o.taskSlug === 'pinned')).toMatchObject({ workingDirectory: 'C:/elsewhere' });
    expect([...sm.folders.values()].filter(f => f === 'C:/work/app')).toHaveLength(1);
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

  // The board's Run started a workflow without what it needs: its steps ran with an empty "what to change".
  it('runs again with the params of the last run on that session, and names what is missing', async () => {
    const first = await startWorkflow(ctx, 'deploy', { env: 'prod', dry: 'no' });
    await ctx.runner.stop('deploy', first.runId);
    const again = runTask(ctx, { slug: 'deploy', orchestratorSessionId: first.orchestratorSessionId });
    expect(workflowRunDetail(ctx, 'deploy', again.runId)!.params).toEqual({ env: 'prod', dry: false });

    // Nothing ran on this session yet
    expect(() => runTask(ctx, { slug: 'deploy', orchestratorSessionId: 'orch-new' }))
      .toThrow('Missing required param "env". Start "Deploy" in Workflows, where it can be filled in.');
    expect(listWorkflows(ctx).workflows[0]!.runs).toHaveLength(2);
    expect(runTask(ctx, { slug: 'deploy', orchestratorSessionId: 'orch-new', params: { env: 'dev' } }).status).toBe('running');
  });

  // A plan stood cut after 4,000 characters above the Approve button, and nothing said so.
  it.each([[20_000, false], [60_000, true]])('shows a plan of %d characters, and says whether it was cut', async (length, cut) => {
    const run = await startWorkflow(ctx, 'deploy', { env: 'prod' });
    await tick();
    const plan = '商城'.repeat(length / 2);
    sm.complete('child-go', plan);
    await tick();
    const step = workflowRunDetail(ctx, 'deploy', run.runId)!.steps[0]!;
    expect(plan.startsWith(step.output!)).toBe(true);
    expect(step.output === plan).toBe(!cut);
    expect(step.outputCut ?? false).toBe(cut);
  });

  it("gives the form what a param's author wrote about it", () => {
    const r = parseTaskSpec({ id: 'told', title: 'Told', goal: 'g', params: [{ name: 'files', description: 'paths, separated by commas' }], nodes: [{ id: 'a', prompt: 'x' }] });
    if (!r.success) throw new Error('fixture');
    saveTaskSpec(root, r.data);
    expect(listWorkflows(ctx).workflows.find((w) => w.slug === 'told')!.params).toEqual([{ name: 'files', description: 'paths, separated by commas' }]);
    // The recipes that ship say what each of their own params is for.
    for (const recipe of listWorkflows(ctx).recipes) for (const p of recipe.params) expect(p.description, `${recipe.id}: ${p.name}`).toBeTruthy();
  });
});
