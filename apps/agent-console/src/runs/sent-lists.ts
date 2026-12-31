/** The lists that the models of a run have read, and the answers that came in the short form (STP-4), out of its events. For the page about agents and costs. */
import type { Json, RunEvent } from '@nexgile/agent-runtime/contracts'
import { columnsOf, NoShortForm, writeShort } from '@nexgile/agent-spec/short-table'
import type { RunEventView } from './types.ts'

type EventOf<T extends RunEvent['type']> = Extract<RunEvent, { type: T }>
type Sent = EventOf<'lists.sent'>
export type ListForm = Sent['lists'][number]['form']

export interface ListOfCall {
  /** The number of the event: once in a run together with its place there. */
  key: string
  step: string
  list: Sent['lists'][number]
  /** Of all lists of the same call. */
  call: Pick<Sent, 'of' | 'tokens' | 'asJson' | 'savedUsd'>
  order: readonly string[]
  /** The event of the tool that gave it. Null: the list came from somewhere else, such as the input of the step. */
  from: RunEventView | null
}

export interface ListsOfRun {
  lists: ListOfCall[]
  answers: EventOf<'lists.read'>[]
  /** In all calls: every call sends all lists again. `usd` null: a model has no price. */
  saved: { calls: number; tokens: number; usd: string | null }
}

export function listsOf(events: readonly RunEventView[]): ListsOfRun {
  const asked = new Map<string, EventOf<'action.asked'>>()
  /** What each tool has answered in a step and nobody has found yet in a call. */
  const answered = new Map<string, RunEventView[]>()
  const found: ListsOfRun = { lists: [], answers: [], saved: { calls: 0, tokens: 0, usd: '0' } }
  for (const view of events) {
    const { event } = view
    if (event.type === 'action.asked') asked.set(event.requestKey, event)
    if (event.type === 'action.done') {
      const request = asked.get(event.requestKey)
      if (request) keyed(answered, `${request.step} ${request.tool.kind} ${request.tool.id}`).push(view)
    }
    if (event.type === 'lists.read') found.answers.push(event)
    if (event.type !== 'lists.sent') continue
    for (const [at, list] of event.lists.entries()) {
      const waiting = list.place === 'tools' ? keyed(answered, `${event.step} ${list.source}`) : []
      const place = waiting.findIndex((one) => one.values !== 'shown' || rowsIn((one.event as EventOf<'action.done'>).output) === list.rows)
      const [from = null] = place < 0 ? [] : waiting.splice(place, 1)
      found.lists.push({ key: `${view.number}/${at}`, step: event.step, list, call: event, order: event.order, from })
    }
    if (event.tokens >= event.asJson) continue
    const { calls, tokens, usd } = found.saved
    found.saved = { calls: calls + 1, tokens: tokens + event.asJson - event.tokens, usd: usd === null || event.savedUsd === null ? null : String(Number(usd) + Number(event.savedUsd)) }
  }
  return found
}

function keyed<T>(of: Map<string, T[]>, key: string): T[] {
  const there = of.get(key) ?? []
  of.set(key, there)
  return there
}

/** As the Runtime counts them: of the longest list that can stand in a table. */
function rowsIn(value: Json): number {
  if (typeof value !== 'object' || value === null) return 0
  const inside = Object.values(value).reduce<number>((most, one) => Math.max(most, rowsIn(one)), 0)
  return Array.isArray(value) && value.length > inside && columnsOf(value) !== null ? value.length : inside
}

/** The record keeps the fields of a value in the order of the alphabet. The model had them in this one. */
function inOrder(value: Json, order: ReadonlyMap<string, number>): Json {
  if (typeof value !== 'object' || value === null) return value
  if (Array.isArray(value)) return value.map((one) => inOrder(one, order))
  const placeOf = (name: string): number => order.get(name) ?? order.size
  return Object.fromEntries(Object.entries(value).sort(([a], [b]) => placeOf(a) - placeOf(b)).map(([name, one]) => [name, inOrder(one, order)]))
}

/** The text that a model reads, line by line. A value that has no short form is JSON in both. */
export function linesOfList(value: Json, form: ListForm, order: readonly string[]): string[] {
  const ordered = inOrder(value, new Map(order.map((name, at) => [name, at])))
  const asJson = (): string[] => JSON.stringify(ordered, null, 2).split('\n')
  if (form === 'json') return asJson()
  try {
    return writeShort(ordered).split('\n')
  } catch (error) {
    if (error instanceof NoShortForm) return asJson()
    throw error
  }
}
