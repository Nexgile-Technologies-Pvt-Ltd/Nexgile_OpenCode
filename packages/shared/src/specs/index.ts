/**
 * Specs module (E5): feature and bugfix specs in `<projectRoot>/.nexgile/specs/<name>/`.
 */

export * from './types.ts';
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
  SPEC_AGENT_PROMPT_TAG,
  BUGFIX_AGENT_PROMPT_TAG,
  getSpecAgentPrompt,
  getBugfixAgentPrompt,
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
