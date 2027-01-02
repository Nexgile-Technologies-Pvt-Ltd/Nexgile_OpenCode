/** What a person writes when they make a knowledge base or say who may do what with it: how it begins, what is missing in it, and what of it is sent. */
import { wholeNumberOf } from '../ui/whole-number.ts'
import type { SavedBase } from './saved-base.ts'
import { isRelease } from './wanted-by.ts'
import type { Base } from './words.ts'
import { EVERY_AGENT } from './words.ts'

export interface Written {
  title: string
  about: string
  /** As somebody writes them, with commas between them. */
  labels: string
  /** One on each line. */
  examples: string
  owner: string
  editors: readonly string[]
  searchers: readonly string[]
  /** All packages of the area, or those of `packages`. */
  isForAll: boolean
  packages: readonly string[]
  /** Packages whose workflows bring documents. There is no "all" for them: each one is named. */
  writers: readonly string[]
  needsApproval: boolean
  forTests: boolean
  keepDays: string
}
export type FieldOfBase = 'title' | 'labels' | 'examples' | 'owner' | 'keepDays' | 'id'
/** What is wrong, by the field. */
export type Wrong = Partial<Record<FieldOfBase, 'missing' | 'role' | 'days' | 'id' | 'taken' | 'label' | 'labels' | 'examples'>>

/** The name under which packages know a base, as the Runtime takes it. */
const ID = /^[a-z][a-z0-9]*(?:-[a-z0-9]+)*$/
const MOST_OF_AN_ID = 63
/** A role as an identity provider and a package write it. */
const ROLE = /^[a-z][a-z0-9-]{0,63}$/
export const isRole = (text: string): boolean => ROLE.test(text)

/** `rules-for-refunds` for "Rules for refunds!": what stands there until somebody writes another one. Empty: nothing in the title can stand in it. */
export function idOf(title: string): string {
  const letters: Readonly<Record<string, string>> = { ä: 'ae', ö: 'oe', ü: 'ue', ß: 'ss', æ: 'ae', ø: 'o', å: 'a', œ: 'oe', ł: 'l', đ: 'd' }
  const plain = title.normalize('NFC').toLowerCase().replace(/[äöüßæøåœłđ]/g, (letter) => letters[letter]!).normalize('NFD').replace(/\p{M}/gu, '')
  return plain.replace(/[^a-z0-9]+/g, '-').replace(/^[^a-z]+/, '').slice(0, MOST_OF_AN_ID).replace(/-+$/, '')
}

/** `own`: the roles of the person. The only one that is no role of the Runtime is most likely the one that answers for what they bring. Of several ones, nobody knows which: with one of everybody, such as `employee`, everybody could change the documents. */
export function firstWritten(own: readonly string[]): Written {
  const RUNTIME = ['administrator', 'approver', 'auditor', 'builder', 'operator']
  const named = own.filter((role) => !RUNTIME.includes(role))
  return { title: '', about: '', labels: '', examples: '', owner: named.length === 1 ? named[0]! : '', editors: [], searchers: [], isForAll: true, packages: [], writers: [], needsApproval: false, forTests: false, keepDays: '365' }
}

/** Roles in an address, from a page that knows who may not search yet: `employee,it-on-call`. */
export const rolesIn = (text: string | null): string[] => [...new Set((text ?? '').split(','))].filter((one) => /^[a-z][a-z0-9-]{0,62}$/.test(one)).slice(0, 20)
/** What is asked of a new base, when the address names one: a release needs it with exactly this technical name, and these people search in it. */
export function askedBase(query: URLSearchParams): { id: string; title: string; searchers: string[]; release: string | null } | null {
  const id = query.get('new') ?? ''
  if (!/^[a-z][a-z0-9-]*$/.test(id) || id.length > MOST_OF_AN_ID) return null
  const words = id.replace(/-+/g, ' ').trim()
  const release = query.get('for')
  return { id, title: words[0]!.toUpperCase() + words.slice(1), searchers: rolesIn(query.get('let')), release: isRelease(release) ? release : null }
}

/** Those words of the address, for as long as nobody has made the base. The list writes its filters into the address and leaves them there, so the form opens again after a new load or a sign-in. */
export function stillAsked(query: URLSearchParams, bases: readonly Pick<Base, 'id'>[]): { new?: string; let?: string; for?: string } {
  const asked = askedBase(query)
  return asked === null || bases.some(({ id }) => id === asked.id) ? {} : { new: asked.id, let: asked.searchers.join(','), for: asked.release ?? '' }
}

export function writtenOf({ title, about, labels, examples, owner, editors, searchers, agents, writers, needsApproval, forTests, keepDays }: Base): Written {
  const isForAll = agents.includes(EVERY_AGENT)
  return { title, about, labels: labels.join(', '), examples: examples.join('\n'), owner, editors, searchers, isForAll, packages: isForAll ? [] : agents, writers, needsApproval, forTests, keepDays: String(keepDays) }
}

/** What a saved base says of a new one. Whose it is, and who may do what with it, somebody says anew where it arrives. */
export const writtenFrom = ({ title, about, labels, examples, needsApproval, keepDays }: SavedBase['base']): Partial<Written> =>
  ({ title, about, labels: labels.join(', '), examples: examples.join('\n'), needsApproval, ...(keepDays !== null && { keepDays: String(keepDays) }) })

/** Whole days, as the Runtime takes them. */
function daysOf(text: string): number | null {
  const days = wholeNumberOf(text)
  return days !== null && days >= 1 && days <= 3650 ? days : null
}

/** As the Runtime takes them. */
export const [MOST_LABELS, MOST_EXAMPLES, LONGEST_EXAMPLE] = [10, 10, 300]
/** `customer-service` and `shops` for "Customer service, #shops". */
export const labelsIn = (text: string): string[] => [...new Set(text.split(/[,;\n]/).map((one) => one.trim().replace(/^#\s*/, '').toLowerCase().replace(/\s+/g, '-')).filter(Boolean))]
export const examplesIn = (text: string): string[] => [...new Set(text.split('\n').map((line) => line.trim()).filter(Boolean))]

/** `id` only for a new one. */
export function wrongIn({ title, owner, keepDays, labels, examples }: Written, id?: string): Wrong {
  const [named, questions] = [labelsIn(labels), examplesIn(examples)]
  return {
    ...(title.trim() === '' && { title: 'missing' }),
    ...(named.some((label) => !ID.test(label) || label.length > MOST_OF_AN_ID) ? { labels: 'label' } : named.length > MOST_LABELS && { labels: 'labels' }),
    ...((questions.length > MOST_EXAMPLES || questions.some((question) => question.length > LONGEST_EXAMPLE)) && { examples: 'examples' }),
    ...(id !== undefined && (id.length > MOST_OF_AN_ID || !ID.test(id)) && { id: 'id' }),
    ...(owner === '' ? { owner: 'missing' } : !isRole(owner) && { owner: 'role' }),
    ...(daysOf(keepDays) === null && { keepDays: 'days' }),
  }
}

type Settings = Pick<Base, 'title' | 'about' | 'labels' | 'examples' | 'owner' | 'editors' | 'searchers' | 'agents' | 'writers' | 'needsApproval' | 'forTests' | 'keepDays'>
export const settingsOf = ({ title, about, labels, examples, isForAll, packages, writers, editors, searchers, keepDays, ...rest }: Written): Settings => ({
  ...rest, title: title.trim(), about: about.trim(), labels: labelsIn(labels).toSorted(), examples: examplesIn(examples), editors: [...editors], searchers: [...searchers], agents: isForAll ? [EVERY_AGENT] : [...packages], writers: [...writers], keepDays: daysOf(keepDays) ?? 365,
})

const isSame = (one: unknown, other: unknown): boolean => (Array.isArray(one) && Array.isArray(other) ? JSON.stringify(one.toSorted()) === JSON.stringify(other.toSorted()) : one === other)
const NAMES = ['title', 'about', 'labels', 'examples', 'owner', 'editors', 'searchers', 'agents', 'writers', 'needsApproval', 'forTests', 'keepDays'] as const satisfies ReadonlyArray<keyof Settings>
export type SettingName = (typeof NAMES)[number]
/** Which of the settings are other ones in the second. */
export const differentIn = (one: Settings, other: Settings): SettingName[] => NAMES.filter((name) => !isSame(one[name], other[name]))

/** Only what the person has changed, so that what somebody else changed in the meantime stays. Null: nothing. */
export function changedIn(before: Settings, written: Written): Partial<Settings> | null {
  const now = settingsOf(written)
  const names = differentIn(before, now)
  return names.length === 0 ? null : (Object.fromEntries(names.map((name) => [name, now[name]])) as Partial<Settings>)
}
