/** What the cards of a number's page ask of the company map: what can be asked of it (`companyMapNumbers.list`), and who watches it (`companyMapWatched.list`). */
import type { COMPANY_MAP_NUMBER_ROUTES, CompanyMapNumberOffer, NumberWatch, PlatformClient } from '@nexgile/platform-client'
import type { WatchClient } from './watched/tasks'

export type NumbersClient = Pick<PlatformClient<typeof COMPANY_MAP_NUMBER_ROUTES>, 'call'>

interface Asked<T> { answer: Promise<T>; /** Of the text that the cards show. Null: it was asked together with the entry, before anybody knew it. */ revision: number | null; at: number }

/** Whoever comes back to an entry after a while gets it as it is then. */
const AHEAD_MS = 10_000

/** Two cards want the same at the same moment, and it is asked once. Whoever asks later gets what is there then. */
function asksOnce<C extends object, T>(ask: (client: C, orgId: string, id: string) => Promise<T>) {
  /** What is on its way, or came before the page that wants it. */
  const asked = new WeakMap<C, Map<string, Asked<T>>>()
  const begin = (client: C, orgId: string, id: string, revision: number | null, now: number): Asked<T> => {
    const one: Asked<T> = { answer: ask(client, orgId, id), revision, at: now }
    asked.set(client, (asked.get(client) ?? new Map<string, Asked<T>>()).set(`${orgId} ${id}`, one))
    return one
  }
  return {
    // whoever takes it says what went wrong
    ahead: (client: C, orgId: string, id: string, now: number): void => {
      const known = asked.get(client)?.get(`${orgId} ${id}`)
      // the address asked for it already, before the page was there
      if (known?.revision === null && now - known.at < AHEAD_MS) return
      begin(client, orgId, id, null, now).answer.catch(() => {})
    },
    /** Something changed since it was asked, and no card has it yet. */
    forget(client: C): void {
      for (const [key, { revision }] of asked.get(client) ?? []) if (revision === null) asked.get(client)!.delete(key)
    },
    /** `revision`: of the entry, so that a change is not answered with what was before it. */
    of(client: C, orgId: string, id: string, revision: number, now: number): Promise<T> {
      const key = `${orgId} ${id}`
      const known = asked.get(client)?.get(key)
      const isMine = known !== undefined && (known.revision === revision || (known.revision === null && now - known.at < AHEAD_MS))
      const one = isMine ? known : begin(client, orgId, id, revision, now)
      one.revision = revision
      // for the other card, which asks in the same moment, it is still there
      const forget = () => setTimeout(() => { if (asked.get(client)?.get(key) === one) asked.get(client)!.delete(key) })
      one.answer.then(forget, forget)
      return one.answer
    },
  }
}

const offers = asksOnce<NumbersClient, CompanyMapNumberOffer | null>(async (client, orgId, id) => (await client.call('companyMapNumbers.list', { params: { orgId }, query: { id } })).numbers.find((one) => one.id === id) ?? null)
const lists = asksOnce<WatchClient, NumberWatch[]>(async (client, orgId, id) => (await client.call('companyMapWatched.list', { params: { orgId }, query: { numberId: id } })).watches)

/** Null: it counts for nobody now, or this person may not ask for it. */
export const offerOf = (client: NumbersClient, orgId: string, id: string, revision: number, now = Date.now()): Promise<CompanyMapNumberOffer | null> => offers.of(client, orgId, id, revision, now)
/** The watches that this person has of it. */
export const watchesOf = (client: WatchClient, orgId: string, id: string, revision: number, now = Date.now()): Promise<NumberWatch[]> => lists.of(client, orgId, id, revision, now)

/** What was asked ahead and not taken yet is from before a change. */
export function forgetNumberAhead(numbers: NumbersClient, watches: WatchClient): void {
  offers.forget(numbers)
  lists.forget(watches)
}
/** A page that reads an entry by its address knows that it is a number: what its cards say comes with it, and not after it. */
export function readNumberAhead(numbers: NumbersClient, watches: WatchClient | undefined, orgId: string, id: string, now = Date.now()): void {
  offers.ahead(numbers, orgId, id, now)
  if (watches) lists.ahead(watches, orgId, id, now)
}
