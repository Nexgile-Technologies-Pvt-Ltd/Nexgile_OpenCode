/**
 * Whom something that is remembered is about, for programs (REM-4, #2168): a person, a customer, a case, the area, or another kind that the settings
 * of the area name. An agent knows a customer by a field of its input, and each package calls this field as it likes: `customer`, `customer_id`. The
 * settings say which fields mean the same, so that the agent finds what a program has written. Pure.
 */
import { ownerField } from '../store/index.ts'
import type { MemoryPeople } from './own.ts'
import type { Fading, Importance } from './weight.ts'

/** What every area knows. An area adds up to 20 of its own. */
export const ENTRY_KINDS = ['person', 'preference', 'decision', 'date', 'product', 'process', 'agreement', 'contact', 'problem'] as const
/** `person` is an email address, `case` the key of a case, and `area` has no value. */
export const OWN_OWNERS = ['person', 'case', 'area'] as const
/** Where the settings say nothing: these fields of an input name a customer. */
export const USUAL_OWNERS: Readonly<Record<string, readonly string[]>> = { customer: ['customer', 'customerId', 'customer_id', 'customerNumber', 'customer_number'] }

/** What the settings of an area say about one kind of entries. Null: nothing, so what holds for all of the area holds here, and everybody who may read entries may read these. */
export interface KindRule {
  /** An entry with one of these words is of this kind, when nobody has said another one. */
  words: readonly string[]
  importance: Importance | null
  fades: Fading | null
  /** The packages, as `offers`, and agents, as `offers/writer`, that read and write entries of this kind. */
  agents: readonly string[] | null
  /** The access keys of programs that do, by their names. */
  programs: readonly string[] | null
  /** The roles of people that do. Whoever an entry is about sees it on "About me" in any case. */
  roles: readonly string[] | null
}
export const NO_KIND_RULE: KindRule = { words: [], importance: null, fades: null, agents: null, programs: null, roles: null }

/** What the settings of an area say about the memory of its agents and programs. */
export interface MemoryRules {
  /** By the kind of the owner: which fields of inputs name one. */
  owners: Readonly<Record<string, readonly string[]>>
  people: MemoryPeople
  /** The kinds of entries that the area has beside `ENTRY_KINDS`. */
  kinds: readonly string[]
  /** Which of `ENTRY_KINDS` the area has. Null: all of them. */
  usualKinds: readonly string[] | null
  ofKind: Readonly<Record<string, KindRule>>
  /** What holds for an entry when neither a person nor its kind says something else. */
  weight: {
    importance: Importance
    fades: Fading
    /** What an agent has read counts as fresh from that day on. */
    readingKeeps: boolean
  }
  programs: {
    /** What a program sends waits until a person says yes. */
    ask: boolean
    /** So long an entry of a program is kept at the most. */
    longestMs: number
  }
}

/** Before an area says something of its own: all kinds, everybody reads all of them, and every entry weighs the same. */
export const USUAL_KINDS: Pick<MemoryRules, 'kinds' | 'usualKinds' | 'ofKind' | 'weight'> = { kinds: [], usualKinds: null, ofKind: {}, weight: { importance: 'usual', fades: 'never', readingKeeps: false } }

export interface OwnerKind {
  name: string
  /** Of inputs. */
  fields: readonly string[]
  /** It names people who sign in here: they see it on "What is kept about me", and can object. */
  isPeople: boolean
}

/** By which kinds this field of an input is one. */
const kindsOfField = (rules: MemoryRules, field: string): string[] => {
  const named = Object.entries(rules.owners).flatMap(([kind, fields]) => (fields.includes(field) ? [kind] : []))
  const links = rules.people[field] ?? []
  return [...named, ...(links.includes('email') ? ['person'] : []), ...(named.length === 0 && links.some((link) => link !== 'email') ? [field] : [])]
}

/** All kinds of owners of this area, those with a name of the settings first. */
export function ownerKinds(rules: MemoryRules): OwnerKind[] {
  const names = new Set([...Object.keys(rules.owners), ...OWN_OWNERS, ...Object.keys(rules.people).flatMap((field) => kindsOfField(rules, field))])
  return [...names].map((name) => {
    const fields = [...new Set([...(rules.owners[name] ?? []), ...Object.keys(rules.people).filter((field) => kindsOfField(rules, field).includes(name))])]
    return { name, fields, isPeople: name === 'person' || fields.some((field) => rules.people[field] !== undefined) }
  })
}

/** Under which fields the memories about the owner that this field names stand: that of the agents, and those of programs. */
export const fieldsLike = (rules: MemoryRules, field: string): string[] => {
  const kinds = field.startsWith('@') ? [field.slice(1)] : kindsOfField(rules, field)
  const known = ownerKinds(rules)
  return [...new Set([field, ...kinds.flatMap((kind) => [ownerField(kind), ...(known.find(({ name }) => name === kind)?.fields ?? [])])])]
}

/** What programs have written about the owner that this field of an input names. */
export const programFieldsOf = (rules: MemoryRules, field: string): string[] => kindsOfField(rules, field).map(ownerField)

/** Under which fields of programs somebody finds what is about themselves, when a sign-in says this value of the field by their address or by a group. */
export const ownProgramFields = (rules: MemoryRules, field: string, by: 'email' | 'group'): string[] =>
  kindsOfField(rules, field).filter((kind) => rules.owners[kind] !== undefined || (kind === 'person') === (by === 'email')).map(ownerField)

/** The fields of the memories that a program with a right to these kinds may read. Empty text: what an agent remembers for all cases of the area. */
export const fieldsOfKinds = (rules: MemoryRules, kinds: readonly string[]): string[] =>
  [...new Set(ownerKinds(rules).filter(({ name }) => kinds.includes(name)).flatMap(({ name, fields }) => [ownerField(name), ...fields, ...(name === 'area' ? [''] : [])]))]

/** The kind of the owner of a memory about this field, for a program that may read these kinds. */
export function kindOfField(rules: MemoryRules, field: string, among: readonly string[]): string | null {
  if (field === '') return 'area'
  if (field.startsWith('@')) return field.slice(1)
  return kindsOfField(rules, field).find((kind) => among.includes(kind)) ?? null
}

/** An address has one spelling. Of other letters than A to Z capital ones stay, because some of them have the small letter of another one. */
export const spelledFor = (field: string, value: string): string => (field === ownerField('person') ? value.replace(/[A-Z]/g, (letter) => letter.toLowerCase()) : value)
