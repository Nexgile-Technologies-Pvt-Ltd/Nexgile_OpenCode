/** What somebody looks for in the list of all files of an area. It stands in the address, so that a link and "back" come to the same list. */
import { startOf } from '@nexgile/agent-spec/cut'
import type { Answer, CallInput } from '../api/client.ts'
import type { TextKey, Texts } from '../i18n/index.ts'
import { visible } from '../ui/outside.ts'

export type ListedFile = Answer<'files.list'>['files'][number]
export type Space = Answer<'files.space'>
export type Hold = Answer<'holds.list'>['holds'][number]
type Query = NonNullable<CallInput<'files.list'>['query']>

export const KINDS = {
  pdf: 'files.kind.pdf', word: 'files.kind.word', excel: 'files.kind.excel', powerpoint: 'files.kind.powerpoint', picture: 'files.kind.picture', text: 'files.kind.text', csv: 'files.kind.csv', web: 'files.kind.web',
  email: 'files.kind.email', zip: 'files.kind.zip', sound: 'files.kind.sound', film: 'files.kind.film', other: 'areaFiles.kind.other',
} as const satisfies Partial<Record<NonNullable<Query['kind']>, TextKey>>
export const ORIGINS = { came: 'areaFiles.origin.came', written: 'areaFiles.origin.written' } as const
export const AGES = ['30', '90', '180', '365', '730'] as const
export const ONLY = { bank: 'areaFiles.only.bank', personal: 'areaFiles.only.personal', held: 'areaFiles.only.held' } as const

export interface Looked {
  search: string
  kind: keyof typeof KINDS | ''
  origin: keyof typeof ORIGINS | ''
  /** Older than so many days. */
  age: string
  only: keyof typeof ONLY | ''
  /** The SHA-256 of a file that somebody has in their hand, and the number that stands in one (`in-hand.ts`). */
  sha256: string
  mark: string
}

const oneOf = <Words extends object>(words: Words, value: string | null): (keyof Words & string) | '' => (value !== null && Object.hasOwn(words, value) ? (value as keyof Words & string) : '')

/** The Runtime takes no longer text to look for. */
export const MOST_LETTERS = 200

export function lookedIn(query: URLSearchParams): Looked {
  const age = query.get('age') ?? ''
  return {
    search: startOf((query.get('search') ?? '').trim(), MOST_LETTERS), kind: oneOf(KINDS, query.get('kind')), origin: oneOf(ORIGINS, query.get('origin')),
    // somebody may write another number into the address
    age: /^[1-9]\d{0,3}$/.test(age) ? age : '',
    only: oneOf(ONLY, query.get('only')),
    sha256: /^[0-9a-f]{64}$/.test(query.get('sha256') ?? '') ? query.get('sha256')! : '', mark: /^[\w-]{1,100}$/.test(query.get('mark') ?? '') ? query.get('mark')! : '',
  }
}
export const LOOKS_FOR_NOTHING: Looked = { search: '', kind: '', origin: '', age: '', only: '', sha256: '', mark: '' }

export const isLooking = (looked: Looked): boolean => Object.values(looked).some((value) => value !== '')

/** For the Runtime. */
export const queryOf = ({ search, kind, origin, age, only, sha256, mark }: Looked): Pick<Query, 'search' | 'kind' | 'origin' | 'olderThanDays' | 'only' | 'sha256' | 'mark'> => ({
  ...(search !== '' && { search }), ...(kind !== '' && { kind }), ...(origin !== '' && { origin }), ...(age !== '' && { olderThanDays: Number(age) }), ...(only !== '' && { only }), ...(sha256 !== '' && { sha256 }), ...(mark !== '' && { mark }),
})

/** For the address: what is not asked for does not stand in it. */
export function addressText(looked: Looked, before = ''): string {
  const text = new URLSearchParams(Object.entries({ ...looked, before }).filter(([, value]) => value !== '')).toString()
  return text && `?${text}`
}

/** Null: its case is over and nothing holds it. Otherwise why it cannot go now. */
export const whyStays = ({ kept: { why }, case: ofCase }: ListedFile): 'open' | 'held' | 'base' | 'try' | 'gone' | null =>
  why === 'deleting' ? 'gone' : why === 'hold' ? 'held' : why === 'base' ? 'base' : ofCase?.isTry ? 'try' : why === 'open' && ofCase !== null ? 'open' : null

/** The case that stays with this file when somebody puts a hold on it. Null: there is none, or it is only a try. */
export const caseToHold = ({ case: ofCase, kept: { why } }: ListedFile): string | null => (ofCase === null || ofCase.isTry || why === 'hold' || why === 'deleting' ? null : ofCase.id)

/**
 * What became of files that somebody wanted to delete, when no answer came: what the Runtime lists of them now says it. Null: some of them could still go,
 * so it was not done, or not for all of them.
 */
export function whatBecame(sent: readonly ListedFile[], now: ReadonlyMap<string, ListedFile>): { deleted: number; deleting: number; left: Array<{ file: ListedFile; why: Exclude<ReturnType<typeof whyStays>, null> }> } | null {
  const states = sent.map(({ id }) => now.get(id))
  const deleting = states.filter((file) => file?.kept.why === 'deleting').length
  const left = states.flatMap((file) => (file === undefined || file.kept.why === 'deleting' ? [] : [{ file, why: whyStays(file) }]))
  if (left.length === sent.length || left.some(({ why }) => why === null)) return null
  return { deleted: sent.length - left.length, deleting, left: left as never }
}

export const nameOfFile = ({ t }: Pick<Texts, 't'>, { name }: Pick<ListedFile, 'name'>): string => (name === null ? t('areaFiles.nameless') : visible(name))

/** Where it belongs, as the list says it: a case, or a knowledge base. */
export function placeText({ t }: Pick<Texts, 't'>, { case: ofCase, base }: Pick<ListedFile, 'case' | 'base'>): string {
  if (base) return base.title === null ? base.id : visible(base.title)
  if (ofCase === null) return t('areaFiles.case.none')
  return ofCase.key === null ? t('areaFiles.case.forgotten') : visible(ofCase.key)
}

/** By their numbers. Whoever deletes two of ten files with one name reads which ones: `mail.eml (B-777)`. */
export function namesOf(texts: Pick<Texts, 't'>, files: readonly ListedFile[]): ReadonlyMap<string, string> {
  const alike = Map.groupBy(files, (file) => nameOfFile(texts, file))
  return new Map(files.map((file) => {
    const name = nameOfFile(texts, file)
    // each part keeps its own direction, also when only one of them is written from the right
    return [file.id, alike.get(name)!.length === 1 ? name : `\u2068${name}\u2069 (\u2068${placeText(texts, file)}\u2069)`]
  }))
}

export function whoText({ t }: Pick<Texts, 't'>, { who: { kind, name } }: ListedFile): string {
  if (kind === 'outside') return t('areaFiles.who.outside')
  if (name === null) return t(kind === 'source' ? 'areaFiles.who.source' : 'shell.somebody')
  return kind === 'key' ? t('areaFiles.who.key', { name: visible(name) }) : visible(name)
}

const UNITS = [['day', 86_400_000], ['hour', 3_600_000], ['minute', 60_000]] as const

/** `94 days`, `2 hours`: how old a file is. */
export function ageIn({ t, language }: Pick<Texts, 't' | 'language'>, ms: number): string {
  const [unit, size] = UNITS.find(([, one]) => ms >= one) ?? [null, 1]
  return unit === null ? t('areaFiles.age.now') : new Intl.NumberFormat(language, { style: 'unit', unit, unitDisplay: 'long' }).format(Math.floor(ms / size))
}
