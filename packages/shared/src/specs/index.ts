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
export { SPEC_AGENT_PROMPT_TAG, getSpecAgentPrompt, type SpecAgentPromptContext } from './spec-agent-prompt.ts';
