/**
 * When more than one thing of a request can be put right with a press ("No, take K-2", "No, take 4 March 2027"), a press would put one of them right, and the
 * same letter would come back for each of the others. So they stand together in one form, and one no is for all of them (docs/agents/several-reasons.md).
 */
import type { Language } from '../i18n/index.ts'
import { otherReadings } from './other-reading.ts'
import { otherRecords } from './other-record.ts'
import { otherTimesFree } from './other-time.ts'
import type { Approval } from './words.ts'

/** One thing, and what can stand in its place. `written`: what the request has there. */
export interface Correction {
  kind: 'reading' | 'address' | 'phone' | 'nobody' | 'colleague' | 'came' | 'record' | 'time'
  written: string
  ways: Array<{ value: string; name: string; wanted: Record<string, unknown> }>
}

export function correctionsOf(view: Pick<Approval, 'agent' | 'takesBack' | 'input' | 'twoWays' | 'unread' | 'nobodyReads' | 'cameIn' | 'oneOf' | 'appointment'>, language: Language): Correction[] {
  const all: Correction[] = []
  const add = (kind: Correction['kind'], written: string, way: Correction['ways'][number], isOwn: boolean): void => {
    const known = isOwn ? undefined : all.find((one) => one.kind === kind && one.written === written)
    if (known) known.ways.push(way)
    else all.push({ kind, written, ways: [way] })
  }
  // two days that are written alike can mean two days
  for (const { kind, written, value, wanted } of otherReadings(view, language)) add(kind, written, { value, name: value, wanted }, kind === 'reading')
  for (const { key, name, took, wanted } of otherRecords(view)) add('record', took, { value: key, name, wanted }, false)
  for (const { written, value, wanted } of otherTimesFree(view, language)) add('time', written, { value, name: value, wanted }, false)
  return all
}

const isGroup = (value: unknown): value is Record<string, unknown> => typeof value === 'object' && value !== null
/** The input with the change of each of `wanted`, which are whole inputs with one change each. */
export function allIn<T>(input: T, wanted: readonly unknown[]): T {
  const changed = wanted.filter((one) => JSON.stringify(one) !== JSON.stringify(input))
  if (changed.length === 0) return input
  const last = changed.at(-1) as T
  if (!isGroup(input) || !changed.every((one) => isGroup(one) && Array.isArray(one) === Array.isArray(input) && Object.keys(one).length === Object.keys(input).length)) return last
  const inside = (name: string): unknown => allIn(input[name], changed.map((one) => (one as Record<string, unknown>)[name]))
  return (Array.isArray(input) ? input.map((_, at) => inside(String(at))) : Object.fromEntries(Object.keys(input).map((name) => [name, inside(name)]))) as T
}
