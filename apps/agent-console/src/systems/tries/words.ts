/** What the list of tries says about each one: with which values it was, and the first thing that came back. */
import type { DataSchema, Json, ObjectData } from '@nexgile/agent-spec/schema'
import { takeFilesOut } from '@nexgile/agent-spec/file-places'

/** One value of an input or an answer, with what its form calls it. */
export interface Told {
  name: string
  value: string
  /** Of a yes or no: which of both, so that it stands there in the language of the reader. */
  isYes?: boolean
}

/** So many values stand in one line, and so much of each. */
const MOST = 2
const LONGEST = 60

/** Of the number of a commit people read the beginning. */
const COMMIT = /^[0-9a-f]{40}$/
const short = (text: string): string => {
  if (COMMIT.test(text)) return text.slice(0, 7)
  const [line = ''] = text.trim().split('\n')
  return line.length > LONGEST || line.length < text.trim().length ? `${line.slice(0, LONGEST).replace(/[\ud800-\udbff]$/, '')}…` : line
}

/** `Repository with its owner, such as acme/shop` is what a field asks for. Beside its value the beginning is enough. */
export const called = (title: string): string => title.split(/[,.:;(]\s?/)[0]!.trim() || title

const toldOf = ({ name, value, isYes }: Told): Told => ({ name, value, ...(isYes !== undefined && { isYes }) })

/** The values in the order of the form, each with its place. What is empty says nothing. */
function leavesOf(schema: DataSchema, value: unknown, name: string, place = ''): Array<Told & { place: string }> {
  if (value === null || value === undefined || value === '') return []
  if (schema.type === 'object') {
    if (typeof value !== 'object' || Array.isArray(value)) return []
    return Object.entries(schema.properties).flatMap(([key, one]) => (Object.hasOwn(value, key) ? leavesOf(one, (value as Record<string, unknown>)[key], one.title === undefined ? key : called(one.title), `${place}/${key}`) : []))
  }
  if (schema.type === 'array') {
    if (!Array.isArray(value)) return []
    // a list of words is one value, and of a list of records each has its own ones
    if (schema.items.type !== 'object' && schema.items.type !== 'array') return value.length === 0 ? [] : [{ name, value: short(value.map(String).join(', ')), place }]
    return value.flatMap((one, index) => leavesOf(schema.items, one, name, `${place}/${index}`))
  }
  return typeof value === 'object' ? [] : [{ name, value: short(String(value)), place, ...(typeof value === 'boolean' && { isYes: value }) }]
}

/**
 * With which values it was tried. After another try of the same action, those that are different, because the others were read there. A value that
 * is left out this time says nothing, so without another one the first values stand there.
 */
export function valuesOf(schema: ObjectData, input: Readonly<Record<string, unknown>>, before: Readonly<Record<string, unknown>> | null): Told[] {
  const [now, then] = [leavesOf(schema, input, ''), new Map(before === null ? [] : leavesOf(schema, before, '').map(({ place, value }) => [place, value]))]
  const others = before === null ? [] : now.filter(({ place, value }) => then.get(place) !== value)
  const first = now.filter(({ place }) => schema.required?.includes(place.split('/')[1]!) ?? false)
  return (others.length > 0 ? others : first.length > 0 ? first : now).slice(0, MOST).map(toldOf)
}

/** So many lists of an answer stand in its line. */
const MOST_LISTS = 3

/**
 * The first value that came back and that nobody had written in the form: the number of a commit, the key of an issue. Of a list, how many entries it has. An
 * answer that begins with a list of records says of each such list how many are in it: two were handed over, and one was refused. One that begins with several
 * counts says each that is not zero. Null: the answer says nothing new.
 */
export function headOf(schema: DataSchema, output: unknown, input: Told[]): Told[] | { count: number } | null {
  if (Array.isArray(output)) return { count: output.length }
  const counts = countsOf(schema, output)
  if (counts.length > 0) return counts
  const written = new Set(input.map(({ value }) => value))
  const first = leavesOf(schema, output, '').find(({ value }) => !written.has(value))
  if (!first) return null
  if (!/^\/[^/]+\/\d+\//.test(first.place)) return [toldOf(first)]
  // the first value of one entry says little about a list of them, and "1 entry" alone hides that it is the one that was refused
  const { properties } = schema as ObjectData
  const lists = listsOf(properties, output as Record<string, unknown>)
  return Object.values(properties).filter(({ type }) => type === 'array').length === 1 ? { count: Number(lists[0]!.value) } : lists
}

/** What the action that takes a try back needs, as the Runtime fills it: the values of the same name, first from the answer. Null: one is missing. */
export function inputOfUndo(schema: ObjectData, input: Readonly<Record<string, unknown>>, output: unknown): Record<string, unknown> | null {
  const known = { ...input, ...(typeof output === 'object' && !Array.isArray(output) ? output : null) }
  const found = Object.fromEntries(Object.entries(known).filter(([name, value]) => Object.hasOwn(schema.properties, name) && value !== null && value !== undefined))
  return (schema.required ?? []).every((name) => Object.hasOwn(found, name)) ? found : null
}

/** What stands in front of all else in an answer when there is more than one: 409 were changed, 2 refused and 1 was not found. */
function countsOf(schema: DataSchema, output: unknown): Told[] {
  const all = schema.type === 'object' ? Object.entries(schema.properties) : []
  const other = all.findIndex(([, { type }]) => type !== 'integer')
  const counts = other < 0 ? all : all.slice(0, other)
  return counts.length < 2 ? [] : leavesOf({ type: 'object', properties: Object.fromEntries(counts) }, output, '').flatMap(({ name, value }) => (value === '0' ? [] : [{ name, value }])).slice(0, MOST_LISTS)
}
const listsOf = (properties: ObjectData['properties'], output: Record<string, unknown>): Told[] =>
  Object.entries(properties)
    .flatMap(([key, { type, title }]) => {
      const all = output[key]
      return type === 'array' && Array.isArray(all) && all.length > 0 ? [{ name: title === undefined ? key : called(title), value: String(all.length) }] : []
    })
    .slice(0, MOST_LISTS)

/** Everything that somebody has written in the form. */
export const allOf = (schema: ObjectData, input: Readonly<Record<string, unknown>>): Told[] => leavesOf(schema, input, '').map(toldOf)

/** The fields that an action does not need and for which its example has nothing: they would hide the few that count. */
export const besideOf = (schema: ObjectData, example: Readonly<Record<string, unknown>> | undefined): string[] =>
  Object.keys(schema.properties).filter((name) => !(schema.required?.includes(name) ?? false) && (example === undefined || !Object.hasOwn(example, name)))

/** A field for a file holds the name of a made-up one. The files go beside the input, each with its place. */
export function withFiles(schema: ObjectData, input: Record<string, unknown>, text: string): { input: Record<string, unknown>; files: Array<{ path: Array<string | number>; name: string; text: string }> } {
  const { value, files } = takeFilesOut(schema, input as Json)
  return { input: value as Record<string, unknown>, files: files.map(({ path, file }) => ({ path, name: String(file), text })) }
}

/** The number of a try, from the name of its request: the same request is the same try, whatever became of the first answer. */
export const numberOf = (name: string): string => `${name.slice(0, 8)}-${name.slice(8, 12)}-4${name.slice(13, 16)}-8${name.slice(17, 20)}-${name.slice(20, 32)}`

const SECOND = 1000
/** So long until the page asks again how a try stands. Most are over within a second or two, and one that waits for a person is not. */
export function pauseOf(look: { state: string; startedAt: string } | undefined, now: number): number {
  if (!look) return SECOND
  if (look.state === 'waits') return 3 * SECOND
  if (look.state !== 'works') return 3_600 * SECOND
  const since = now - Date.parse(look.startedAt)
  return since < 15 * SECOND ? 0.7 * SECOND : since < 60 * SECOND ? 2 * SECOND : 5 * SECOND
}
