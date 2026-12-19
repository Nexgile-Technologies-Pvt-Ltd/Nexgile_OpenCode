/**
 * Living feature documents (DOC-1, decision SD-1): a project document of kind `feature` says what one feature of the
 * product does today, so that someone who was not in the room could build it from that document alone. Specs stay the
 * changes (with their approvals, tasks and repository round trip); a spec names the features it changes, and when it
 * is finished ({@link specFinished}) the agent suggests the edits that bring each feature up to date (DOC-1.2).
 *
 * Pure and browser-safe: the web app and platform-api share it.
 */
import { flowPhases, isGatedFlow, type SpecFlow } from './flows.ts';
import type { SpecDocKind } from './types.ts';

/** Most live feature documents one project may hold. */
export const MAX_FEATURES_PER_PROJECT = 200;

/** Most features one spec may change. */
export const MAX_FEATURES_PER_SPEC = 20;

/** A feature document's sections, in order. */
export const FEATURE_SECTIONS: readonly string[] = ['Overview', 'Terminology', 'Requirements', 'Behaviour and rules', 'Out of scope'];

const SECTION_HINTS: Readonly<Record<string, string>> = {
  Overview: '_What the feature is for, who uses it and where it starts. Write it so that someone who was not in the room could build the feature as it works today._',
  Terminology: '_The words this feature uses, and what each one means here._',
  Requirements: '_What the feature does today, one requirement a line. Each finished spec that changes the feature adds or changes lines here._',
  'Behaviour and rules': '_How it behaves in each case: limits, errors, who may do what, and what happens at the edges._',
  'Out of scope': '_What the feature deliberately does not do._',
};

/** The Markdown a new feature document starts with: its title and the five sections, each with a line of guidance. */
export function newFeatureMarkdown(title: string): string {
  const heading = title.replace(/\s+/g, ' ').trim() || 'Untitled feature';
  const parts = [`# ${heading}\n`];
  for (const section of FEATURE_SECTIONS) parts.push(`## ${section}\n`, `${SECTION_HINTS[section]}\n`);
  return parts.join('\n');
}

/** A work item's status as stored (`work_items.status`: the category of a project's own status, WI-4). */
export type FinishItemStatus = 'backlog' | 'ready' | 'blocked' | 'in_progress' | 'in_review' | 'done' | 'canceled';

/** What {@link specFinished} reads of a spec's workflow (`workflow.json`). */
export interface FinishWorkflow {
  flow: SpecFlow;
  approvals: Partial<Record<SpecDocKind, unknown>>;
}

/**
 * Whether a spec is finished: every phase of its flow approved (a Quick spec has no gates) and every one of its work
 * items Done or Canceled, with at least one Done. A spec without work items, or whose items were all canceled, built
 * nothing yet, so it is not finished; a new Quick spec would otherwise count as finished the moment it is made.
 * `items` may hold each status once (the statuses a spec's items have) or once an item: only which occur matters.
 */
export function specFinished(workflow: FinishWorkflow, items: readonly { status: FinishItemStatus }[]): boolean {
  if (isGatedFlow(workflow.flow) && flowPhases(workflow.flow).some((phase) => !workflow.approvals[phase])) return false;
  return items.some((i) => i.status === 'done') && items.every((i) => i.status === 'done' || i.status === 'canceled');
}
