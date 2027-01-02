/** What every function of the kit gives back: an entry that knows its id, its place in the code, and how to write itself in the format. */
import { closest } from '@nexgile/agent-spec/expr'
import type { DataSchema } from '@nexgile/agent-spec/schema'
import type { Day, Shape } from './data.ts'
import { callerPlace, type CodePlace } from './place.ts'

export const ENTRY = Symbol('nexgile.adk.entry')

/** The kinds of files that a function of the kit can describe, by their name in the format. */
export type EntryPart = 'objects' | 'links' | 'things' | 'matches' | 'words' | 'numbers' | 'examples' | 'reads' | 'rules' | 'actions' | 'agents' | 'workflows' | 'skills' | 'templates' | 'documents' | 'tables' | 'facts' | 'policies' | 'tests' | 'judges' | 'personas' | 'wishes' | 'python' | 'javascript'

/** What an entry needs when it is written: the other entries that it names. */
export interface Compiler {
  /** The entry behind a reference. It becomes a part of the package, also when nothing exports it. */
  use<E extends Entry>(ref: Ref<E>, where: string, ...parts: EntryPart[]): E
  /** Remembers the line of the code that made a part of this entry, such as a step. */
  note(path: readonly (string | number)[], place: CodePlace | null): void
  /** A file beside the text of a skill, by its path in the folder of the skill. `words`: what `wordsOf` makes of its bytes. */
  file(path: string, words: string): void
}

export interface Entry<Part extends EntryPart = EntryPart> {
  readonly part: Part
  readonly id: string
  readonly [ENTRY]: {
    /** The line of the project that made it. */
    readonly place: CodePlace | null
    /** Its value in the format. Called when the package is built, when every other entry is there. */
    readonly compile: (compiler: Compiler) => unknown
  }
}

/**
 * An entry, or a function that gives it. The function is for two files that name each other: when the first one is loaded, the value of
 * the second one is not there yet.
 *
 * @example
 * undo: () => cancelRefund
 */
export type Ref<E> = E | (() => E)

/**
 * Something in the code of a project is not what the kit can write into a package.
 *
 * @example
 * try {
 *   build(notAPackage)
 * } catch (error) {
 *   // "build() takes what agentPackage() gave. …"
 *   if (error instanceof DescriptionError) console.error(error.message)
 * }
 */
export class DescriptionError extends Error {}

/** `role:finance-lead`: a role of the area in which the package runs. */
export type Role = `role:${string}`
/** `person:mia@acme.test`: one person. */
export type Person = `person:${string}`
export type Sha256 = `sha256:${string}`

/**
 * A role of the area in which the package runs. The settings of the area say who has it.
 *
 * @example
 * approval: { when: 'always', by: role('finance-lead'), deadline: '48h', standIn: role('finance-head') }
 */
export function role<const Id extends string>(id: Id): `role:${Id}` {
  // a name that comes from somewhere else and is not there would be the role "undefined", which nobody has
  if (typeof id !== 'string' || !/^[a-z0-9][a-z0-9-]{0,63}$/.test(id)) throw new DescriptionError(`${inWords(id)} cannot be a role. The name of a role has at most 64 small letters a to z, digits and hyphens, and does not begin with a hyphen: role('finance-lead').`)
  return `role:${id}`
}

/**
 * One person, by the name with which this person signs in.
 *
 * @example
 * owner: person('mia@acme.test')
 */
export function person<const Name extends string>(name: Name): `person:${Name}` {
  if (typeof name !== 'string' || name.trim() === '') throw new DescriptionError(`${inWords(name)} cannot be a person. Write the name with which this person signs in: person('mia@acme.test').`)
  return `person:${name}`
}

export interface Money {
  amount: `${number}`
  currency: string
}

/**
 * An amount of money. The amount is a text in quotes, so that no digit is lost: a number of JavaScript does not compile.
 *
 * @example
 * limit: { sumOf: 'amount', max: money('5000.00', 'EUR'), per: 'day', for: 'area' }
 */
export function money(amount: `${number}`, currency: Uppercase<string>): Money {
  if (typeof amount !== 'string' || typeof currency !== 'string') throw new DescriptionError(`An amount of money is two texts, so that no digit is lost: money('5000.00', 'EUR'). Here ${typeof amount !== 'string' ? `the amount is ${inWords(amount)}` : `the currency is ${inWords(currency)}`}.`)
  return { amount, currency }
}

export interface SourceSpec {
  /** Where it was found: a document, a database, a described service, a tool server, code, or a person who said it. */
  kind: 'document' | 'database' | 'service' | 'tool' | 'code' | 'person'
  /** Which one: the name of the file, the table, the service or the person. */
  ref: string
  /** Where in it: "page 4", "invoices.status", "POST /refunds". */
  place?: string
  /** The words of the source, copied exactly. */
  quote?: string
  digest?: Sha256
  /** When the source was read, as a moment with its zone. */
  readAt?: string
  /** How a machine found it. */
  foundBy?: { method: 'key' | 'match' | 'description' | 'model' | 'person'; share?: number; model?: string; prompt?: string }
}

/** What every entry of the business map says about itself. */
export interface EntryFields {
  /** A short name for people. Without it, the id with spaces. */
  title?: string
  /** What it is for, in a few sentences. */
  description?: string
  /** Only an approved entry may lead to an action. */
  state: 'draft' | 'tested' | 'approved' | 'outdated'
  /** Where this comes from. */
  source: SourceSpec | readonly SourceSpec[]
  /** Who is responsible: `role('finance-head')` or `person('mia@acme.test')`. */
  owner: Role | Person
  /** From which day it holds, and until when. */
  valid: { from: Day; until: Day | null }
  /** Who approved it. Written by the program, not by hand. */
  approved?: { by: Person; at: string; digest: Sha256; tested: boolean; note?: string }
}

/** What an entry says besides, when it can be a copy from the company map: an object, a link, a number, a thing or a word. */
export interface CopyFields {
  /** This is a copy from the company map: the moment from which on this text counted there. Studio writes it, and nobody has to. */
  companyMap?: string
}

/** `book-refund` as a title: `Book refund`. */
export function titleOf(id: string): string {
  const words = String(id).replaceAll('-', ' ').trim()
  return words === '' ? String(id) : words[0]!.toUpperCase() + words.slice(1)
}

/** Only what was said: a field that is `undefined` is not written. */
export function said<T extends object>(value: T): T {
  return Object.fromEntries(Object.entries(value).filter(([, item]) => item !== undefined)) as T
}

/** Where something comes from, in the words of the format. */
export function sourceOf(source: SourceSpec) {
  only(source, '"source"', SOURCE_FIELDS)
  const { kind, ref, place, quote, digest, readAt, foundBy } = source
  return said({ kind, ref, place, quote, digest, read_at: readAt, found_by: foundBy && said({ ...foundBy }) })
}
const SOURCE_FIELDS = ['kind', 'ref', 'place', 'quote', 'digest', 'readAt', 'foundBy'] as const satisfies readonly (keyof SourceSpec)[]

/** The first fields of an entry of the map, in the words of the format. */
export const headOf = (id: string, spec: { title?: string; description?: string }) => said({ id, title: spec.title ?? titleOf(id), description: spec.description })

/** Who approved something, in the words of the format. */
export const approvedOf = (approved: EntryFields['approved']) => approved && said({ ...approved })

/** The last fields of an entry of the map, in the words of the format. */
export function fieldsOf(spec: EntryFields & CopyFields) {
  needs(spec, 'state', 'source', 'owner', 'valid')
  const source = Array.isArray(spec.source) ? (spec.source as SourceSpec[]).map(sourceOf) : sourceOf(spec.source as SourceSpec)
  return said({ company_map: spec.companyMap, state: spec.state, source, owner: spec.owner, valid: spec.valid && { ...spec.valid }, approved: approvedOf(spec.approved) })
}

/** What to do when a value of another file is not there yet. */
export const CIRCLE = 'When two files import each other, the one that is loaded first does not have the values of the other one yet. Give a function instead of the value: "undo: () => cancelRefund".'

export const isGroup = (value: unknown): value is Record<string, unknown> => typeof value === 'object' && value !== null && !Array.isArray(value)

/** A value in a sentence: `undefined`, `null`, `the number 7`, `the text "EUR"`, `a list`. */
export function inWords(value: unknown): string {
  if (value === undefined || value === null) return String(value)
  if (typeof value === 'string') return `the text "${value.slice(0, 40)}"`
  if (typeof value === 'number' || typeof value === 'bigint') return `the number ${value}`
  if (Array.isArray(value)) return 'a list'
  return typeof value === 'boolean' ? `"${value}"` : typeof value === 'object' ? 'an object' : `a ${typeof value}`
}

/** Says in one sentence which fields are missing. The types say it first; this is for code without types. */
export function needs(spec: object, ...names: string[]): void {
  if (!isGroup(spec)) throw new DescriptionError('The second argument is an object with the fields of the entry.')
  const missing = names.filter((name) => ((spec as Record<string, unknown>)[name] ?? undefined) === undefined)
  if (missing.length > 0) throw new DescriptionError(`${missing.map((name) => `"${name}"`).join(', ')} ${missing.length === 1 ? 'is' : 'are'} missing. Every one of them has to be said, also when the answer is "none".`)
}

/** Refuses a field that the kit does not know, with the one that was probably meant. */
export function only(spec: object, what: string, names: readonly string[]): void {
  if (!isGroup(spec)) throw new DescriptionError(`${what} is an object with these fields: ${names.join(', ')}. This is ${inWords(spec)}.`)
  for (const name of Object.keys(spec)) {
    if (names.includes(name)) continue
    const camel = name.replace(/_([a-z])/g, (_, letter: string) => letter.toUpperCase())
    const same = names.includes(camel) ? camel : names.find((known) => known.toLowerCase() === name.toLowerCase())
    const near = same === undefined ? closest(name, names) : null
    throw new DescriptionError(`${what} has no field "${name}".${same ? ` Write "${same}".` : `${near ? ` Did you mean "${near}"?` : ''} Its fields are: ${names.join(', ')}.`}`)
  }
}

export function makeEntry<Part extends EntryPart, More extends object>(part: Part, id: string, more: More, compile: (compiler: Compiler) => unknown): Entry<Part> & More {
  if (typeof id !== 'string') throw new DescriptionError(`The first argument is the id of the entry, a text such as "book-refund". This is ${id === null ? 'null' : typeof id}.`)
  return Object.freeze({ part, id, ...more, [ENTRY]: Object.freeze({ place: callerPlace(), compile }) }) as Entry<Part> & More
}

export const isEntry = (value: unknown): value is Entry => isGroup(value) && ENTRY in value

/** The shapes that the types of other entries read. */
export interface WithInput<I extends Shape = Shape> {
  /** The fields of its input, as they were written. */
  readonly input: I
}
export type OutputSchema = DataSchema
