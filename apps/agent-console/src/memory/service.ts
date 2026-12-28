/** What the pages of the memory say about a memory service of another company (docs/agents/memory.md): what is wrong with one, and where its key can lie. */
import type { Answer } from '../api/client.ts'
import type { TextKey } from '../i18n/index.ts'

export type WhereKept = Answer<'memory.service'>
export type Kept = NonNullable<WhereKept['service']>
export type Offer = WhereKept['offers'][number]

/** The Runtime tries a service before it saves it, and looks for its entries again and again: longer than any other request takes. */
export const TRY_TAKES = 90_000
/** So long nobody has to think about giving up: the service is still deleting. */
const PATIENCE_MS = 10 * 60_000

/** `reason` of an answer that says what is wrong with the service or its key. */
export const PROBLEMS: Readonly<Record<string, TextKey>> = {
  key: 'memoryService.problem.key',
  unusable: 'memoryService.problem.unusable',
  other_account: 'memoryService.problem.other_account',
  away: 'memoryService.problem.away',
  busy: 'memoryService.problem.busy',
  refused: 'memoryService.problem.refused',
  changes: 'memoryService.problem.changes',
  late: 'memoryService.problem.late',
  keeps: 'memoryService.problem.keeps',
}

/** Where the key of a service lies: given on the page, or in a key service that the company has already. */
export const KEY_WAYS = ['value', 'vault', 'aws', 'azure'] as const
export type KeyWay = (typeof KEY_WAYS)[number]

export interface ServiceDraft {
  /** Of the offers. */
  service: string
  address: string
  way: KeyWay
  /** The key itself, or its place, by where it lies. */
  keys: Readonly<Record<KeyWay, string>>
  /** An administrator says yes to texts that leave the network. */
  isAgreed: boolean
}
export const draftFor = ({ id, address }: Offer): ServiceDraft => ({ service: id, address, way: 'value', keys: { value: '', vault: '', aws: '', azure: '' }, isAgreed: false })

export type DraftField = 'address' | 'key' | 'agreed'
/** What a person has to fill in still, by its field. */
export function missingIn({ address, way, keys, isAgreed }: ServiceDraft): ReadonlyMap<DraftField, TextKey> {
  const missing = new Map<DraftField, TextKey>()
  if (address.trim() === '') missing.set('address', 'memoryService.address.missing')
  if (keys[way].trim() === '') missing.set('key', way === 'value' ? 'memoryService.key.missing' : 'memoryService.place.missing')
  if (!isAgreed) missing.set('agreed', 'memoryService.yes.missing')
  return missing
}

export type KeyGiven = { value: string } | { vault: string } | { aws: string } | { azure: string }
export const keyOf = ({ way, keys }: ServiceDraft): KeyGiven => ({ [way]: keys[way].trim() }) as KeyGiven

/** Whether agents get what stands in the service. Otherwise they read from the database of the Runtime. */
export const isServiceUsed = ({ state, isBroken }: Kept): boolean => state === 'used' && !isBroken

/** Whether an administrator may say that nobody waits any more for the service to delete: it does not answer, or it takes long. */
export const mayGiveUp = ({ state, away, since }: Kept, now: number): boolean => state === 'leaving' && (away !== null || now - Date.parse(since) > PATIENCE_MS)

/** How often the card asks: it counts along while entries are on their way and the service answers. */
export const everyMs = (service: Kept | null | undefined, soon: number, later: number): number => (service && service.state !== 'used' && service.away === null && service.key !== 'missing' && !service.isBroken ? soon : later)
