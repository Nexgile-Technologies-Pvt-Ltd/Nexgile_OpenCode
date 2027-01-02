/**
 * Days and numbers that somebody took out of a text where they can be two (#2215): "03/04/2027" is 3 April to some and 4 March to others. Whoever takes
 * one over has chosen, and an order that is moved by a month looks like every other one. What the case says elsewhere decides it, and where nothing does,
 * a person can.
 */
import { z } from 'zod'
import { canBeTwo, type ReadTwoWays, readTwoWays, type TakenValue } from '@nexgile/agent-spec/claims'
import type { DataSchema } from '@nexgile/agent-spec/schema'
import type { Approvals, Json, RunScope } from '../contracts/index.ts'
import { listDecisionsOfRun, type Store } from '../store/index.ts'
import { plain } from './amounts.ts'
import type { SaidAmounts } from './said-amounts.ts'

/** How those write who write to an area: `ask` lets a person decide each time that nothing says it. Left out: nobody is asked for that. */
export const writtenSchema = z.strictObject({ days: z.enum(['day_first', 'month_first', 'ask']).optional(), numbers: z.enum(['comma', 'point', 'ask']).optional() })
export type WrittenInArea = z.infer<typeof writtenSchema>
export const NOT_SAID_HOW: WrittenInArea = {}

/** The days and numbers of an input, as their schema says it. Amounts of money too. */
export function takenIn(schema: DataSchema, value: Json | undefined, timeZone: string, path = '', beside: Readonly<Record<string, Json>> = {}): TakenValue[] {
  if (value === undefined || value === null) return []
  if (schema.type === 'integer') return typeof value === 'number' ? [{ path, kind: 'number', value: String(value), isWhole: true }] : []
  if (schema.type === 'array') return Array.isArray(value) ? value.flatMap((one, at) => takenIn(schema.items, one, timeZone, `${path}/${at}`)) : []
  if (schema.type === 'object') {
    if (typeof value !== 'object' || Array.isArray(value)) return []
    return Object.entries(schema.properties).flatMap(([name, field]) => (Object.hasOwn(value, name) ? takenIn(field, value[name], timeZone, `${path}/${name}`, value) : []))
  }
  if (schema.type !== 'string' || typeof value !== 'string') return []
  if (schema.format === 'date') return [{ path, kind: 'day', value }]
  if (schema.format === 'date-time') return [...new Set([value.slice(0, 10), dayIn(value, timeZone)])].map((day) => ({ path, kind: 'day', value: day }))
  if (schema.format !== 'decimal') return []
  const currency = schema.currency ?? (schema.currency_field === undefined ? undefined : beside[schema.currency_field])
  return [{ path, kind: 'number', value: value.replace(/^[-+]/u, ''), ...(typeof currency === 'string' && { currency }) }]
}

/** "2027-04-02T22:00:00Z" is 3 April in Berlin. */
function dayIn(moment: string, timeZone: string): string {
  const at = new Date(moment)
  return Number.isNaN(at.getTime()) ? moment.slice(0, 10) : new Intl.DateTimeFormat('en-CA', { timeZone, year: 'numeric', month: '2-digit', day: '2-digit' }).format(at)
}

export interface TakenParts {
  store: Store
  approvals: Pick<Approvals, 'get'>
  said: Pick<SaidAmounts, 'texts'>
  writtenIn: (areaId: string) => WrittenInArea
}

export interface Taken {
  all: ReadTwoWays[]
  /** Something says that the other one is meant, or the area wants a person to decide what nothing says. */
  asks: boolean
}

export class TakenFromTexts {
  constructor(private readonly parts: TakenParts) {}

  /**
   * `observationIds`: on what the action rests. `isAnswered`: a person was asked about this very action, and their word is looked for after this.
   * Null: none of these values can be written so that it is another one too, or people have said each of them in this run already.
   */
  async look(scope: RunScope, observationIds: readonly string[], values: readonly TakenValue[], isAnswered: boolean): Promise<Taken | null> {
    let possible = values.filter(canBeTwo)
    if (possible.length > 0 && !isAnswered) {
      const said = await saidByPeople(this.parts, scope)
      possible = possible.filter(({ kind, value }) => !said.has(kind === 'day' ? value : plain(value)))
    }
    if (possible.length === 0) return null
    const { days, numbers } = this.parts.writtenIn(scope.areaId)
    const all = readTwoWays(possible, await this.parts.said.texts(scope, observationIds), { ...(days !== undefined && days !== 'ask' && { days }), ...(numbers !== undefined && numbers !== 'ask' && { numbers }) })
    return { all, asks: all.some(({ kind, tells }) => tells !== 'nothing' || (kind === 'day' ? days : numbers) === 'ask') }
  }
}

/** The values to which somebody has said yes in this run, and those that they wanted in the place of what they refused. Nobody is asked about one of them twice. */
export async function saidByPeople({ store, approvals }: Pick<TakenParts, 'store' | 'approvals'>, { areaId, runId }: RunScope): Promise<Set<string>> {
  const decisions = await store.inArea(areaId, (tx) => listDecisionsOfRun(tx, runId), 'gateway.decided')
  const said = new Set<string>()
  for (const { about, answer, wanted } of decisions) {
    const values = answer === 'yes' ? (await approvals.get(areaId, about))?.request.input : answer === 'no' ? wanted : null
    for (const value of sayable(values as Json | undefined)) said.add(/^\d{4}-\d{2}-\d{2}T/u.test(value) ? value.slice(0, 10) : value)
  }
  return said
}

/** Every value of an input in the form in which `saidByPeople` has it. */
export const sayable = (value: Json | undefined): string[] =>
  typeof value === 'number' ? [plain(String(value))] : typeof value === 'string' ? [/^[-+]?\d+(?:\.\d+)?$/u.test(value) ? plain(value.replace(/^[-+]/u, '')) : value] : typeof value === 'object' && value !== null ? Object.values(value).flatMap(sayable) : []
