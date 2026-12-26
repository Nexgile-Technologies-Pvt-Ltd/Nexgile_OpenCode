/**
 * The words and rules of the page **What the tickets become** (JSY-1.2, docs/specs/jira.md), without React: what a person
 * changes before they save it, what is sent, how the numbers are said, and when the agent can be asked to import.
 * What each ticket becomes is decided and counted by the server.
 */
import { TRACKER_LIMITS, type Tracker, type TrackerGrouping, type TrackerMapping, type TrackerMappingView, type TrackerNumbers, type TrackerStatusTarget, type TrackerTypeTarget } from '@nexgile/platform-client'
import { codeOf, detailString, invalidFields } from '../../shell/errors'
import { STATUS_KEYS } from '../items/model'
import { projectSettingsPath } from '../paths'
import type { SpecsProblem } from '../specs-errors'
import { trackerProblem } from './model'

/** The page of one copied project, on the tab **Tickets**. */
export const mappingPath = (orgSlug: string, projectKey: string, trackerId: string): string => `${projectSettingsPath(orgSlug, projectKey, 'tickets')}?mapping=${encodeURIComponent(trackerId)}`
export const mappingAsked = (search: string): string | null => new URLSearchParams(search).get('mapping')

export type MappingDraft = Pick<TrackerMappingView, 'types' | 'statuses' | 'resolutions' | 'fields' | 'notChangedSince' | 'groupBy'>

export const draftOf = ({ types, statuses, resolutions, fields, notChangedSince, groupBy }: TrackerMappingView): MappingDraft => ({ types, statuses, resolutions, fields, notChangedSince, groupBy })

/** What is sent: every type, status and resolution with what it becomes, so that nothing of it is a proposal any more. */
export const mappingOf = (draft: MappingDraft): TrackerMapping => ({
  types: draft.types.map(({ id, name, to }) => ({ id, name, to })),
  statuses: draft.statuses.map(({ id, name, to }) => ({ id, name, to })),
  resolutions: draft.resolutions.map(({ name, dropped }) => ({ name, dropped })),
  fields: draft.fields,
  notChangedSince: draft.notChangedSince,
  groupBy: draft.groupBy,
})
export const differ = (a: MappingDraft, b: MappingDraft): boolean => JSON.stringify(mappingOf(a)) !== JSON.stringify(mappingOf(b))

export const TYPE_TARGET_KEYS: Readonly<Record<TrackerTypeTarget, string>> = {
  feature: 'specs.trackers.mapping.type.feature',
  story: 'specs.trackers.mapping.type.story',
  task: 'specs.trackers.mapping.type.task',
  bug: 'specs.trackers.mapping.type.bug',
  left_out: 'specs.trackers.mapping.leftOut',
}
/** A ticket that is done or was dropped gets no work item, which the state's own name does not say. */
export const STATUS_TARGET_KEYS: Readonly<Record<TrackerStatusTarget, string>> = { ...STATUS_KEYS, done: 'specs.trackers.mapping.status.done', canceled: 'specs.trackers.mapping.leftOut' }

export const GROUPING_KEYS: Readonly<Record<TrackerGrouping, string>> = { epic: 'specs.trackers.mapping.group.epic', component: 'specs.trackers.mapping.group.component' }

export const FIELD_NAMES = ['acceptance', 'estimate', 'requirement'] as const
export const MAPPED_FIELD_KEYS: Readonly<Record<(typeof FIELD_NAMES)[number], string>> = {
  acceptance: 'specs.trackers.mapping.fields.acceptance',
  estimate: 'specs.trackers.mapping.fields.estimate',
  requirement: 'specs.trackers.mapping.fields.requirement',
}

/** Those that tickets have, and those that none has: the second are put away, as a tracker often has very many. */
export function byUse<T extends { tickets: number }>(rows: readonly T[]): { used: T[]; unused: T[] } {
  return { used: rows.filter((row) => row.tickets > 0), unused: rows.filter((row) => row.tickets === 0) }
}

export interface NumberRow {
  name: 'propose' | 'imported' | 'done' | 'features' | 'old' | 'dropped' | 'type'
  key: string
  count: number
}
/** The numbers in the order they are read, each ticket in one of them. The first four are always there, zero or not. */
export function numberRows({ propose, imported, done, features, leftOut }: TrackerNumbers): NumberRow[] {
  const always: NumberRow[] = [
    { name: 'propose', key: 'specs.trackers.mapping.numbers.propose', count: propose },
    { name: 'imported', key: 'specs.trackers.mapping.numbers.imported', count: imported },
    { name: 'done', key: 'specs.trackers.mapping.numbers.done', count: done },
    { name: 'features', key: 'specs.trackers.mapping.numbers.features', count: features },
  ]
  const why: NumberRow[] = [
    { name: 'old', key: 'specs.trackers.mapping.numbers.old', count: leftOut.old },
    { name: 'dropped', key: 'specs.trackers.mapping.numbers.dropped', count: leftOut.dropped },
    { name: 'type', key: 'specs.trackers.mapping.numbers.type', count: leftOut.type },
  ]
  return [...always, ...why.filter((row) => row.count > 0)]
}

/** The sentence of a failed read or save of this page. With a `field` it belongs under the set's name. */
export function mappingProblem(error: unknown): SpecsProblem {
  const code = codeOf(error)
  if (code === 'version_conflict') return { key: 'specs.trackers.mapping.errors.changed' }
  if (code === 'limit_reached' && detailString(error, 'limit') === 'tracker_mapping_sets_per_org') return { key: 'specs.trackers.mapping.errors.setsFull', values: { max: TRACKER_LIMITS.mappingSets }, field: 'name' }
  if (code === 'conflict' && detailString(error, 'reason') === 'name_taken') return { key: 'specs.trackers.mapping.errors.nameTaken', field: 'name' }
  if (invalidFields(error).includes('mapping')) return { key: 'specs.trackers.mapping.errors.fieldGone' }
  return trackerProblem(error)
}

// ── the import ───────────────────────────────────────────────────────────────

/** The skill's catalogue source; the catalogue itself stays out of the web app. */
export const IMPORT_FROM_JIRA_SOURCE = 'builtin/import-from-jira'
/** The kill switches the button needs, all on. */
export const IMPORT_FLAGS = ['specs.agent_chat', 'specs.agent_writes', 'specs.agent_chat_skills', 'specs.agent_tracker_items'] as const

/** There is something to import once tickets are copied, also while the project is paused or disconnected. */
export const canImport = (tracker: Pick<Tracker, 'tickets'>): boolean => tracker.tickets > 0
