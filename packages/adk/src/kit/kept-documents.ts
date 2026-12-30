/** Documents that a workflow puts into a knowledge base, in code, so that the next run finds them (docs/agents/knowledge-bases.md). */
import { list, optional, type Duration, type Field, type Fields, type FieldSpec, type HoldsOf } from './data.ts'
import { DescriptionError, inWords, isGroup, needs, only, said, type Role } from './entry.ts'
import type { ContentDataKind } from './content-rules.ts'
import { expressionText, itemsOf, passedOn, root, templateText, type AnyExpr, type ExprOf, type IntegerExpr, type ListExpr, type ObjectExpr, type TextExpr, type UnknownExpr } from './expr.ts'
import type { Sent } from './map.ts'

/** The knowledge base, and what holds for each document that the step works with. */
interface InBase {
  /** A connection of the kind `knowledge`, as `connections` of the package calls it. The page of the base names the packages that may bring documents. */
  connection: string
  /** Who may find it: `[role('legal')]`. Everybody who may search in the base when nothing is written. */
  readers?: readonly Role[]
  /** What is hidden before it is kept: `['name', 'email']`. Of a file, its text is then kept, and not the file. */
  hide?: readonly ContentDataKind[]
  /** `'wait'`: until the document can be found, also when the owner of the base has to say yes first. This holds when nothing is written. */
  then?: 'wait' | 'go_on'
  /** How long it waits at most. After it the step fails, and the document still comes into the base. */
  deadline?: Duration
}
interface Keyed {
  /** What the document is, under a name that stays: `` `ticket-${w.input.number}` ``. The next one with the same key replaces it. */
  key: string | AnyExpr
}
interface Said extends Keyed {
  /** What people call it. The name of the file or the key when nothing is written. */
  name?: string | AnyExpr
  /** What is known about it beside its text, for a search that takes only some documents. */
  fields?: { readonly [name: string]: Sent }
}
/** A document that comes into the base: a file of the case, or a text in Markdown. */
export type DocumentToKeep = Said & ({ file: TextExpr | UnknownExpr | string; text?: never } | { text: string | AnyExpr; file?: never })

type Looking = { /** Only looks whether it is there. */ look: true; takeOut?: never; then?: never; deadline?: never }
type Taking = { /** Takes it out of the base. */ takeOut: true; look?: never }
type Bringing = { look?: never; takeOut?: never }
type Nothing = { file?: never; text?: never; name?: never; fields?: never; readers?: never; hide?: never }

/** One document. */
export type KeepOne = InBase & { items?: never; document?: never } & ((DocumentToKeep & Bringing) | (Keyed & Nothing & (Looking | Taking)))
/** One for each entry of a list, in one change of the base. */
export type KeepEach<Item extends FieldSpec = FieldSpec> = InBase & {
  /** A list with at most 200 entries. */
  items: ListExpr<Item> | UnknownExpr | string
} & ((Bringing & { /** The document of one entry. */ document: (item: ExprOf<Item>, index: IntegerExpr) => DocumentToKeep }) | ((Looking | Taking) & { /** The key of one entry. */ document: (item: ExprOf<Item>, index: IntegerExpr) => Keyed }))

/** What a look says: whether it is there, and what stands there. */
type Seen = { readonly key: 'text'; readonly isThere: 'boolean'; readonly title: Field<HoldsOf<'text'>, true>; readonly version: Field<HoldsOf<'integer'>, true>; readonly address: Field<HoldsOf<'text'>, true>; readonly changedAt: Field<HoldsOf<'date-time'>, true> }
/** `version` is that of the base which has it, and `address` leads a person to it. */
type Kept<What> = What extends { readonly look: true } ? Seen
  : What extends { readonly then: 'go_on' } ? { readonly key: 'text'; readonly wasThere: 'boolean' }
  : What extends { readonly takeOut: true } ? { readonly key: 'text'; readonly wasThere: 'boolean'; readonly version: 'integer' }
  : { readonly key: 'text'; readonly wasThere: 'boolean'; readonly version: 'integer'; readonly address: 'text' }
/** What a step `keepInKnowledge` gives: of a list, the same for each entry as `documents`. */
export type KeptDocument<What> = What extends { readonly document: unknown } ? ObjectExpr<{ readonly documents: Field<{ kind: 'list'; of: Kept<What> }> }> : ObjectExpr<Kept<What>>

const OF_DOCUMENT = ['key', 'name', 'file', 'text', 'fields'] as const
const OF_STEP = ['connection', 'items', 'document', 'look', 'takeOut', 'readers', 'hide', 'then', 'deadline'] as const
export const KEEPING_FIELDS = [...OF_DOCUMENT, ...OF_STEP] as const
const WAYS = ['file', 'text', 'look', 'takeOut'] as const

/** The fields of a step `keepInKnowledge`, as they stand in its workflow. */
export function keepingFields(id: string, what: Record<string, unknown>): object {
  needs(what, 'connection')
  const { connection, items, document, look, takeOut, readers, hide, then, deadline } = what
  if ((items === undefined) !== (document === undefined)) throw new DescriptionError(`The step "${id}" goes through a list with both "items" and "document": { items: w.input.topics, document: (item) => ({ key: item.id, text: item.text }) }.`)
  if (items !== undefined && typeof document !== 'function') throw new DescriptionError(`"document" of the step "${id}" is a function that says the document of one entry: (item, index) => ({ key: item.id, text: item.text }). This is ${inWords(document)}.`)
  const twice = items === undefined ? undefined : OF_DOCUMENT.find((name) => what[name] !== undefined)
  if (twice !== undefined) throw new DescriptionError(`"${twice}" of the step "${id}" belongs to each document of the list: write it in what the function "document" gives back.`)
  const one = items === undefined ? what : (document as (item: unknown, index: unknown) => unknown)(root('item', itemsOf(items) as never, `one entry of the list of the step "${id}"`), root('index', { type: 'integer' } as never, 'the place of the entry'))
  if (!isGroup(one)) throw new DescriptionError(`The function "document" of the step "${id}" gives back a document: { key: item.id, text: item.text }. This is ${inWords(one)}.`)
  if (items !== undefined) only(one, `What the function "document" of the step "${id}" gives back`, OF_DOCUMENT)
  needs(one, 'key')
  const { key, name, file, text, fields } = one
  const ways = WAYS.filter((way) => (one[way] ?? what[way]) !== undefined)
  if (ways.length !== 1) throw new DescriptionError(`The step "${id}" does one thing with the knowledge base: { file: … } or { text: … } puts a document into it, { look: true } looks whether it is there, and { takeOut: true } takes it out. ${ways.length === 0 ? 'None is there.' : `Here are ${ways.map((way) => `"${way}"`).join(' and ')}.`}`)
  if (fields !== undefined && !isGroup(fields)) throw new DescriptionError(`"fields" of the step "${id}" holds what is known about the document by name: { country: w.input.country }. This is ${inWords(fields)}.`)
  return said({
    connection,
    items: items === undefined ? undefined : expressionText(items, `"items" of the step "${id}"`),
    key: templateText(key, `"key" of the step "${id}"`),
    name: name === undefined ? undefined : templateText(name, `"name" of the step "${id}"`),
    file: file === undefined ? undefined : expressionText(file, `"file" of the step "${id}"`),
    text: text === undefined ? undefined : templateText(text, `"text" of the step "${id}"`),
    look,
    take_out: takeOut,
    fields: fields === undefined ? undefined : passedOn(fields, `"fields" of the step "${id}"`),
    readers,
    hide,
    then,
    deadline,
  })
}

/** The shape of what the step gives. */
export function givenByKeeping({ items, look, takeOut, then }: Record<string, unknown>): Fields {
  const one: Fields = look !== undefined
    ? { key: 'text', isThere: 'boolean', title: optional('text'), version: optional('integer'), address: optional('text'), changedAt: optional('date-time') }
    : { key: 'text', wasThere: 'boolean', ...(then !== 'go_on' && { version: 'integer' as const, ...(takeOut === undefined && { address: 'text' as const }) }) }
  return items === undefined ? one : { documents: list(one) }
}
