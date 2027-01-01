/** How each answer over several sources was made (#2471), out of the events of the run. They hold what each source was asked and how many rows it gave, and none of these rows. */
import type { MapEntryUsed, PartnersFound, RunEvent, ToolRef } from '@nexgile/agent-runtime/contracts'
import type { RunEventView, ValueState } from './types.ts'

type EventOf<T extends RunEvent['type']> = Extract<RunEvent, { type: T }>
type Asked = EventOf<'database.asked'>

/** What one source had to do with an answer. What is null, nobody knows yet. */
export interface PartOfAnswer {
  /** `p0`, in the order of the question, which is not the order in which the sources were asked. */
  id: string
  connection: string
  /** In the words of the map. Null as long as the sources still work: then there are only the ids of its `tables`. */
  title: string | null
  tables: string[]
  /** What it was asked the last time, for who may read the values of the run. */
  statement: { sql: string; values: string[] } | null
  /** Why `statement` is not there. `shown` too: it was not asked at all. */
  values: ValueState
  rows: number | null
  readBytes: number | null
  /** How often it was asked. 0: there was nothing to ask it for. */
  times: number | null
  keys: { count: number; from: string } | null
  ms: number | null
  /** Those of its tables of which the person may see only some rows. */
  partly: string[]
  /** Why it was asked although none of its rows is in the answer: to count which rows have no partner, or because a match compares its whole list with another one. Null: its rows are in the answer. */
  onlyFor: 'count' | 'match' | null
}

/** One time that the question was asked. A call that failed is done again. */
export interface TryOfAnswer {
  /** The number of the event that says how it ended, or of the last one so far. */
  event: number
  at: string
  parts: PartOfAnswer[]
  /** Whose rows they are. Null: no source was asked. */
  person: string | null
  /** Of the answer. */
  rows: number | null
  /** From the question to the answer. */
  ms: number | null
  together: { ms: number } | null
  /** `stopped`: the run ended in the middle of it, and nothing says more. */
  end: 'done' | 'no_answer' | 'going' | 'stopped'
  /** Why there is no answer. */
  code: string | null
  /** Null: the run is older than that. */
  map: MapEntryUsed[] | null
  /** Null: nobody has counted it. */
  partners: PartnersFound[] | null
}

export interface AnswerAcross {
  requestKey: string
  /** What asked: a lookup of the package, and the agent that has it. */
  tool: ToolRef | null
  agent: string | null
  step: string | null
  /** The last one counts. */
  tries: [TryOfAnswer, ...TryOfAnswer[]]
}

const maySee = (values: ValueState): boolean => values === 'shown'

interface Open { asked: Array<RunEventView & { event: Asked }> }

/** The part of it that is known from the question alone. */
function partOf(id: string, views: Open['asked']): Pick<PartOfAnswer, 'statement' | 'values' | 'partly' | 'onlyFor'> {
  const last = views.findLast(({ event }) => event.part === id)
  // `x2`, `m3`
  const onlyFor = id.startsWith('x') ? 'count' : id.startsWith('m') ? 'match' : null
  if (!last) return { statement: null, values: 'shown', partly: [], onlyFor }
  const { event, values } = last
  return { statement: maySee(values) ? { sql: event.sql, values: event.values } : null, values, partly: event.partly ?? [], onlyFor }
}

function goingOn({ asked }: Open, isGoing: boolean): TryOfAnswer {
  const last = asked.at(-1)!
  const parts = [...new Map(asked.map((one) => [one.event.part!, one.event]))].map(([id, { connection, tables }]) => ({ id, connection, title: null, tables, ...partOf(id, asked), rows: null, readBytes: null, times: null, keys: null, ms: null }))
  return { event: last.number, at: last.at, parts, person: last.event.person, rows: null, ms: null, together: null, end: isGoing ? 'going' : 'stopped', code: null, map: null, partners: null }
}

function ended({ asked }: Open, { number, at }: RunEventView, event: EventOf<'database.put_together'>): TryOfAnswer {
  const { sources, rows, ms, together, code } = event
  const map = event.v === 1 ? null : event.map
  // version 2 was written before anybody counted them
  const partners = event.v === 3 ? event.partners : null
  const parts = sources.map(({ id, connection, title, tables, rows: gave, readBytes, times, keys, ms: took }) => ({ id, connection, title, tables, ...partOf(id, asked), rows: gave, readBytes, times, keys, ms: took }))
  return { event: number, at, parts, person: asked.at(-1)?.event.person ?? null, rows, ms, together, end: code === null ? 'done' : 'no_answer', code, map, partners }
}

/** In the order in which they were asked. `isGoing`: the run is not over. */
export function acrossOf(events: readonly RunEventView[], isGoing: boolean): AnswerAcross[] {
  const requests = new Map<string, EventOf<'action.asked'>>()
  const found = new Map<string, { open: Open | null; tries: TryOfAnswer[]; isOver: boolean }>()
  const of = (key: string) => found.get(key) ?? found.set(key, { open: null, tries: [], isOver: false }).get(key)!
  for (const view of events) {
    const event = view.event as RunEvent
    if (event.type === 'action.asked') requests.set(event.requestKey, event)
    else if (event.type === 'database.asked' && event.part !== undefined) {
      const one = of(event.requestKey)
      one.isOver = false
      ;(one.open ??= { asked: [] }).asked.push({ ...view, event })
    } else if (event.type === 'database.put_together') {
      const one = of(event.requestKey)
      one.tries.push(ended(one.open ?? { asked: [] }, view, event))
      one.open = null
    } else if (event.type === 'action.done' || event.type === 'action.failed' || event.type === 'action.refused' || event.type === 'action.unknown') {
      const one = found.get(event.requestKey)
      if (one) one.isOver = true
    }
  }
  return [...found].map(([requestKey, { open, tries, isOver }]) => {
    const asked = requests.get(requestKey)
    const all = open ? [...tries, goingOn(open, isGoing && !isOver)] : tries
    return { requestKey, tool: asked?.tool ?? null, agent: asked?.agentId ?? null, step: asked?.step ?? null, tries: all as AnswerAcross['tries'] }
  })
}

/** What follows on what: first the sources that are asked for all of their rows, then those that are asked only for what belongs to rows of one before. */
export function stagesOf(parts: readonly PartOfAnswer[]): PartOfAnswer[][] {
  const at = new Map<string, number>()
  const placeOf = (part: PartOfAnswer, seen: ReadonlySet<string> = new Set()): number => {
    const known = at.get(part.id)
    if (known !== undefined) return known
    const before = part.keys && !seen.has(part.id) ? parts.find(({ id }) => id === part.keys!.from) : undefined
    const place = before ? placeOf(before, new Set([...seen, part.id])) + 1 : 0
    at.set(part.id, place)
    return place
  }
  const stages: PartOfAnswer[][] = []
  for (const part of parts) (stages[placeOf(part)] ??= []).push(part)
  return stages.filter((stage) => stage !== undefined)
}
