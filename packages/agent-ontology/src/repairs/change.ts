/**
 * DRF-5 (#2450): a change of the company map that makes a wrong answer right, as it is proposed: which fields of which entries get another value. Whose entry it is, who may see it, where it comes
 * from and who approved it are no part of any change: a wrong answer never changes that.
 */
import { ExampleSchema, LinkSchema, MapThingSchema, MapWordSchema, NumberSchema, ObjectSchema } from '@nexgile/agent-spec/schema'
import { contentTextOrNull, diffContents, type EntryContent } from '../entry/index.ts'
import { withoutPapers } from '../checks/index.ts'
import { LIMITS } from './terms.ts'

/** What a change can name, and the fields that it can set. A field of a table stands as `fields.state.value_words`: its type, its place and who may use it stay. */
const FIELDS = {
  number: ['description', 'also', 'formula', 'where', 'unit', 'rates', 'day'],
  link: ['description', 'from', 'to', 'many', 'when'],
  object: ['description'],
  thing: ['description', 'leading', 'leads'],
  word: ['description', 'also', 'stands_for'],
  example: ['question', 'also', 'query'],
} as const satisfies Record<string, readonly string[]>
/** What a change can say of one field of a table. */
const OF_A_FIELD = ['title', 'description', 'also', 'value_words'] as const
const SCHEMAS = { number: NumberSchema, link: LinkSchema, object: ObjectSchema, thing: MapThingSchema, word: MapWordSchema, example: ExampleSchema } as const

export type RepairedKind = keyof typeof FIELDS
export const REPAIRED_KINDS = Object.keys(FIELDS) as RepairedKind[]
/** So many entries change at once, and so many of their fields. More is another map, and nobody can say what of it helped. */
export const MOST_CHANGES = 3
const MOST_SET = 6

/** `set`: null takes a field out. */
export interface Change {
  kind: RepairedKind
  id: string
  set: Record<string, unknown>
}
export interface MapText {
  kind: string
  id: string
  content: EntryContent
}

export const isRepaired = (kind: string): kind is RepairedKind => Object.hasOwn(FIELDS, kind)
const isGroup = (value: unknown): value is Record<string, unknown> => typeof value === 'object' && value !== null && !Array.isArray(value)
const own = (of: unknown, name: string): unknown => (isGroup(of) && Object.hasOwn(of, name) ? of[name] : undefined)

/** Why this field is none that a wrong answer can change. Null: it is one. */
function whyNotSet(kind: RepairedKind, content: EntryContent, path: string): string | null {
  const [name, field, part, more] = path.split('.')
  if (kind === 'object' && name === 'fields') {
    if (!field || !isGroup(own(content.fields, field))) return `The table has no field "${field ?? ''}".`
    if (more === undefined && (OF_A_FIELD as readonly string[]).includes(part ?? '')) return null
    return `Of a field only ${OF_A_FIELD.join(', ')} can change here, as "fields.${field}.${OF_A_FIELD[0]}".`
  }
  if (field === undefined && (FIELDS[kind] as readonly string[]).includes(name!)) return null
  return `"${path}" cannot change here. Of this kind of entry these can: ${[...FIELDS[kind], ...(kind === 'object' ? OF_A_FIELD.map((one) => `fields.<name>.${one}`) : [])].join(', ')}.`
}

function withField(of: Readonly<Record<string, unknown>>, [name, ...rest]: readonly string[], value: unknown): Record<string, unknown> {
  const next = { ...of }
  if (rest.length > 0) next[name!] = withField(isGroup(of[name!]) ? (of[name!] as Record<string, unknown>) : {}, rest, value)
  else if (value === null || value === undefined) delete next[name!]
  else next[name!] = value
  return next
}
export const withChange = (content: EntryContent, { set }: Pick<Change, 'set'>): EntryContent => Object.entries(set).reduce<Record<string, unknown>>((all, [path, value]) => withField(all, path.split('.'), value), content) as EntryContent

export type Changed = { ok: true; entries: MapText[] } | { ok: false; why: string }
/** The entries as they are with these changes, or why that is none: in sentences for whoever proposed it, a model too. */
export function changed(map: readonly MapText[], changes: readonly Change[]): Changed {
  const no = (why: string): Changed => ({ ok: false, why })
  if (changes.length === 0) return no('This changes nothing.')
  if (changes.length > MOST_CHANGES) return no(`At most ${MOST_CHANGES} entries can change at once. Take the one that is wrong.`)
  const entries: MapText[] = []
  for (const change of changes) {
    const { kind, id, set } = change
    if (!isRepaired(kind)) return no(`An entry of the kind "${String(kind)}" cannot change here.`)
    const before = map.find((one) => one.kind === kind && one.id === id)
    if (!before) return no(`The map has no entry ${kind}/${id}.`)
    if (entries.some((one) => one.kind === kind && one.id === id)) return no(`${kind}/${id} stands here twice. Put both changes together.`)
    const paths = Object.keys(set)
    if (paths.length === 0 || paths.length > MOST_SET) return no(`Change one to ${MOST_SET} fields of ${kind}/${id}.`)
    for (const path of paths) { const why = whyNotSet(kind, before.content, path); if (why) return no(why) }
    const content = withChange(before.content, change)
    if (contentTextOrNull(content) === null) return no(`${kind}/${id}: there is a value in it that no entry can have. Write a number with a point as a text.`)
    const read = SCHEMAS[kind].safeParse(withoutPapers(content))
    if (!read.success) return no(`${kind}/${id}: ${read.error.issues.slice(0, 3).map(({ path, message }) => `${path.join('.')}: ${message}`).join(' ')}`)
    if (diffContents(before.content, content).length === 0) return no(`${kind}/${id} says this already.`)
    entries.push({ kind, id, content })
  }
  return { ok: true, entries }
}

/** One text for the same changes, whoever found them and in whichever order. */
export const keyOfChanges = (changes: readonly Change[]): string =>
  JSON.stringify(changes.map(({ kind, id, set }) => [`${kind}/${id}`, Object.entries(set).toSorted(([a], [b]) => (a < b ? -1 : 1))] as const).toSorted(([a], [b]) => (a < b ? -1 : 1)))

/** Numbers that turn one unit into another, or a share into per cent. */
const USUAL: ReadonlySet<string> = new Set(['0', '1', '2', '7', '10', '12', '24', '30', '60', '100', '365', '1000', '3600', '10000', '1000000'])
const numbersIn = (value: unknown): string[] => (typeof value === 'string' ? value.replace(/"[^"]*"/g, ' ').match(/(?<![\w.])\d+(?:\.\d+)?/g) ?? [] : [])
/** "Within 5 days" says which rows count, as long as it is a limit that people set. */
const withoutLimits = (value: unknown): unknown => (typeof value === 'string' ? value.replace(/([<>]=?\s*)(\d+)(?![\w.])/g, (text, before: string, limit: string) => (LIMITS.includes(Number(limit)) ? before : text)) : value)
/**
 * A number that a formula, a condition or a query brings along instead of counting it: `sum(amount) * 0 + 1451` is right today and says nothing. Null: there is none. `said`: what may stand in it,
 * such as the question. What the person wrote as the right number is none of it.
 */
export function inventedNumber(map: readonly MapText[], changes: readonly Change[], said: string): string | null {
  const of = (content: EntryContent | undefined): unknown[] => [content?.formula, content?.where, content?.query]
  const known = new Set([...USUAL, ...(said.match(/\d+(?:\.\d+)?/g) ?? []), ...map.flatMap(({ content }) => of(content).flatMap(numbersIn))])
  return changes.flatMap(({ set }) => [set.formula, set.where, set.query].map(withoutLimits).flatMap(numbersIn)).find((one) => !known.has(one)) ?? null
}

/** Words of a person that a change would carry into the map, such as a name or an address that stand in no entry and not in the question. Null: there is none. */
export function carriedOver(map: readonly MapText[], changes: readonly Change[], { said, question }: { said: string; question: string }): string | null {
  const wordsIn = (text: string): string[] => text.match(/[\p{L}\p{N}](?:[\p{L}\p{N}@._+-]*[\p{L}\p{N}])?/gu) ?? []
  const there = new Set([...map.map(({ content }) => JSON.stringify(content)), question].flatMap(wordsIn).map((one) => one.toLowerCase()))
  // a name, an address or a number of somebody: not a word that is large only because a sentence begins with it, and not the 5 of "within 5 days"
  const own = new Set([...said.matchAll(/(^|[.!?:"“„]\s*)?([\p{L}\p{N}](?:[\p{L}\p{N}@._+-]*[\p{L}\p{N}])?)/gu)].flatMap(([, begins, word]) => (/[\p{N}@]/u.test(word!) || (begins === undefined && /^\p{Lu}/u.test(word!)) ? [word!.toLowerCase()] : [])).filter((one) => !there.has(one)))
  return changes.flatMap(({ set }) => wordsIn(Object.values(set).map((value) => JSON.stringify(value) ?? '').join(' '))).find((one) => own.has(one.toLowerCase()) && !LIMITS.includes(Number(one))) ?? null
}

const OF_COUNTING: ReadonlySet<string> = new Set(['formula', 'where', 'rates', 'day', 'from', 'to', 'when', 'many', 'leads', 'leading', 'query'])
/** It changes what words mean, and not how something is counted: the same question to the map gives the same number, and only whoever reads the words asks another one. */
export const isOfWords = (changes: readonly Change[]): boolean => changes.every(({ set }) => Object.keys(set).every((path) => !OF_COUNTING.has(path)))
