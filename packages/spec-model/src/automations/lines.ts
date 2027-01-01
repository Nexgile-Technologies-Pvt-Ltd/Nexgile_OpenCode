/**
 * LRN-1: **From idea to live code**, the six lines at the top of a project's Automations page, in the order of the work.
 * Each is one of the Recommended automations (recommended.ts) that a team switches on, one after the other:
 *
 * | Line | Recommended automation | Starts |
 * | --- | --- | --- |
 * | `sort` Sort new feedback | `triage-feedback` | when feedback arrives |
 * | `decide` Decide what to do with it | `decide-on-feedback` | each working day, for the themes that grew |
 * | `build` Build it | `build-it` | when somebody puts the label "build it" on a work item |
 * | `compare` Compare code and documents | `detect-code-drift` | when code is pushed, for each repository |
 * | `design` Keep the design in step | `requirements-and-design-in-step` | when requirements or a design were changed |
 * | `weekly` Weekly notes of what changed | `release-notes-each-friday` | Fridays at 16:00 (UTC) |
 *
 * An automation that a team made itself and that does the same (`doesTheSame`) is the line's automation too: it is switched
 * with it, and no second one is made. What does the same is told from what starts it and what it is to do, never from its
 * name.
 *
 * Pure and browser-safe.
 */
import type { RecommendedAutomationEntry } from './recommended.ts';

export const IDEA_TO_CODE_LINES = ['sort', 'decide', 'build', 'compare', 'design', 'weekly'] as const;
export type IdeaToCodeLine = (typeof IDEA_TO_CODE_LINES)[number];

/**
 * What a line may need before it can be switched on: a connected repository, one whose host tells us of pushes, a cloud
 * workspace with a repository of the project for the person who switches it on, and an AI connection the project's agent
 * can use.
 */
export const LINE_NEEDS = ['repository', 'pushes', 'workspace', 'ai'] as const;
export type LineNeed = (typeof LINE_NEEDS)[number];

export interface LineDefinition {
  /** How the page and the home call it: an automation that is made here has this name, so that nobody meets the same thing under two. */
  readonly name: string;
  readonly entryId: RecommendedAutomationEntry['id'];
  /** The limit of the month that switching it on proposes, in US dollars (for `compare`: for each repository). */
  readonly monthUsd: number;
  /** In the order in which they are said: the first that is missing. */
  readonly needs: readonly LineNeed[];
}

export const LINES: Readonly<Record<IdeaToCodeLine, LineDefinition>> = {
  sort: { name: 'Sort new feedback', entryId: 'triage-feedback', monthUsd: 20, needs: ['ai'] },
  decide: { name: 'Decide what to do with it', entryId: 'decide-on-feedback', monthUsd: 20, needs: ['ai'] },
  build: { name: 'Build it', entryId: 'build-it', monthUsd: 50, needs: ['repository', 'workspace'] },
  compare: { name: 'Compare code and documents', entryId: 'detect-code-drift', monthUsd: 30, needs: ['repository', 'pushes', 'ai'] },
  design: { name: 'Keep the design in step', entryId: 'requirements-and-design-in-step', monthUsd: 20, needs: ['ai'] },
  weekly: { name: 'Weekly notes of what changed', entryId: 'release-notes-each-friday', monthUsd: 10, needs: ['ai'] },
};

export const isIdeaToCodeLine = (id: string): id is IdeaToCodeLine => (IDEA_TO_CODE_LINES as readonly string[]).includes(id);

/** What of an automation says what it does. */
export interface LineAutomation {
  readonly recommendedId: string | null;
  readonly triggers: ReadonlyArray<{ readonly type: string } & Readonly<Record<string, unknown>>>;
  readonly action: { readonly type: string } & Readonly<Record<string, unknown>>;
  readonly restrictions: { readonly cloudTaskPermissionMode?: string | undefined };
}

type Trigger = LineAutomation['triggers'][number];

/** Whether an automation of the project agent may use a tool because its settings name it (Allow or Confirm). */
function names(action: LineAutomation['action'], tool: string): boolean {
  const policy = (action.tools as Record<string, unknown> | undefined)?.[tool];
  return policy === 'allow' || policy === 'confirm';
}

const asks = (a: LineAutomation): boolean => a.action.type === 'agent_prompt';
const follows = (a: LineAutomation, skill: string): boolean => asks(a) && a.action.skill === skill;
const startsOn = (a: LineAutomation, fires: (t: Trigger) => boolean): boolean => a.triggers.some(fires);

const SAME: Readonly<Record<IdeaToCodeLine, (a: LineAutomation) => boolean>> = {
  // every new item, not those of one theme alone
  sort: (a) => (follows(a, 'triage-feedback') || (asks(a) && names(a.action, 'triage_feedback'))) && startsOn(a, (t) => t.type === 'feedback_created' && t.themeId === undefined),
  decide: (a) => asks(a) && !a.action.skill && names(a.action, 'update_feedback_theme') && !names(a.action, 'triage_feedback') && startsOn(a, (t) => t.type === 'schedule'),
  // `safe` only reads, so it builds nothing
  build: (a) =>
    a.action.type === 'cloud_task' &&
    a.action.useTriggerWorkItem === true &&
    (a.restrictions.cloudTaskPermissionMode ?? 'safe') !== 'safe' &&
    startsOn(a, (t) => t.type === 'work_item_labeled' || t.type === 'work_item_created' || t.type === 'work_item_status'),
  compare: (a) => follows(a, 'detect-code-drift') && startsOn(a, (t) => t.type === 'code_push'),
  design: (a) => follows(a, 'requirements-and-design-in-step') && startsOn(a, (t) => t.type === 'document_edited'),
  weekly: (a) => follows(a, 'release-notes') && startsOn(a, (t) => t.type === 'schedule'),
};

/** Whether an automation is one of the line's: added from its Recommended automation, or made by hand to do the same. */
export function doesTheSame(line: IdeaToCodeLine, a: LineAutomation): boolean {
  return a.recommendedId === LINES[line].entryId || SAME[line](a);
}

/** The line an automation belongs to (null: none of the six). */
export function lineOf(a: LineAutomation): IdeaToCodeLine | null {
  return IDEA_TO_CODE_LINES.find((line) => a.recommendedId === LINES[line].entryId) ?? IDEA_TO_CODE_LINES.find((line) => SAME[line](a)) ?? null;
}

/** The repositories whose pushes start an automation. */
export const repositoriesOf = (a: Pick<LineAutomation, 'triggers'>): string[] =>
  a.triggers.flatMap((t) => (t.type === 'code_push' && typeof t.repositoryId === 'string' ? [t.repositoryId] : []));
