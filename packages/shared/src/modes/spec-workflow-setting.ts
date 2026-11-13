/**
 * Spec mode's default workflow (Coding Agent #366, `specDefaultWorkflow`; `src/core/environment/specWorkflow.ts`):
 * the setting, and the per-turn "# Spec Workflow" block that names it to Spec mode, whose
 * instructions use it for a new feature spec when the user's message names no workflow.
 */

export type SpecDefaultWorkflow = 'ask' | 'requirements-first' | 'design-first' | 'quick';

export const SPEC_DEFAULT_WORKFLOWS: readonly SpecDefaultWorkflow[] = ['ask', 'requirements-first', 'design-first', 'quick'];

export function isSpecDefaultWorkflow(value: unknown): value is SpecDefaultWorkflow {
  return typeof value === 'string' && (SPEC_DEFAULT_WORKFLOWS as readonly string[]).includes(value);
}

const WORKFLOW_LABEL: Record<Exclude<SpecDefaultWorkflow, 'ask'>, string> = {
  'requirements-first': 'Requirements-First',
  'design-first': 'Design-First',
  quick: 'Quick',
};

/**
 * The block, verbatim: nothing in any other mode, nor while the setting is "ask" or unset (then
 * the agent recommends a workflow and asks). Per turn, not in the system prompt, so a change
 * applies to a running chat.
 */
export function formatSpecWorkflowSection(mode: string, workflow: unknown): string {
  if (mode !== 'spec' || typeof workflow !== 'string' || !Object.hasOwn(WORKFLOW_LABEL, workflow)) return '';
  const label = WORKFLOW_LABEL[workflow as keyof typeof WORKFLOW_LABEL];
  return `# Spec Workflow\nDefault spec workflow: ${label}, from the user's settings. Use it for a new feature spec when the user's message names no workflow; a defect is still a Bugfix spec.`;
}
