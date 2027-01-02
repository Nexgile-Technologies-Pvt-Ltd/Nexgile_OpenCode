/** What an administrator writes about who reads the pages of an area: the settings `pageReading` and `pageServices.<service>` (docs/agents/files.md). */
import { type ReadAmount, readAmount, writtenAmount } from '../../budgets/words.ts'
import type { Language, TextKey } from '../../i18n/index.ts'
import { wholeNumberOf } from '../../ui/whole-number.ts'
import type { Choice, Extra, PageReading, Service } from './known.ts'

type Connected = NonNullable<Service['now']>
type Place = Service['fields'][number]['name']
export type SignIn = Service['signIn'][number]
export type KeyIn = NonNullable<Connected['key']>['in']

/** Where a key can lie beside the secrets of the area. */
export const KEY_SERVICES = ['vault', 'aws', 'azure', 'google'] as const satisfies readonly KeyIn[]

export interface ServiceDraft {
  address: string
  place: Partial<Record<Place, string>>
  signIn: SignIn
  /** A secret of the area, or a key service. Null: nobody has chosen yet. */
  keyIn: KeyIn | null
  /** Its name, or its place there. */
  keyAt: string
  extras: readonly Extra[]
  price: string
  isAgreed: boolean
}
export type ServiceField = Place | 'address' | 'key' | 'price' | 'agreed'

export function serviceDraft({ now, signIn, usualExtras, needsAddress }: Service, language: Language): ServiceDraft {
  if (now === null) return { address: '', place: {}, signIn: signIn[0]!, keyIn: null, keyAt: '', extras: usualExtras, price: '', isAgreed: false }
  return {
    // one that comes out of the region stays that way when somebody names another region
    address: needsAddress ? now.address : '', place: { ...now.place }, signIn: now.signIn, keyIn: now.key?.in ?? null, keyAt: now.key?.at ?? '', extras: now.extras, price: writtenAmount(language, now.priceOf1000), isAgreed: false,
  }
}

/** The fields that this way of signing in needs. */
export const placesOf = ({ fields }: Pick<Service, 'fields'>, signIn: SignIn): Service['fields'] => fields.filter(({ onlyWith }) => onlyWith === null || onlyWith.includes(signIn))

const AMOUNTS: Record<Extract<ReadAmount, { ok: false }>['problem'], TextKey> = { missing: 'reads.price.missing', unclear: 'reads.price.unclear', wrong: 'reads.price.wrong' }

export function missingIn(service: Service, draft: ServiceDraft): Map<ServiceField, TextKey> {
  const missing = new Map<ServiceField, TextKey>()
  if (service.needsAddress && draft.address.trim() === '') missing.set('address', 'reads.address.missing')
  for (const { name, isOptional } of placesOf(service, draft.signIn)) if (!isOptional && (draft.place[name] ?? '').trim() === '') missing.set(name, 'reads.field.missing')
  if (draft.signIn === 'key' && (draft.keyIn === null || draft.keyAt.trim() === '')) missing.set('key', draft.keyIn === null || draft.keyIn === 'named' ? 'reads.key.missing' : 'reads.key.place.missing')
  const price = readAmount('money', draft.price)
  if (!price.ok) missing.set('price', AMOUNTS[price.problem])
  if (!draft.isAgreed) missing.set('agreed', 'reads.yes.missing')
  return missing
}

/** As the setting has it. */
export function serviceValue(service: Service, { address, place, signIn, keyIn, keyAt, extras, price }: ServiceDraft): Record<string, unknown> {
  const amount = readAmount('money', price)
  const given = placesOf(service, signIn).flatMap(({ name }): Array<[Place, string]> => {
    const text = (place[name] ?? '').trim()
    return text === '' ? [] : [[name, text]]
  })
  return {
    ...(address.trim() !== '' && { address: address.trim() }),
    ...(given.length > 0 && { place: Object.fromEntries(given) }),
    signIn,
    ...(signIn === 'key' && keyIn !== null && { key: { [keyIn]: keyAt.trim() } }),
    extras: [...extras],
    priceOf1000: amount.ok ? amount.amount : price,
    pagesLeaveTheNetwork: true,
  }
}

export interface ReadingDraft {
  level: PageReading['setting']['level']
  by: string
  isAll: boolean
  moneyOfDay: string
  moneyOfFile: string
  pagesOfFile: string
  atOnce: string
}
export type ReadingField = 'by' | 'moneyOfDay' | 'moneyOfFile' | 'pagesOfFile' | 'atOnce'

export const readingDraft = ({ level, by, sends, moneyOfDay, moneyOfFile, pagesOfFile, atOnce }: PageReading['setting'], language: Language): ReadingDraft => ({
  level, by, isAll: sends === 'all', moneyOfDay: writtenAmount(language, moneyOfDay), moneyOfFile: writtenAmount(language, moneyOfFile), pagesOfFile: String(pagesOfFile), atOnce: String(atOnce),
})

function wholeIn(text: string, most: number): number | null {
  const number = wholeNumberOf(text)
  return number !== null && number >= 1 && number <= most ? number : null
}
export const MOST_PAGES = 1000
export const MOST_AT_ONCE = 10

/** `isPaid`: another company or a model reads the pages, and the limits of money hold for it. */
export function wrongIn(draft: ReadingDraft, choice: Choice | undefined): Map<ReadingField, TextKey> {
  const wrong = new Map<ReadingField, TextKey>()
  if (choice === undefined || (choice.why !== null && draft.level !== 'text')) wrong.set('by', 'reads.by.missing')
  if (draft.by !== 'here') {
    for (const field of ['moneyOfDay', 'moneyOfFile'] as const) {
      const read = readAmount('money', draft[field])
      if (!read.ok) wrong.set(field, AMOUNTS[read.problem])
    }
    if (wholeIn(draft.atOnce, MOST_AT_ONCE) === null) wrong.set('atOnce', 'reads.atOnce.wrong')
  }
  if (wholeIn(draft.pagesOfFile, MOST_PAGES) === null) wrong.set('pagesOfFile', 'reads.pagesOfFile.wrong')
  return wrong
}

/** `before`: what holds now, for what the form does not show with this reader. */
export function readingValue(draft: ReadingDraft, before: PageReading['setting']): Record<string, unknown> {
  const amount = (field: 'moneyOfDay' | 'moneyOfFile'): string => {
    const read = readAmount('money', draft[field])
    return read.ok ? read.amount : before[field]
  }
  return {
    level: draft.level, by: draft.by, sends: draft.isAll ? 'all' : 'checked', moneyOfDay: amount('moneyOfDay'), moneyOfFile: amount('moneyOfFile'), pagesOfFile: wholeIn(draft.pagesOfFile, MOST_PAGES) ?? before.pagesOfFile,
    atOnce: wholeIn(draft.atOnce, MOST_AT_ONCE) ?? before.atOnce,
  }
}
