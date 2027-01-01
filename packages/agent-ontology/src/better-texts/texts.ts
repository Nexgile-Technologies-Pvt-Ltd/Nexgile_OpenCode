/**
 * The texts by which an agent chooses a tool and fills it in: the title, when to use it and when not, the other words for it, and what each field
 * holds. They stand in the title and the descriptions of a read or an action, so the format of a package has nothing new.
 *
 * A description has up to three lines: when to use it, when not ("Not for returns. …"), and "Found by: order, parcel".
 */
import { PACKAGE_LIMITS } from '@nexgile/agent-spec/schema'
import type { EntryContent, MapEntry } from '../entry/index.ts'
import { languageOf } from '../from-documents/document.ts'

type Fields = Record<string, unknown>
const isFields = (value: unknown): value is Fields => typeof value === 'object' && value !== null && !Array.isArray(value)

export interface CallTexts {
  title: string
  when: string | null
  whenNot: string | null
  words: string[]
  /** By the place of the field: `input.id`, `output.lines[].sku`. Null: nobody has written anything. */
  fields: Record<string, string | null>
}
/** What changes: a place that is not named stays as it is. */
export interface TextChange {
  title?: string
  when?: string | null
  whenNot?: string | null
  words?: string[]
  fields?: Record<string, string>
}

export interface FieldAt {
  place: string
  name: string
  schema: Fields
  /** An input that a call cannot do without. */
  needed: boolean
}

/** Of one call. What comes behind them stays as it is. */
export const MOST_FIELDS = 60
const DEEPEST = 5

/** The inputs of a call, and after them what it gives. */
export function fieldsOf({ input, output }: EntryContent): FieldAt[] {
  const found: FieldAt[] = []
  const walk = (schema: unknown, place: string, depth: number, isInput: boolean): void => {
    if (!isFields(schema) || depth > DEEPEST) return
    if (schema.type === 'array') return walk(schema.items, `${place}[]`, depth + 1, isInput)
    if (!isFields(schema.properties)) return
    const needed = new Set(Array.isArray(schema.required) ? schema.required : [])
    for (const [name, one] of Object.entries(schema.properties)) {
      if (!isFields(one) || found.length >= MOST_FIELDS) continue
      found.push({ place: `${place}.${name}`, name, schema: one, needed: isInput && depth === 0 && needed.has(name) })
      walk(one, `${place}.${name}`, depth + 1, isInput)
    }
  }
  walk(input, 'input', 0, true)
  walk(output, 'output', 0, false)
  return found
}

const FOUND_BY = { en: 'Found by', de: 'Gefunden über' }
const WORDS_LINE = /^(?:Found by|Gefunden über): (.+)$/u
const NOT_LINE = /^(?:Not|Nicht|Do not|Don['’]t|Never|Kein|Keine|Take|Nimm)(?!\p{L})/u

const NOT_FOR = { en: 'Not for this:', de: 'Nicht dafür:' }
/** "When not" with a first word that says so. "When somebody only asks for the price." below the other sentence would read as one more reason to take the call. */
const notLineOf = (text: string, when: string | null): string => (NOT_LINE.test(text) ? text : `${NOT_FOR[languageOf(`${when ?? ''} ${text}`) ?? 'en']} ${text}`)

const lineOf = (text: unknown): string => (typeof text === 'string' ? text.trim() : '')

export function textsOf(content: EntryContent): CallTexts {
  const lines = lineOf(content.description).split('\n').map((line) => line.trim()).filter((line) => line !== '')
  const words = WORDS_LINE.exec(lines.at(-1) ?? '')?.[1]
  if (words !== undefined) lines.pop()
  const whenNot = lines.length > 1 && NOT_LINE.test(lines.at(-1)!) ? lines.pop()! : null
  return {
    title: lineOf(content.title),
    when: lines.length > 0 ? lines.join('\n') : null,
    whenNot,
    words: words === undefined ? [] : words.split(',').map((word) => word.trim()).filter((word) => word !== ''),
    fields: Object.fromEntries(fieldsOf(content).map(({ place, schema }) => [place, lineOf(schema.description) || null])),
  }
}

/** The description with these three, or null when there is nothing to say. */
export function descriptionOf({ when, whenNot, words }: Pick<CallTexts, 'when' | 'whenNot' | 'words'>): string | null {
  const lines = [when, whenNot && notLineOf(whenNot, when)].filter((line) => line !== null && line !== '')
  if (words.length > 0) lines.push(`${FOUND_BY[languageOf(lines.join(' ')) ?? 'en']}: ${words.join(', ')}`)
  return lines.length > 0 ? lines.join('\n') : null
}

/** The longest that each text may be, so that a description always holds all three. */
export const LONGEST = { title: 80, when: 600, whenNot: 400, word: 40, words: 12, field: 300 } as const
export const isTooLong = (texts: CallTexts): boolean =>
  texts.title.length > PACKAGE_LIMITS.title || (descriptionOf(texts)?.length ?? 0) > PACKAGE_LIMITS.description || Object.values(texts.fields).some((text) => (text?.length ?? 0) > PACKAGE_LIMITS.description)

/** The content with other texts, and with nothing else changed. */
export function withTexts(content: EntryContent, change: TextChange): EntryContent {
  const before = textsOf(content)
  const describesAnew = change.when !== undefined || change.whenNot !== undefined || change.words !== undefined
  const description = describesAnew ? descriptionOf({ when: change.when ?? (change.when === null ? null : before.when), whenNot: change.whenNot === undefined ? before.whenNot : change.whenNot, words: change.words ?? before.words }) : undefined
  const next: EntryContent = { ...content, ...(change.title !== undefined && { title: change.title }), ...(description != null && { description }) }
  if (description === null) delete next.description
  if (!change.fields || Object.keys(change.fields).length === 0) return next
  const { input, output } = structuredClone({ input: content.input, output: content.output })
  const copy = { ...next, ...(input !== undefined && { input }), ...(output !== undefined && { output }) }
  const texts = new Map(Object.entries(change.fields))
  for (const { place, schema } of fieldsOf(copy)) {
    const text = texts.get(place)
    if (text === '') delete schema.description
    else if (text !== undefined) schema.description = text
  }
  return copy
}

/** Each text by its place: `title`, `when`, `whenNot`, `words` and the fields. */
export function byPlace({ title, when, whenNot, words, fields }: CallTexts): Map<string, string> {
  return new Map([['title', title], ['when', when ?? ''], ['whenNot', whenNot ?? ''], ['words', words.join(', ')], ...Object.entries(fields).map(([place, text]) => [place, text ?? ''] as const)])
}

/** What the machine found last, as it stands beside the entry. */
function foundLast({ lastFound }: MapEntry): EntryContent | null {
  if (lastFound === undefined) return null
  try {
    return JSON.parse(lastFound) as EntryContent
  } catch {
    return null
  }
}

/**
 * The places whose text a person wrote, or took over: it is another one than the machine found. No proposal ever replaces it. In an entry that no machine
 * found, every text is a person's.
 */
export function placesOfPerson(entry: MapEntry): Set<string> {
  const now = byPlace(textsOf(entry.content))
  const found = foundLast(entry)
  if (!found && entry.writtenBy.kind === 'program') return new Set()
  const before = found ? byPlace(textsOf(found)) : null
  return new Set([...now].filter(([place, text]) => text !== '' && text !== (before?.get(place) ?? '')).map(([place]) => place))
}
