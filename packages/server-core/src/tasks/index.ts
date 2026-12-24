/**
 * @nexgile/server-core/tasks
 *
 * The Conductor — the in-process DAG runner for Tasks. Builds on the spec,
 * validation, and storage primitives in @nexgile/shared/tasks and the
 * SessionManager completion/output seams.
 */
export { TaskRunner } from './TaskRunner';
export { runTask, startWorkflow, runWorkflowCommand, listWorkflows, workflowRunDetail, WorkflowsDisabledError } from './workflows';
export type { WorkflowContext } from './workflows';
export { createTaskFromSpec, finishTaskOrchestrator, resolveCreateTaskProjectId } from './create-task';
export type { CreateTaskFromSpecResult, TaskOrchestratorSetupResult } from './create-task';
export type {
  ConductorSessionHost,
  TaskRunnerDeps,
  RunOptions,
  RunSnapshot,
  RunEvent,
  RunStatus,
  NodeRunStatus,
} from './TaskRunner';
