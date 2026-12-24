/**
 * task.yaml schema — the declarative DAG spec for Tasks (shown as "Workflows" in the app).
 *
 * A Task is an editable graph of nodes; each executing node is a child session
 * spawned by the in-process Conductor (see packages/server-core/src/tasks/).
 * This module is the single source of truth for the spec shape: Zod schemas +
 * the TypeScript types inferred from them + thin parse helpers.
 *
 * The Conductor EXECUTES:
 *  - `kind: 'session'` nodes wired by `depends_on` + `inputs` (with `${nodes.<id>.output[.field]}`
 *    / `${params.<name>}` references).
 *  - `when:` on any node — a guard expression (expressions.ts). False → the node is `skipped`.
 *  - `trigger:` on any node — how upstream results gate it (default `all_success`):
 *      all_success                 every dependency done; a skipped dependency skips the node
 *      none_failed_min_one_success no dependency failed and at least one done; all skipped → skipped
 *      one_success                 runs once one dependency is done; none done → skipped
 *      all_done                    runs once every dependency settled (done, failed or skipped)
 *    A failed dependency leaves an `all_success` node pending, so the run settles as failed.
 *  - `kind: 'route'` — no session. `routes: [{ when, to }]` are evaluated in order; the first
 *    match picks its `to` node(s), else `default`. Every other route target is `skipped`, and the
 *    skip spreads to dependents per their trigger rule (use `none_failed_min_one_success` on a
 *    join after a route). Output: the chosen node ids (`params.chosen`).
 *  - `loop: { until, max, else?, carry? }` on a session node (or `kind: 'loop'`) — the node is
 *    re-run in a fresh child session per iteration until `until` is true for the iteration's
 *    reply (`output`, `iteration` bound) or `max` iterations ran. `carry` is prepended to the next
 *    iteration's prompt with `${previous}` (last reply) and `${iteration}` filled in. When `max`
 *    is reached without `until`: with `else: <node>` the loop node is done (output = last reply,
 *    `params.exhausted = true`), the `else` node runs and every other dependent is skipped; without
 *    `else` the node fails. When `until` is met, the `else` node is skipped.
 *  - `kind: 'approval'` (or `approval: true` on a session node) — the run waits at the node
 *    (state `waiting`) until a person approves or rejects it in the Workflows view. Approve →
 *    the gate is done (a session node then runs). Reject → `on_reject: fail` (default) fails the
 *    node, `on_reject: skip` skips it; dependents follow their trigger rule. Both decisions are
 *    in the run log, so a waiting approval survives a restart.
 *  - `kind: 'map'` with `for_each` — one child session per item (`${item}`, `${index}` in the
 *    prompt), at most `max_parallel` at a time (default: the task's). `for_each` resolves a
 *    reference to a list (array param, JSON array, or one item per line / comma). Output: the
 *    item replies under headings; `params.items` is the list of replies. A failed item fails it.
 *  - `kind: 'aggregate'` with `aggregate:` — combines the outputs of its dependencies (a map
 *    dependency contributes each item reply): `concat` joins them; `vote` takes the most common
 *    answer (an `ANSWER: x` line, else the whole reply; ties → first seen); `majority` needs more
 *    than half to agree, else fails; `filter` keeps the inputs for which `keep` (an expression
 *    over `output`) is true, default non-empty; `synthesize` dispatches a session that merges
 *    them (`prompt` optional). `kind: 'synthesize'` / `kind: 'filter'` are shorthands.
 *
 * Other kinds (parallel, verify, judge, finally, orchestrator) run as session nodes.
 *
 * Design note: the architecture draft used BOTH `type:` and `kind:` for a
 * node's role. We consolidate on a single `kind` discriminant (cleaner, avoids
 * the dual-field footgun the doc itself warns about) and accept `type` as a
 * deprecated alias normalized onto `kind`.
 */
import { z } from 'zod';
import type { PermissionMode } from '../agent/mode-types.ts';

// ---------------------------------------------------------------------------
// Enumerations (exported so validators / UI can reuse them)
// ---------------------------------------------------------------------------

/** Permission modes a node session can run under (fixed set, mirrors agent/mode-types). */
export const PERMISSION_MODES = ['safe', 'ask', 'allow-all'] as const satisfies readonly PermissionMode[];

/** Node roles. See the module header for what the Conductor does with each. */
export const NODE_KINDS = [
  'session', 'orchestrator',
  'route', 'parallel', 'map', 'loop', 'approval',
  'synthesize', 'verify', 'judge', 'filter', 'aggregate', 'finally',
] as const;
export type NodeKind = (typeof NODE_KINDS)[number];

export const AGGREGATE_MODES = ['concat', 'vote', 'majority', 'filter', 'synthesize'] as const;
export type AggregateMode = (typeof AGGREGATE_MODES)[number];
export const REJECT_ACTIONS = ['fail', 'skip'] as const;
export const TRIGGER_RULES = ['all_success', 'none_failed_min_one_success', 'one_success', 'all_done'] as const;
export const PARAM_TYPES = ['string', 'number', 'boolean', 'enum', 'json', 'text'] as const;
export const OUTPUT_KINDS = ['param', 'artifact'] as const;
export const RETRY_WHEN = ['error', 'empty', 'invalid'] as const;
export const CACHE_MODES = ['pure', 'off'] as const;
export const TASK_RUNNERS = ['conduct', 'orchestrate'] as const;

// ---------------------------------------------------------------------------
// Repair (verification-loop) bounds — SINGLE SOURCE OF TRUTH.
// `max_iterations` caps how many times a FAIL verdict re-runs the repair frontier.
// Referenced by the schema (`max_iterations.max`), the runner (cap clamp + default),
// and the editor UI control so the three never drift.
// ---------------------------------------------------------------------------

/** Repair attempts allowed when a task omits `max_iterations`. */
export const DEFAULT_REPAIR_ATTEMPTS = 3;
/** Hard upper bound on `max_iterations` — a guardrail against runaway verify→repair loops. */
export const MAX_REPAIR_ATTEMPTS_CAP = 10;

// ---------------------------------------------------------------------------
// Primitive validators
// ---------------------------------------------------------------------------

/** Lowercase slug — used for task ids, node ids, and the on-disk folder name. */
export const SLUG_RE = /^[a-z0-9][a-z0-9-]*$/;
const slug = (label: string) =>
  z.string().regex(SLUG_RE, `${label} must be a lowercase slug (a-z, 0-9, hyphens; no leading hyphen)`);

/** Identifier — used for param / output names (allows underscores + caps). */
const IDENT_RE = /^[a-zA-Z_][a-zA-Z0-9_]*$/;
const ident = (label: string) =>
  z.string().regex(IDENT_RE, `${label} must be an identifier (letters, digits, underscore; no leading digit)`);

// ---------------------------------------------------------------------------
// Sub-schemas
// ---------------------------------------------------------------------------

/** An input binding: either a ref/template string, or { from, summarize }. */
export const InputRefSchema = z.union([
  z.string(),
  z.object({
    from: z.string().min(1),
    summarize: z.boolean().optional(),
  }),
]);

/** A declared node output handle (param/artifact split — parsed, deferred in v1). */
export const OutputDeclSchema = z.object({
  name: ident('output name'),
  kind: z.enum(OUTPUT_KINDS).optional(),
  type: z.string().optional(),
  enum: z.array(z.string()).optional(),
});

/** Bounded loop control (Loop-Until-Done). `max` is mandatory — an unbounded loop burns tokens forever. */
export const LoopSchema = z.object({
  until: z.string().min(1),
  max: z.number().int().positive(),
  else: z.string().optional(),
  carry: z.string().optional(),
});

/** One branch of a `route` node: the first branch whose `when` holds picks its `to` node(s). */
export const RouteBranchSchema = z.object({
  when: z.string().min(1),
  to: z.union([slug('route target'), z.array(slug('route target')).min(1)]),
});

export const RetrySchema = z.object({
  limit: z.number().int().min(0),
  backoff: z
    .object({
      base: z.number().positive().optional(),
      factor: z.number().positive().optional(),
      max: z.number().positive().optional(),
    })
    .optional(),
  when: z.enum(RETRY_WHEN).optional(),
});

export const TaskParamSchema = z.object({
  name: ident('param name'),
  /** What to fill in, shown at the field of the run form ("Paths, separated by commas"). */
  description: z.string().max(200).optional(),
  type: z.enum(PARAM_TYPES).optional(),
  default: z.unknown().optional(),
  enum: z.array(z.string()).optional(),
});

export const TaskDefaultsSchema = z.object({
  model: z.string().min(1).optional(),
  llmConnection: z.string().min(1).optional(),
  permissionMode: z.enum(PERMISSION_MODES).optional(),
});

// ---------------------------------------------------------------------------
// Node schema
// ---------------------------------------------------------------------------

const TaskNodeObject = z.object({
  id: slug('node id'),
  /** Board tile label; defaults to `id` when omitted. */
  title: z.string().min(1).optional(),
  /** Instruction dispatched to the node session (may contain ${…} refs). Required for `session` nodes. */
  prompt: z.string().optional(),
  kind: z.enum(NODE_KINDS).default('session'),

  // Session-native fields (wired straight into CreateSessionOptions).
  model: z.string().min(1).optional(),
  /** LLM connection slug that serves `model` — required for non-default (e.g. pi/*) models to resolve a backend. */
  llmConnection: z.string().min(1).optional(),
  permissionMode: z.enum(PERMISSION_MODES).optional(),
  labels: z.array(z.string()).optional(),
  status: z.string().optional(),

  // Edges + data flow.
  depends_on: z.array(slug('depends_on entry')).optional(),
  inputs: z.record(z.string(), InputRefSchema).optional(),
  outputs: z.array(OutputDeclSchema).optional(),

  // Control-flow (see the module header for the execution semantics).
  when: z.string().optional(),
  /** `route` nodes: ordered branches; the first match picks its targets. */
  routes: z.array(RouteBranchSchema).optional(),
  /** `route` nodes: target(s) when no branch matches. */
  default: z.union([slug('route default'), z.array(slug('route default')).min(1)]).optional(),
  /** `aggregate: filter`: keep an input when this expression (over `output`) is true. */
  keep: z.string().optional(),
  /** Approval gates: what a rejection does to the node (default `fail`). */
  on_reject: z.enum(REJECT_ACTIONS).optional(),
  trigger: z.enum(TRIGGER_RULES).optional(),
  replicas: z.number().int().positive().optional(),
  aggregate: z.enum(AGGREGATE_MODES).optional(),
  loop: LoopSchema.optional(),
  for_each: z.string().optional(),
  max_parallel: z.number().int().positive().optional(),
  retry: RetrySchema.optional(),
  /**
   * Session steps: seconds one attempt may run (each map item and loop iteration has its own).
   * Past it the turn is stopped and the step fails ("timed out"), retrying within `retry`. Without
   * it the Conductor's stall check applies (no agent activity for 15 minutes).
   */
  timeout: z.number().positive().optional(),
  cache: z.enum(CACHE_MODES).optional(),
  approval: z.boolean().optional(),
});

/**
 * Node schema with a legacy-alias preprocess: accept `type:` as a deprecated
 * alias for `kind:` (mapped only when `kind` is absent) and drop it, so the
 * draft yaml in the architecture doc (`type: orchestrator`) still parses.
 */
export const TaskNodeSchema = z.preprocess((raw) => {
  if (raw && typeof raw === 'object' && !Array.isArray(raw)) {
    const r = raw as Record<string, unknown>;
    if (r.kind === undefined && typeof r.type === 'string') {
      const { type: _legacyType, ...rest } = r;
      return { ...rest, kind: r.type };
    }
  }
  return raw;
}, TaskNodeObject);

// ---------------------------------------------------------------------------
// Task schema
// ---------------------------------------------------------------------------

export const TaskSpecSchema = z
  .object({
    id: slug('task id'),
    title: z.string().min(1),
    goal: z.string().min(1),
    /** Freeform rubric the orchestrator grades the final result against (verification gate). Falls back to `goal`. */
    acceptance_criteria: z.string().min(1).optional(),
    project: z.string().min(1).optional(),
    /** Working directory for the orchestrator and every child session. Absolute path; when
     *  omitted the orchestrator's own working directory (project/workspace default) is used and
     *  children inherit it at dispatch. */
    cwd: z.string().min(1).optional(),
    runner: z.enum(TASK_RUNNERS).default('conduct'),
    /** Source slugs enabled on the orchestrator and every child session (per-session enabled sources). */
    sources: z.array(z.string().min(1)).optional(),
    /** Skill slugs applied as context: dispatched child prompts carry [skill:slug] mentions, so the
     *  agent pipeline resolves each SKILL.md and blocks tools until it is read. */
    skills: z.array(z.string().min(1)).optional(),
    defaults: TaskDefaultsSchema.optional(),
    params: z.array(TaskParamSchema).optional(),
    /** Total (input+output) token budget across all node sessions; USD is a derived display only. */
    token_budget: z.number().int().positive().optional(),
    max_parallel: z.number().int().positive().optional(),
    /** Max repair attempts on a FAIL verdict (re-run the repair frontier). 0 disables repair;
     *  capped at MAX_REPAIR_ATTEMPTS_CAP. Omitted → runner uses DEFAULT_REPAIR_ATTEMPTS. */
    max_iterations: z.number().int().min(0).max(MAX_REPAIR_ATTEMPTS_CAP).optional(),
    nodes: z.array(TaskNodeSchema).min(1, 'A task must define at least one node'),
    /** Named task outputs → reference strings, e.g. { result: "${nodes.review.output}" }. */
    outputs: z.record(z.string(), z.string()).optional(),
  })
  .superRefine((spec, ctx) => {
    const seen = new Set<string>();
    spec.nodes.forEach((node, i) => {
      if (seen.has(node.id)) {
        ctx.addIssue({
          code: z.ZodIssueCode.custom,
          message: `Duplicate node id "${node.id}"`,
          path: ['nodes', i, 'id'],
        });
      }
      seen.add(node.id);
      const issue = (message: string, field: string) =>
        ctx.addIssue({ code: z.ZodIssueCode.custom, message, path: ['nodes', i, field] });
      const hasPrompt = !!node.prompt && node.prompt.trim() !== '';
      // Session nodes dispatch their prompt; they must carry one.
      if (node.kind === 'session' && !hasPrompt) {
        issue(`Node "${node.id}" is a session node and must have a non-empty prompt`, 'prompt');
      }
      if (node.kind === 'loop') {
        if (!node.loop) issue(`Node "${node.id}" is a loop node and needs a \`loop: { until, max }\` block`, 'loop');
        if (!hasPrompt) issue(`Node "${node.id}" is a loop node and must have a non-empty prompt`, 'prompt');
      }
      if (node.loop && !['session', 'loop'].includes(node.kind)) {
        issue(`Node "${node.id}": \`loop\` only applies to session or loop nodes`, 'loop');
      }
      if (node.kind === 'map') {
        if (!node.for_each || node.for_each.trim() === '') issue(`Node "${node.id}" is a map node and needs \`for_each\``, 'for_each');
        if (!hasPrompt) issue(`Node "${node.id}" is a map node and must have a per-item prompt`, 'prompt');
      }
      if (node.kind === 'route' && !node.routes?.length && !node.default) {
        issue(`Node "${node.id}" is a route node and needs \`routes\` or a \`default\``, 'routes');
      }
      if ((node.routes || node.default) && node.kind !== 'route') {
        issue(`Node "${node.id}": \`routes\` / \`default\` only apply to route nodes`, 'routes');
      }
      if (node.kind === 'aggregate' && !node.aggregate) {
        issue(`Node "${node.id}" is an aggregate node and needs \`aggregate: ${AGGREGATE_MODES.join('|')}\``, 'aggregate');
      }
    });
  });

// ---------------------------------------------------------------------------
// Inferred types
// ---------------------------------------------------------------------------

export type InputRef = z.infer<typeof InputRefSchema>;
export type OutputDecl = z.infer<typeof OutputDeclSchema>;
export type Loop = z.infer<typeof LoopSchema>;
export type RouteBranch = z.infer<typeof RouteBranchSchema>;
export type Retry = z.infer<typeof RetrySchema>;
export type TaskParam = z.infer<typeof TaskParamSchema>;
export type TaskDefaults = z.infer<typeof TaskDefaultsSchema>;
export type TaskNode = z.infer<typeof TaskNodeSchema>;
export type TaskSpec = z.infer<typeof TaskSpecSchema>;

// ---------------------------------------------------------------------------
// Helpers
// ---------------------------------------------------------------------------

/** A node's materialized dependency list (never undefined). */
export function nodeDeps(node: TaskNode): string[] {
  return node.depends_on ?? [];
}

/** A route node's targets: every branch's `to` plus the `default`, in declaration order, deduplicated. */
export function routeTargets(node: TaskNode): string[] {
  const out: string[] = [];
  const add = (v: string | string[] | undefined) => {
    for (const id of v === undefined ? [] : Array.isArray(v) ? v : [v]) if (!out.includes(id)) out.push(id);
  };
  for (const branch of node.routes ?? []) add(branch.to);
  add(node.default);
  return out;
}

/** How a node combines its upstream outputs, or undefined when it is not an aggregate. */
export function aggregateModeOf(node: TaskNode): AggregateMode | undefined {
  if (node.kind === 'aggregate') return node.aggregate;
  if (node.kind === 'synthesize') return 'synthesize';
  if (node.kind === 'filter') return 'filter';
  return undefined;
}

/** True for nodes the Conductor runs as a child session (vs. route / approval / map / deterministic aggregate). */
export function isSessionNode(node: TaskNode): boolean {
  if (node.kind === 'route' || node.kind === 'approval' || node.kind === 'map') return false;
  const mode = aggregateModeOf(node);
  if (mode && mode !== 'synthesize') return false;
  return true;
}

/** The board tile label for a node. */
export function nodeTitle(node: TaskNode): string {
  return node.title ?? node.id;
}

/** Parse an unknown value (parsed yaml/json) into a TaskSpec. */
export function parseTaskSpec(raw: unknown) {
  return TaskSpecSchema.safeParse(raw);
}
