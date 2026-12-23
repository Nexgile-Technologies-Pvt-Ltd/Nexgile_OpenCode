/**
 * The words for a failed work item call (SPC-10 step 7): the codes of step 6 (`specs.workItems.errors.*`, the keys
 * `ERROR_CODES` of `@nexgile/platform-client` names), the `conflict` reason `has_children` with the open sub-tasks,
 * a refused task-owned field, a field that the item's ticket sets (JSY-2), and SPC-16's sentences for everything else (`specsProblem`).
 */
import { codeOf, detailString, reasonOf, statusOf } from '../../shell/errors'
import { specsProblem, type SpecsProblem } from '../specs-errors'
import { trackerOfKey } from '../trackers/words'

export const WORK_ITEM_CODE_KEYS: Readonly<Record<string, string>> = {
  version_conflict: 'specs.workItems.errors.versionConflict',
  dependency_cycle: 'specs.workItems.errors.dependencyCycle',
  blocked_reason_required: 'specs.workItems.errors.blockedReasonRequired',
  needs_person: 'specs.workItems.errors.needsPerson',
  assigned_to_other: 'specs.workItems.errors.assignedToOther',
  repository_not_connected: 'specs.workItems.errors.repositoryNotConnected',
  work_item_linked: 'specs.workItems.errors.workItemLinked',
}

export interface WorkItemProblem extends SpecsProblem {
  /** 409 `version_conflict`: the page offers "Reload and apply my change again". */
  conflict?: boolean
  /** 409 `conflict` `has_children`: the keys of the open sub-tasks canceling would cancel too. */
  children?: string[]
}

function detailArray(error: unknown, key: string): string[] {
  const details = (error as { details?: unknown } | null)?.details
  const value = details && typeof details === 'object' && !Array.isArray(details) ? (details as Record<string, unknown>)[key] : undefined
  return Array.isArray(value) ? value.filter((v): v is string => typeof v === 'string') : []
}

export function workItemProblem(error: unknown): WorkItemProblem {
  const code = codeOf(error)
  if (code === 'dependency_cycle') {
    // SGN-5: the circle goes through requests to other projects, whose names say where
    const projects = detailArray(error, 'projects')
    if (projects.length > 0) return { key: 'specs.projectRequests.errors.circle', values: { projects: projects.join(', ') } }
  }
  if (code === 'set_in_tracker') {
    const key = detailString(error, 'key')
    return key ? { key: 'specs.workItems.ticket.setInJira', values: { tracker: trackerOfKey(key), key } } : { key: 'specs.workItems.errors.setInJira' }
  }
  if (code && Object.hasOwn(WORK_ITEM_CODE_KEYS, code)) return { key: WORK_ITEM_CODE_KEYS[code]!, ...(code === 'version_conflict' ? { conflict: true } : {}) }
  if ((code === 'conflict' || statusOf(error) === 409) && reasonOf(error) === 'has_children') {
    const children = detailArray(error, 'children')
    return { key: 'specs.workItems.errors.hasChildren', values: { keys: children.join(', ') }, children }
  }
  if (code === 'limit_reached') return { key: 'specs.workItems.errors.limitReached' }
  return specsProblem(error)
}
