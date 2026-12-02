/**
 * Fold a run's append-only run-log (storage.ts) into the Workflows view's step tree: run status,
 * params, per-node state, approval decisions, route choices, map items and loop iterations.
 * Pure — the RPC layer adds node outputs and whether the run is live in the Conductor.
 */
import type { WorkflowRunDetailDto, WorkflowStepDto } from '@nexgile/protocol/dto';
import { nodeTitle, type TaskSpec } from './schema.ts';
import type { RunLogEntry } from './storage.ts';

export type RunLogStatus = 'running' | 'paused' | 'verifying' | 'completed' | 'failed' | 'stopped';

const TERMINAL: ReadonlySet<string> = new Set(['completed', 'failed', 'stopped']);

/** Whether a run status is final (nothing more will happen). */
export function isTerminalWorkflowStatus(status: string): boolean {
  return TERMINAL.has(status);
}

/**
 * Summarize one run. `spec` is the run's spec snapshot (or the live spec) and gives step order,
 * titles and kinds; steps that only appear in the log are appended.
 */
export function summarizeRunLog(
  slug: string,
  runId: string,
  log: RunLogEntry[],
  spec: TaskSpec | null,
): Omit<WorkflowRunDetailDto, 'active'> & { status: RunLogStatus } {
  const steps = new Map<string, WorkflowStepDto>();
  for (const node of spec?.nodes ?? []) {
    steps.set(node.id, { id: node.id, title: nodeTitle(node), kind: node.kind, state: 'pending' });
  }
  const step = (id: string): WorkflowStepDto => {
    let s = steps.get(id);
    if (!s) {
      s = { id, title: id, kind: 'session', state: 'pending' };
      steps.set(id, s);
    }
    return s;
  };

  let status: RunLogStatus = 'running';
  let startedAt: string | undefined;
  let updatedAt: string | undefined;
  let params: Record<string, unknown> = {};
  let orchestratorSessionId: string | undefined;

  for (const e of log) {
    updatedAt = e.t;
    switch (e.kind) {
      case 'run-started':
        startedAt = e.t;
        status = 'running';
        params = e.params ?? {};
        orchestratorSessionId = e.orchestratorSessionId;
        break;
      case 'run-paused':
        status = 'paused';
        break;
      case 'run-resumed':
        status = 'running';
        break;
      case 'run-verifying':
        status = 'verifying';
        break;
      case 'run-completed':
        status = 'completed';
        break;
      case 'run-failed':
        status = 'failed';
        break;
      case 'run-stopped':
        status = 'stopped';
        break;
      case 'verdict':
        // A FAIL verdict re-runs steps: the run is running again.
        if (e.result === 'fail') status = 'running';
        break;
      case 'node-scheduled': {
        const s = step(e.nodeId);
        s.state = 'running';
        delete s.reason;
        delete s.items;
        delete s.iterations;
        break;
      }
      case 'node-spawned':
        step(e.nodeId).sessionId = e.sessionId;
        break;
      case 'node-finished': {
        const s = step(e.nodeId);
        s.state = e.state;
        if (e.reason) s.reason = e.reason;
        else delete s.reason;
        if (e.sessionId) s.sessionId = e.sessionId;
        break;
      }
      case 'node-retry': {
        const s = step(e.nodeId);
        s.state = 'pending';
        s.reason = e.reason;
        break;
      }
      case 'node-routed':
        step(e.nodeId).chosen = e.chosen;
        break;
      case 'node-approval-requested': {
        const s = step(e.nodeId);
        s.state = 'waiting';
        s.approval = 'waiting';
        break;
      }
      case 'node-approval': {
        const s = step(e.nodeId);
        s.approval = e.decision;
        if (s.state === 'waiting') s.state = e.decision === 'approved' ? 'pending' : s.state;
        break;
      }
      case 'node-item-spawned': {
        const s = step(e.nodeId);
        const items = (s.items ??= []);
        const existing = items.find((i) => i.index === e.index);
        if (existing) {
          existing.sessionId = e.sessionId;
          existing.state = 'running';
          delete existing.reason;
        } else {
          items.push({ index: e.index, item: e.item, state: 'running', sessionId: e.sessionId });
          items.sort((a, b) => a.index - b.index);
        }
        break;
      }
      case 'node-item-finished': {
        const item = step(e.nodeId).items?.find((i) => i.index === e.index);
        if (item) {
          item.state = e.state;
          if (e.reason) item.reason = e.reason;
        }
        break;
      }
      case 'node-iteration': {
        const s = step(e.nodeId);
        (s.iterations ??= []).push({ iteration: e.iteration, sessionId: e.sessionId, result: 'running' });
        s.sessionId = e.sessionId;
        break;
      }
      case 'node-iteration-finished': {
        const it = step(e.nodeId).iterations?.find((i) => i.iteration === e.iteration);
        if (it) it.result = e.result;
        break;
      }
      default:
        break;
    }
  }

  // A stopped run leaves nothing running.
  const list = [...steps.values()];
  if (isTerminalWorkflowStatus(status)) {
    for (const s of list) {
      if (s.state === 'running' || s.state === 'waiting') s.state = 'cancelled';
      for (const item of s.items ?? []) if (item.state === 'running') item.state = 'cancelled';
    }
  }

  const count = (state: string) => list.filter((s) => s.state === state).length;
  return {
    slug,
    runId,
    workflowTitle: spec?.title ?? slug,
    status,
    ...(startedAt ? { startedAt } : {}),
    ...(updatedAt ? { updatedAt } : {}),
    params,
    ...(orchestratorSessionId ? { orchestratorSessionId } : {}),
    waitingApproval: list.some((s) => s.state === 'waiting'),
    stepCounts: {
      total: list.length,
      done: count('done'),
      failed: count('failed'),
      running: count('running'),
      waiting: count('waiting'),
      skipped: count('skipped'),
    },
    steps: list,
  };
}

/** Lower-cased text a run search matches against: workflow name/id, run id, status and params. */
export function runSearchText(run: { slug: string; runId: string; workflowTitle: string; status: string; params: Record<string, unknown> }): string {
  const paramText = Object.entries(run.params)
    .map(([k, v]) => `${k}=${typeof v === 'string' ? v : JSON.stringify(v)}`)
    .join(' ');
  return `${run.workflowTitle} ${run.slug} ${run.runId} ${run.status} ${paramText}`.toLowerCase();
}

/** Whether a run matches a search query: every whitespace-separated term must appear. */
export function runMatchesQuery(
  run: { slug: string; runId: string; workflowTitle: string; status: string; params: Record<string, unknown> },
  query: string,
): boolean {
  const terms = query.toLowerCase().split(/\s+/).filter(Boolean);
  if (terms.length === 0) return true;
  const text = runSearchText(run);
  return terms.every((term) => text.includes(term));
}
