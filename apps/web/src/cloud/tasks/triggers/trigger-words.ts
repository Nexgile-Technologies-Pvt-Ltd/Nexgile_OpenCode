/**
 * AUT-2: a trigger of a task in words: what it is, what it is narrowed by, and why a run began or an event would not have started one. No React, no window.
 *
 * What a person typed or a tool sent stands as it is, between quotation marks where it is a word of somebody else.
 */
import { isRepositoryEventType, isRepositoryTrigger, type ShownTaskTrigger, type TaskMessageTrigger, type TaskTrigger, type TaskTriggerCheck, type TaskTriggerLook, type TaskTriggerProblem, type TaskTriggerSource, type TaskTriggerType, type TriggerSystem, type WorkItemStatus, type WorkItemType } from '@nexgile/platform-client'
import { formatDateTimeRange, formatList, formatNumber } from '../../../format'
import { DOCUMENT_KIND_KEYS, SYSTEM_NAMES, TRIGGER_NAMES } from '../../../shell/trigger-names'
import { ITEM_TYPE_KEYS, STATUS_KEYS } from '../../../specs/items/model'
import { eventWords, type HasRules, isHost, isNamedByResult, repositoryCheckWords, repositoryFilterWords } from './repository-words'

export type Translate = (key: string, values?: Record<string, unknown>) => string

/** The same with the name of the tool in it, where the trigger hears from one only. */
const NAMES_WITH_SYSTEM: Readonly<Partial<Record<TaskTriggerType, string>>> = {
  chat_message: 'cloud.taskStarts.triggers.name.chatMessageOf',
  chat_marked: 'cloud.taskStarts.triggers.name.chatMarkedOf',
  alarm: 'cloud.taskStarts.triggers.name.alarmOf',
  ticket_labeled: 'cloud.taskStarts.triggers.name.ticketLabeledOf',
  ticket_assigned: 'cloud.taskStarts.triggers.name.ticketAssignedOf',
  ticket_status: 'cloud.taskStarts.triggers.name.ticketStatusOf',
}

const isType = (type: string): type is TaskTriggerType => Object.hasOwn(TRIGGER_NAMES, type)

/**
 * "An alarm of Grafana", "A label is added to a work item", "On GitLab: a pipeline failed". One of a later version is only called a start.
 * `trigger`: what it is narrowed by, because the one result that checks shall have stands in the name.
 */
export function triggerName(type: string, t: Translate, system: TriggerSystem | null = null, trigger: TaskTrigger | HasRules | null = null): string {
  if (!isType(type)) return t('cloud.taskStarts.triggers.name.other')
  if (isRepositoryEventType(type) && isHost(system)) return t('cloud.taskStarts.triggers.name.onHost', { system: SYSTEM_NAMES[system], event: eventWords(type, system, trigger && 'filters' in trigger ? trigger : null, t) })
  const withSystem = NAMES_WITH_SYSTEM[type]
  return system && withSystem ? t(withSystem, { system: SYSTEM_NAMES[system] }) : t(TRIGGER_NAMES[type])
}

const isSystem = (tool: string): tool is TriggerSystem => Object.hasOwn(SYSTEM_NAMES, tool)

/** The one tool that a trigger hears from: that of its tracker, its channel or its repository, or the only one of an alarm's filter. */
export function systemOf(trigger: TaskTrigger | null, source: TaskTriggerSource | null): TriggerSystem | null {
  if (trigger?.type === 'alarm') return trigger.tools?.length === 1 && isSystem(trigger.tools[0]!) ? trigger.tools[0]! : null
  return trigger && ('trackerId' in trigger || 'roomId' in trigger || isRepositoryTrigger(trigger)) ? (source?.system ?? null) : null
}

const PHRASES: Readonly<Record<string, string>> = {
  tools: 'cloud.taskStarts.triggers.filter.tools',
  severities: 'cloud.taskStarts.triggers.filter.severities',
  services: 'cloud.taskStarts.triggers.filter.services',
  environments: 'cloud.taskStarts.triggers.filter.environments',
  words: 'cloud.taskStarts.triggers.filter.words',
  marks: 'cloud.taskStarts.triggers.filter.marks',
  labels: 'cloud.taskStarts.triggers.filter.labels',
  types: 'cloud.taskStarts.triggers.filter.types',
  itemTypes: 'cloud.taskStarts.triggers.filter.types',
  people: 'cloud.taskStarts.triggers.filter.people',
  to: 'cloud.taskStarts.triggers.filter.to',
  from: 'cloud.taskStarts.triggers.filter.from',
  branches: 'cloud.taskStarts.triggers.filter.branches',
  releaseBranches: 'cloud.taskStarts.triggers.filter.releaseBranches',
  kinds: 'cloud.taskStarts.triggers.filter.kinds',
  phases: 'cloud.taskStarts.triggers.filter.kinds',
  specId: 'cloud.taskStarts.triggers.filter.spec',
  phaseId: 'cloud.taskStarts.triggers.filter.phase',
  themeId: 'cloud.taskStarts.triggers.filter.theme',
}
/** Words of somebody else, which stand between quotation marks. */
const QUOTED = new Set(['words', 'labels'])

/** A value as a person knows it: `in_progress` is "In progress" in a work item, and stays what it is in a ticket. */
function valueName(type: string, filter: string, value: string, t: Translate): string {
  // as chat programs write it, for whoever knows it by its name alone
  if (filter === 'marks') return `:${value}:`
  if (filter === 'tools') return isSystem(value) ? SYSTEM_NAMES[value] : t('cloud.taskStarts.triggers.ownTool')
  const names: Readonly<Record<string, string>> | null =
    filter === 'kinds' || filter === 'phases' ? DOCUMENT_KIND_KEYS
    : filter === 'itemTypes' ? (ITEM_TYPE_KEYS satisfies Record<WorkItemType, string>)
    : type === 'work_item_status' && (filter === 'to' || filter === 'from') ? (STATUS_KEYS satisfies Record<WorkItemStatus, string>)
    : null
  if (names) return Object.hasOwn(names, value) ? t(names[value]!) : value
  return QUOTED.has(filter) ? t('cloud.taskStarts.triggers.quoted', { text: value }) : value
}

const either = (values: readonly string[]): string => formatList(values, { type: 'disjunction' })
const phrase = (type: string, filter: string, values: readonly string[], t: Translate): string =>
  t(PHRASES[filter]!, { values: either(values.map((value) => valueName(type, filter, value, t))) })

/** What a trigger is narrowed by, each in a few words, in the order of its form. `about`: the names of the ids in it. */
export function filterWords(trigger: TaskTrigger, about: Readonly<Record<string, string>>, t: Translate, system: TriggerSystem | null = null): string[] {
  if (isRepositoryTrigger(trigger)) return repositoryFilterWords(trigger, system, t)
  const said: string[] = []
  for (const [filter, value] of Object.entries(trigger)) {
    if (value === undefined || value === false || filter === 'type' || filter === 'repositoryId' || filter === 'trackerId' || filter === 'projectId' || filter === 'roomId' || filter === 'watchId') continue
    if (filter === 'programs') said.push(t('cloud.taskStarts.triggers.filter.programs'))
    else if (filter === 'replies') said.push(t('cloud.taskStarts.triggers.filter.replies'))
    else if (filter === 'onlyNew') said.push(t('cloud.taskStarts.triggers.filter.onlyNew'))
    else if (filter === 'failedOnly') said.push(t('cloud.taskStarts.triggers.filter.failedOnly'))
    else if (filter === 'linkedFilesOnly') said.push(t('cloud.taskStarts.triggers.filter.linkedFilesOnly'))
    else if (filter === 'quietMinutes') said.push(t('cloud.taskStarts.triggers.filter.quietMinutes', { count: value as number, number: formatNumber(value as number) }))
    else if (filter === 'releaseBranches') {
      const { ofReleases, patterns } = value as { ofReleases: boolean; patterns: string[] }
      const branches = [...(ofReleases ? [t('cloud.taskStarts.triggers.filter.ofReleases')] : []), ...patterns]
      if (branches.length > 0) said.push(t('cloud.taskStarts.triggers.filter.releaseBranches', { values: either(branches) }))
    } else if (filter === 'branches' && (value as string[]).length === 0) said.push(t('cloud.taskStarts.triggers.filter.defaultBranch'))
    else if (Array.isArray(value)) {
      // the tool of an alarm stands in its name when it is the only one
      if (value.length > 0 && !(filter === 'tools' && systemOf(trigger, null))) said.push(phrase(trigger.type, filter, value as string[], t))
    } else if (typeof value === 'string' && Object.hasOwn(PHRASES, filter)) said.push(about[value] ? t(PHRASES[filter]!, { values: about[value] }) : t(GONE[filter] ?? 'cloud.taskStarts.triggers.found.other'))
  }
  return said
}

/** An id in a filter whose record is gone or closed for the person. */
const GONE: Readonly<Record<string, string>> = {
  specId: 'cloud.taskStarts.triggers.found.anotherSpec',
  phaseId: 'cloud.taskStarts.triggers.found.anotherPhase',
  themeId: 'cloud.taskStarts.triggers.found.anotherTheme',
}
const CHOSEN: Readonly<Record<string, string>> = {
  specId: 'cloud.taskStarts.triggers.found.itsSpec',
  phaseId: 'cloud.taskStarts.triggers.found.itsPhase',
  themeId: 'cloud.taskStarts.triggers.found.itsTheme',
}

/** What the event had for a filter: "severity is critical", or that it had nothing there. */
export function checkWords(type: string, { filter, found }: TaskTriggerCheck, isMet: boolean, t: Translate, system: TriggerSystem | null = null): string {
  const ofRepository = isRepositoryEventType(type) ? repositoryCheckWords(type, { filter, found }, isMet, system, t) : null
  if (ofRepository !== null) return ofRepository
  if (Object.hasOwn(CHOSEN, filter)) return t(isMet ? CHOSEN[filter]! : GONE[filter]!)
  if (filter === 'programs') return found[0] ? t('cloud.taskStarts.triggers.found.programOf', { name: found[0] }) : t('cloud.taskStarts.triggers.found.program')
  if (filter === 'replies') return t('cloud.taskStarts.triggers.found.reply')
  if (filter === 'onlyNew') return t(isMet ? 'cloud.taskStarts.triggers.found.new' : 'cloud.taskStarts.triggers.found.back')
  if (filter === 'failedOnly') return t(isMet ? 'cloud.taskStarts.triggers.found.failed' : 'cloud.taskStarts.triggers.found.nothingFailed')
  if (filter === 'linkedFilesOnly') return t(isMet ? 'cloud.taskStarts.triggers.found.linked' : 'cloud.taskStarts.triggers.found.notLinked')
  if (found.length === 0) return t(filter === 'words' ? 'cloud.taskStarts.triggers.found.noWord' : Object.hasOwn(NOTHING, filter) ? NOTHING[filter]! : 'cloud.taskStarts.triggers.found.nothing')
  if (!Object.hasOwn(PHRASES, filter)) return found.join(', ')
  return t(PHRASES[filter]!, { values: formatList(found.map((value) => valueName(type, filter, value, t))) })
}
const NOTHING: Readonly<Record<string, string>> = {
  labels: 'cloud.taskStarts.triggers.found.noLabel',
  severities: 'cloud.taskStarts.triggers.found.noSeverity',
  services: 'cloud.taskStarts.triggers.found.noService',
  environments: 'cloud.taskStarts.triggers.found.noEnvironment',
  people: 'cloud.taskStarts.triggers.found.nobody',
  marks: 'cloud.taskStarts.triggers.found.noMark',
}

/** What a check says that the name of a start says already: its tool or host, and how checks ended. */
const IN_NAME: ReadonlySet<string> = new Set(['tools', 'host'])
/** Which trigger a run came through, and what of it matched: "An alarm · severity is critical", "On GitLab: a pipeline failed · branch is main". */
export const whyWords = ({ type, why }: Pick<TaskMessageTrigger, 'type' | 'why'>, t: Translate): string[] => {
  const found = (filter: string): readonly string[] => why.find((check) => check.filter === filter)?.found ?? []
  const [tool] = type === 'alarm' ? found('tools') : isRepositoryEventType(type) ? found('host') : []
  const system = tool && isSystem(tool) ? tool : null
  const results = system && isRepositoryEventType(type) && isNamedByResult(type) ? found('result') : []
  return [
    triggerName(type, t, system, results.length > 0 ? { filters: [{ field: 'result', op: 'one_of', value: results.join(', ') }] } : null),
    // who may write is a check only of an event that started nothing because of it
    ...why.filter(({ filter }) => !IN_NAME.has(filter) && !(filter === 'result' && results.length > 0)).map((check) => checkWords(type, check, check.filter !== 'requireWriteAccess', t, system)),
  ]
}

/** The line below a trigger's name: where it listens, and what it is narrowed by. Null for a person who may not open it. */
export function detailWords({ trigger, source }: Pick<ShownTaskTrigger, 'trigger' | 'source'>, t: Translate): string[] | null {
  if (!trigger || !source) return null
  return [source.name, ...(source.project && source.project !== source.name ? [source.project] : []), ...filterWords(trigger, source.about, t, source.system)]
}

export const PROBLEMS: Readonly<Record<TaskTriggerProblem, string>> = {
  gone: 'cloud.taskStarts.triggers.problem.gone',
  rights: 'cloud.taskStarts.triggers.problem.rights',
  maker_left: 'cloud.taskStarts.triggers.problem.makerLeft',
  not_connected: 'cloud.taskStarts.triggers.problem.notConnected',
  paused: 'cloud.taskStarts.triggers.problem.paused',
  off: 'cloud.taskStarts.triggers.problem.off',
  not_linked: 'cloud.taskStarts.triggers.problem.notLinked',
  missing_right: 'cloud.taskStarts.triggers.problem.missingRight',
}
/** Of a channel some have words of their own. */
const CHAT_PROBLEMS: Readonly<Partial<Record<TaskTriggerProblem, string>>> = { paused: 'cloud.taskStarts.triggers.problem.chatPaused', rights: 'cloud.taskStarts.triggers.problem.chatRights' }
/** A watched number is somebody's own, and is paused by itself when its meaning changed. */
const NUMBER_PROBLEMS: Readonly<Partial<Record<TaskTriggerProblem, string>>> = { paused: 'cloud.taskStarts.triggers.problem.watchPaused', rights: 'cloud.taskStarts.triggers.problem.watchRights' }
export const problemKey = (type: string, problem: TaskTriggerProblem): string => {
  // an alarm comes to an address of the Specs project, which it may never have had
  if (type === 'alarm' && problem === 'not_connected') return 'cloud.taskStarts.triggers.problem.noAlarmAddress'
  return (type.startsWith('chat_') ? CHAT_PROBLEMS[problem] : type === 'number_watched' ? NUMBER_PROBLEMS[problem] : undefined) ?? PROBLEMS[problem]
}

/** AUT-3: what a person has to know of the looks at a repository: why nobody can look now, and a time that no look covered. */
export function lookWords(look: TaskTriggerLook | undefined, t: Translate): Array<{ kind: 'problem' | 'waits' | 'missed'; text: string }> {
  if (!look) return []
  const said: Array<{ kind: 'problem' | 'waits' | 'missed'; text: string }> = []
  if (look.problem === 'refused') said.push({ kind: 'problem', text: look.about ? t('cloud.taskStarts.triggers.look.right', { right: look.about }) : t('cloud.taskStarts.triggers.look.refused') })
  if (look.problem === 'gone') said.push({ kind: 'problem', text: t('cloud.taskStarts.triggers.look.gone') })
  if (look.problem === 'away') said.push({ kind: 'waits', text: t('cloud.taskStarts.triggers.look.away') })
  if (look.problem === 'limited') said.push({ kind: 'waits', text: t('cloud.taskStarts.triggers.look.limited') })
  if (look.missed) said.push({ kind: 'missed', text: t('cloud.taskStarts.triggers.look.missed', { when: formatDateTimeRange(look.missed.from, look.missed.to) }) })
  return said
}
