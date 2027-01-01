/**
 * Specs module (E5): feature and bugfix specs in `<projectRoot>/.nexgile/specs/<name>/`.
 */

export * from '@nexgile/spec-model';
export { buildStarterDocument } from '@nexgile/spec-model/starter-documents';
export {
  slugifySpecName,
  isValidSpecName,
  getSpecDir,
  listSpecs,
  loadSpec,
  specExists,
  nextAvailableSpecName,
  createSpec,
  deleteSpec,
  getSpecWorkflow,
  approveSpecPhase,
  reopenSpecPhase,
  bindSpecSession,
  findSpecForSession,
} from './storage.ts';
export {
  SPEC_CONTEXT_MAX_DOC_CHARS,
  SPEC_CONTEXT_MAX_TOTAL_CHARS,
  parseSpecMentions,
  formatSpecContext,
  resolveSpecMentions,
  type ResolvedSpecMentions,
} from './mentions.ts';
export {
  WORKFLOW_FILE,
  workflowStatePath,
  readWorkflowState,
  writeWorkflowState,
  locateSpecDocument,
  checkSpecWriteGate,
  type SpecGateResult,
} from './workflow-store.ts';
export { specRunSlug, buildSpecRunPlan, type SpecRunPlanInput, type SpecRunPlan } from './run-plan.ts';
