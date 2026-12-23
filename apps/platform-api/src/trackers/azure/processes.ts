/**
 * JSY-4 (#1093): what the work items of Azure DevOps mean here, known before a person looks: a ready mapping for each of its
 * four processes (Agile, Scrum, CMMI, Basic). A process of the customer's own is made from one of them and keeps its types,
 * so it is found by the types and not by its name.
 *
 * - **A type** is known by its reference name, which stays when somebody gives it another name. One that the customer added
 *   is known by its category, which says on which board it is; tests, reviews of code and feedback are left out.
 * - **A state** is known by its category: a resolved one is in review, a removed one was dropped. Where that says too little
 *   the words decide, as for Jira (mapping.ts).
 * - **The version** goes up with each change of what is here, and the import shows it, so that support can see what was used.
 *
 * Sources (read on 23 December 2026): https://learn.microsoft.com/en-us/azure/devops/boards/work-items/guidance/choose-process,
 * https://learn.microsoft.com/en-us/azure/devops/boards/work-items/workflow-and-state-categories.
 */
import type { TrackerCategory, TrackerFieldRef, TrackerLevel, TrackerStatusTarget, TrackerTypeTarget, WorkItemPriority } from '@nexgile/platform-client'
import type { ReadyMapping } from '../client.ts'
import { nameKey, statusProposal } from '../mapping.ts'

const VERSION = 1
const TYPE = 'Microsoft.VSTS.WorkItemTypes.'

type Process = 'Agile' | 'Scrum' | 'CMMI' | 'Basic'
/** The type that only this process has; Basic has none, and its `Issue` is also one of Agile and CMMI. */
const KNOWN_BY: ReadonlyArray<readonly [string, Process]> = [['UserStory', 'Agile'], ['ProductBacklogItem', 'Scrum'], ['Requirement', 'CMMI'], ['Issue', 'Basic']]
/** Where the process keeps its estimate of a story. */
const ESTIMATE: Readonly<Record<Process, TrackerFieldRef>> = {
  Agile: { id: 'Microsoft.VSTS.Scheduling.StoryPoints', name: 'Story Points', kind: 'number' },
  Scrum: { id: 'Microsoft.VSTS.Scheduling.Effort', name: 'Effort', kind: 'number' },
  CMMI: { id: 'Microsoft.VSTS.Scheduling.Size', name: 'Size', kind: 'number' },
  Basic: { id: 'Microsoft.VSTS.Scheduling.Effort', name: 'Effort', kind: 'number' },
}
const ACCEPTANCE: TrackerFieldRef = { id: 'Microsoft.VSTS.Common.AcceptanceCriteria', name: 'Acceptance Criteria', kind: 'text' }

const TYPES: Readonly<Record<string, TrackerTypeTarget>> = {
  Epic: 'feature', Feature: 'feature',
  UserStory: 'story', ProductBacklogItem: 'story', Requirement: 'story', ChangeRequest: 'story',
  Bug: 'bug',
  Task: 'task', Impediment: 'task', Review: 'task',
  // a thing that may happen, which nobody builds
  Risk: 'left_out',
  TestCase: 'left_out', TestPlan: 'left_out', TestSuite: 'left_out', SharedStep: 'left_out', SharedParameter: 'left_out',
  CodeReviewRequest: 'left_out', CodeReviewResponse: 'left_out', FeedbackRequest: 'left_out', FeedbackResponse: 'left_out',
}
/** The first category that a type is in decides. */
const CATEGORIES: ReadonlyArray<readonly [string, TrackerTypeTarget]> = [
  ['Microsoft.HiddenCategory', 'left_out'], ['Microsoft.TestCaseCategory', 'left_out'], ['Microsoft.EpicCategory', 'feature'], ['Microsoft.FeatureCategory', 'feature'],
  ['Microsoft.BugCategory', 'bug'], ['Microsoft.RequirementCategory', 'story'], ['Microsoft.TaskCategory', 'task'],
]
/** Reasons with which a work item is closed or removed without being built, in the words of the four processes. */
const DROPPED = ['As Designed', 'Cannot Reproduce', 'Copied to Backlog', 'Cut', 'Deferred', 'Duplicate', 'Not a Bug', 'Obsolete', 'Out of Scope', 'Overtaken by Events', 'Rejected', 'Abandoned', 'Removed from the backlog', "Won't Fix"]
/** `Priority` is a number from 1 to 4 in each process. */
const PRIORITIES: Readonly<Record<string, WorkItemPriority>> = { '1': 'urgent', '2': 'high', '3': 'medium', '4': 'low' }

export interface AzureType {
  id: string
  name: string
  /** `Microsoft.VSTS.WorkItemTypes.Bug`. */
  reference: string
  /** Reference names of the categories it is in. */
  categories: readonly string[]
}
export interface AzureState {
  id: string
  name: string
  /** Azure DevOps' own: `Proposed`, `InProgress`, `Resolved`, `Completed` or `Removed`. */
  in: string | null
}

/** Azure DevOps' categories in the three that the tickets of every tracker have. */
export const CATEGORY_OF: Readonly<Record<string, TrackerCategory>> = { Proposed: 'todo', InProgress: 'doing', Resolved: 'doing', Completed: 'done', Removed: 'done' }
export const categoryOf = (own: string | null): TrackerCategory | null => (own !== null && Object.hasOwn(CATEGORY_OF, own) ? CATEGORY_OF[own]! : null)

function typeMeans(type: AzureType, process: Process | null): TrackerTypeTarget | null {
  const own = type.reference.startsWith(TYPE) ? type.reference.slice(TYPE.length) : ''
  // Basic plans with it; in the other processes it is something that stands in the way of the work
  if (own === 'Issue') return process === 'Basic' ? 'story' : 'task'
  return (Object.hasOwn(TYPES, own) ? TYPES[own] : CATEGORIES.find(([name]) => type.categories.includes(name))?.[1]) ?? null
}

function stateMeans(state: AzureState): TrackerStatusTarget {
  if (state.in === 'Removed') return 'canceled'
  if (state.in === 'Resolved') return 'in_review'
  const name = nameKey(state.name)
  // CMMI has it in progress for a requirement and resolved for a bug
  if (state.in === 'InProgress' && name === 'resolved') return 'in_review'
  if (state.in === 'Proposed' && name === 'approved') return 'ready'
  return statusProposal({ name: state.name, category: categoryOf(state.in) })
}

/** The level in the sense of Jira: a task of Azure DevOps stands on its own, and may be in a story. */
export const levelOf = (type: AzureType): TrackerLevel => (typeMeans(type, null) === 'feature' ? 'epic' : 'item')

export function readyMapping(types: readonly AzureType[], states: readonly AzureState[]): ReadyMapping {
  const process = KNOWN_BY.find(([own]) => types.some((t) => t.reference === TYPE + own))?.[1] ?? null
  return {
    name: process === null ? 'Azure DevOps' : `Azure DevOps ${process}`,
    version: VERSION,
    types: Object.fromEntries(types.flatMap((t) => {
      const to = typeMeans(t, process)
      return to === null ? [] : [[t.id, to]]
    })),
    statuses: Object.fromEntries(states.map((s) => [s.id, stateMeans(s)])),
    priorities: PRIORITIES,
    dropped: DROPPED,
    fields: { acceptance: ACCEPTANCE, estimate: process === null ? null : ESTIMATE[process] },
  }
}
