/** The files that came with an answer: the numbers that they have got here take their places in it. */
import type { DataSchema } from '@nexgile/agent-spec/schema'
import { type CameAlong, type Clock, type Json, placeOfFile, type RunScope } from '../contracts/index.ts'
import { untilItAnswers } from '../ledger/index.ts'
import { fieldOf, filePlaces } from './in-input.ts'

const LEFT_OUT = Symbol('left out')

/**
 * `kept`: for what stands in the place of a file, its number, or null when nobody gets the file. Such a one is missing in its list. A record that
 * cannot be without its file goes with it. Undefined: that is the whole answer.
 */
export function withNumbers(schema: DataSchema, answer: Json, kept: ReadonlyMap<string, string | null>): Json | undefined {
  const at = (inner: DataSchema, value: Json): Json | typeof LEFT_OUT => {
    if (value === null) return value
    if (inner.type === 'string') return inner.format === 'file' && typeof value === 'string' && kept.has(value) ? (kept.get(value) ?? (inner.nullable ? null : LEFT_OUT)) : value
    if (inner.type === 'array') return Array.isArray(value) ? value.map((one) => at(inner.items, one)).filter((one) => one !== LEFT_OUT) : value
    if (inner.type !== 'object' || typeof value !== 'object' || Array.isArray(value)) return value
    const fields: Array<[string, Json]> = []
    for (const [name, one] of Object.entries(value)) {
      const field = Object.hasOwn(inner.properties, name) ? inner.properties[name]! : null
      const put = field === null ? one : at(field, one)
      if (put !== LEFT_OUT) fields.push([name, put])
      else if (inner.required?.includes(name)) return LEFT_OUT
    }
    return Object.fromEntries(fields)
  }
  const whole = at(schema, answer)
  return whole === LEFT_OUT ? undefined : whole
}

/** Keeps them as files of a run: `StoredCameAlong`. */
interface Keeps {
  keep(scope: RunScope, from: { key: string; requestKey: string; connection: string }, files: ReadonlyArray<CameAlong & { field: string; types?: readonly string[]; maxBytes?: number | null }>, signal: AbortSignal): Promise<Array<{ id: string } | { why: string }>>
}

/**
 * The files of an answer become files of the run, and their numbers take their places. What the package does not name is not kept. No output: the
 * answer cannot be without a file that nobody gets. `tool`: whose answer it is, for people.
 *
 * - Repeat: with the same `key`, the same bytes at the same place get the same number.
 * - Restart: as a repeat.
 */
export async function keptInAnswer(
  { cameAlong, clock }: { cameAlong?: Keeps | undefined; clock: Clock },
  { scope, tool, schema, from, signal }: { scope: RunScope; tool: string; schema: DataSchema; from: Parameters<Keeps['keep']>[1]; signal: AbortSignal },
  { output, files = [], notes }: { output: Json; files?: readonly CameAlong[]; notes: readonly string[] },
): Promise<{ output: Json | undefined; notes: string[] }> {
  const places = new Map(filePlaces(schema, output).toReversed().map((place) => [place.id, place]))
  const wanted = files.flatMap((file, at) => {
    const place = places.get(placeOfFile(at))
    return place ? [{ ...file, place: placeOfFile(at), field: `${tool}.${fieldOf(place)}`, types: place.types, maxBytes: place.maxBytes }] : []
  })
  const kept = cameAlong ? await untilItAnswers({ clock, signal }, () => cameAlong.keep(scope, from, wanted, signal)) : wanted.map(() => ({ why: 'Nothing here keeps files.' }))
  const numbers = new Map(wanted.map(({ place }, at) => [place, 'id' in kept[at]! ? kept[at].id : null]))
  return { output: withNumbers(schema, output, numbers), notes: [...notes, ...new Set(kept.flatMap((one) => ('why' in one ? [`A file was left out. ${one.why}`] : [])))] }
}
