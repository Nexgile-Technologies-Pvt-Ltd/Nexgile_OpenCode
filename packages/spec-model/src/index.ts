/**
 * @nexgile/spec-model: the pure spec model shared by the desktop app, the web app and platform-api
 * (spec types, EARS, flows, the tasks.md format, starter documents, the workflow.json mapping and
 * the agent prompts). `@nexgile/shared/specs` re-exports everything here. The spec grammar is
 * `@nexgile/spec-model/grammar`, the steering front matter `@nexgile/spec-model/steering/front-matter`.
 */

export * from './types.ts';
export {
  SPEC_AGENT_PROMPT_TAG,
  BUGFIX_AGENT_PROMPT_TAG,
  getSpecAgentPrompt,
  getBugfixAgentPrompt,
  QUICK_SPEC_AGENT_PROMPT_TAG,
  getQuickSpecAgentPrompt,
  type SpecAgentPromptContext,
} from './spec-agent-prompt.ts';
export {
  EARS_PATTERNS,
  EARS_PROMPT_GUIDE,
  getEarsPattern,
  renderEars,
  parseEarsStatement,
  isEarsStatement,
  isStrictEars,
  parseRequirementsMd,
  lintEarsRequirements,
  buildRequirementsTemplate,
  type EarsPattern,
  type EarsPatternId,
  type EarsStatement,
  type AcceptanceCriterion,
  type Requirement,
  type ParsedRequirementsMd,
  type EarsLintIssue,
  type RequirementsTemplateInput,
} from './ears.ts';
export {
  BUGFIX_SECTIONS,
  BUGFIX_PROMPT_GUIDE,
  parseBugfixMd,
  validateBugfixMd,
  buildBugfixTemplate,
  buildBugfixDesignTemplate,
  buildBugfixTasksTemplate,
  type BugfixSectionId,
  type BugfixDocument,
  type BugfixIssue,
  type BugfixTemplateInput,
} from './bugfix.ts';
export {
  SPEC_FLOWS,
  SPEC_FLOW_LABELS,
  DESIGN_LEVEL_LABELS,
  TASKS_PROMPT_GUIDE,
  SpecGateError,
  isSpecFlow,
  defaultFlowForType,
  flowPhases,
  isGatedFlow,
  createWorkflowState,
  parseWorkflowState,
  currentPhase,
  isPhaseApproved,
  canWritePhase,
  approvePhase,
  reopenPhase,
  nextPhase,
  docKindForFile,
  gateBlockReason,
  buildDesignTemplate,
  buildPhasePrompt,
  buildQuickSpecPrompt,
  buildApprovalMessage,
  describeWorkflow,
  isApprovalReply,
  type SpecFlow,
  type DesignLevel,
  type PhaseApproval,
  type SpecWorkflowState,
  type PhasePromptInput,
} from './flows.ts';
export {
  analyzeRequirements,
  formatRequirementsAnalysis,
  buildAnalyzeRequirementsPrompt,
  type FindingCategory,
  type FindingSeverity,
  type RequirementsFinding,
  type RequirementsAnalysis,
} from './analyze.ts';
export {
  parseTasksMd,
  leafTasks,
  leavesOf,
  effectiveStatus,
  tasksProgress,
  leafDependencies,
  checkTaskDependencies,
  computeWaves,
  setTaskStatuses,
  clearTransientStatuses,
  selectRunnableTasks,
  taskNodeId,
  taskLabel,
  type SpecTaskStatus,
  type SpecTask,
  type ParsedTasksMd,
  type TaskProgress,
  type DependencyProblem,
} from './tasks-md.ts';
export {
  buildSyncFilesPrompt,
  parseSyncFilesReply,
  applySyncFiles,
  type SyncFilesVerdict,
  type SyncFilesResult,
} from './sync.ts';
export { buildStarterDocument } from './starter-documents.ts';
export { specMetaFromWorkflowState, specFlowFromMeta } from './spec-meta.ts';
