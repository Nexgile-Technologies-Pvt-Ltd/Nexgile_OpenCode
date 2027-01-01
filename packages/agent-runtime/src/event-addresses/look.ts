/** What would come of the setting of an address before somebody saves it, and of a message that has come: which event, whether it is taken, and what the run gets (FLW-2, #2063). */
import { evaluate } from '@nexgile/agent-spec/expr'
import { type AgentPackage, checkData, fitData } from '@nexgile/agent-spec/schema'
import { type ConnectionChoices, problemsOfSaid } from '../connection-choices/index.ts'
import type { Json, JsonObject } from '../contracts/json.ts'
import { nameOfCase } from '../interpreter/index.ts'
import { checkedStart, triggerOf } from '../triggers/checked-start.ts'
import { whyNotByEvent } from '../triggers/rows.ts'
import { eventsIn, isTaken, type Message } from './forms.ts'
import { choicesOfEvent, inputOf, NO_CHOICE, placeOfField } from './input.ts'
import type { EventAddress } from './setting.ts'
import { isOwnAddress, placeOfAddress } from './key.ts'

export interface AddressProblem {
  /** In the value of the setting. */
  path: Array<string | number>
  message: string
}
/** One event of a message, read with this setting. */
export interface EventLook {
  names: string[]
  id: string | null
  isHello: boolean
  isTaken: boolean
  /** What the run gets. Null: the event is not taken. */
  input: Json
  /** Which of several connections the run works with, as the address says for this event. Null: it says nothing, or the event names none. */
  connections: Record<string, string> | null
  /** Why it does not fit the workflow: the value of the run, and where it comes from. */
  problems: Array<{ field: string; place: string | null; code: string; message: string }>
  /** Null: something is wrong, or the key is empty. */
  caseKey: string | null
  /** The event itself, in whose places the values stand. */
  body: Json
}

const WHY = {
  no_such_workflow: 'No active release of this area has this workflow.',
  needs_person: 'This workflow works in the name of a person, and an event has none.',
}

/** What stands in the way of this setting. A release that is not there yet is no mistake: the address waits for it, and says so. */
export function problemsOfSetting(pkg: AgentPackage | null, key: string, address: EventAddress, choices: ConnectionChoices = {}): AddressProblem[] {
  const place = placeOfAddress(key)
  const workflow = pkg && Object.hasOwn(pkg.workflows, place.workflow) ? pkg.workflows[place.workflow]! : null
  if (!pkg || !workflow) return [{ path: [], message: WHY.no_such_workflow }]
  if (isOwnAddress(key)) {
    const why = whyNotByEvent(pkg, place.workflow)
    if (why) return [{ path: [], message: WHY[why] }]
  } else if (workflow.triggers.find(({ id }) => id === place.name)?.kind !== 'event') return [{ path: [], message: 'No active release of this area has a start by events of this name.' }]
  const { input } = address
  const problems: AddressProblem[] = problemsOfChoice(pkg, address, place, choices)
  if (!input) return problems
  for (const [name, given] of Object.entries(input)) {
    const field = Object.hasOwn(workflow.input.properties, name) ? workflow.input.properties[name]! : null
    if (!field) {
      problems.push({ path: ['input', name], message: `is no value of the workflow "${workflow.title}"` })
      continue
    }
    const [way, value] = 'value' in given ? ['value', given.value] : ['or', given.or]
    if (value !== undefined) for (const one of checkData(field, value)) problems.push({ path: ['input', name, way, ...one.path], message: one.message })
  }
  for (const name of workflow.input.required ?? []) if (!Object.hasOwn(input, name)) problems.push({ path: ['input', name], message: 'is needed: every run of this workflow has this value' })
  return problems
}

/** A choice that is not there, and one that is needed and that nobody says. */
export const problemsOfChoice = (pkg: AgentPackage, { connections = {} }: Pick<EventAddress, 'connections'>, { id, workflow }: { id: string; workflow: string }, choices: ConnectionChoices): AddressProblem[] =>
  problemsOfSaid(choices, pkg, { part: 'workflows', id: workflow }, Object.fromEntries(Object.entries(connections).map(([name, { key, keys = {} }]) =>
    [name, key !== undefined ? [{ path: ['key'], key }] : Object.entries(keys).map(([word, one]) => ({ path: ['keys', word], key: one }))])), id)

const WITHOUT_HEADERS: Message = { headerOf: () => null, query: {}, bytes: new Uint8Array(), certificate: null }
/** Systems that name an event in a header and not in the message. */
const NAMED_IN_HEADER: readonly string[] = ['github', 'shopify']
const isNamedInHeader = ({ event, sign }: EventAddress): boolean => (event === undefined ? NAMED_IN_HEADER.includes(sign.form) : event.startsWith('headers'))

/** `message`: null when somebody has only its body. Then an event whose name comes in a header is read as one that the address takes. */
export function lookAtMessage(pkg: AgentPackage, key: string, address: EventAddress, arrived: Message | null, body: Json): EventLook[] {
  const place = placeOfAddress(key)
  const message = arrived ?? WITHOUT_HEADERS
  const isUnnamed = arrived === null && isNamedInHeader(address)
  const start = checkedStart(pkg, place.workflow)
  const shape = start.workflow.input
  return eventsIn(address.sign, body, message, address).map((event): EventLook => {
    const about = { body: event.body, names: event.names, id: event.id, isHello: event.isHello ?? false, isTaken: event.isHello !== true && (isUnnamed || isTaken(address.take, event.names)) }
    if (!about.isTaken) return { ...about, input: null, connections: null, problems: [], caseKey: null }
    const chosen = choicesOfEvent(address.connections, event, message) ?? {}
    const connections = Object.keys(chosen).length === 0 ? null : chosen
    const unknown = Object.entries(chosen).find(([, one]) => one === NO_CHOICE)?.[0]
    // the start is refused before anything else is looked at
    if (unknown !== undefined) {
      return { ...about, input: null, connections: null, caseKey: null, problems: [{ field: unknown, place: address.connections![unknown]!.from ?? null, code: 'no_choice', message: 'stands with a word in the message for which the address names no choice.' }] }
    }
    const made = inputOf(address.input, event, message, shape)
    const fitted = fitData(shape, made)
    if (!fitted.ok) {
      const problems = fitted.problems.map(({ path, code, message }) => ({ field: path.join('.'), place: placeOfField(address.input, path), code, message }))
      return { ...about, input: made, connections, problems, caseKey: null }
    }
    const trigger = triggerOf(start, { id: place.id, kind: 'event', settings: {}, byArea: address as unknown as JsonObject })
    if (address.case === 'each_event') return { ...about, input: fitted.value, connections, problems: [], caseKey: event.id ?? '' }
    const run = { id: '00000000-0000-7000-8000-000000000000', caseId: null, startedAt: '2027-01-01T00:00:00.000Z', timeZone: start.workflow.time_zone }
    const named = trigger && evaluate(trigger.key, { input: fitted.value as JsonObject, run })
    const caseKey = named?.ok ? nameOfCase(named.value) : ''
    const problems = caseKey === '' ? [{ field: '', place: null, code: 'no_case_key', message: 'The key of the case is empty. Give the values that it is made of a place.' }] : []
    return { ...about, input: fitted.value, connections, problems, caseKey: caseKey === '' ? null : caseKey }
  })
}
