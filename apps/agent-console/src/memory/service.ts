/** What the pages of the memory say about a memory service of another company (docs/agents/memory.md): what is wrong with one, and where its key can lie. */
import type { Answer } from '../api/client.ts'
import type { TextKey } from '../i18n/index.ts'

export type WhereKept = Answer<'memory.service'>
export type Kept = NonNullable<WhereKept['service']>
export type Offer = WhereKept['offers'][number]
export type OfferField = Offer['fields'][number]
export type SignInWay = Offer['signIn'][number]
/** A call that a service of the company's own can lack. */
export type Call = Kept['without'][number]

/** The Runtime tries a service before it saves it, and looks for its entries again and again: longer than any other request takes. */
export const TRY_TAKES = 110_000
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
  wrong: 'memoryService.problem.wrong',
  lacks: 'memoryService.problem.lacks',
}

/** Where the key of a service lies: given on the page, or in a key service that the company has already. */
export const KEY_WAYS = ['value', 'vault', 'aws', 'azure', 'google'] as const
export type KeyWay = (typeof KEY_WAYS)[number]

export interface ServiceDraft {
  /** Of the offers. */
  service: string
  /** Empty where the service has one of its own for each region. */
  address: string
  /** What the service asks for beside its address, by the names of its fields. */
  place: Readonly<Partial<Record<OfferField['name'], string>>>
  signIn: SignInWay
  way: KeyWay
  /** The key itself, or its place, by where it lies. */
  keys: Readonly<Record<KeyWay, string>>
  /** The secret of the area that is its key. Null: it has one of its own. */
  named: string | null
  /** The conversations of the area go there too, where the service can keep some. */
  talks: boolean
  /** The calls that the service does not have, as the Runtime has found out, and whether it is to be connected without them. */
  lacks: readonly Call[]
  doesWithout: boolean
  /** An administrator says yes to texts that leave the network. */
  isAgreed: boolean
}
export const draftFor = ({ id, address, signIn }: Offer): ServiceDraft => ({ service: id, address: address ?? '', place: {}, signIn: signIn[0]!, way: 'value', keys: { value: '', vault: '', aws: '', azure: '', google: '' }, named: null, talks: false, lacks: [], doesWithout: false, isAgreed: false })

/** What the service asks for with this way of signing in. */
export const fieldsOf = ({ fields }: Offer, signIn: SignInWay): OfferField[] => fields.filter(({ onlyWith }) => onlyWith === null || onlyWith.includes(signIn))
export const isOptional = ({ optionalWith }: OfferField, signIn: SignInWay): boolean => optionalWith.includes(signIn)
/** Everybody has another address, or there is only the public one: somebody says it. For the others it comes out of the region. */
export const needsAddress = ({ address, needsAddress: isOwn }: Offer): boolean => address !== null || isOwn

export type DraftField = 'address' | 'key' | 'join' | 'agreed' | OfferField['name']
/** What a person has to fill in still, by its field. `hasJoined`: they have looked at the tools of the server, where it is one with tools. */
export function missingIn(offer: Offer, { address, place, signIn, way, keys, named, isAgreed }: ServiceDraft, hasJoined = false): ReadonlyMap<DraftField, TextKey> {
  const missing = new Map<DraftField, TextKey>()
  if (needsAddress(offer) && address.trim() === '') missing.set('address', 'memoryService.address.missing')
  for (const field of fieldsOf(offer, signIn)) if (!isOptional(field, signIn) && !place[field.name]?.trim()) missing.set(field.name, 'memoryService.field.missing')
  if (signIn === 'key' && named === null && keys[way].trim() === '') missing.set('key', way === 'value' ? 'memoryService.key.missing' : 'memoryService.place.missing')
  if (offer.joins && !hasJoined) missing.set('join', 'memoryService.lookFirst')
  if (!isAgreed) missing.set('agreed', 'memoryService.yes.missing')
  return missing
}

/** Where the service is and how the Runtime signs in, as its setting says it. What belongs to another way of signing in is not sent. */
export function whereOf(offer: Offer, draft: ServiceDraft): { address?: string; place?: Record<string, string>; signIn?: SignInWay; key?: KeyGiven; talks?: boolean; without?: Call[] } {
  const { signIn } = draft
  const address = draft.address.trim()
  const place = Object.fromEntries(fieldsOf(offer, signIn).flatMap(({ name }) => (draft.place[name]?.trim() ? [[name, draft.place[name].trim()]] : [])))
  return { ...(address && { address }), ...(offer.fields.length > 0 && { place }), ...(offer.signIn.length > 1 && { signIn }), ...(signIn === 'key' && { key: keyOf(draft) }), ...(offer.talks !== null && { talks: draft.talks }), ...(draft.doesWithout && draft.lacks.length > 0 && { without: [...draft.lacks] }) }
}

export type KeyGiven = { value: string } | { vault: string } | { aws: string } | { azure: string } | { google: string } | { named: string }
export const keyOf = ({ way, keys, named }: Pick<ServiceDraft, 'way' | 'keys' | 'named'>): KeyGiven => (named === null ? ({ [way]: keys[way].trim() } as KeyGiven) : { named })

/** What it is called. A kind that no company sells has a name in the language of the page. */
export const titleOf = ({ id, title, vendor }: Pick<Offer, 'id' | 'title' | 'vendor'>): { key: TextKey } | { title: string } => (vendor === null && (id === 'own' || id === 'mcp') ? { key: `memoryService.kind.${id}` } : { title })

/**
 * The calls that the service lacks now, when they are others than somebody has said: then it is asked for one that is not there, or not asked for one that
 * is. Null: they are the same, nobody has looked, or something else is wrong first.
 */
export function callsNow({ without, tried }: Pick<Kept, 'without' | 'tried'>): Call[] | null {
  if (!tried?.lines || (tried.problem !== null && tried.problem !== 'lacks')) return null
  const lines = new Map(tried.lines.map(({ id, is }) => [id, is]))
  const now = CALLS.filter((call) => lines.get(call) === 'missing')
  return now.join() === CALLS.filter((call) => without.includes(call)).join() ? null : now
}
const CALLS: readonly Call[] = ['find', 'list', 'forget']

/** Whether agents get what stands in the service. Otherwise they read from the database of the Runtime. */
export const isServiceUsed = ({ state, isBroken }: Kept): boolean => state === 'used' && !isBroken

/** Whether an administrator may say that nobody waits any more for the service to delete: it does not answer, or it takes long. */
export const mayGiveUp = ({ state, away, since }: Kept, now: number): boolean => state === 'leaving' && (away !== null || now - Date.parse(since) > PATIENCE_MS)

/** Conversations are on their way there, or are being deleted there. */
const doTalksMove = ({ talks }: Kept): boolean => talks !== null && talks.away === null && (talks.state === 'leaving' || talks.counts.waiting + talks.counts.deleting > 0)

/** Every service that has something of the area: the one that agents read from first. */
export const servicesOf = ({ service, others }: Pick<WhereKept, 'service' | 'others'>): Kept[] => [...(service ? [service] : []), ...others]
/** The one that agents read from. Null: they read from the database of the Runtime. */
export const usedOf = (now: Pick<WhereKept, 'service' | 'others'>): Kept | null => servicesOf(now).find(isServiceUsed) ?? null

/** How often the card asks: it counts along while entries are on their way and a service answers. */
export const everyMs = (now: Pick<WhereKept, 'service' | 'others'> | undefined, soon: number, later: number): number =>
  now && servicesOf(now).some((service) => (service.state !== 'used' || doTalksMove(service)) && service.away === null && service.key !== 'missing' && !service.isBroken) ? soon : later

/** One line of what the page Memory promises: whether the service does it, and what the Runtime does. `after`: so many seconds until a new entry is found. */
export interface Promised {
  id: 'owner' | 'yes' | 'change' | 'person' | 'hold' | 'ends' | 'area' | 'found'
  there: 'yes' | 'no' | { after: number }
  here: 'does' | 'checks' | null
}
/** No service asks a person before it keeps something or knows of a legal case, and whether it deletes is looked at each time. */
export const promisesOf = ({ owner, ends, area, foundAfter }: Offer['promises']): Promised[] => {
  const by = (id: Promised['id'], who: 'there' | 'here'): Promised => ({ id, there: who === 'there' ? 'yes' : 'no', here: who === 'there' ? null : 'does' })
  return [
    by('owner', owner), by('yes', 'here'),
    { id: 'change', there: 'yes', here: 'checks' }, { id: 'person', there: 'yes', here: 'checks' },
    by('hold', 'here'), by('ends', ends), by('area', area),
    { id: 'found', there: foundAfter === null ? 'yes' : { after: foundAfter }, here: null },
  ]
}
