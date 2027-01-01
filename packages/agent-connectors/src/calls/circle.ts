/**
 * What an action has worked on in a system, and what an entry of a start is about, in the same words. With them the Runtime sees when a workflow
 * begins because of its own work, or because of another program that answers it, again and again.
 */
import { type Json, type JsonObject, isObject } from '../json.ts'
import type { AppDescription, StartDescription } from '../schema/index.ts'

type Circle = NonNullable<StartDescription['circle']>

/** What an action of ours has worked on there. */
export interface ThingDone {
  /** The same for the action and for an entry that is about this thing. */
  name: string
  /** The action has made it: nobody had named it before. */
  isMade: boolean
}
/** What an entry is about. */
export interface ThingOfEntry {
  name: string
  /** The entry is this thing, and not an answer to it or something within it. So when the action has made it, the action has made the entry. */
  isItself: boolean
}

const valueOf = (value: Json | undefined): string | null => (typeof value === 'number' || typeof value === 'boolean' || (typeof value === 'string' && value !== '') ? String(value) : null)

/** `by`: with other actions, it is another thing. To put a label on a mail brings no mail, and to answer it does. */
function nameOf(app: string, names: readonly string[], values: ReadonlyArray<string | null>, by: Circle['by']): string | null {
  if (values.includes(null)) return null
  const fields = names.map((name, index) => [name, values[index]!] as const).toSorted(([a], [b]) => (a < b ? -1 : 1))
  return JSON.stringify([app, fields, ...(by ? [by.toSorted()] : [])])
}

/** For an action that has changed something. `output`: the whole answer, also what the package does not ask for. */
export function thingsDone(app: Pick<AppDescription, 'id' | 'starts'>, action: string, input: JsonObject, output: Json | undefined): ThingDone[] {
  const said = isObject(output) ? output : {}
  const found = new Map<string, ThingDone>()
  for (const { circle } of Object.values(app.starts ?? {})) {
    if (!circle || (circle.by && !circle.by.includes(action))) continue
    for (const thing of circle.of) {
      const names = Object.keys(thing)
      const [given, answered] = [names.map((name) => valueOf(input[name])), names.map((name) => valueOf(said[name]))]
      const isMade = names.some((_, index) => answered[index] !== null && answered[index] !== given[index])
      const now = nameOf(app.id, names, answered.map((value, index) => value ?? given[index]!), circle.by)
      const before = nameOf(app.id, names, given, circle.by)
      if (before !== null && before !== now) found.set(before, { name: before, isMade: false })
      if (now !== null) found.set(now, { name: now, isMade })
    }
  }
  return [...found.values()]
}

/** For an entry, as the catalogue gives it. A start in a version of before is about the same as that of today. */
export function thingsOfEntry(app: Pick<AppDescription, 'id' | 'starts'>, start: string, output: JsonObject): ThingOfEntry[] {
  const circle = Object.hasOwn(app.starts ?? {}, start) ? app.starts![start]!.circle : undefined
  return (circle?.of ?? []).flatMap((thing) => {
    const fields = Object.entries(thing)
    const name = nameOf(app.id, fields.map(([own]) => own), fields.map(([, field]) => valueOf(output[field])), circle!.by)
    return name === null ? [] : [{ name, isItself: fields.every(([own, field]) => own === field) }]
  })
}
