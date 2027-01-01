/**
 * AUT-2: what the form of a trigger asks for, one list for each kind of the catalogue, and how what was typed becomes a trigger. No React, no window.
 * The rules are the schema's (`TaskTrigger`), which the platform asks again; the form only says beside the right field what is missing.
 */
import {
  ALARM_TOOLS, AUTOMATION_DOCUMENT_KINDS, AUTOMATION_LIMITS, AUTOMATION_PHASES, AUTOMATION_WORK_ITEM_STATUSES, FIELDS_OF_EVENT, isRepositoryEventType, opsOf, partsOf, REPOSITORY_EVENT_TYPES,
  REPOSITORY_FILTERS_MAX, TASK_TRIGGER_LIMITS, TaskTrigger, TRIGGER_CATALOGUE, valuesOf, WORK_ITEM_TYPES,
  type RepositoryEventField, type RepositoryEventType, type RepositoryFilter, type RepositoryFilterOp, type TaskTriggerChoiceOf, type TaskTriggerType, type TriggerSystem,
} from '@nexgile/platform-client'
import { invalidPaths } from '../../../shell/errors'
import { DOCUMENT_KIND_KEYS, SYSTEM_NAMES } from '../../../shell/trigger-names'
import { ITEM_TYPE_KEYS, STATUS_KEYS } from '../../../specs/items/model'

export type PlaceName = 'projectId' | 'repositoryId' | 'trackerId' | 'roomId' | 'watchId'

interface About {
  name: string
  label: string
  hint?: string
}
/** Where it listens: one project, repository, tracker or channel of those that the person may open. */
export interface PlaceField extends About {
  kind: 'place'
  name: PlaceName
  of: TaskTriggerChoiceOf
  /** What to do when there is none yet. */
  none?: string
  /** AUT-3: the host is chosen first, and only its repositories are offered. */
  hasHosts?: true
}
/** One of what the chosen place has, or all of them (`any`). */
export interface OneField extends About {
  kind: 'one'
  of: TaskTriggerChoiceOf
  in: PlaceName
  any: string
}
/** Words that a person types; what the chosen place has already is offered beside them. */
export interface WordsField extends About {
  kind: 'words'
  of?: TaskTriggerChoiceOf
  in?: PlaceName
  isNeeded?: boolean
  placeholder?: string
  /** A comma is a part of the word: `Member, Mia`. */
  hasCommas?: boolean
}
/** Some of a few; none of them stands for all. */
export interface SetField extends About {
  kind: 'set'
  options: ReadonlyArray<{ value: string; key?: string; text?: string }>
  isNeeded?: boolean
}
export interface FlagField extends About {
  kind: 'flag'
}
export interface MinutesField extends About {
  kind: 'minutes'
}
/** The branches of releases beside the usual ones, as in Specs. */
export interface ReleasesField extends About {
  kind: 'releases'
}
/** AUT-3: rows of a field, a comparison and a value. */
export interface RulesField extends About {
  kind: 'rules'
}
/** AUT-3: only by people who may write to the repository. It is on until somebody switches it off. */
export interface WritersField extends About {
  kind: 'writers'
}
export type Field = PlaceField | OneField | WordsField | SetField | FlagField | MinutesField | ReleasesField | RulesField | WritersField

const project: PlaceField = { kind: 'place', name: 'projectId', of: 'projects', label: 'cloud.taskStarts.triggers.field.project' }
const tracker: PlaceField = { kind: 'place', name: 'trackerId', of: 'trackers', label: 'cloud.taskStarts.triggers.field.tracker', hint: 'cloud.taskStarts.triggers.field.trackerHint' }
const room: PlaceField = { kind: 'place', name: 'roomId', of: 'chat_rooms', label: 'cloud.taskStarts.triggers.field.room', hint: 'cloud.taskStarts.triggers.field.roomHint', none: 'cloud.taskStarts.triggers.noChannel' }
const words: WordsField = { kind: 'words', name: 'words', label: 'cloud.taskStarts.triggers.field.words', hint: 'cloud.taskStarts.triggers.field.wordsHint' }
const types: WordsField = { kind: 'words', name: 'types', of: 'ticket_types', in: 'trackerId', label: 'cloud.taskStarts.triggers.field.types', hint: 'cloud.taskStarts.triggers.field.typesHint' }
const kinds: SetField = { kind: 'set', name: 'kinds', label: 'cloud.taskStarts.triggers.field.kinds', hint: 'cloud.taskStarts.triggers.field.kindsHint', options: AUTOMATION_DOCUMENT_KINDS.map((value) => ({ value, key: DOCUMENT_KIND_KEYS[value] })) }
const phases: SetField = { kind: 'set', name: 'phases', label: 'cloud.taskStarts.triggers.field.phases', hint: 'cloud.taskStarts.triggers.field.phasesHint', options: AUTOMATION_PHASES.map((value) => ({ value, key: DOCUMENT_KIND_KEYS[value] })) }
const statuses = AUTOMATION_WORK_ITEM_STATUSES.map((value) => ({ value, key: STATUS_KEYS[value] }))
const spec: OneField = { kind: 'one', name: 'specId', of: 'specs', in: 'projectId', label: 'cloud.taskStarts.triggers.field.spec', any: 'cloud.taskStarts.triggers.field.specAny' }
const ofRepository: readonly Field[] = [
  { kind: 'place', name: 'repositoryId', of: 'repositories', label: 'cloud.taskStarts.triggers.field.repository', none: 'cloud.taskStarts.triggers.noRepository', hasHosts: true },
  { kind: 'rules', name: 'filters', label: 'cloud.taskStarts.triggers.field.rules' },
  { kind: 'writers', name: 'requireWriteAccess', label: 'cloud.taskStarts.triggers.field.writers' },
]

/** The fields of each kind, in the order in which they are asked. A test holds them against the catalogue's `filters`. */
export const FORMS: Readonly<Record<TaskTriggerType, readonly Field[]>> = {
  chat_message: [
    room,
    { ...words, label: 'cloud.taskStarts.triggers.field.messageWords', hint: 'cloud.taskStarts.triggers.field.messageWordsHint', isNeeded: true },
    { kind: 'flag', name: 'programs', label: 'cloud.taskStarts.triggers.field.programs', hint: 'cloud.taskStarts.triggers.field.programsHint' },
    { kind: 'flag', name: 'replies', label: 'cloud.taskStarts.triggers.field.replies' },
  ],
  chat_marked: [
    { ...room, of: 'chat_rooms_marks' },
    { kind: 'words', name: 'marks', label: 'cloud.taskStarts.triggers.field.marks', hint: 'cloud.taskStarts.triggers.field.marksHint', isNeeded: true, placeholder: ':bug:' },
    { ...words, hint: 'cloud.taskStarts.triggers.field.markedWordsHint' },
  ],
  number_watched: [{ kind: 'place', name: 'watchId', of: 'watched_numbers', label: 'cloud.taskStarts.triggers.field.watch', hint: 'cloud.taskStarts.triggers.field.watchHint', none: 'cloud.taskStarts.triggers.noWatch' }],
  alarm: [
    { ...project, of: 'alarms', label: 'cloud.taskStarts.triggers.field.alarmProject', hint: 'cloud.taskStarts.triggers.field.alarmProjectHint' },
    { kind: 'set', name: 'tools', label: 'cloud.taskStarts.triggers.field.tools', hint: 'cloud.taskStarts.triggers.field.toolsHint', options: ALARM_TOOLS.map((value) => (value === 'own' ? { value, key: 'cloud.taskStarts.triggers.ownTool' } : { value, text: SYSTEM_NAMES[value] })) },
    { kind: 'words', name: 'severities', of: 'severities', in: 'projectId', label: 'cloud.taskStarts.triggers.field.severities', hint: 'cloud.taskStarts.triggers.field.severitiesHint', placeholder: 'critical' },
    { kind: 'words', name: 'services', of: 'services', in: 'projectId', label: 'cloud.taskStarts.triggers.field.services', hint: 'cloud.taskStarts.triggers.field.servicesHint', placeholder: 'checkout' },
    { kind: 'words', name: 'environments', of: 'environments', in: 'projectId', label: 'cloud.taskStarts.triggers.field.environments', hint: 'cloud.taskStarts.triggers.field.environmentsHint', placeholder: 'production' },
    words,
    { kind: 'flag', name: 'onlyNew', label: 'cloud.taskStarts.triggers.field.onlyNew', hint: 'cloud.taskStarts.triggers.field.onlyNewHint' },
  ],
  ticket_labeled: [tracker, { kind: 'words', name: 'labels', of: 'ticket_labels', in: 'trackerId', label: 'cloud.taskStarts.triggers.field.ticketLabels', hint: 'cloud.taskStarts.triggers.field.ticketLabelsHint', isNeeded: true, placeholder: 'error' }, types, words],
  ticket_assigned: [tracker, { kind: 'words', name: 'people', of: 'ticket_people', in: 'trackerId', label: 'cloud.taskStarts.triggers.field.people', hint: 'cloud.taskStarts.triggers.field.peopleHint', hasCommas: true }, types, words],
  ticket_status: [
    tracker,
    { kind: 'words', name: 'to', of: 'ticket_statuses', in: 'trackerId', label: 'cloud.taskStarts.triggers.field.to', hint: 'cloud.taskStarts.triggers.field.toHint', isNeeded: true },
    { kind: 'words', name: 'from', of: 'ticket_statuses', in: 'trackerId', label: 'cloud.taskStarts.triggers.field.from', hint: 'cloud.taskStarts.triggers.field.fromHint' },
    types, words,
  ],
  code_push: [
    { kind: 'place', name: 'repositoryId', of: 'repositories', label: 'cloud.taskStarts.triggers.field.repository' },
    { kind: 'words', name: 'branches', label: 'cloud.taskStarts.triggers.field.branches', hint: 'cloud.taskStarts.triggers.field.branchesHint', placeholder: 'release/*' },
    { kind: 'releases', name: 'releaseBranches', label: 'cloud.taskStarts.triggers.field.releases', hint: 'cloud.taskStarts.triggers.field.releasesHint' },
    { kind: 'flag', name: 'linkedFilesOnly', label: 'cloud.taskStarts.triggers.field.linkedFilesOnly', hint: 'cloud.taskStarts.triggers.field.linkedFilesOnlyHint' },
    { ...project, label: 'cloud.taskStarts.triggers.field.pushProject', hint: 'cloud.taskStarts.triggers.field.pushProjectHint' },
  ],
  document_created: [project, kinds],
  document_edited: [project, kinds, { kind: 'minutes', name: 'quietMinutes', label: 'cloud.taskStarts.triggers.field.quietMinutes', hint: 'cloud.taskStarts.triggers.field.quietMinutesHint' }],
  knowledge_file_added: [project],
  knowledge_file_changed: [project],
  work_item_created: [project, { kind: 'words', name: 'labels', of: 'labels', in: 'projectId', label: 'cloud.taskStarts.triggers.field.labels', hint: 'cloud.taskStarts.triggers.field.labelsAnyHint' }, spec],
  work_item_labeled: [
    project,
    { kind: 'words', name: 'labels', of: 'labels', in: 'projectId', label: 'cloud.taskStarts.triggers.field.labels', hint: 'cloud.taskStarts.triggers.field.ticketLabelsHint', isNeeded: true },
    { kind: 'set', name: 'itemTypes', label: 'cloud.taskStarts.triggers.field.itemTypes', hint: 'cloud.taskStarts.triggers.field.itemTypesHint', options: WORK_ITEM_TYPES.map((value) => ({ value, key: ITEM_TYPE_KEYS[value] })) },
    spec,
    { kind: 'one', name: 'phaseId', of: 'phases', in: 'projectId', label: 'cloud.taskStarts.triggers.field.phase', any: 'cloud.taskStarts.triggers.field.phaseAny' },
  ],
  work_item_status: [
    project,
    { kind: 'set', name: 'to', label: 'cloud.taskStarts.triggers.field.to', isNeeded: true, options: statuses },
    { kind: 'set', name: 'from', label: 'cloud.taskStarts.triggers.field.from', hint: 'cloud.taskStarts.triggers.field.fromHint', options: statuses },
  ],
  feedback_created: [project, { kind: 'one', name: 'themeId', of: 'themes', in: 'projectId', label: 'cloud.taskStarts.triggers.field.theme', any: 'cloud.taskStarts.triggers.field.themeAny' }],
  test_case_created: [project],
  test_case_edited: [project, { kind: 'minutes', name: 'quietMinutes', label: 'cloud.taskStarts.triggers.field.quietMinutes', hint: 'cloud.taskStarts.triggers.field.quietMinutesHint' }],
  test_run_completed: [project, { kind: 'flag', name: 'failedOnly', label: 'cloud.taskStarts.triggers.field.failedOnly', hint: 'cloud.taskStarts.triggers.field.failedOnlyHint' }],
  bug_reported: [project],
  review_requested: [project, phases],
  phase_approved: [project, phases],
  phase_reopened: [project, phases],
  release_frozen: [project],
  ...(Object.fromEntries(REPOSITORY_EVENT_TYPES.map((type) => [type, ofRepository])) as Record<RepositoryEventType, readonly Field[]>),
}

/** The rows that a new form begins with: what is asked for most. Without a value a row narrows nothing. */
const FIRST_RULES: Readonly<Record<RepositoryEventType, readonly RepositoryFilter[]>> = {
  pr_opened: [{ field: 'base', op: 'equals', value: '' }],
  pr_updated: [{ field: 'base', op: 'equals', value: '' }],
  pr_merged: [{ field: 'base', op: 'equals', value: '' }],
  pr_draft: [{ field: 'base', op: 'equals', value: '' }],
  review_given: [{ field: 'result', op: 'one_of', value: '' }],
  comment_written: [{ field: 'text', op: 'contains', value: '' }],
  ci_finished: [{ field: 'result', op: 'one_of', value: 'failed' }, { field: 'branch', op: 'equals', value: '' }],
  release_published: [{ field: 'tag', op: 'starts_with', value: '' }],
  deployment_finished: [{ field: 'environment', op: 'equals', value: '' }, { field: 'result', op: 'one_of', value: '' }],
  issue_opened: [{ field: 'labels', op: 'one_of', value: '' }],
  issue_labeled: [{ field: 'labels', op: 'one_of', value: '' }],
}
export const rulesOf = (draft: Draft): readonly RepositoryFilter[] => (draft.values.filters as readonly RepositoryFilter[] | undefined) ?? []
const isFilled = (rule: RepositoryFilter): boolean => rule.value.trim() !== ''
/** How a field is compared at first: text by a part of it, a name as a whole. */
const firstOp = (type: RepositoryEventType, field: RepositoryEventField): RepositoryFilterOp => (valuesOf(type, field) || field === 'labels' ? 'one_of' : field === 'title' || field === 'text' ? 'contains' : 'equals')

/** One more row, about something that no other row asks for where there is such a field. */
export function withRule(draft: Draft): Draft {
  if (!isRepositoryEventType(draft.type) || rulesOf(draft).length >= REPOSITORY_FILTERS_MAX) return draft
  const fields = FIELDS_OF_EVENT[draft.type]
  const field = fields.find((one) => !rulesOf(draft).some((rule) => rule.field === one)) ?? fields[0]!
  return withValue(draft, 'filters', [...rulesOf(draft), { field, op: firstOp(draft.type, field), value: '' }])
}
/** A row with another field takes a comparison that the field has; a value of the few that a field can have is none of another one. */
export function changedRule(type: RepositoryEventType, rule: RepositoryFilter, to: Partial<RepositoryFilter>): RepositoryFilter {
  const next = { ...rule, ...to }
  if (next.field === rule.field) return next
  const isFew = valuesOf(type, next.field) !== null || valuesOf(type, rule.field) !== null
  return { field: next.field, op: opsOf(type, next.field).includes(next.op) && !isFew ? next.op : firstOp(type, next.field), value: isFew ? '' : next.value }
}
/** The values of a list, in the order in which the page shows them, whatever was ticked first. */
export function withOne(rule: RepositoryFilter, all: readonly string[], one: string, isTicked: boolean): RepositoryFilter {
  const ticked = new Set(partsOf(rule.value).map((part) => part.toLowerCase()))
  return { ...rule, value: all.filter((value) => (value === one ? isTicked : ticked.has(value))).join(',') }
}

export interface Releases {
  ofReleases: boolean
  patterns: readonly string[]
}
/** What stands in the form: the settings by their names; what is empty is left out of the trigger. */
export interface Draft {
  type: TaskTriggerType
  values: Readonly<Record<string, unknown>>
  /** What stands in a field of words and is none of them yet, by the field's name. */
  typed?: Readonly<Record<string, string>>
  /** AUT-3: the host of which the repositories are offered. It is no part of the trigger: the repository says it. */
  system?: TriggerSystem
}

/** The standards of the schema, such as the quiet minutes, stand in a new form already. */
export function newDraft(type: TaskTriggerType): Draft {
  if (isRepositoryEventType(type)) return { type, values: { filters: FIRST_RULES[type], requireWriteAccess: true } }
  return { type, values: FORMS[type].some((field) => field.kind === 'minutes') ? { quietMinutes: String(AUTOMATION_LIMITS.defaultQuietMinutes) } : {} }
}

export function draftOf(trigger: TaskTrigger): Draft {
  const { type, ...values } = trigger as TaskTrigger & Record<string, unknown>
  return { type, values: 'quietMinutes' in values ? { ...values, quietMinutes: String(values.quietMinutes) } : values }
}

/** A new value; another project or tracker takes what was chosen in the one before with it. */
export function withValue(draft: Draft, name: string, value: unknown): Draft {
  const values: Record<string, unknown> = { ...draft.values, [name]: value }
  if (draft.values[name] !== value) for (const field of FORMS[draft.type]) if ('in' in field && field.in === name && field.kind === 'one') delete values[field.name]
  return { ...draft, values }
}

/** Another host has other repositories. */
export function withSystem(draft: Draft, system: TriggerSystem): Draft {
  return draft.system === system ? draft : { ...draft, system, values: { ...draft.values, repositoryId: undefined } }
}

/** The words with some more: each once, whatever its capital letters, and no more than a filter holds. */
export function withWords(list: readonly string[], words: readonly string[]): string[] {
  const next = [...list]
  for (const word of words) {
    const one = word.trim().replace(/\s+/g, ' ')
    if (one && next.length < TASK_TRIGGER_LIMITS.values && !next.some((other) => other.toLowerCase() === one.toLowerCase())) next.push(one)
  }
  return next
}

/** What stands in a field of words now. What stands before a comma is a word, so a list that is pasted becomes as many. */
export function withTyped(draft: Draft, name: string, text: string): Draft {
  const field = FORMS[draft.type].find((one) => one.name === name)
  const parts = field?.kind === 'words' && !field.hasCommas ? text.split(',') : [text]
  const rest = parts.length > 1 ? parts.at(-1)!.trimStart() : text
  const list = (draft.values[name] as readonly string[] | undefined) ?? []
  const words = withWords(list, parts.slice(0, -1))
  return { ...draft, values: words.length > list.length ? { ...draft.values, [name]: words } : draft.values, typed: { ...draft.typed, [name]: rest } }
}

/** What stands in a field, or in every one of them, is a word now: so nothing that was typed is left out of what is saved or tried. */
export function settled(draft: Draft, name?: string): Draft {
  let now = draft
  for (const [field, text] of Object.entries(draft.typed ?? {})) {
    if (!text.trim() || (name !== undefined && field !== name)) continue
    const list = (now.values[field] as readonly string[] | undefined) ?? []
    now = { ...now, values: { ...now.values, [field]: withWords(list, [text]) }, typed: { ...now.typed, [field]: '' } }
  }
  return now
}

/** Only the branches of releases and the linked files are those of a project; without them a push needs none. */
export const needsProject = ({ type, values }: Draft): boolean => type !== 'code_push' || values.linkedFilesOnly === true || (values.releaseBranches as Releases | undefined)?.ofReleases === true
export const fieldsOf = (draft: Draft): readonly Field[] => FORMS[draft.type].filter((field) => field.name !== 'projectId' || needsProject(draft))

function cleaned(draft: Draft): Record<string, unknown> {
  const whole: Record<string, unknown> = { type: draft.type }
  for (const field of fieldsOf(draft)) {
    const value = draft.values[field.name]
    switch (field.kind) {
      case 'words':
      case 'set': {
        const list = (value as readonly string[] | undefined) ?? []
        if (list.length > 0) whole[field.name] = list
        break
      }
      case 'flag':
        if (value === true) whole[field.name] = true
        break
      case 'rules':
        whole[field.name] = rulesOf(draft).filter(isFilled)
        break
      case 'writers':
        whole[field.name] = value !== false
        break
      case 'minutes':
        // what is no number stays what it is, so that it is told beside the field
        whole[field.name] = /^\s*\d{1,9}\s*$/.test(String(value ?? '')) ? Number(value) : String(value ?? '')
        break
      case 'releases': {
        const releases = value as Releases | undefined
        if (releases && (releases.ofReleases || releases.patterns.length > 0)) whole[field.name] = { ofReleases: releases.ofReleases, patterns: releases.patterns }
        break
      }
      default:
        if (typeof value === 'string' && value) whole[field.name] = value
    }
  }
  return whole
}

const problemOf = (field: Field | undefined, isEmpty: boolean): string => {
  if (!field) return 'cloud.taskStarts.triggers.fieldProblem.other'
  if (field.name === 'roomId') return 'cloud.taskStarts.triggers.fieldProblem.room'
  if (field.kind === 'place') return field.name === 'repositoryId' ? 'cloud.taskStarts.triggers.fieldProblem.repository' : field.name === 'trackerId' ? 'cloud.taskStarts.triggers.fieldProblem.tracker' : 'cloud.taskStarts.triggers.fieldProblem.project'
  if (field.kind === 'minutes') return 'cloud.taskStarts.triggers.fieldProblem.minutes'
  if (isEmpty) return field.kind === 'set' ? 'cloud.taskStarts.triggers.fieldProblem.oneOf' : 'cloud.taskStarts.triggers.fieldProblem.word'
  if (field.name === 'marks') return 'cloud.taskStarts.triggers.fieldProblem.marks'
  return field.name === 'branches' || field.kind === 'releases' ? 'cloud.taskStarts.triggers.fieldProblem.branch' : 'cloud.taskStarts.triggers.fieldProblem.words'
}

/** The name of a row among the problems: `filters.2`. Rows without a value are no part of the trigger, so its numbers are not those of the page. */
export const ruleName = (row: number): string => `filters.${row}`
function rowOf(draft: Draft, number: unknown): number {
  const filled = rulesOf(draft).flatMap((rule, row) => (isFilled(rule) ? [row] : []))
  return filled[Number(number)] ?? 0
}
const ruleProblem = (draft: Draft, row: number): string => (rulesOf(draft)[row]?.op === 'pattern' ? 'cloud.taskStarts.triggers.fieldProblem.pattern' : 'cloud.taskStarts.triggers.fieldProblem.rule')

/** The trigger, or what is missing or cannot be used, by the name of its field. */
export function triggerOf(draft: Draft): { trigger: TaskTrigger; problems: null } | { trigger: null; problems: Readonly<Record<string, string>> } {
  const whole = cleaned(draft)
  const parsed = TaskTrigger.safeParse(whole)
  if (parsed.success) return { trigger: parsed.data, problems: null }
  const fields = fieldsOf(draft)
  const problems: Record<string, string> = {}
  for (const issue of parsed.error.issues) {
    const name = String(issue.path[0] ?? '')
    if (name === 'filters') {
      const row = rowOf(draft, issue.path[1])
      problems[ruleName(row)] ??= ruleProblem(draft, row)
      continue
    }
    problems[name] ??= problemOf(fields.find((field) => field.name === name), whole[name] === undefined)
  }
  return { trigger: null, problems }
}

/** What the platform said about a field when it refused: the place is gone, or closed for this person. */
export function refusedFields(error: unknown, draft: Draft): Readonly<Record<string, string>> | null {
  const named = invalidPaths(error).flatMap((path) => {
    const [, name, number] = /(?:^|\.)trigger\.(\w+)(?:\.(\d+))?/.exec(path) ?? []
    return name ? [{ name, number }] : []
  })
  if (named.length === 0) return null
  return Object.fromEntries(named.map(({ name, number }) => {
    if (name === 'filters') {
      const row = rowOf(draft, number)
      return [ruleName(row), ruleProblem(draft, row)]
    }
    const field = fieldsOf(draft).find((one) => one.name === name)
    return [name, field?.kind === 'place' || field?.kind === 'one' ? 'cloud.taskStarts.triggers.fieldProblem.notOpen' : problemOf(field, false)]
  }))
}

/** Whether something of a trigger can be narrowed at all, for the words above the fields. */
export const hasFilters = (type: TaskTriggerType): boolean => TRIGGER_CATALOGUE[type].filters.length > 0
