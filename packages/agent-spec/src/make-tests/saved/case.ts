/** One case of a test set as a file has it (EVA-6): everything that Studio knows of it, so that a set that is taken in again is the same. */
import { z } from 'zod'
import { equal } from '../../changes/values.ts'
import { IdSchema } from '../../schema/text.ts'
import type { PackageTest } from '../../schema/tests.ts'
import { DateSchema, type Json } from '../../schema/values.ts'
import { PAST_KINDS } from '../past/reading.ts'
import { endOfRun, isAsItCame, type DoneInRun, type EndOfRun } from '../runs/right.ts'
import type { JsonFields } from '../types.ts'

/** What the cases of a set test: one thing of the package, or whole runs of it. */
export const SET_KINDS = [...PAST_KINDS, 'runs'] as const
/** Why somebody has to look at a case. `to_look_at`: a run of which nobody has said whether it was right. `was_wrong`: it was not, and nobody has said yet what would have been. */
export const BECAUSE = ['two_decisions', 'rule_differs', 'to_look_at', 'was_wrong'] as const
export const FORMAT_OF_CASE = 1

const Fields = z.record(z.string(), z.unknown()) as unknown as z.ZodType<JsonFields>
export const SavedCaseSchema = z
  .strictObject({
    nexgile_case: z.literal(FORMAT_OF_CASE, 'This file was written by a newer program.'),
    id: z.string().regex(/^[0-9a-f]{16}$/, 'The id of a case has 16 signs, 0 to 9 and a to f.'),
    tests: z.strictObject({ kind: z.enum(SET_KINDS), id: IdSchema }),
    state: z.enum(['ready', 'open', 'left_out']),
    because: z.enum(BECAUSE).nullable(),
    locked: z.boolean(),
    /** What went in. */
    input: Fields,
    start: Fields.nullable(),
    day: DateSchema.nullable(),
    /** What people decided then, or what came out of the run. */
    said: z.array(z.strictObject({ decision: Fields, day: DateSchema.nullable(), times: z.int().min(1) })).min(1).max(1_000),
    /** What the test expects. */
    right: Fields.nullable(),
    who: z.enum(['person', 'rule', 'other']).nullable(),
    note: z.string().max(1_000),
    /** For people who read the file. Who takes it in answers for what is new in it. */
    decided_by: z.string().max(500).nullable(),
    decided_at: z.string().max(40).nullable(),
    /** Of a real run: its test without the input, the release that did it, what people said about it in the Runtime, and the made-up values in it. */
    run: z.strictObject({ test: Fields, says: z.string().max(100), version: z.string().max(300), digest: z.string().max(100), note: z.string().max(10_000).nullable(), made: z.array(z.string().max(10_000)).max(5_000) }).nullable(),
  })
  .superRefine((value, ctx) => {
    const no = (path: string, message: string) => ctx.addIssue({ code: 'custom', path: [path], message })
    if ((value.state === 'ready') !== (value.right !== null)) no('right', 'A case that is ready says what is right, and no other one does.')
    if ((value.state === 'open') !== (value.because !== null)) no('because', 'A case that is open says why, and no other one does.')
    if ((value.tests.kind === 'runs') !== (value.run !== null)) no('run', 'A case of a set of runs has its run, and no other one does.')
    if (value.locked && value.state !== 'ready') no('locked', 'Only a case that is ready can be locked.')
  })
export type SavedCase = z.infer<typeof SavedCaseSchema>

/** The test of a run with everything in it. */
export const testOfSaved = ({ run, input }: Pick<SavedCase, 'run' | 'input'>): PackageTest => ({ ...run!.test, input }) as unknown as PackageTest

// ── the places of its values ─────────────────────────────────────────────────

const isGroup = (value: unknown): value is JsonFields => typeof value === 'object' && value !== null && !Array.isArray(value)

/** Each value with its place: `{ customer: { country: 'DE' } }` is `customer.country`. A list is one value. */
export function placesOf(value: JsonFields, around = ''): Array<[place: string, value: Json]> {
  return Object.entries(value).flatMap(([name, one]): Array<[string, Json]> => (isGroup(one) && Object.keys(one).length > 0 ? placesOf(one, `${around}${name}.`) : [[`${around}${name}`, one]]))
}

/** The same fields with other values at some places. `undefined` takes one out. */
export function withPlaces(value: JsonFields, changes: ReadonlyMap<string, Json | undefined>): JsonFields {
  const all = structuredClone(value)
  for (const [place, to] of changes) {
    const names = place.split('.')
    let at = all
    for (const name of names.slice(0, -1)) {
      if (!Object.hasOwn(at, name) || !isGroup(at[name])) Object.defineProperty(at, name, { value: {}, enumerable: true, configurable: true, writable: true })
      at = at[name] as JsonFields
    }
    if (to === undefined) delete at[names.at(-1)!]
    else Object.defineProperty(at, names.at(-1)!, { value: to, enumerable: true, configurable: true, writable: true })
  }
  return all
}

/** `do.pay-refund`: how often, `do.pay-refund.amount`: with what. What was done once more with something else is `do.pay-refund#2`. */
const DO = /^do\.([^.#]+)(?:#(\d{1,3}))?(?:\.(.+))?$/
export function placesOfEnd({ result, state, actions = [], text }: EndOfRun): Array<[place: string, value: Json]> {
  const count = new Map<string, number>()
  return [
    ...(result === undefined ? [] : [['result', result] as [string, Json]]), ...(state === undefined ? [] : [['state', state] as [string, Json]]),
    ...actions.flatMap(({ action, times, with: given = {} }): Array<[string, Json]> => {
      const nth = (count.get(action) ?? 0) + 1
      count.set(action, nth)
      const name = `do.${action}${nth === 1 ? '' : `#${nth}`}`
      return [[name, times], ...Object.entries(given).map(([field, value]): [string, Json] => [`${name}.${field}`, value as Json])]
    }),
    ...(text === undefined || text === '' ? [] : [['text', text] as [string, Json]]),
  ]
}
/** What a place of an end is about. Null: no end has such a place. */
export function partOfEnd(place: string): { field: 'result' | 'state' | 'text' } | { action: string; nth: number; field: string | null } | null {
  if (place === 'result' || place === 'state' || place === 'text') return { field: place }
  const [, action, nth = '1', field = null] = DO.exec(place) ?? []
  return action === undefined ? null : { action, nth: Number(nth), field }
}
export function endOfPlaces(places: Iterable<readonly [place: string, value: Json | undefined]>): EndOfRun {
  const end: { result?: string; state?: string; text?: string } = {}
  const actions = new Map<string, DoneInRun & { with: Record<string, Json> }>()
  for (const [place, value] of places) {
    const part = partOfEnd(place)
    if (!part || value === undefined) continue
    if (!('action' in part)) {
      end[part.field] = String(value)
      continue
    }
    const key = `${part.action}#${part.nth}`
    const one = actions.get(key) ?? actions.set(key, { action: part.action, times: 1, with: {} }).get(key)!
    if (part.field === null) one.times = Number(value)
    else one.with[part.field] = value
  }
  const done = [...actions.values()].map(({ with: given, ...one }) => ({ ...one, ...(Object.keys(given).length > 0 && { with: given }) }))
  return { ...(end as EndOfRun), ...(done.length > 0 && { actions: done }) }
}

type Decided = Pick<SavedCase, 'tests' | 'said'>
/** What came out, or was decided, and what is right, with their places. */
export const placesDecided = ({ tests }: Pick<SavedCase, 'tests'>, decision: JsonFields): Array<[place: string, value: Json]> => (tests.kind === 'runs' ? placesOfEnd(decision as EndOfRun) : placesOf(decision))

/** Which of those that decided then said this, or -1. */
export const whoSaid = ({ tests, said }: Decided, right: JsonFields): number =>
  said.findIndex(({ decision }) => (tests.kind === 'runs' ? isAsItCame(decision as EndOfRun, right as EndOfRun) : equal(decision, right)))

/** Whether what came out was right, in one word. */
export type Mark = 'right' | 'wrong' | 'open' | 'left out'
export function markOf(one: Pick<SavedCase, 'tests' | 'said' | 'state' | 'because' | 'right'>): Mark {
  if (one.state === 'left_out') return 'left out'
  if (one.state === 'open') return one.because === 'was_wrong' ? 'wrong' : 'open'
  return whoSaid(one, one.right!) === 0 ? 'right' : 'wrong'
}

/** What a run said of itself, as the first decision of its case. */
export const saidOfRun = (test: PackageTest): SavedCase['said'] => [{ decision: endOfRun(test) as JsonFields, day: test.at?.slice(0, 10) ?? null, times: 1 }]
