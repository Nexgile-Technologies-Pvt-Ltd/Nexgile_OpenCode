/** What a kind of setting has to say about itself, so that the rest (run.ts) is the same for all of them (CLI-10). */
import type { OrgTx } from '@nexgile/db'
import type { RouteId, RouteResponse, Routes, SettingsKind } from '@nexgile/platform-client'
import type { SettingsValue } from '@nexgile/platform-client/schemas/settings-kinds'
import type { RequestContext } from '../../http/context.ts'
import type { Sent } from './call.ts'

export interface Found<V> {
  id: string
  /** As it could be written again: without what can only be written. */
  value: V
  /** What the page says besides. */
  about?: Record<string, unknown>
  /** What counts for the tag besides the value: when a secret was written last. */
  stamp?: string | number | null
  /** What the page sends along so that two changes do not meet: a version, or what was seen. */
  seen?: unknown
}

/** The routes of the page, for one kind: another route than the ones it names is refused. */
export interface Calls {
  orgId: string
  ctx: RequestContext
  /** The transaction of the request, when every route of the kind shares it. */
  tx: OrgTx | undefined
  call<Id extends RouteId>(id: Id, sent?: Sent<Id>): Promise<RouteResponse<Routes[Id]>>
}

export interface SettingsDriver<V = Record<string, unknown>> {
  routes: { read: readonly RouteId[]; create?: readonly RouteId[]; change?: readonly RouteId[]; delete?: readonly RouteId[] }
  /** A page of them, or all: then the common part makes the pages. */
  list(c: Calls, page: { limit: number; cursor?: string }): Promise<{ items: Found<V>[]; nextCursor?: string | null }>
  /** One by its id; left out, it is looked for in the list. */
  find?(c: Calls, id: string): Promise<Found<V> | null>
  /**
   * There can be thousands of them, each with much to read: one is always looked for by itself, with `find` and `twin`, and never in the list of all.
   */
  isLong?: true
  /** The ids of all that are changed here; left out, all in the list. What only somebody else makes and takes away is none of them: a whole set (`POST …/config/check`) leaves it alone. */
  ids?(c: Calls): Promise<string[]>
  /** The id of the one that would be made twice; left out, it is looked for in the list by what names it. */
  twin?(c: Calls, value: V): Promise<string | null>
  /** What is asked for in the words in which the platform keeps it, where a value can be written in several ways (a person by their address or by their id): then it is no other value than `was`. */
  asKept?(c: Calls, given: Record<string, unknown>, was: Found<V>): Promise<Record<string, unknown>>
  /** Makes it, and answers its id. */
  create?(c: Calls, value: V): Promise<string>
  /** `value` is what it was with what is asked for on top; `changed` names the fields that are other ones. */
  change?(c: Calls, was: Found<V>, value: V, changed: ReadonlySet<string>): Promise<void>
  delete?(c: Calls, was: Found<V>): Promise<void>
  /** The route of the page opens a transaction of its own, though the binder shares the one of the request: then no change is tried. */
  ownTransaction?: true
  /** Keeps the page from writing what was read, where its route takes no version: until the end of the transaction. */
  lock?(tx: OrgTx, id: string | null): Promise<unknown>
}

export const driver = <K extends SettingsKind>(kind: K, d: SettingsDriver<SettingsValue<K>>): { kind: K; driver: SettingsDriver<any> } => ({ kind, driver: d })

/** A kind that an organisation has once: one route that reads it, one that writes it. */
export function only<K extends SettingsKind, V extends SettingsValue<K>>(
  kind: K,
  o: {
    read: RouteId
    write: RouteId | readonly RouteId[]
    get(c: Calls): Promise<{ value: V; about?: Record<string, unknown>; seen?: unknown }>
    set(c: Calls, value: V, was: Found<V>, changed: ReadonlySet<string>): Promise<unknown>
    lock?: SettingsDriver['lock']
    ownTransaction?: true
  },
) {
  const found = async (c: Calls): Promise<Found<V>> => ({ id: 'org', ...(await o.get(c)) })
  return driver(kind, {
    routes: { read: [o.read], change: Array.isArray(o.write) ? o.write : [o.write as RouteId] },
    list: async (c) => ({ items: [await found(c)] }),
    find: async (c, id) => (id === 'org' ? found(c) : null),
    change: async (c, was, value, changed) => void (await o.set(c, value as V, was as Found<V>, changed)),
    lock: o.lock ?? lockOrganization,
    ...(o.ownTransaction && { ownTransaction: true }),
  } as SettingsDriver<SettingsValue<K>>)
}

/** Most settings that an organisation has once are columns of its own row: nobody else writes it until this is over. */
export const lockOrganization = (tx: OrgTx): Promise<unknown> => tx.named('settings_api.lock_org')`select 1 from organizations where id = ${tx.orgId} for no key update`

/** The fields that are other ones, as the body of a page that leaves the rest as it is. */
export const those = <V extends object, F extends keyof V>(value: V, changed: ReadonlySet<string>, ...fields: F[]): Partial<Pick<V, F>> =>
  Object.fromEntries(fields.filter((f) => changed.has(f as string)).map((f) => [f, value[f]])) as Partial<Pick<V, F>>

/** All pages of a list of the page. */
export async function everyPage<T>(read: (cursor: string | undefined) => Promise<{ items: T[]; nextCursor: string | null }>): Promise<T[]> {
  const all: T[] = []
  let cursor: string | undefined
  do {
    const page = await read(cursor)
    all.push(...page.items)
    cursor = page.nextCursor ?? undefined
  } while (cursor)
  return all
}
