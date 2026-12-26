/**
 * Specs (E5): structured feature and bugfix specifications that live in the
 * project's `.nexgile/specs/<name>/` folder (the Nexgile equivalent of Kiro specs).
 *
 *   <projectRoot>/.nexgile/specs/<name>/
 *     ├── requirements.md   (feature specs)   or   bugfix.md   (bugfix specs)
 *     ├── design.md
 *     └── tasks.md          (numbered checkbox tasks: `- [ ] 1. …`, `- [x] 1.1 …`)
 *
 * Pure types only: safe to import from the renderer.
 */

import type { DesignLevel, SpecFlow, SpecWorkflowState } from './flows.ts';

/** A feature spec starts from requirements; a bugfix spec starts from a bug analysis. */
export type SpecType = 'feature' | 'bugfix';

export const SPEC_TYPES: readonly SpecType[] = ['feature', 'bugfix'] as const;

/** One spec document, named after its file (`<kind>.md`). */
export type SpecDocKind = 'requirements' | 'bugfix' | 'design' | 'tasks';

/** File name of each spec document. */
export const SPEC_DOC_FILE_NAMES: Record<SpecDocKind, string> = {
  requirements: 'requirements.md',
  bugfix: 'bugfix.md',
  design: 'design.md',
  tasks: 'tasks.md',
};

/** The documents of a spec of each type, in workflow order. */
export const SPEC_DOC_KINDS_BY_TYPE: Record<SpecType, readonly SpecDocKind[]> = {
  feature: ['requirements', 'design', 'tasks'],
  bugfix: ['bugfix', 'design', 'tasks'],
};

export interface SpecDocInfo {
  kind: SpecDocKind;
  /** e.g. `requirements.md` */
  fileName: string;
  /** Absolute path of the document (whether or not it exists yet) */
  path: string;
  exists: boolean;
  /** Last modification time (ms), when the document exists */
  updatedAt?: number;
}

/** Checkbox count of tasks.md: `- [x]` done out of all `- [ ]` / `- [x]` items. */
export interface SpecTaskProgress {
  done: number;
  total: number;
}

export interface SpecSummary {
  /** Folder name under `.nexgile/specs/` (the spec's id) */
  name: string;
  type: SpecType;
  /** Absolute path of the spec folder */
  path: string;
  /** The spec's documents for its type, in workflow order */
  docs: SpecDocInfo[];
  /** Latest modification time (ms) of the folder or any of its documents */
  updatedAt: number;
  taskProgress: SpecTaskProgress;
  /** First paragraph of the first document's introduction, when there is one */
  description?: string;
  /** Workflow and approval gates (E5-2), from the spec's workflow.json; absent for specs without one */
  workflow?: SpecWorkflowState;
}

export interface SpecDetail extends SpecSummary {
  /** Contents of the documents that exist, by kind */
  contents: Partial<Record<SpecDocKind, string>>;
  /** The correctness properties in properties.md and their test results (E5-9), when the file exists */
  propertyTests?: PropertyTestEntry[];
}

/** A property-based test's result as properties.md records it (E5-9, KR-77). */
export type PropertyTestStatus = 'passed' | 'failed' | 'not_testable' | 'not_run';

/** One correctness property of a spec, as properties.md records it now (the agent fills in Test and Status). */
export interface PropertyTestEntry {
  /** `P1.2` for requirement 1, criterion 2 */
  id: string;
  criterion: string;
  /** The universally quantified statement the test checks */
  statement: string;
  /** Where the test is (file and test name), once written */
  test: string | null;
  status: PropertyTestStatus;
  /** What the Status line says beyond the status itself (a counterexample, a reason) */
  detail: string | null;
}

/** `specs:preparePropertyTests` result (E5-9): properties.md is written, and the agent turn's prompt. */
export interface SpecPropertyTestsPrepared {
  /** properties.md, relative to the project root */
  propertiesFile: string;
  /** requirements.md or bugfix.md */
  sourceFile: string;
  /** Number of properties (one per acceptance criterion) */
  count: number;
  /** The property-based testing library for the project, e.g. fast-check */
  library: string;
  language: string;
  /** Whether the library is already a dependency of the project */
  installed: boolean;
  /** The message that asks the agent to write and run the tests */
  prompt: string;
}

export interface CreateSpecOptions {
  /** Short description of the feature or bug, written into the starter documents */
  description?: string;
  /** Workflow (E5-2): defaults to requirements-first (feature) or bugfix (bug) */
  flow?: SpecFlow;
  /** Design-First: High-Level or Low-Level design */
  designLevel?: DesignLevel;
  /** The chat session that writes the spec */
  sessionId?: string;
}

/** `specs:approvePhase` result (E5-2). */
export interface SpecPhaseApprovalResult {
  /** The spec after the approval */
  spec: SpecDetail | null;
  /** Message for the spec's chat: the approval and what to write next */
  message: string;
  /** The chat session bound to the spec (workflow.json), when there is one */
  sessionId?: string;
}

/** `specs:runTasks` input (E5-7): one task, or every unfinished task ("Run all Tasks"). */
export interface SpecRunTasksInput {
  /** Task id from tasks.md ("2" or "2.1"); a parent runs its unfinished sub-tasks */
  taskId?: string;
  /** Run optional (`- [ ]*`) tasks too */
  includeOptional?: boolean;
  /** Working directory whose project root has the spec (the active session's) */
  workingDirectory?: string;
}

/** `specs:runTasks` result: the Conductor run and its parallel waves. */
export interface SpecRunTasksResult {
  runId: string;
  /** The Conductor task (`spec-<name>`) and its orchestrator session */
  slug: string;
  orchestratorSessionId: string;
  /** Task ids per wave: the tasks of a wave run in parallel */
  waves: string[][];
  taskIds: string[];
}

/** `specs:syncFiles` ack (E5-6): the check runs in the background in a read-only session. */
export interface SpecSyncFilesStarted {
  /** The session that checks the code; null when every task is already done */
  sessionId: string | null;
}

/**
 * `specs:taskStopped` push: a Pre Task Execution hook stopped a task before its session started
 * (E7-4), or a running task failed (it stalled, errored, asked for input or gave up).
 */
export interface SpecTaskStoppedEvent {
  specName: string;
  taskId: string;
  taskTitle?: string;
  /** Why: the hook's name, exit code and output, or the step's failure reason. */
  reason: string;
  /** `hook` (default, older servers): never started; `failed`: it ran and failed. */
  kind?: 'hook' | 'failed';
}

/** `specs:synced` push: what a Sync Files check found and ticked in tasks.md. */
export interface SpecSyncFilesResult {
  specName: string;
  sessionId: string;
  /** Task ids newly marked done (rolled-up parents included) */
  marked: string[];
  /** Task ids the agent found partly implemented (left unticked) */
  partial: string[];
  /** Evidence or what is missing, per task id */
  notes: Record<string, string>;
  /** Set when the check failed (no answer, stopped, timed out) */
  error?: string;
}

/** `specs:list` result: the project root the specs were read from, and its specs. */
export interface SpecsListResult {
  /** The folder `.nexgile/` lives in (session working directory, workspace default or workspace folder) */
  projectRoot: string;
  /** `<projectRoot>/.nexgile/specs`, with the platform's separators (for display) */
  specsDir?: string;
  /** No project folder was found: the specs live in the workspace's own folder */
  isWorkspaceFolder?: boolean;
  specs: SpecSummary[];
  /** The folder asked for is no longer there: these are the default folder's specs */
  folderMissing?: boolean;
}

/** `specs:create` input. */
export interface CreateSpecInput {
  /** Free-form name; the folder name is its slug */
  name: string;
  type: SpecType;
  description?: string;
  /** Workflow (E5-2); defaults by type */
  flow?: SpecFlow;
  /** Design-First: High-Level or Low-Level design */
  designLevel?: DesignLevel;
  /** Working directory whose project root gets the spec (the active session's) */
  workingDirectory?: string;
}
