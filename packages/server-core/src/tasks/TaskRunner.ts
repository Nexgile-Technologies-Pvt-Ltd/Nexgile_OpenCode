/**
 * The Conductor — an in-process DAG runner for Tasks.
 *
 * A `task.yaml` (parsed + validated in @nexgile/shared/tasks) describes a
 * graph of nodes; each node is a child session. The Conductor:
 *   1. schedules ready nodes (deps satisfied) honoring `max_parallel`,
 *   2. dispatches each as a child session (create + sendMessage), interpolating
 *      `${nodes.<id>.output}` / `${params.<name>}` / `${inputs.<name>}` into the prompt,
 *   3. subscribes to SessionManager's in-process `onSessionComplete` seam,
 *   4. on completion reads the child's final assistant text as the node output,
 *      feeds it to dependents (every `depends_on` edge carries it), and reschedules.
 *      A step the user stopped, or one whose background agents are still running,
 *      is not finished: it stays running until a later turn completes it,
 *   5. drives child `sessionStatus` + `kanbanColumn` so the board renders the live DAG,
 *   6. persists an append-only run-log under `tasks/<slug>/runs/<runId>/`.
 *
 * It executes `kind: 'session'` nodes wired by `depends_on` + `inputs` and the control-flow
 * nodes — `when` guards, trigger rules, route, loop, approval gates, map fan-out and aggregate —
 * with the semantics documented in @nexgile/shared/tasks schema.ts. Approval decisions, map items
 * and loop iterations are recorded in the run-log, so the Workflows view can show the step tree.
 *
 * The runner depends on a minimal `ConductorSessionHost` interface (which
 * SessionManager structurally satisfies) so it is unit-testable with a mock.
 */
import type { CreateSessionOptions } from '@nexgile/shared/protocol';
import type { SessionCompletionEvent } from '../sessions/SessionManager';
import {
  type TaskSpec,
  type TaskNode,
  type NodeOutput,
  type RunLogEntry,
  type NodeRunState,
  type AggregateMode,
  nodeTitle,
  nodeDeps,
  routeTargets,
  aggregateModeOf,
  aggregateOutputs,
  extractRefs,
  interpolateRefs,
  interpolateLocals,
  evaluateCondition,
  resolveListValue,
  materializeDeps,
  appendRunLog,
  writeNodeOutput,
  readNodeOutput,
  nodeOutputPath,
  mapItemOutputId,
  loopIterationOutputId,
  readRunLog,
  loadTaskSpec,
  writeRunSpecSnapshot,
  DEFAULT_REPAIR_ATTEMPTS,
  MAX_REPAIR_ATTEMPTS_CAP,
  MAX_MAP_ITEMS,
  DEFAULT_SYNTHESIZE_PROMPT,
} from '@nexgile/shared/tasks';
import type { DecisionRequest, DecisionResult } from '@nexgile/shared/decisions';
import { classifyVerdictWithDecision } from './verdict-decision';

// ---------------------------------------------------------------------------
// Host interface (SessionManager satisfies this structurally)
// ---------------------------------------------------------------------------

export interface ConductorSessionHost {
  /** Creates the child session AND announces it to the renderer (createSession emits
   *  session_created by default), so the subtask appears on the board with its real title. */
  createSession(workspaceId: string, options: CreateSessionOptions): Promise<{ id: string }>;
  sendMessage(sessionId: string, message: string): Promise<void>;
  setSessionStatus(sessionId: string, status: string): Promise<void>;
  setKanbanColumn(sessionId: string, column: string | null): Promise<void>;
  /** Records the total DAG node count on the orchestrator session for a stable board progress denominator. */
  setTaskNodeCount(sessionId: string, count: number): Promise<void>;
  cancelProcessing(sessionId: string, silent?: boolean): Promise<void>;
  onSessionComplete(listener: (evt: SessionCompletionEvent) => void): () => void;
  /** Resolved working directory of a session, so children inherit the orchestrator's cwd. */
  getSessionWorkingDirectory(sessionId: string): string | undefined;
  /** Parent of a sub-session (undefined = top-level or unknown), so a run never starts on one. */
  getSessionParentId(sessionId: string): string | undefined;
  /**
   * Called for every event a session's agent emits (text, thinking, tool calls, status), so a
   * step whose turn shows no progress at all can be failed as stalled. Returns an unsubscribe.
   * Optional: without it steps are never timed out.
   */
  onSessionActivity?(sessionId: string, listener: () => void): () => void;
  /**
   * Whether a session is waiting for a person (an unanswered permission prompt), so a step that
   * times out or stalls there says so in its failure reason. Optional.
   */
  isWaitingForPerson?(sessionId: string): boolean;
}

export interface TaskRunnerDeps {
  host: ConductorSessionHost;
  workspaceId: string;
  workspaceRoot: string;
  /** Optional output summarizer (call_llm/Haiku). When absent, summarize-flagged inputs pass through. */
  summarize?: (text: string) => Promise<string>;
  /** Default `max_parallel` when the spec omits it. */
  defaultMaxParallel?: number;
  /** Injectable clock (run-log timestamps) + run-id generator, for determinism in tests. */
  now?: () => string;
  genRunId?: () => string;
  /**
   * Optional decision-model call (Jev). Used ONLY to read a verdict out of an orchestrator reply that
   * has no parseable VERDICT line: a parseable line always wins, the model never changes what PASS or
   * FAIL do, and `null` (layer off, unsure, failed) leaves the runner exactly as before — it re-asks.
   */
  decide?: TaskDecisionFn;
  /**
   * Optional decision-model read of how a child's turn ended (Jev). A child that asked for input or
   * gave up is failed (retry with the reason, or needs-review) instead of marked done: children run
   * unattended, so nobody would answer. `null` (layer off, unsure, failed) marks the node done as before.
   */
  classifyNodeOutcome?: NodeOutcomeFn;
  /**
   * Optional decision-model scoping of a FAIL repair (Jev). When the verifier's FAIL names no
   * subtasks, the model picks the ones its reason implicates; `null` repairs the whole DAG as before.
   */
  pickRepairNodes?: RepairScopeFn;
  /**
   * Called after every run-log entry is appended (node scheduled / finished, run completed, …), so
   * callers can mirror a run's live state elsewhere (spec tasks.md checkboxes). Must not throw
   * (the runner also guards). TaskRunner.onRunEvent adds listeners on top of this one.
   */
  onRunEvent?: (event: RunEvent) => void;
  /**
   * Called before each session node attempt starts its session (after its prompt is built). It can
   * stop the attempt (the node fails without a retry, with `block` as the reason) or change the
   * prompt. TaskRunner.addDispatchGate adds gates on top of this one; they run in order.
   */
  beforeDispatch?: DispatchGate;
  /**
   * A step without its own `timeout` whose first turn shows no activity (no text, thinking, tool
   * call or status event) for this long is failed as stalled: its turn is stopped and the step
   * retries within its `retry` budget, else fails, so a hung provider request no longer keeps it
   * "Running" forever. Default STEP_STALL_TIMEOUT_MS; 0 turns the check off. A step with
   * `timeout: <seconds>` gets that hard deadline per attempt instead.
   */
  stallTimeoutMs?: number;
}

/** One attempt of a session node, about to start its session. */
export interface DispatchGateContext {
  slug: string;
  runId: string;
  nodeId: string;
  /** 1 for the first attempt; higher on retries. */
  attempt: number;
  prompt: string;
  /** Aborted when the run is stopped. */
  signal: AbortSignal;
}

export interface DispatchGateResult {
  /** Stop this attempt: the node fails with this reason (no retry). */
  block?: string;
  /** The prompt to send instead. */
  prompt?: string;
}

export type DispatchGate = (context: DispatchGateContext) => Promise<DispatchGateResult | null | undefined | void>;

/** A dispatch gate stopped the attempt. */
class DispatchBlockedError extends Error {}

/** A run-log entry as it is appended, with the run it belongs to. */
export interface RunEvent {
  slug: string;
  runId: string;
  entry: RunLogEntry;
}

/** Runs one decision request for a task run; `null` = unavailable. Must not throw (the runner also guards). */
export type TaskDecisionFn = (request: DecisionRequest, context: { slug: string; runId: string }) => Promise<DecisionResult | null>;

/** Picks the nodes a FAIL reason implicates; `null` = unavailable or none. Must not throw (the runner also guards). */
export type RepairScopeFn = (
  reason: string,
  nodes: Array<{ id: string; description: string }>,
  context: { slug: string; runId: string },
) => Promise<string[] | null>;

/** Reads how a child node's final turn ended; `null` = unavailable or unsure. Must not throw (the runner also guards). */
export type NodeOutcomeFn = ((finalText: string, context: { slug: string; runId: string; nodeId: string }) => Promise<'finished' | 'needs_input' | 'blocked' | null>) & {
  /** Synchronous gate: when false the node completes without the async check, as before. */
  isActive?: () => boolean;
};

export interface RunOptions {
  /** The task's persistent parent/orchestrator session (author + final verifier). */
  orchestratorSessionId?: string;
  /** Resolved task param values (merged over the spec's declared defaults). */
  params?: Record<string, unknown>;
  /** Explicit run id (otherwise generated). */
  runId?: string;
  /** When the run completes, message the orchestrator to verify the result. Default true. */
  verifyOnComplete?: boolean;
}

export type RunStatus = 'running' | 'paused' | 'verifying' | 'stopped' | 'completed' | 'failed';

export interface NodeRunStatus {
  id: string;
  state: NodeRunState;
  sessionId?: string;
  attempt: number;
}

export interface RunSnapshot {
  slug: string;
  runId: string;
  taskId: string;
  status: RunStatus;
  orchestratorSessionId?: string;
  nodes: NodeRunStatus[];
  /** Sum of each child's (input + output) tokens observed at completion. */
  tokensUsed: number;
}

// ---------------------------------------------------------------------------
// Constants
// ---------------------------------------------------------------------------

const DEFAULT_MAX_PARALLEL = 4;
/**
 * Default stall limit of a step (TaskRunnerDeps.stallTimeoutMs). Above the longest terminal
 * command timeout (600 s): a command the app lets run is never mistaken for a stall. Claude
 * sends a heartbeat every 30 s while a tool runs, so on Claude only a silent turn hits it.
 */
export const STEP_STALL_TIMEOUT_MS = 15 * 60_000;

/** `90 s`, `15 min`, `1 h 30 min` for failure reasons. */
function formatSpan(ms: number): string {
  if (ms < 60_000) return `${Math.max(1, Math.round(ms / 1000))} s`;
  const minutes = Math.round(ms / 60_000);
  if (minutes < 60) return `${minutes} min`;
  const h = Math.floor(minutes / 60);
  const m = minutes % 60;
  return m ? `${h} h ${m} min` : `${h} h`;
}
// Explicit, unattended-safe default for a subtask's permission mode when neither the node nor the task
// defaults set one. Conductor children run with no human to answer an `ask` prompt, so we must NOT fall
// through to the workspace default (which may be `ask` → the child hangs, or read-only `safe` → it
// silently produces nothing). The task editor now persists an explicit `defaults.permissionMode`, so
// this constant only governs hand-authored specs that omit it — and it is never `ask`.
const AUTONOMOUS_DEFAULT_MODE = 'allow-all' as const;
const TODO_STATUS = 'todo';
const RUNNING_STATUS = 'in-progress';
const DONE_STATUS = 'done';
// There is no 'failed' session status (the fixed set is todo|in-progress|needs-review|done|cancelled).
// We flag a failed child as 'needs-review' (amber, attention needed); the board's 'failed' run-state
// is derived from the run-log, not from a session status.
const FAILED_STATUS = 'needs-review';
// A step the user stopped waits for them (a message continues it); the same amber status flags it.
const WAITING_FOR_USER_STATUS = 'needs-review';
// Upstream replies handed to a dependent through `depends_on` are capped per step; the full text is
// in the run's nodes/<id>.json.
const MAX_UPSTREAM_REPLY_CHARS = 40_000;

// A malformed verdict (no parseable VERDICT line) is re-asked this many times before we give up and
// fail the run. These re-asks are format-only — they do NOT consume the repair (max_iterations) budget.
const MAX_UNPARSED_REASKS = 2;

const INPUTS_REF_RE = /\$\{\s*inputs\.([a-zA-Z_][a-zA-Z0-9_]*)\s*\}/g;

/** Distributive Omit so the run-log discriminated union keeps its per-variant fields. */
type DistributiveOmit<T, K extends keyof T> = T extends unknown ? Omit<T, K> : never;
type RunLogEntryInput = DistributiveOmit<RunLogEntry, 't'>;

/** One child-session attempt: a plain node, a loop iteration, or a map item. */
interface AttemptState {
  sessionId?: string;
  /** Replies of this attempt's completed turns while it waited for background work; joined into the output. */
  replies: string[];
  /** The user stopped this attempt: only a turn answering their message completes it. */
  waitingForUser?: boolean;
  /** A budget in money was used up (CTL-1): its session goes on by itself, and the turn that completes it carries its output. */
  waitingForMoney?: boolean;
}

interface MapItemState extends AttemptState {
  item: string;
  state: NodeRunState;
  attempt: number;
  output?: string;
}

interface NodeStateEntry extends AttemptState {
  state: NodeRunState;
  attempt: number;
  /** Reason the previous attempt failed, fed back into the retry prompt (failure-aware retry). */
  lastFailure?: string;
  /** `approval: true` session nodes: the gate was approved, so the node may dispatch. */
  approved?: boolean;
  /** Map nodes: one entry per item of the current attempt. */
  items?: MapItemState[];
  /** Map nodes: item replies recovered from a persisted run (index → reply). */
  recoveredItems?: Map<number, string>;
  /** Loop nodes: the iteration in flight (1-based). */
  iteration?: number;
  /** Loop nodes: the next iteration, held back while the run is paused. */
  nextIteration?: { iteration: number; previous: string };
}

/** Which node (and map item) a child session runs. */
interface SessionRef {
  nodeId: string;
  index?: number;
}

/** A node or map item that will not change any more. */
const terminalNodeState = (s: NodeRunState) => s === 'done' || s === 'failed' || s === 'skipped' || s === 'cancelled';

// ---------------------------------------------------------------------------
// ActiveRun — a single run's state machine
// ---------------------------------------------------------------------------

class ActiveRun {
  private readonly state = new Map<string, NodeStateEntry>();
  private readonly sessionToNode = new Map<string, SessionRef>();
  private readonly outputs: Record<string, NodeOutput> = {};
  private readonly edges: Map<string, Set<string>>;
  private readonly byId = new Map<string, TaskNode>();
  private readonly maxParallel: number;
  private inFlight = 0;
  private tokensUsed = 0;
  /** Last observed cumulative (input+output) tokens per child session — for delta accounting. */
  private readonly sessionTokens = new Map<string, number>();
  private runStatus: RunStatus = 'running';
  private unsubscribe?: () => void;
  /** Detaches the one-shot orchestrator-verdict listener while a run is `verifying`. */
  private verdictOff?: () => void;
  /** FAIL verdicts that have triggered a repair pass (bounded by `maxRepairs`). */
  private repairsUsed = 0;
  /** The last repair was narrowed by the decision model: the next FAIL repairs the whole DAG. */
  private lastRepairScoped = false;
  /** Malformed-verdict re-asks issued (bounded by MAX_UNPARSED_REASKS); not a repair. */
  private unparsedReAsks = 0;
  /** Resolved repair cap = min(spec.max_iterations ?? DEFAULT, CAP). */
  private readonly maxRepairs: number;
  /** Inverted edges: node id → set of nodes that (directly) depend on it. Built lazily for the frontier. */
  private dependents?: Map<string, Set<string>>;
  private settled = false;
  private settleResolvers: ((s: RunSnapshot) => void)[] = [];
  /** Re-entrancy guard: scheduling steps (skip, fail, instant nodes) ask for another pass instead of recursing. */
  private scheduling = false;
  private rescheduleRequested = false;
  /** Aborted on stop, so dispatch gates (pre-task hooks) can give up. */
  private readonly stopController = new AbortController();
  /** Stall watchdogs of child sessions whose first turn is running (session id → timer + unsubscribe). */
  private readonly stallWatches = new Map<string, { timer: ReturnType<typeof setTimeout> | undefined; off: () => void }>();
  /** `timeout:` deadlines of child sessions (session id → timer); a fired one checks the attempt is still running. */
  private readonly deadlines = new Map<string, ReturnType<typeof setTimeout>>();

  constructor(
    private readonly spec: TaskSpec,
    private readonly slug: string,
    private readonly runId: string,
    private readonly opts: Required<Pick<RunOptions, 'verifyOnComplete'>> & RunOptions,
    private readonly deps: TaskRunnerDeps,
  ) {
    this.edges = materializeDeps(spec);
    this.maxParallel = spec.max_parallel ?? deps.defaultMaxParallel ?? DEFAULT_MAX_PARALLEL;
    // Runner-side clamp (belt-and-suspenders: the schema already caps `max_iterations` at the same
    // bound, so a parsed spec can't exceed it — but a programmatically built spec might).
    this.maxRepairs = Math.min(spec.max_iterations ?? DEFAULT_REPAIR_ATTEMPTS, MAX_REPAIR_ATTEMPTS_CAP);
    for (const node of spec.nodes) {
      this.byId.set(node.id, node);
      this.state.set(node.id, { state: 'pending', attempt: 0, replies: [] });
    }
  }

  // --- lifecycle ---

  start(): void {
    this.unsubscribe = this.deps.host.onSessionComplete((evt) => this.onSessionComplete(evt));
    // Snapshot the spec for this run so the Results view labels nodes by run-time titles even after
    // the live task.yaml is edited. Best-effort: a snapshot failure must not abort the run.
    try {
      writeRunSpecSnapshot(this.deps.workspaceRoot, this.slug, this.runId, this.spec);
    } catch {
      // ignore — Results falls back to run-log node ids when no snapshot exists
    }
    this.log({
      kind: 'run-started',
      taskId: this.spec.id,
      runId: this.runId,
      orchestratorSessionId: this.opts.orchestratorSessionId,
      ...(this.opts.params && Object.keys(this.opts.params).length > 0 ? { params: this.opts.params } : {}),
      verify: this.opts.verifyOnComplete,
    });
    this.runStatus = 'running';
    // Move the task tile to the in-progress column for the duration of the run.
    if (this.opts.orchestratorSessionId) {
      void this.deps.host.setKanbanColumn(this.opts.orchestratorSessionId, 'in-progress');
      void this.deps.host.setSessionStatus(this.opts.orchestratorSessionId, RUNNING_STATUS);
      // Publish the full node count up front so the board's subtask progress denominator is stable,
      // rather than growing as children are spawned lazily at dispatch.
      void this.deps.host.setTaskNodeCount(this.opts.orchestratorSessionId, this.spec.nodes.length);
    }
    this.scheduleReady();
  }

  pause(): void {
    if (this.runStatus !== 'running') return;
    this.runStatus = 'paused';
    this.log({ kind: 'run-paused' });
    // In-flight children keep running; their completions still record output but won't schedule.
  }

  resume(): void {
    if (this.runStatus !== 'paused') return;
    // Cancelled nodes return to pending so they re-dispatch. Nodes that exhausted their `retry`
    // budget stay 'failed' — automatic retry happens in failNode within the run, not on resume.
    for (const [, st] of this.state) if (st.state === 'cancelled') st.state = 'pending';
    this.runStatus = 'running';
    this.log({ kind: 'run-resumed' });
    this.scheduleReady();
  }

  /**
   * Rebuild run state from a persisted run-log (cross-restart resume). Done nodes reuse their
   * recorded output and are NOT re-run; in-flight/cancelled nodes fall back to pending so they
   * re-dispatch. A done node whose output file is missing also falls back to pending. Waiting
   * approval gates stay waiting; finished map items keep their recorded replies.
   */
  hydrate(log: RunLogEntry[], loadOutput: (nodeId: string) => NodeOutput | null): void {
    const doneItems = new Map<string, Set<number>>();
    for (const e of log) {
      if (e.kind === 'node-spawned') {
        const st = this.state.get(e.nodeId);
        if (st) {
          st.sessionId = e.sessionId;
          this.sessionToNode.set(e.sessionId, { nodeId: e.nodeId });
        }
      } else if (e.kind === 'node-scheduled') {
        const st = this.state.get(e.nodeId);
        if (st) {
          st.attempt += 1;
          doneItems.delete(e.nodeId);
        }
      } else if (e.kind === 'node-finished') {
        const st = this.state.get(e.nodeId);
        if (st) st.state = e.state;
      } else if (e.kind === 'node-approval-requested') {
        const st = this.state.get(e.nodeId);
        if (st) st.state = 'waiting';
      } else if (e.kind === 'node-approval') {
        const st = this.state.get(e.nodeId);
        if (st && e.decision === 'approved') {
          st.approved = true;
          if (st.state === 'waiting') st.state = 'pending';
        }
      } else if (e.kind === 'node-item-finished') {
        if (e.state === 'done') {
          const set = doneItems.get(e.nodeId) ?? new Set<number>();
          set.add(e.index);
          doneItems.set(e.nodeId, set);
        }
      } else if (e.kind === 'verdict') {
        // Reconstruct the durable repair counters so a cross-restart resume honors the cap rather
        // than restarting the budget from zero (the in-memory counters reset on a fresh process).
        if (e.result === 'fail') this.repairsUsed += 1;
        else if (e.result === 'unparsed') this.unparsedReAsks += 1;
        else if (e.result === 'pass') this.unparsedReAsks = 0;
      }
    }
    for (const [nodeId, st] of this.state) {
      if (st.state === 'done') {
        const out = loadOutput(nodeId);
        if (out) this.outputs[nodeId] = out;
        else st.state = 'pending'; // recorded output missing → must re-run
      } else if (st.state === 'running' || st.state === 'cancelled') {
        st.state = 'pending'; // in-flight at shutdown / cancelled → re-dispatch on resume
      }
      if (st.state === 'pending' && doneItems.has(nodeId)) {
        const recovered = new Map<number, string>();
        for (const index of doneItems.get(nodeId)!) {
          const out = loadOutput(mapItemOutputId(nodeId, index));
          if (out) recovered.set(index, out.text);
        }
        if (recovered.size > 0) st.recoveredItems = recovered;
      }
    }
    this.inFlight = 0;
  }

  /** Resume a hydrated run: subscribe, log, and schedule the ready set (finished nodes are skipped). */
  resumeFromHydrated(): void {
    if (this.unsubscribe) return;
    this.runStatus = 'running';
    this.unsubscribe = this.deps.host.onSessionComplete((evt) => this.onSessionComplete(evt));
    this.log({ kind: 'run-resumed' });
    this.scheduleReady();
  }

  async stop(): Promise<void> {
    if (this.isTerminal()) return;
    this.runStatus = 'stopped';
    this.stopController.abort();
    this.log({ kind: 'run-stopped' });
    for (const [nodeId, st] of this.state) {
      if (st.state === 'waiting') {
        st.state = 'cancelled';
        this.log({ kind: 'node-finished', nodeId, sessionId: '', state: 'cancelled', reason: 'stopped' });
        continue;
      }
      if (st.state !== 'running') continue;
      st.state = 'cancelled';
      this.log({ kind: 'node-finished', nodeId, sessionId: st.sessionId ?? '', state: 'cancelled', reason: 'stopped' });
      const sessions = st.items
        ? st.items.filter((item) => item.state === 'running').map((item) => {
            item.state = 'cancelled';
            return item.sessionId;
          })
        : [st.sessionId];
      for (const sid of sessions) {
        if (!sid) continue;
        void this.deps.host.cancelProcessing(sid, true);
        this.backToTodo(sid);
      }
    }
    // Nothing works on the task any more: its own tile leaves "In progress" too, and Run starts it again
    if (this.opts.orchestratorSessionId) this.backToTodo(this.opts.orchestratorSessionId);
    this.inFlight = 0;
    this.finalize();
  }

  /** A chat the stopped run was working in: to do again, on the board and in its status. */
  private backToTodo(sessionId: string): void {
    void this.deps.host.setKanbanColumn(sessionId, 'todo');
    void this.deps.host.setSessionStatus(sessionId, TODO_STATUS);
  }

  /**
   * Decide an approval gate. Approve → the gate is done (an `approval: true` session node then
   * dispatches); reject → the node fails, or is skipped with `on_reject: skip`. Throws when the
   * node is not waiting for a decision.
   */
  decide(nodeId: string, decision: 'approved' | 'rejected', note?: string): void {
    const node = this.byId.get(nodeId);
    const st = this.state.get(nodeId);
    if (!node || !st) throw new Error(`Unknown step "${nodeId}"`);
    if (st.state !== 'waiting') throw new Error(`Step "${nodeId}" is not waiting for approval`);
    this.log({ kind: 'node-approval', nodeId, decision, ...(note ? { note } : {}) });
    if (decision === 'approved') {
      if (node.kind === 'approval') {
        this.completeNode(nodeId, { text: note ? `Approved: ${note}` : 'Approved', params: { approved: true, ...(note ? { note } : {}) } });
      } else {
        st.approved = true;
        st.state = 'pending';
      }
    } else if (node.on_reject === 'skip') {
      this.skipNode(nodeId, note ? `rejected: ${note}` : 'rejected');
    } else {
      this.failNodeFinal(nodeId, note ? `rejected: ${note}` : 'rejected');
    }
    this.scheduleReady();
  }

  waitUntilSettled(): Promise<RunSnapshot> {
    if (this.settled) return Promise.resolve(this.snapshot());
    return new Promise((resolve) => this.settleResolvers.push(resolve));
  }

  snapshot(): RunSnapshot {
    return {
      slug: this.slug,
      runId: this.runId,
      taskId: this.spec.id,
      status: this.runStatus,
      orchestratorSessionId: this.opts.orchestratorSessionId,
      tokensUsed: this.tokensUsed,
      nodes: this.spec.nodes.map((n) => {
        const st = this.state.get(n.id)!;
        return { id: n.id, state: st.state, sessionId: st.sessionId, attempt: st.attempt };
      }),
    };
  }

  // --- scheduling ---

  /**
   * Advance the run: skip nodes whose gate says so, run the instant control-flow nodes (route,
   * approval, deterministic aggregate), dispatch ready session/loop/map nodes up to max_parallel,
   * and settle the run when nothing is left. Steps that change state mid-pass request another pass.
   */
  private scheduleReady(): void {
    if (this.scheduling) {
      this.rescheduleRequested = true;
      return;
    }
    this.scheduling = true;
    try {
      do {
        this.rescheduleRequested = false;
        if (this.runStatus !== 'running') return;
        for (const node of this.spec.nodes) {
          if (this.runStatus !== 'running') return;
          const st = this.state.get(node.id)!;
          if (st.state === 'running') {
            // Work held back while the run was paused.
            if (st.items) this.pumpMap(node);
            else if (st.nextIteration) this.dispatchNextIteration(node);
            continue;
          }
          if (st.state !== 'pending') continue;
          const gate = this.gateOf(node);
          if (gate === 'skip') {
            this.skipNode(node.id, 'upstream skipped');
            continue;
          }
          if (gate !== 'ready') continue;
          if (node.when && !st.approved) {
            let pass: boolean;
            try {
              pass = evaluateCondition(node.when, this.exprContext());
            } catch (err) {
              this.failNodeFinal(node.id, `when expression failed: ${(err as Error).message}`);
              continue;
            }
            if (!pass) {
              this.skipNode(node.id, 'when condition is false');
              continue;
            }
          }
          if ((node.kind === 'approval' || node.approval) && !st.approved) {
            st.state = 'waiting';
            this.log({ kind: 'node-approval-requested', nodeId: node.id });
            continue;
          }
          if (node.kind === 'route') {
            this.runRoute(node);
            continue;
          }
          const mode = aggregateModeOf(node);
          if (mode && mode !== 'synthesize') {
            this.runAggregate(node, mode);
            continue;
          }
          if (this.inFlight >= this.maxParallel) continue;
          if (this.isOverBudget()) {
            this.pauseForBudget();
            return;
          }
          this.markRunning(node);
          if (node.kind === 'map') this.startMap(node);
          else if (node.loop) void this.dispatchIteration(node, 1, undefined);
          else void this.dispatch(node);
        }
      } while (this.rescheduleRequested);
    } finally {
      this.scheduling = false;
    }
    this.maybeFinish();
  }

  /**
   * Whether a pending node may run, given its dependencies' states and its trigger rule
   * (schema.ts header): `ready`, `blocked` (wait — or, with a failed dependency, stay pending so the
   * run settles as failed) or `skip`.
   */
  private gateOf(node: TaskNode): 'ready' | 'blocked' | 'skip' {
    const deps = [...(this.edges.get(node.id) ?? [])].map((d) => this.state.get(d)!.state);
    if (deps.length === 0) return 'ready';
    const settled = (s: NodeRunState) => s === 'done' || s === 'failed' || s === 'skipped';
    const allSettled = deps.every(settled);
    const anyDone = deps.some((s) => s === 'done');
    const anyFailed = deps.some((s) => s === 'failed');
    switch (node.trigger ?? 'all_success') {
      case 'all_success':
        if (deps.every((s) => s === 'done')) return 'ready';
        if (deps.some((s) => s === 'skipped')) return 'skip';
        return 'blocked';
      case 'none_failed_min_one_success':
        if (anyFailed || !allSettled) return 'blocked';
        return anyDone ? 'ready' : 'skip';
      case 'one_success':
        if (anyDone) return 'ready';
        if (allSettled && !anyFailed) return 'skip';
        return 'blocked';
      case 'all_done':
        return allSettled ? 'ready' : 'blocked';
    }
  }

  private exprContext(locals?: Record<string, unknown>) {
    return { nodeOutputs: this.outputs, params: this.opts.params, ...(locals ? { locals } : {}) };
  }

  private markRunning(node: TaskNode): void {
    const st = this.state.get(node.id)!;
    st.state = 'running';
    st.attempt += 1;
    st.replies = [];
    st.waitingForUser = false;
    st.waitingForMoney = false;
    st.items = undefined;
    st.iteration = undefined;
    st.nextIteration = undefined;
    this.inFlight += 1;
    this.log({ kind: 'node-scheduled', nodeId: node.id });
  }

  /** Mark a pending node skipped (and log it). Dependents follow on the next scheduling pass. */
  private skipNode(nodeId: string, reason: string): void {
    const st = this.state.get(nodeId);
    if (!st || terminalNodeState(st.state) || st.state === 'running') return;
    st.state = 'skipped';
    this.log({ kind: 'node-finished', nodeId, sessionId: '', state: 'skipped', reason });
    this.scheduleReady();
  }

  /** Record a node's output and mark it done (control-flow nodes without a session, and every finished node). */
  private completeNode(nodeId: string, output: NodeOutput, sessionId?: string): void {
    const st = this.state.get(nodeId)!;
    if (st.state === 'running') this.inFlight = Math.max(0, this.inFlight - 1);
    this.outputs[nodeId] = output;
    st.state = 'done';
    writeNodeOutput(this.deps.workspaceRoot, this.slug, this.runId, nodeId, output);
    this.log({ kind: 'node-finished', nodeId, sessionId: sessionId ?? '', state: 'done' });
    if (sessionId) {
      void this.deps.host.setSessionStatus(sessionId, DONE_STATUS);
      void this.deps.host.setKanbanColumn(sessionId, 'done');
    }
    this.scheduleReady();
  }

  // --- control-flow nodes ---

  /** Route: the first branch whose `when` holds picks its targets (else `default`); the other targets are skipped. */
  private runRoute(node: TaskNode): void {
    let chosen: string[] = [];
    try {
      const branch = (node.routes ?? []).find((b) => evaluateCondition(b.when, this.exprContext()));
      const picked = branch ? branch.to : node.default;
      chosen = picked === undefined ? [] : Array.isArray(picked) ? picked : [picked];
    } catch (err) {
      this.failNodeFinal(node.id, `route expression failed: ${(err as Error).message}`);
      return;
    }
    this.log({ kind: 'node-routed', nodeId: node.id, chosen });
    for (const target of routeTargets(node)) {
      if (!chosen.includes(target)) this.skipNode(target, `not chosen by route "${node.id}"`);
    }
    this.completeNode(node.id, { text: chosen.length ? chosen.join(', ') : '(no branch matched)', params: { chosen } });
  }

  /** The outputs an aggregate combines: each finished dependency's reply, or each item reply of a map dependency. */
  private aggregateInputs(node: TaskNode): Array<{ label: string; text: string }> {
    const order = [...nodeDeps(node), ...[...(this.edges.get(node.id) ?? [])].filter((d) => !nodeDeps(node).includes(d))];
    const inputs: Array<{ label: string; text: string }> = [];
    for (const depId of order) {
      const out = this.outputs[depId];
      if (!out || this.state.get(depId)?.state !== 'done') continue;
      const dep = this.byId.get(depId);
      const title = dep ? nodeTitle(dep) : depId;
      const items = out.params?.items;
      if (dep?.kind === 'map' && Array.isArray(items)) {
        items.forEach((text, i) => inputs.push({ label: `${title} #${i + 1}`, text: String(text) }));
      } else {
        inputs.push({ label: title, text: out.text });
      }
    }
    return inputs;
  }

  /** Deterministic aggregates: concat | vote | majority | filter. */
  private runAggregate(node: TaskNode, mode: AggregateMode): void {
    const inputs = this.aggregateInputs(node);
    try {
      const output = aggregateOutputs(mode, inputs, node.keep, (expr, locals) => evaluateCondition(expr, this.exprContext(locals)));
      this.completeNode(node.id, output);
    } catch (err) {
      this.failNodeFinal(node.id, (err as Error).message);
    }
  }

  /** Map: resolve `for_each` into items and fan out one child session per item (bounded). */
  private startMap(node: TaskNode): void {
    const st = this.state.get(node.id)!;
    let items: string[];
    try {
      items = resolveListValue(node.for_each ?? '', this.exprContext()).slice(0, MAX_MAP_ITEMS);
    } catch (err) {
      this.failNodeFinal(node.id, `for_each failed: ${(err as Error).message}`);
      return;
    }
    const recovered = st.recoveredItems;
    st.recoveredItems = undefined;
    st.items = items.map((item, index) => {
      const reply = recovered?.get(index);
      return reply !== undefined
        ? { item, state: 'done' as const, attempt: 0, replies: [], output: reply }
        : { item, state: 'pending' as const, attempt: 0, replies: [] };
    });
    this.pumpMap(node);
  }

  /** Dispatch pending map items up to the node's max_parallel; settle the node once every item settled. */
  private pumpMap(node: TaskNode): void {
    const st = this.state.get(node.id)!;
    const items = st.items;
    if (!items || st.state !== 'running') return;
    if (this.runStatus === 'running') {
      const limit = node.max_parallel ?? this.maxParallel;
      let running = items.filter((i) => i.state === 'running').length;
      for (let index = 0; index < items.length && running < limit; index++) {
        if (items[index]!.state !== 'pending') continue;
        items[index]!.state = 'running';
        items[index]!.attempt += 1;
        items[index]!.replies = [];
        items[index]!.waitingForUser = false;
        items[index]!.waitingForMoney = false;
        running += 1;
        void this.dispatchItem(node, index);
      }
    }
    if (!items.every((i) => terminalNodeState(i.state))) return;
    const failed = items.map((item, index) => ({ item, index })).filter(({ item }) => item.state !== 'done');
    if (failed.length > 0) {
      this.failNodeFinal(node.id, `${failed.length} of ${items.length} items failed (${failed.map(({ index }) => `#${index + 1}`).join(', ')})`);
      return;
    }
    const replies = items.map((i) => i.output ?? '');
    const text = items.map((item, index) => `### ${index + 1}. ${item.item}\n${item.output ?? ''}`).join('\n\n');
    this.completeNode(node.id, { text, params: { items: replies, inputs: items.map((i) => i.item) } });
  }

  // --- dispatch ---

  /** Create a child session for one attempt and send its prompt. */
  private async spawn(node: TaskNode, name: string, prompt: string, onSpawned: (sessionId: string) => void): Promise<void> {
    if (this.deps.beforeDispatch) {
      const st = this.state.get(node.id)!;
      const attempt = st.attempt;
      const gated = await this.deps.beforeDispatch({
        slug: this.slug,
        runId: this.runId,
        nodeId: node.id,
        attempt,
        prompt,
        signal: this.stopController.signal,
      });
      // Stopped (or settled some other way) while the gate ran: nothing to start.
      if (this.isTerminal() || st.state !== 'running' || st.attempt !== attempt) return;
      if (gated?.block) throw new DispatchBlockedError(gated.block);
      if (typeof gated?.prompt === 'string') prompt = gated.prompt;
    }
    // Task-level skills ride as [skill:slug] mentions on every child prompt — the agent
    // pipeline resolves each SKILL.md and blocks tools until it is read (skills-as-context).
    const message = skillsPreamble(this.spec.skills) + prompt;
    // Children run where the parent runs: inherit the orchestrator's resolved working directory,
    // falling back to the spec's declared `cwd`. Without this they default to the workspace cwd
    // rather than the parent session's (project) directory.
    const cwd =
      (this.opts.orchestratorSessionId
        ? this.deps.host.getSessionWorkingDirectory(this.opts.orchestratorSessionId)
        : undefined) ?? this.spec.cwd;
    const options: CreateSessionOptions = {
      parentSessionId: this.opts.orchestratorSessionId,
      // Link the child back to the task / run / node so the manual subtask composer can
      // tell Conductor-owned children apart from hand-authored subtasks (it skips the former).
      taskSlug: this.slug,
      taskRunId: this.runId,
      taskNodeId: node.id,
      name,
      model: node.model ?? this.spec.defaults?.model,
      // Required for non-default (e.g. pi/*) models to resolve a backend — without it the
      // child session completes instantly with no output.
      llmConnection: node.llmConnection ?? this.spec.defaults?.llmConnection,
      // Node override → task default (persisted by the editor, visible to the user) → explicit
      // unattended-safe fallback. Never the workspace default (which could be `ask` → hang).
      permissionMode: node.permissionMode ?? this.spec.defaults?.permissionMode ?? AUTONOMOUS_DEFAULT_MODE,
      labels: node.labels,
      // Inherit the orchestrator's task number (task::N) so the whole run filters as one task.
      applyTaskLabel: true,
      // Task-level sources become the child's enabled-sources set (spec omitted → workspace default).
      ...(this.spec.sources?.length ? { enabledSourceSlugs: this.spec.sources } : {}),
      // A step of an orchestrator inherits its project (createSession), so the run lands where the
      // task is now, even after the task was moved to another project; the spec's project is
      // only for a run without one.
      ...(this.opts.orchestratorSessionId ? {} : { projectId: this.spec.project }),
      ...(cwd ? { workingDirectory: cwd } : {}),
      sessionStatus: RUNNING_STATUS,
    };
    // createSession announces the child to the renderer by default, so it nests under the task
    // tile with its real title instead of a fabricated "New Chat" (or never appearing).
    const child = await this.deps.host.createSession(this.deps.workspaceId, options);
    onSpawned(child.id);
    this.watchAttempt(node, child.id);
    await this.deps.host.setKanbanColumn(child.id, 'in-progress');
    await this.deps.host.sendMessage(child.id, message);
  }

  private async dispatch(node: TaskNode): Promise<void> {
    try {
      const prompt = await this.buildPrompt(node);
      await this.spawn(node, nodeTitle(node), prompt, (sessionId) => {
        const st = this.state.get(node.id)!;
        st.sessionId = sessionId;
        this.sessionToNode.set(sessionId, { nodeId: node.id });
        this.log({ kind: 'node-spawned', nodeId: node.id, sessionId });
      });
    } catch (err) {
      if (err instanceof DispatchBlockedError) this.failNodeFinal(node.id, err.message);
      else this.failNode(node.id, `dispatch failed: ${(err as Error).message}`);
    }
  }

  /** Loop: run one iteration in a fresh child session; `carry` hands it the previous reply. */
  private async dispatchIteration(node: TaskNode, iteration: number, previous: string | undefined): Promise<void> {
    const st = this.state.get(node.id)!;
    st.iteration = iteration;
    st.replies = [];
    st.waitingForUser = false;
    st.waitingForMoney = false;
    try {
      let prompt = await this.buildPrompt(node, { iteration });
      if (previous !== undefined && node.loop?.carry) {
        const carry = interpolateLocals(
          interpolateRefs(node.loop.carry, { nodeOutputs: this.outputs, params: this.opts.params }),
          { previous, iteration },
        );
        prompt = `${carry}\n\n${prompt}`;
      }
      const name = iteration === 1 ? nodeTitle(node) : `${nodeTitle(node)} (iteration ${iteration})`;
      await this.spawn(node, name, prompt, (sessionId) => {
        st.sessionId = sessionId;
        this.sessionToNode.set(sessionId, { nodeId: node.id });
        if (iteration === 1) this.log({ kind: 'node-spawned', nodeId: node.id, sessionId });
        this.log({ kind: 'node-iteration', nodeId: node.id, iteration, sessionId });
      });
    } catch (err) {
      if (err instanceof DispatchBlockedError) this.failNodeFinal(node.id, err.message);
      else this.failNode(node.id, `dispatch failed: ${(err as Error).message}`);
    }
  }

  private dispatchNextIteration(node: TaskNode): void {
    const st = this.state.get(node.id)!;
    const next = st.nextIteration;
    if (!next || this.runStatus !== 'running') return;
    st.nextIteration = undefined;
    void this.dispatchIteration(node, next.iteration, next.previous);
  }

  /** Map: run one item in its own child session. */
  private async dispatchItem(node: TaskNode, index: number): Promise<void> {
    const st = this.state.get(node.id)!;
    const item = st.items?.[index];
    if (!item) return;
    try {
      const prompt = await this.buildPrompt(node, { item: item.item, index: index + 1 });
      await this.spawn(node, `${nodeTitle(node)} #${index + 1}`, prompt, (sessionId) => {
        item.sessionId = sessionId;
        this.sessionToNode.set(sessionId, { nodeId: node.id, index });
        this.log({ kind: 'node-item-spawned', nodeId: node.id, index, item: item.item, sessionId });
      });
    } catch (err) {
      this.failItem(node, index, err instanceof DispatchBlockedError ? err.message : `dispatch failed: ${(err as Error).message}`);
    }
  }

  /** Resolve a node's prompt: declared inputs (+ optional summarize) then ${…} interpolation. */
  private async buildPrompt(node: TaskNode, locals: Record<string, unknown> = {}): Promise<string> {
    const inputValues: Record<string, unknown> = {};
    for (const [name, ref] of Object.entries(node.inputs ?? {})) {
      const fromExpr = typeof ref === 'string' ? ref : ref.from;
      const summarize = typeof ref === 'string' ? false : !!ref.summarize;
      let resolved = interpolateRefs(fromExpr, { nodeOutputs: this.outputs, params: this.opts.params });
      if (summarize && this.deps.summarize) resolved = await this.deps.summarize(resolved);
      inputValues[name] = resolved;
    }
    const template = node.prompt?.trim() ? node.prompt : aggregateModeOf(node) === 'synthesize' ? DEFAULT_SYNTHESIZE_PROMPT : '';
    let text = interpolateRefs(template, { nodeOutputs: this.outputs, params: this.opts.params });
    text = text.replace(INPUTS_REF_RE, (raw, name: string) => (name in inputValues ? String(inputValues[name]) : raw));
    text = interpolateLocals(text, locals);
    const upstream = this.upstreamReplies(node);
    if (upstream) text = `${upstream}\n\n${text}`;

    // Failure-aware retry: prepend the prior failure so a retried session knows what went wrong
    // instead of blindly repeating a deterministic failure.
    const st = this.state.get(node.id)!;
    if (st.attempt > 1 && st.lastFailure) {
      text = `${st.lastFailure}\n\n${text}`;
    }
    return text;
  }

  /**
   * The replies of the `depends_on` steps that the prompt does not already pull in with
   * ${nodes.<id>.output} (directly or through `inputs`). Authors add the edge and write "based on
   * the exploration output"; the dependent used to start without it (found 2026-10-11).
   */
  private upstreamReplies(node: TaskNode): string | null {
    const pulledIn = new Set<string>();
    // A map's `for_each` already consumes the reply it splits into items.
    const refTexts = [node.prompt ?? '', node.for_each ?? '', ...Object.values(node.inputs ?? {}).map((ref) => (typeof ref === 'string' ? ref : ref.from))];
    for (const text of refTexts) {
      for (const ref of extractRefs(text)) if (ref.kind === 'node' && !ref.field) pulledIn.add(ref.nodeId);
    }
    const sections: string[] = [];
    for (const depId of nodeDeps(node)) {
      const reply = this.outputs[depId]?.text;
      if (pulledIn.has(depId) || !reply?.trim()) continue;
      const dep = this.byId.get(depId);
      // A route's choice is not a reply; an approval only hands on the approver's note.
      if (dep?.kind === 'route') continue;
      if (dep?.kind === 'approval' && !this.outputs[depId]?.params?.note) continue;
      const body = reply.length > MAX_UPSTREAM_REPLY_CHARS
        ? `${reply.slice(0, MAX_UPSTREAM_REPLY_CHARS)}\n…[cut at ${MAX_UPSTREAM_REPLY_CHARS} characters; the full reply is in ${nodeOutputPath(this.deps.workspaceRoot, this.slug, this.runId, depId)}]`
        : reply;
      sections.push(`### ${dep ? nodeTitle(dep) : depId}\n${body}`);
    }
    if (sections.length === 0) return null;
    return [`Replies of the step${sections.length === 1 ? '' : 's'} this one depends on:`, '', ...sections, '', '---'].join('\n');
  }

  // --- completion ---

  private onSessionComplete(evt: SessionCompletionEvent): void {
    const ref = this.sessionToNode.get(evt.sessionId);
    if (!ref) return; // not one of our child nodes
    // The first turn ended (however): later turns answer the user or background work.
    this.unwatchStall(evt.sessionId);
    const { nodeId } = ref;
    const st = this.state.get(nodeId);
    if (!st || st.state !== 'running') return; // already settled/cancelled
    const item = ref.index !== undefined ? st.items?.[ref.index] : undefined;
    if (ref.index !== undefined && (!item || item.state !== 'running')) return;
    const attempt: AttemptState = item ?? st;
    // A retried node runs in a new session; a turn of the replaced one (woken by its own background
    // work, or messaged by the user) is not this attempt's result.
    if (attempt.sessionId !== evt.sessionId) return;

    if (evt.tokenUsage) {
      // `tokenUsage` is cumulative-per-session; add only the delta since this session's last
      // observed total, since a node can run more than one turn (stopped and continued, woken by
      // background work).
      const cumulative = (evt.tokenUsage.inputTokens ?? 0) + (evt.tokenUsage.outputTokens ?? 0);
      const prev = this.sessionTokens.get(evt.sessionId) ?? 0;
      this.tokensUsed += Math.max(0, cumulative - prev);
      this.sessionTokens.set(evt.sessionId, cumulative);
    }

    // Completion-time budget check: pause immediately on breach (not only at schedule-time), but
    // only while pending work remains — never block a run that is about to finish.
    if (this.isOverBudget() && this.runStatus === 'running' && this.hasPendingNodes()) {
      this.pauseForBudget();
    }

    if (evt.goesOn) {
      attempt.waitingForMoney = true;
      this.log({ kind: 'node-waiting', nodeId, sessionId: evt.sessionId, reason: 'budget' });
      return;
    }
    attempt.waitingForMoney = false;
    if (evt.reason === 'interrupted' || evt.reason === 'timeout') {
      // The user stopped the step, usually to steer it. It is not finished and must not fail:
      // it waits for them, and the turn that completes it later carries its output.
      attempt.waitingForUser = true;
      this.log({ kind: 'node-waiting', nodeId, sessionId: evt.sessionId, reason: 'stopped' });
      void this.deps.host.setSessionStatus(evt.sessionId, WAITING_FOR_USER_STATUS);
      return;
    }
    const node = this.byId.get(nodeId)!;
    if (evt.reason === 'error') {
      if (ref.index !== undefined) this.failItem(node, ref.index, evt.errorText || 'error', evt.sessionId);
      else this.failNode(nodeId, evt.errorText || 'error', evt.sessionId);
      return;
    }

    if (evt.finalText?.trim()) attempt.replies.push(evt.finalText);
    // Background agents survive a Stop and wake the session when they finish. That turn's reply
    // is kept, but the step still waits for the user it was stopped for.
    if (attempt.waitingForUser && evt.fromUser === false) return;
    attempt.waitingForUser = false;
    if ((evt.backgroundWorkRunning ?? 0) > 0) {
      // Its background agents report back by waking the session for another turn.
      this.log({ kind: 'node-waiting', nodeId, sessionId: evt.sessionId, reason: 'background-work' });
      return;
    }

    const text = attempt.replies.join('\n\n');
    if (text.trim() === '') {
      // A finished turn without a reply delivered nothing for the dependents.
      if (ref.index !== undefined) this.failItem(node, ref.index, 'finished without a reply', evt.sessionId);
      else this.failNode(nodeId, 'finished without a reply', evt.sessionId);
      return;
    }
    if (ref.index !== undefined) {
      this.finishItem(node, ref.index, evt.sessionId, text);
      return;
    }
    if (node.loop) {
      this.finishIteration(node, evt.sessionId, text);
      return;
    }
    if (this.deps.classifyNodeOutcome && (this.deps.classifyNodeOutcome.isActive?.() ?? true)) {
      void this.finishNodeAfterOutcomeCheck(nodeId, evt.sessionId, text);
      return;
    }
    this.markNodeDone(nodeId, evt.sessionId, text);
  }

  // --- step deadline and stall watchdog ---

  /**
   * Time-limit one attempt's session: a step with `timeout: <seconds>` fails when the attempt is
   * still running after that long (each map item and loop iteration has its own session and
   * deadline); a step without one fails when its first turn shows no activity for the stall limit.
   */
  private watchAttempt(node: TaskNode, sessionId: string): void {
    const timeoutS = node.timeout;
    if (typeof timeoutS === 'number' && timeoutS > 0) {
      const ms = timeoutS * 1000;
      clearTimeout(this.deadlines.get(sessionId));
      const timer = setTimeout(() => {
        this.deadlines.delete(sessionId);
        this.abandonAttempt(sessionId, (person) =>
          person
            ? `timed out: still waiting for someone to answer a permission prompt after ${formatSpan(ms)} (the step's timeout), so its turn was stopped`
            : `timed out: still running after ${formatSpan(ms)} (the step's timeout), so its turn was stopped`);
      }, ms);
      (timer as { unref?: () => void }).unref?.();
      this.deadlines.set(sessionId, timer);
      return;
    }
    this.watchForStall(sessionId);
  }

  /** Fail the step a child session runs when its first turn shows no activity for the stall limit. */
  private watchForStall(sessionId: string): void {
    const limit = this.deps.stallTimeoutMs ?? STEP_STALL_TIMEOUT_MS;
    if (!(limit > 0) || !this.deps.host.onSessionActivity || this.stallWatches.has(sessionId)) return;
    const watch = { timer: undefined as ReturnType<typeof setTimeout> | undefined, off: () => {} };
    const arm = () => {
      clearTimeout(watch.timer);
      watch.timer = setTimeout(() => {
        this.unwatchStall(sessionId);
        this.abandonAttempt(sessionId, (person) =>
          person
            ? `stalled: waited ${formatSpan(limit)} for someone to answer a permission prompt (nobody answers inside a task run), so its turn was stopped`
            : `stalled: no progress for ${formatSpan(limit)} (the model or a tool stopped responding), so its turn was stopped`);
      }, limit);
      (watch.timer as { unref?: () => void }).unref?.();
    };
    this.stallWatches.set(sessionId, watch);
    watch.off = this.deps.host.onSessionActivity(sessionId, arm);
    arm();
  }

  private unwatchStall(sessionId: string): void {
    const watch = this.stallWatches.get(sessionId);
    if (!watch) return;
    this.stallWatches.delete(sessionId);
    clearTimeout(watch.timer);
    try {
      watch.off();
    } catch {
      // unsubscribing is best-effort
    }
  }

  /**
   * Fail the attempt a session runs (retry budget applies) and stop its turn. Nothing happens when
   * the attempt already settled, was replaced by a retry, or the user stopped it to steer it.
   */
  private abandonAttempt(sessionId: string, reasonFor: (waitingForPerson: boolean) => string): void {
    if (this.isTerminal()) return;
    const ref = this.sessionToNode.get(sessionId);
    const st = ref ? this.state.get(ref.nodeId) : undefined;
    if (!ref || !st || st.state !== 'running') return;
    const item = ref.index !== undefined ? st.items?.[ref.index] : undefined;
    if (ref.index !== undefined && (!item || item.state !== 'running')) return;
    const attempt: AttemptState = item ?? st;
    // A replaced (retried) session, or one the user stopped and now steers, is not ours to stop.
    if (attempt.sessionId !== sessionId || attempt.waitingForUser) return;
    // Its time does not run while it waits for money
    if (attempt.waitingForMoney) return this.watchAttempt(this.byId.get(ref.nodeId)!, sessionId);
    let person = false;
    try {
      person = this.deps.host.isWaitingForPerson?.(sessionId) ?? false;
    } catch {
      person = false;
    }
    const reason = reasonFor(person);
    this.unwatchStall(sessionId);
    // Forget the session first: its stopped turn completes later and must not touch the step
    // (by then a retry may already be running under the same node).
    this.sessionToNode.delete(sessionId);
    const node = this.byId.get(ref.nodeId)!;
    if (ref.index !== undefined) this.failItem(node, ref.index, reason, sessionId);
    else this.failNode(ref.nodeId, reason, sessionId);
    void this.deps.host.cancelProcessing(sessionId, true);
    void this.deps.host.setSessionStatus(sessionId, FAILED_STATUS);
  }

  private markNodeDone(nodeId: string, sessionId: string, text: string): void {
    this.completeNode(nodeId, { text }, sessionId);
  }

  /** A map item replied: record it and pump the map. */
  private finishItem(node: TaskNode, index: number, sessionId: string, text: string): void {
    const item = this.state.get(node.id)!.items![index]!;
    item.state = 'done';
    item.output = text;
    writeNodeOutput(this.deps.workspaceRoot, this.slug, this.runId, mapItemOutputId(node.id, index), { text });
    this.log({ kind: 'node-item-finished', nodeId: node.id, index, state: 'done' });
    void this.deps.host.setSessionStatus(sessionId, DONE_STATUS);
    void this.deps.host.setKanbanColumn(sessionId, 'done');
    this.pumpMap(node);
    this.scheduleReady();
  }

  /** A map item failed: retry it within the node's `retry` budget, else mark it failed and pump the map. */
  private failItem(node: TaskNode, index: number, reason: string, sessionId?: string): void {
    const item = this.state.get(node.id)!.items?.[index];
    if (!item) return;
    const sid = sessionId ?? item.sessionId;
    const retry = node.retry;
    if (retry && item.attempt <= retry.limit && retryMatches(retry.when, 'error')) {
      item.state = 'pending';
      if (sid) void this.deps.host.setKanbanColumn(sid, 'todo');
      this.log({ kind: 'node-retry', nodeId: node.id, attempt: item.attempt, reason: `item #${index + 1}: ${reason}` });
    } else {
      item.state = 'failed';
      this.log({ kind: 'node-item-finished', nodeId: node.id, index, state: 'failed', reason });
      if (sid) void this.deps.host.setSessionStatus(sid, FAILED_STATUS);
    }
    this.pumpMap(node);
    this.scheduleReady();
  }

  /**
   * A loop iteration replied: done when `until` holds; otherwise another iteration (with `carry`)
   * until `max`; then the `else` branch, or a failure without one.
   */
  private finishIteration(node: TaskNode, sessionId: string, text: string): void {
    const st = this.state.get(node.id)!;
    const loop = node.loop!;
    const iteration = st.iteration ?? 1;
    writeNodeOutput(this.deps.workspaceRoot, this.slug, this.runId, loopIterationOutputId(node.id, iteration), { text });
    let satisfied: boolean;
    try {
      satisfied = evaluateCondition(loop.until, this.exprContext({ output: text, iteration }));
    } catch (err) {
      const reason = `loop until failed: ${(err as Error).message}`;
      this.log({ kind: 'node-iteration-finished', nodeId: node.id, iteration, result: 'failed', reason });
      this.failNodeFinal(node.id, reason, sessionId);
      return;
    }
    void this.deps.host.setSessionStatus(sessionId, DONE_STATUS);
    void this.deps.host.setKanbanColumn(sessionId, 'done');
    if (satisfied) {
      this.log({ kind: 'node-iteration-finished', nodeId: node.id, iteration, result: 'satisfied' });
      if (loop.else) this.skipNode(loop.else, `loop "${node.id}" reached its goal`);
      this.completeNode(node.id, { text, params: { iterations: iteration, exhausted: false } });
      return;
    }
    if (iteration < loop.max) {
      this.log({ kind: 'node-iteration-finished', nodeId: node.id, iteration, result: 'continue' });
      st.nextIteration = { iteration: iteration + 1, previous: text };
      this.dispatchNextIteration(node);
      return;
    }
    this.log({ kind: 'node-iteration-finished', nodeId: node.id, iteration, result: 'exhausted' });
    if (!loop.else) {
      this.failNodeFinal(node.id, `loop ran ${loop.max} iterations without meeting "${loop.until}"`);
      return;
    }
    for (const dependent of this.dependentsMap().get(node.id) ?? []) {
      if (dependent !== loop.else) this.skipNode(dependent, `loop "${node.id}" ran out of iterations`);
    }
    this.completeNode(node.id, { text, params: { iterations: iteration, exhausted: true } });
  }

  /**
   * Ask the decision model how the child's turn ended before marking it done. The node stays
   * `running` meanwhile; if the run was stopped or the node re-dispatched during the await, the
   * answer is dropped.
   */
  private async finishNodeAfterOutcomeCheck(nodeId: string, sessionId: string, text: string): Promise<void> {
    let outcome: 'finished' | 'needs_input' | 'blocked' | null = null;
    try {
      outcome = await this.deps.classifyNodeOutcome!(text, { slug: this.slug, runId: this.runId, nodeId });
    } catch {
      outcome = null;
    }
    const st = this.state.get(nodeId);
    if (!st || st.state !== 'running' || st.sessionId !== sessionId) return;
    if (this.runStatus === 'stopped' || this.runStatus === 'completed' || this.runStatus === 'failed') return;

    try {
      if (outcome === 'needs_input') {
        this.failNode(nodeId, 'asked for input instead of finishing (nobody answers inside a task run: decide and continue)', sessionId);
      } else if (outcome === 'blocked') {
        this.failNode(nodeId, 'reported that it could not finish', sessionId);
      } else {
        this.markNodeDone(nodeId, sessionId, text);
      }
    } catch (err) {
      // Same reporting channel as the synchronous completion listener; the async hop would
      // otherwise route this to unhandledRejection.
      console.error(`[conductor] node completion failed for ${this.slug}/${this.runId}/${nodeId}:`, err);
    }
  }

  private failNode(nodeId: string, reason: string, sessionId?: string): void {
    const st = this.state.get(nodeId)!;
    const wasRunning = st.state === 'running';

    // Bounded, failure-aware retry: re-dispatch the node when its `retry` policy still
    // has budget and matches this failure class. error/timeout/dispatch failures all map
    // to the `error` retry trigger (empty/invalid detection is deferred).
    const node = this.byId.get(nodeId);
    const retry = node?.retry;
    if (retry && st.attempt <= retry.limit && retryMatches(retry.when, 'error')) {
      if (wasRunning) this.inFlight = Math.max(0, this.inFlight - 1);
      st.lastFailure = `Previous attempt failed: ${reason}. Address the cause before retrying.`;
      st.state = 'pending';
      const sid = sessionId ?? st.sessionId;
      if (sid) void this.deps.host.setKanbanColumn(sid, 'todo');
      this.log({ kind: 'node-retry', nodeId, attempt: st.attempt, reason });
      this.scheduleReady();
      return;
    }
    this.failNodeFinal(nodeId, reason, sessionId);
  }

  /** Mark a node failed without a retry (control-flow failures, rejected approvals, exhausted retries). */
  private failNodeFinal(nodeId: string, reason: string, sessionId?: string): void {
    const st = this.state.get(nodeId)!;
    if (st.state === 'running') this.inFlight = Math.max(0, this.inFlight - 1);
    st.state = 'failed';
    const sid = sessionId ?? (st.items ? undefined : st.sessionId);
    this.log({ kind: 'node-finished', nodeId, sessionId: sid ?? '', state: 'failed', reason });
    if (sid) void this.deps.host.setSessionStatus(sid, FAILED_STATUS);
    this.scheduleReady();
  }

  private maybeFinish(): void {
    if (this.runStatus !== 'running') return;
    if (this.inFlight > 0) return;
    // An approval gate waiting for a person keeps the run open.
    if (this.spec.nodes.some((n) => this.state.get(n.id)!.state === 'waiting')) return;
    if (this.spec.nodes.some((n) => this.state.get(n.id)!.state === 'pending' && this.gateOf(n) !== 'blocked')) return; // more to dispatch
    const allGood = this.spec.nodes.every((n) => {
      const s = this.state.get(n.id)!.state;
      return s === 'done' || s === 'skipped';
    });
    if (!allGood) {
      this.finish('failed');
      return;
    }
    // All nodes succeeded. Gate the terminal status on the orchestrator's verdict when there is one
    // to ask; with no orchestrator there is nothing to verify against, so complete directly.
    if (this.opts.verifyOnComplete && this.opts.orchestratorSessionId) {
      this.enterVerifying();
    } else {
      this.finish('completed');
    }
  }

  /** Enter the non-terminal `verifying` state and ask the orchestrator for a verdict. Does NOT finalize. */
  private enterVerifying(): void {
    this.runStatus = 'verifying';
    this.log({ kind: 'run-verifying' });
    void this.sendVerification();
  }

  private finish(status: RunStatus): void {
    this.runStatus = status;
    this.log({ kind: status === 'completed' ? 'run-completed' : 'run-failed' });
    // Settle the task tile: completed → done, failed → needs-review (the fixed status set has no
    // 'failed'). The in-progress column was set at start().
    const orchestrator = this.opts.orchestratorSessionId;
    if (orchestrator) {
      if (status === 'completed') {
        void this.deps.host.setKanbanColumn(orchestrator, 'done');
        void this.deps.host.setSessionStatus(orchestrator, DONE_STATUS);
      } else {
        void this.deps.host.setSessionStatus(orchestrator, FAILED_STATUS);
      }
    }
    this.finalize();
  }

  private finalize(): void {
    this.unsubscribe?.();
    this.unsubscribe = undefined;
    for (const sessionId of [...this.stallWatches.keys()]) this.unwatchStall(sessionId);
    for (const timer of this.deadlines.values()) clearTimeout(timer);
    this.deadlines.clear();
    this.verdictOff?.();
    this.verdictOff = undefined;
    if (this.settled) return;
    this.settled = true;
    const snap = this.snapshot();
    for (const resolve of this.settleResolvers) resolve(snap);
    this.settleResolvers = [];
  }

  private async sendVerification(): Promise<void> {
    const orchestrator = this.opts.orchestratorSessionId;
    if (!orchestrator) {
      this.finish('completed');
      return;
    }
    this.attachVerdictListener(orchestrator);
    const sections = this.spec.nodes.map((n) => {
      const out = this.outputs[n.id];
      return `### ${nodeTitle(n)} (${n.id})\n${out ? out.text : '(no output)'}`;
    });
    const rubric = this.spec.acceptance_criteria
      ? `Acceptance criteria:\n${this.spec.acceptance_criteria}`
      : `Goal: ${this.spec.goal}`;
    const message = [
      `The task "${this.spec.title}" has finished running.`,
      '',
      rubric,
      '',
      'Node outputs:',
      ...sections,
      '',
      'Verify the final result against the criteria above and summarize the outcome.',
      'End your reply with a verdict line, on its own line, in exactly one of these forms:',
      'VERDICT: PASS',
      'VERDICT: FAIL — <one-line reason>',
      'If only some subtasks need redoing, name them so only those (and their dependents) re-run:',
      'VERDICT: FAIL — nodes=<id>,<id> — <one-line reason>',
    ].join('\n');
    await this.sendToOrchestrator(orchestrator, message);
  }

  /**
   * Attach the one-shot orchestrator-verdict listener (separate from the run's main subscription).
   * It catches the orchestrator's next completion, detaches itself, and routes the text to handleVerdict.
   */
  private attachVerdictListener(orchestrator: string): void {
    this.verdictOff?.();
    this.verdictOff = this.deps.host.onSessionComplete((evt) => {
      if (evt.sessionId !== orchestrator) return;
      // A stopped verification turn is not an answer: the user continues it (or it goes on when there is money again), and that turn answers.
      if (evt.goesOn || evt.reason === 'interrupted' || evt.reason === 'timeout') return;
      const text = evt.finalText ?? '';
      // Still verifying with background agents: they wake the orchestrator for the verdict turn.
      if ((evt.backgroundWorkRunning ?? 0) > 0 && parseVerdict(text).result === 'unparsed') return;
      this.verdictOff?.();
      this.verdictOff = undefined;
      this.handleVerdict(text);
    });
  }

  /** Send to the orchestrator, failing the run (rather than hanging in `verifying`) if the send rejects. */
  private async sendToOrchestrator(orchestrator: string, message: string): Promise<void> {
    try {
      await this.deps.host.sendMessage(orchestrator, message);
    } catch {
      // The verdict will never arrive — detach the listener and settle as failed instead of hanging.
      this.verdictOff?.();
      this.verdictOff = undefined;
      this.finish('failed');
    }
  }

  /**
   * Route the orchestrator's reply: a parseable VERDICT line is applied directly; an unparsed reply is
   * first classified by the decision model when one is wired (`deps.decide`), otherwise re-asked.
   */
  private handleVerdict(text: string): void {
    if (this.runStatus !== 'verifying') return; // stopped/finalized while awaiting the verdict
    writeNodeOutput(this.deps.workspaceRoot, this.slug, this.runId, '__verdict__', { text });
    const verdict = parseVerdict(text);
    if (verdict.result === 'unparsed' && this.deps.decide) {
      void this.classifyUnparsedVerdict(text);
      return;
    }
    this.log({ kind: 'verdict', result: verdict.result, reason: verdict.reason, nodes: verdict.nodes });
    this.applyVerdict(verdict);
  }

  /**
   * Ask the decision model what an unparsed reply concludes. A confident PASS/FAIL is applied like a
   * parsed one (logged with `via: 'decision'`); anything else is treated as `unparsed` exactly as
   * before. The run may have been stopped while we waited — re-check before acting.
   */
  private async classifyUnparsedVerdict(text: string): Promise<void> {
    const nodeIds = this.spec.nodes.map((n) => n.id);
    const outcome = await classifyVerdictWithDecision(text, nodeIds, (request) =>
      this.deps.decide!(request, { slug: this.slug, runId: this.runId }),
    );
    if (this.runStatus !== 'verifying') return;
    try {
      if (outcome.kind === 'decided') {
        const { verdict } = outcome;
        this.log({ kind: 'verdict', result: verdict.result, reason: verdict.reason, nodes: verdict.nodes, via: 'decision', confidence: verdict.confidence });
        this.applyVerdict({ result: verdict.result, reason: verdict.reason, nodes: verdict.nodes, via: 'decision' });
        return;
      }
      // `via: 'decision'` only when a decision actually ran; an unavailable layer logs like before.
      this.log(outcome.kind === 'unsure' ? { kind: 'verdict', result: 'unparsed', via: 'decision' } : { kind: 'verdict', result: 'unparsed' });
      this.applyVerdict({ result: 'unparsed' });
    } catch (err) {
      // Same reporting channel as synchronous listener failures (SessionManager logs those); the
      // async hop would otherwise route this to unhandledRejection.
      console.error(`[conductor] verdict handling failed for ${this.slug}/${this.runId}:`, err);
    }
  }

  /**
   * Apply a verdict:
   *   PASS      → completed.
   *   unparsed  → re-ask for a well-formed verdict (bounded; not a repair); exhausted → failed.
   *   FAIL      → repair the frontier if budget remains, else failed (iterations/token budget breach).
   */
  private applyVerdict(verdict: { result: 'pass' | 'fail' | 'unparsed'; reason?: string; nodes?: string[]; via?: 'decision' }): void {
    if (verdict.result === 'pass') {
      this.unparsedReAsks = 0;
      this.finish('completed');
      return;
    }

    if (verdict.result === 'unparsed') {
      if (this.unparsedReAsks < MAX_UNPARSED_REASKS) {
        this.unparsedReAsks += 1;
        void this.reAskVerdict();
        return;
      }
      // Repeatedly malformed → don't hang the run forever.
      this.finish('failed');
      return;
    }

    // FAIL — repair the frontier if there is budget for it.
    if (this.repairsUsed >= this.maxRepairs) {
      this.log({ kind: 'budget-breach', metric: 'iterations', value: this.repairsUsed, limit: this.maxRepairs });
      this.finish('failed');
      return;
    }
    if (this.isOverBudget()) {
      this.log({ kind: 'budget-breach', metric: 'tokens', value: this.tokensUsed, limit: this.spec.token_budget! });
      this.finish('failed');
      return;
    }
    this.repairsUsed += 1;
    // Scoping needs the verifier's own reason: a FAIL the decision model read out of an unparsed
    // reply carries a fixed one. A narrowed repair gets one chance; the next FAIL repairs everything.
    const scopable = this.deps.pickRepairNodes && verdict.via !== 'decision' && !this.lastRepairScoped
      && (verdict.nodes?.length ?? 0) === 0 && verdict.reason;
    this.lastRepairScoped = false;
    if (scopable) {
      void this.repairAfterScoping(verdict.reason!);
      return;
    }
    this.repairForVerdict(verdict.reason, verdict.nodes);
  }

  /**
   * Ask the decision model which subtasks a FAIL reason implicates, then repair those (and their
   * dependents); no answer repairs the whole DAG. Dropped if the run was stopped meanwhile.
   */
  private async repairAfterScoping(reason: string): Promise<void> {
    let nodes: string[] | null = null;
    try {
      const candidates = this.spec.nodes.map((n) => ({ id: n.id, description: `${n.title ?? n.id}: ${n.prompt ?? ''}`.trim() }));
      nodes = await this.deps.pickRepairNodes!(reason, candidates, { slug: this.slug, runId: this.runId });
    } catch {
      nodes = null;
    }
    if (this.runStatus !== 'verifying') return;
    try {
      this.lastRepairScoped = nodes !== null;
      this.repairForVerdict(reason, nodes ?? undefined);
    } catch (err) {
      // Same reporting channel as classifyUnparsedVerdict; the async hop would otherwise route this
      // to unhandledRejection.
      console.error(`[conductor] repair failed for ${this.slug}/${this.runId}:`, err);
    }
  }

  /** Re-ask the orchestrator for a parseable verdict line (format-only; does not consume repair budget). */
  private async reAskVerdict(): Promise<void> {
    const orchestrator = this.opts.orchestratorSessionId;
    if (!orchestrator) {
      this.finish('completed');
      return;
    }
    this.attachVerdictListener(orchestrator);
    const message = [
      'Your previous reply did not include a parseable verdict line.',
      'Reply with the verdict line only, on its own line, in exactly one of these forms:',
      'VERDICT: PASS',
      'VERDICT: FAIL — <one-line reason>',
      'VERDICT: FAIL — nodes=<id>,<id> — <one-line reason>',
    ].join('\n');
    await this.sendToOrchestrator(orchestrator, message);
  }

  /**
   * On a FAIL verdict, re-run the repair frontier with the rejection reason as failure context.
   * The frontier is the orchestrator-named nodes ∪ their transitive dependents (so a re-run upstream
   * node forces everything that consumes its output to re-run too). With no usable names it is the
   * whole DAG. Only `done` nodes are reset; scheduleReady re-dispatches from the satisfied sources.
   */
  private repairForVerdict(reason: string | undefined, named?: string[]): void {
    const detail = reason ?? 'the result did not meet the acceptance criteria';
    let reset = 0;
    for (const id of this.computeFrontier(named)) {
      const st = this.state.get(id);
      if (!st) continue;
      // A step a route or `when` skipped last time may be picked this time.
      if (st.state === 'skipped') {
        st.state = 'pending';
        continue;
      }
      if (st.state !== 'done') continue;
      st.state = 'pending';
      st.lastFailure = `The previous result was rejected on verification: ${detail}. Revise your output to meet the acceptance criteria.`;
      this.log({ kind: 'node-retry', nodeId: id, attempt: st.attempt, reason: `verdict-fail: ${detail}` });
      reset += 1;
    }
    if (reset === 0) {
      // No `done` node in the frontier to re-run → don't hang the run.
      this.finish('failed');
      return;
    }
    this.runStatus = 'running';
    this.scheduleReady();
  }

  /**
   * The set of nodes a repair pass re-runs: the orchestrator-named nodes plus everything that
   * (transitively) depends on them. Unknown/empty names degrade to the whole DAG.
   */
  private computeFrontier(named?: string[]): Set<string> {
    const valid = (named ?? []).filter((id) => this.state.has(id));
    if (valid.length === 0) return new Set(this.spec.nodes.map((n) => n.id));
    const dependents = this.dependentsMap();
    const frontier = new Set<string>();
    const queue = [...valid];
    while (queue.length) {
      const id = queue.shift()!;
      if (frontier.has(id)) continue;
      frontier.add(id);
      for (const d of dependents.get(id) ?? []) if (!frontier.has(d)) queue.push(d);
    }
    return frontier;
  }

  /** Inverted `edges`: node id → set of nodes that directly depend on it (memoized). */
  private dependentsMap(): Map<string, Set<string>> {
    if (this.dependents) return this.dependents;
    const map = new Map<string, Set<string>>();
    for (const n of this.spec.nodes) map.set(n.id, new Set());
    for (const [node, upstreams] of this.edges) {
      for (const u of upstreams) map.get(u)?.add(node);
    }
    this.dependents = map;
    return map;
  }

  // --- budget ---

  private isOverBudget(): boolean {
    return this.spec.token_budget !== undefined && this.tokensUsed >= this.spec.token_budget;
  }

  private pauseForBudget(): void {
    this.log({ kind: 'budget-breach', metric: 'tokens', value: this.tokensUsed, limit: this.spec.token_budget! });
    this.pause();
  }

  /** True if any node is still waiting to be dispatched (used to avoid pausing a finishable run). */
  private hasPendingNodes(): boolean {
    for (const st of this.state.values()) if (st.state === 'pending') return true;
    return false;
  }

  // --- helpers ---

  private isTerminal(): boolean {
    return this.runStatus === 'completed' || this.runStatus === 'failed' || this.runStatus === 'stopped';
  }

  private log(entry: RunLogEntryInput): void {
    const t = this.deps.now ? this.deps.now() : new Date().toISOString();
    const full = { ...entry, t } as RunLogEntry;
    appendRunLog(this.deps.workspaceRoot, this.slug, this.runId, full);
    try {
      this.deps.onRunEvent?.({ slug: this.slug, runId: this.runId, entry: full });
    } catch {
      // A listener failure must never break the run.
    }
  }
}

// ---------------------------------------------------------------------------
// TaskRunner — registry/service over active runs
// ---------------------------------------------------------------------------

/**
 * Prefix for dispatched child prompts carrying the task's skill list as [skill:slug]
 * mentions. The agent pipeline (base-agent) parses these from any message, resolves each
 * skill's SKILL.md, and blocks tool use until the files are read — so task-level skills
 * act as mandatory context for every subtask. Empty/absent skills → empty prefix.
 */
function skillsPreamble(skills: string[] | undefined): string {
  if (!skills?.length) return '';
  return `Apply these skills: ${skills.map((s) => `[skill:${s}]`).join(' ')}\n\n`;
}

/**
 * Whether a node's `retry.when` trigger covers a given failure class. An absent `when`
 * defaults to retrying on `error` (the common "transient failure" case); `empty`/`invalid`
 * triggers are opt-in and not yet produced by the runner, so they never match here.
 */
function retryMatches(when: 'error' | 'empty' | 'invalid' | undefined, failure: 'error'): boolean {
  return (when ?? 'error') === failure;
}

/**
 * Parse the orchestrator's machine-readable verdict line. Tolerant of surrounding prose: the last
 * `VERDICT: PASS|FAIL [— [nodes=a,b — ]reason]` occurrence wins. A missing/garbled line is `unparsed`
 * — the caller re-asks (bounded) rather than hanging the run on a malformed reply.
 *
 * The optional `nodes=<id>,<id>` prefix names the subtasks to re-run on a FAIL (scoped repair). Node
 * ids are slugs (may contain single hyphens), so the prefix is split from the reason on an em-dash or
 * colon only — never on the hyphen that legitimately appears inside a slug.
 */
function parseVerdict(text: string): { result: 'pass' | 'fail' | 'unparsed'; reason?: string; nodes?: string[] } {
  const matches = [...text.matchAll(/VERDICT:\s*(PASS|FAIL)\b[ \t]*(?:[—:-]+[ \t]*([^\n]*))?/gi)];
  const last = matches.at(-1);
  if (!last) return { result: 'unparsed' };
  const result = last[1]!.toUpperCase() === 'PASS' ? 'pass' : 'fail';
  let rest = last[2]?.trim() || undefined;
  let nodes: string[] | undefined;
  if (rest) {
    const m = rest.match(/^nodes=([a-z0-9,\- ]+?)\s*(?:[—:]+\s*(.*))?$/i);
    if (m) {
      nodes = m[1]!.split(',').map((s) => s.trim()).filter(Boolean);
      rest = m[2]?.trim() || undefined;
    }
  }
  const out: { result: 'pass' | 'fail' | 'unparsed'; reason?: string; nodes?: string[] } = { result };
  if (rest) out.reason = rest;
  if (nodes && nodes.length) out.nodes = nodes;
  return out;
}

/** A run is terminal (no further work) once completed/failed/stopped. running/paused/verifying are active. */
function isTerminalRunStatus(status: RunStatus): boolean {
  return status === 'completed' || status === 'failed' || status === 'stopped';
}

function resolveParams(spec: TaskSpec, provided?: Record<string, unknown>): Record<string, unknown> {
  const out: Record<string, unknown> = {};
  for (const p of spec.params ?? []) if (p.default !== undefined) out[p.name] = p.default;
  return { ...out, ...(provided ?? {}) };
}

export class TaskRunner {
  private readonly runs = new Map<string, ActiveRun>();
  private readonly runListeners = new Set<(event: RunEvent) => void>();
  private readonly dispatchGates = new Set<DispatchGate>();
  private readonly deps: TaskRunnerDeps;

  constructor(deps: TaskRunnerDeps) {
    this.deps = {
      ...deps,
      beforeDispatch: async (context) => {
        const gates = [...(deps.beforeDispatch ? [deps.beforeDispatch] : []), ...this.dispatchGates];
        let prompt = context.prompt;
        let changed = false;
        for (const gate of gates) {
          const result = await gate({ ...context, prompt });
          if (result?.block) return { block: result.block };
          if (typeof result?.prompt === 'string') {
            prompt = result.prompt;
            changed = true;
          }
        }
        return changed ? { prompt } : null;
      },
      onRunEvent: (event) => {
        deps.onRunEvent?.(event);
        for (const listener of this.runListeners) {
          try {
            listener(event);
          } catch {
            // isolate listeners from each other and from the run
          }
        }
      },
    };
  }

  /** Subscribe to every run-log entry of every run; returns an unsubscribe. */
  onRunEvent(listener: (event: RunEvent) => void): () => void {
    this.runListeners.add(listener);
    return () => this.runListeners.delete(listener);
  }

  /**
   * Add a gate every session node attempt passes before its session starts (see
   * TaskRunnerDeps.beforeDispatch); returns a remove. A gate that throws fails the attempt like a
   * dispatch error (retried per the node's policy).
   */
  addDispatchGate(gate: DispatchGate): () => void {
    this.dispatchGates.add(gate);
    return () => this.dispatchGates.delete(gate);
  }

  private key(slug: string, runId: string): string {
    return `${slug}:${runId}`;
  }

  /** Load + validate a task's yaml and start a run. Throws if the task is missing or invalid. */
  run(slug: string, opts: RunOptions = {}): RunSnapshot {
    const loaded = loadTaskSpec(this.deps.workspaceRoot, slug);
    if (!loaded?.spec) throw new Error(`Task "${slug}" not found or has no valid task.yaml`);
    if (!loaded.valid) {
      throw new Error(`Refusing to run invalid task "${slug}": ${loaded.errors.map((e) => e.message).join('; ')}`);
    }
    // One active run per orchestrator: a second concurrent run would race the same parent session's
    // verdict listener (two runs attaching onSessionComplete on the same orchestrator would cross
    // their verifications). Block it. NOTE: this does not guard against a human typing into the
    // orchestrator mid-`verifying` — that race is a known, bounded v1 limitation.
    const orchestrator = opts.orchestratorSessionId;
    if (orchestrator) {
      // Tasks are one level deep: the board shows an orchestrator's children as its subtasks, so a
      // sub-session can't orchestrate a run of its own. An unknown id is let through as before.
      const parentId = this.deps.host.getSessionParentId(orchestrator);
      if (parentId) {
        throw new Error(`Task "${slug}" can't run on session ${orchestrator}: it is a sub-session of ${parentId}.`);
      }
      for (const existing of this.runs.values()) {
        const snap = existing.snapshot();
        if (snap.orchestratorSessionId === orchestrator && !isTerminalRunStatus(snap.status)) {
          throw new Error(
            `Task "${slug}" already has an active run (${snap.runId}) on this orchestrator; stop it before starting another.`,
          );
        }
      }
    }
    const runId = opts.runId ?? (this.deps.genRunId ? this.deps.genRunId() : `run-${Date.now()}`);
    const run = new ActiveRun(
      loaded.spec,
      slug,
      runId,
      { ...opts, params: resolveParams(loaded.spec, opts.params), verifyOnComplete: opts.verifyOnComplete ?? true },
      this.deps,
    );
    this.runs.set(this.key(slug, runId), run);
    run.start();
    return run.snapshot();
  }

  pause(slug: string, runId: string): void {
    this.runs.get(this.key(slug, runId))?.pause();
  }

  resume(slug: string, runId: string): void {
    const existing = this.runs.get(this.key(slug, runId));
    if (existing) {
      existing.resume();
      return;
    }
    // Not in memory (e.g. after an app restart): reconstruct from the persisted run-log.
    this.rehydrate(slug, runId);
  }

  /** Reconstruct an in-memory run from its persisted run-log + node outputs, then resume it. */
  private rehydrate(slug: string, runId: string): RunSnapshot {
    const loaded = loadTaskSpec(this.deps.workspaceRoot, slug);
    if (!loaded?.spec || !loaded.valid) {
      throw new Error(`Cannot resume "${slug}:${runId}": task.yaml is missing or invalid`);
    }
    const log = readRunLog(this.deps.workspaceRoot, slug, runId);
    if (log.length === 0) throw new Error(`Cannot resume "${slug}:${runId}": no run-log found`);
    const started = log.find((e) => e.kind === 'run-started');
    const startedEntry = started && started.kind === 'run-started' ? started : undefined;
    const run = new ActiveRun(
      loaded.spec,
      slug,
      runId,
      {
        orchestratorSessionId: startedEntry?.orchestratorSessionId,
        // The params the run started with (older logs did not record them → the spec defaults).
        params: resolveParams(loaded.spec, startedEntry?.params),
        verifyOnComplete: startedEntry?.verify ?? true,
      },
      this.deps,
    );
    run.hydrate(log, (nodeId) => readNodeOutput(this.deps.workspaceRoot, slug, runId, nodeId));
    this.runs.set(this.key(slug, runId), run);
    run.resumeFromHydrated();
    return run.snapshot();
  }

  async stop(slug: string, runId: string): Promise<void> {
    await this.runs.get(this.key(slug, runId))?.stop();
  }

  /**
   * Approve or reject a waiting approval gate. A run that is not in memory (app restarted while
   * it waited) is first rebuilt from its run-log, where the waiting gate was recorded.
   */
  decide(slug: string, runId: string, nodeId: string, decision: 'approved' | 'rejected', note?: string): void {
    let run = this.runs.get(this.key(slug, runId));
    if (!run) {
      this.rehydrate(slug, runId);
      run = this.runs.get(this.key(slug, runId))!;
    }
    run.decide(nodeId, decision, note);
  }

  /** RUN-08: how many runs held in memory are not terminal (the cloud runner is busy while one is). */
  activeRunCount(): number {
    let count = 0;
    for (const run of this.runs.values()) if (!isTerminalRunStatus(run.snapshot().status)) count++;
    return count;
  }

  /** True while some non-terminal run uses this session as its orchestrator. */
  hasActiveRunOn(orchestratorSessionId: string): boolean {
    for (const run of this.runs.values()) {
      const snap = run.snapshot();
      if (snap.orchestratorSessionId === orchestratorSessionId && !isTerminalRunStatus(snap.status)) return true;
    }
    return false;
  }

  /** True while the run is held in memory and not terminal (it can be paused, resumed or stopped live). */
  isActive(slug: string, runId: string): boolean {
    const snap = this.runs.get(this.key(slug, runId))?.snapshot();
    return !!snap && !isTerminalRunStatus(snap.status);
  }

  getRunState(slug: string, runId: string): RunSnapshot | null {
    return this.runs.get(this.key(slug, runId))?.snapshot() ?? null;
  }

  /** Await a run reaching a terminal state (completed/failed/stopped). */
  waitUntilSettled(slug: string, runId: string): Promise<RunSnapshot> {
    const run = this.runs.get(this.key(slug, runId));
    if (!run) return Promise.reject(new Error(`No active run ${slug}:${runId}`));
    return run.waitUntilSettled();
  }
}
