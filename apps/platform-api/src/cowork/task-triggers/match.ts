/**
 * AUT-2: the filters of a trigger against what happened: which of them matched, with what, and which did not. A trigger starts its task when none
 * missed. The page, a run and **Try it** all say it with these checks. The filters of Specs' own triggers are asked in `specs.ts`, with the code
 * that its automations use.
 *
 * Words are compared without regard to capital letters; labels as in Specs (`labelWords`): `Build It`, `build-it` and `build_it` are the same.
 * Pure.
 */
import { labelWords, TASK_TRIGGER_LIMITS, type TaskTriggerCheck, type TaskTriggerOf } from '@nexgile/platform-client'
import { watchesAsRelease, watchesBranch, type PushedBranch } from '../../automations/triggers/branches.ts'

export interface Checks {
  matched: TaskTriggerCheck[]
  missed: TaskTriggerCheck[]
}
export const starts = (checks: Checks): boolean => checks.missed.length === 0

const cut = (text: string): string => (text.length > TASK_TRIGGER_LIMITS.valueChars ? `${text.slice(0, TASK_TRIGGER_LIMITS.valueChars - 1).toWellFormed()}…` : text)
export const checkOf = (filter: string, found: readonly (string | null | undefined)[]): TaskTriggerCheck => ({
  filter,
  found: found.filter((one): one is string => typeof one === 'string' && one !== '').slice(0, TASK_TRIGGER_LIMITS.values).map(cut),
})

/** Collects the checks of the filters that are set; one that is not set says nothing. */
export class Checking {
  readonly matched: TaskTriggerCheck[] = []
  readonly missed: TaskTriggerCheck[] = []
  /** `hits`: what matched. `had`: what the event had there, for a filter that did not. */
  add(filter: string, isSet: boolean, hits: readonly (string | null)[], had: readonly (string | null | undefined)[] = hits): void {
    if (!isSet) return
    if (hits.length > 0) this.matched.push(checkOf(filter, hits))
    else this.missed.push(checkOf(filter, had))
  }
}

const same = (a: string, b: string): boolean => a.trim().toLowerCase() === b.trim().toLowerCase()
/** The value when it is one of the wanted ones. */
const oneOf = (wanted: readonly string[] | undefined, value: string | null | undefined): string[] => (value && wanted?.some((one) => same(one, value)) ? [value] : [])
/** The wanted words that stand in the text. */
function wordsIn(wanted: readonly string[] | undefined, texts: readonly (string | null | undefined)[]): string[] {
  const text = texts.filter(Boolean).join('\n').toLowerCase()
  return (wanted ?? []).filter((word) => text.includes(word.toLowerCase()))
}

export interface AlarmFacts {
  tool: string
  severity: string | null
  service: string | null
  environment: string | null
  title: string
  text: string | null
  /** The same alarm was here before, and over. */
  isBack: boolean
}
export function matchAlarm(trigger: Omit<TaskTriggerOf<'alarm'>, 'projectId'>, alarm: AlarmFacts): Checks {
  const checks = new Checking()
  checks.add('tools', !!trigger.tools, oneOf(trigger.tools, alarm.tool), [alarm.tool])
  checks.add('severities', !!trigger.severities, oneOf(trigger.severities, alarm.severity), [alarm.severity])
  checks.add('services', !!trigger.services, oneOf(trigger.services, alarm.service), [alarm.service])
  checks.add('environments', !!trigger.environments, oneOf(trigger.environments, alarm.environment), [alarm.environment])
  checks.add('words', !!trigger.words, wordsIn(trigger.words, [alarm.title, alarm.text]), [alarm.title])
  checks.add('onlyNew', trigger.onlyNew === true, alarm.isBack ? [] : ['new'], ['back'])
  return checks
}

/** A message of a channel, and the sign that somebody has put on it. */
export interface MessageFacts {
  text: string
  /** The name of another program that wrote it; null: a person did. */
  program: string | null
  isReply: boolean
  mark: string | null
}
export function matchMessage(trigger: Omit<TaskTriggerOf<'chat_message'>, 'roomId'> | Omit<TaskTriggerOf<'chat_marked'>, 'roomId'>, message: MessageFacts): Checks {
  const checks = new Checking()
  if (trigger.type === 'chat_marked') checks.add('marks', true, oneOf(trigger.marks, message.mark), [message.mark])
  checks.add('words', !!trigger.words, wordsIn(trigger.words, [message.text]), [message.text])
  if (trigger.type === 'chat_marked') return checks
  // both say what else may come in: they matter only for a message that needs them
  checks.add('programs', message.program !== null, trigger.programs ? [message.program] : [], [message.program])
  checks.add('replies', message.isReply, trigger.replies ? ['reply'] : [], ['reply'])
  return checks
}

/** A ticket after a change of it, with what the change was. */
export interface TicketFacts {
  title: string
  text: string | null
  type: string
  status: string
  assignee: string | null
  labels: readonly string[]
  /** Labels that were put on. */
  added: readonly string[]
  /** It is somebody's now who did not have it before. */
  isAssigned: boolean
  /** The status before; null: it did not change, or the ticket is new. */
  from: string | null
}
type TicketTrigger = TaskTriggerOf<'ticket_labeled' | 'ticket_assigned' | 'ticket_status'>
type OfTicket<T extends TicketTrigger = TicketTrigger> = T extends unknown ? Omit<T, 'trackerId'> : never

/** Which triggers a change of a ticket can be one for: each of them once, whatever changed with it. */
export function ticketChanges(t: Pick<TicketFacts, 'added' | 'isAssigned' | 'from'>): TicketTrigger['type'][] {
  return [
    ...(t.added.length > 0 ? (['ticket_labeled'] as const) : []),
    ...(t.isAssigned ? (['ticket_assigned'] as const) : []),
    ...(t.from !== null ? (['ticket_status'] as const) : []),
  ]
}

export function matchTicket(trigger: OfTicket, ticket: TicketFacts): Checks {
  const checks = new Checking()
  if (trigger.type === 'ticket_labeled') {
    const wanted = new Set(trigger.labels.map(labelWords))
    checks.add('labels', true, ticket.added.filter((label) => wanted.has(labelWords(label))), ticket.added)
  } else if (trigger.type === 'ticket_assigned') {
    checks.add('people', !!trigger.people, oneOf(trigger.people, ticket.assignee), [ticket.assignee])
  } else {
    checks.add('to', true, oneOf(trigger.to, ticket.status), [ticket.status])
    checks.add('from', !!trigger.from, oneOf(trigger.from, ticket.from), [ticket.from])
  }
  checks.add('types', !!trigger.types, oneOf(trigger.types, ticket.type), [ticket.type])
  checks.add('words', !!trigger.words, wordsIn(trigger.words, [ticket.title, ticket.text]), [ticket.title])
  return checks
}

export interface PushFacts extends PushedBranch {
  /** The push made the branch: what is on it came from another one, so it counts for no release. */
  isNew: boolean
  /** Whether a document of the trigger's project links a file that the push changed; null: nobody can tell. */
  isLinked: boolean | null
}
/** As the code push trigger of Specs (automations/triggers/code-push.ts): the branch is one of its own, or one of the releases that it watches. */
export function matchPush(trigger: Pick<TaskTriggerOf<'code_push'>, 'branches' | 'releaseBranches' | 'linkedFilesOnly'>, push: PushFacts): Checks {
  const checks = new Checking()
  const own = watchesBranch(trigger, push)
  const ofRelease = !push.isNew && watchesAsRelease(trigger, push)
  checks.add(ofRelease && !own ? 'releaseBranches' : 'branches', true, own || ofRelease ? [push.name] : [], [push.name])
  // a push whose files nobody can name starts it, as in Specs
  checks.add('linkedFilesOnly', trigger.linkedFilesOnly === true, push.isLinked === false ? [] : [''], [])
  return checks
}

