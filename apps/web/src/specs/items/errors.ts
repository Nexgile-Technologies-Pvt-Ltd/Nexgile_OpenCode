/**
 * The words for a failed work item call (SPC-10 step 7): the codes of step 6 (`specs.workItems.errors.*`, the keys
 * `ERROR_CODES` of `@nexgile/platform-client` names), the `conflict` reason `has_children` with the open sub-tasks,
 * a field whose value does not fit the item or its project, a field that the item's ticket sets (JSY-2), and SPC-16's sentences for everything else (`specsProblem`).
 */
import { WORK_ITEM_LIMITS } from '@nexgile/platform-client'
import { codeOf, detailString, invalidPaths, reasonOf, statusOf } from '../../shell/errors'
import { specsProblem, type SpecsProblem } from '../specs-errors'
import { limitWords } from '../refusal-words'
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

const LABELS: SpecsProblem = { key: 'specs.workItems.errors.labels', values: { count: WORK_ITEM_LIMITS.labelsPerItem, characters: WORK_ITEM_LIMITS.labelChars } }
const ASSIGNEE: SpecsProblem = { key: 'specs.workItems.errors.assignee' }
const PHASE: SpecsProblem = { key: 'specs.workItems.errors.phaseGone' }
/** What is wrong with a refused field, in its own words. The first of the fields that has words is said. */
const FIELD_WORDS: Readonly<Record<string, SpecsProblem>> = {
  title: { key: 'specs.workItems.errors.title', values: { count: WORK_ITEM_LIMITS.titleChars } },
  assigneeId: ASSIGNEE,
  dueDate: { key: 'specs.workItems.errors.dueBeforeStart' },
  parent: { key: 'specs.workItems.errors.parent' },
  phaseId: PHASE,
  labels: LABELS,
  requirementIds: { key: 'specs.workItems.errors.requirements' },
  waitsFor: { key: 'specs.workItems.errors.waitsFor' },
  url: { key: 'specs.workItems.errors.linkUrl' },
  // the same fields where many items change at once
  assignee: ASSIGNEE,
  phase: PHASE,
  labelsAdd: LABELS,
  labelsRemove: LABELS,
}

/** 422 `limit_reached`: which limit it is (`details.limit`), with its number. */
const LIMIT_WORDS: Readonly<Record<string, SpecsProblem>> = {
  dependencies_per_item: { key: 'specs.workItems.errors.limitDependencies', values: { max: WORK_ITEM_LIMITS.dependenciesPerItem } },
  links_per_item: { key: 'specs.workItems.errors.limitLinks', values: { max: WORK_ITEM_LIMITS.linksPerItem } },
  external_links_per_item: { key: 'specs.workItems.errors.limitExternalLinks', values: { max: WORK_ITEM_LIMITS.externalLinksPerItem } },
  labels_per_project: { key: 'specs.workItems.errors.limitLabels', values: { max: WORK_ITEM_LIMITS.labelsPerProject } },
}

/**
 * A purpose, or what is out of scope, that is refused for its length. The same fields are refused for a control
 * character too, which only the issue's own words tell apart (the schema's limit of characters, and of bytes).
 */
function sectionTooLong(error: unknown): boolean {
  const details = (error as { details?: unknown } | null)?.details
  return Array.isArray(details) && details.some((issue: { path?: unknown; message?: unknown } | null) => /\.(?:purpose|outOfScope)$/.test(String(issue?.path)) && /at most|<=/.test(String(issue?.message)))
}

export interface WorkItemProblem extends SpecsProblem {
  /** 409 `version_conflict`: the page offers "Reload and apply my change again". */
  conflict?: boolean
  /** 409 `conflict` `has_children`: the keys of the open sub-tasks canceling would cancel too. */
  children?: string[]
  /** 409 `conflict` `reworded` (WRK-3) or `changed_again` ("It still fits"): the line says something else by now, so the item is read again and the person decides anew. */
  isReworded?: boolean
}

function detailArray(error: unknown, key: string): string[] {
  const details = (error as { details?: unknown } | null)?.details
  const value = details && typeof details === 'object' && !Array.isArray(details) ? (details as Record<string, unknown>)[key] : undefined
  return Array.isArray(value) ? value.filter((v): v is string => typeof v === 'string') : []
}

/** For something that is taken away: somebody else took it away already, and that is what was wanted. Whether the item is there says the next read of it. */
export async function unlessGone(taken: Promise<unknown>): Promise<void> {
  try {
    await taken
  } catch (error) {
    if (codeOf(error) !== 'not_found') throw error
  }
}

/** WRK-3: somebody changed the words of the line that was ticked, or that a test was linked to. */
export const isReworded = (error: unknown): boolean => codeOf(error) === 'conflict' && reasonOf(error) === 'reworded'

export function workItemProblem(error: unknown): WorkItemProblem {
  const code = codeOf(error)
  if (code === 'dependency_cycle') {
    // SGN-5: the circle goes through requests to other projects, whose names say where
    const projects = detailArray(error, 'projects')
    if (projects.length > 0) return { key: 'specs.projectRequests.errors.circle', values: { projects: projects.join(', ') } }
  }
  if (code === 'set_in_tracker') {
    const key = detailString(error, 'key')
    return key ? { key: 'specs.workItems.ticket.setInJira', values: { tracker: trackerOfKey(key, detailString(error, 'tracker')), key } } : { key: 'specs.workItems.errors.setInJira' }
  }
  // an item that an agent builds is not deleted: the refusal names it, which that of a claim does not
  if (code === 'run_active') {
    const item = detailString(error, 'item')
    if (item) return { key: 'specs.workItems.errors.agentBuilds', values: { item } }
  }
  if (code && Object.hasOwn(WORK_ITEM_CODE_KEYS, code)) return { key: WORK_ITEM_CODE_KEYS[code]!, ...(code === 'version_conflict' ? { conflict: true } : {}) }
  if ((code === 'conflict' || statusOf(error) === 409) && reasonOf(error) === 'has_children') {
    const children = detailArray(error, 'children')
    return { key: 'specs.workItems.errors.hasChildren', values: { keys: children.join(', ') }, children }
  }
  if (isReworded(error)) return { key: 'specs.workItems.lines.reworded', isReworded: true }
  if (code === 'conflict' && reasonOf(error) === 'changed_again') return { key: 'specs.workItems.lines.changedAgain', isReworded: true }
  if (code === 'limit_reached') {
    const limit = detailString(error, 'limit')
    return limit && Object.hasOwn(LIMIT_WORDS, limit) ? LIMIT_WORDS[limit]! : (limitWords(error) ?? { key: 'specs.workItems.errors.limitReached' })
  }
  if (code === 'validation_failed') {
    const field = invalidPaths(error).flatMap((path) => path.split('.')).find((part) => Object.hasOwn(FIELD_WORDS, part))
    if (field) return FIELD_WORDS[field]!
    if (sectionTooLong(error)) return { key: 'specs.workItems.errors.section', values: { size: WORK_ITEM_LIMITS.sectionBytes / 1024 } }
  }
  return specsProblem(error)
}
