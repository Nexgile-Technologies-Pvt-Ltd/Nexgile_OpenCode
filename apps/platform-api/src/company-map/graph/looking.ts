/**
 * Who else looks at the graph of the company map, and which entry they have open (GRF-5, `companyMapGraph.here`, docs/cloud/company-map-graph.md).
 *
 * - A page says it each half minute, with a word of its own for the line on which it hears (`companyMap.events`). Every instance keeps it in its memory for a little longer than that and in
 *   no table: it is over when the page goes, when its line ends, when its person may not read the map any more or is signed out, and by itself when nothing is heard of the page.
 * - Instances tell each other with `company_map_looking`. Who looks is told once in a third of a second, however many pages say something.
 * - Whoever is told is somebody who looks too, in the same picture, so nobody is seen who cannot see the others. An entry is named only to whoever sees it: of everybody else it is only said
 *   that they look at the map, which is the same answer as when they have nothing open.
 */
import type { Db, OrgTx } from '@nexgile/db'
import { COMPANY_MAP_GRAPH_LIMITS, COMPANY_MAP_LIMITS, type CompanyMapLooker } from '@nexgile/platform-client'
import { isActiveRow, memberMay } from '../../authz/own-roles.ts'
import { uuidList } from '../../studio/lists.ts'
import type { Viewer } from '../access.ts'
import { seenEntries } from '../counting.ts'
import { keyOfName, nameOf } from '../needs.ts'

export const LOOKING_CHANNEL = 'company_map_looking'
/** A page says that it is there each 30 seconds. */
export const LOOKS_FOR_MS = 75_000
export const TOLD_EVERY_MS = 300
const L = COMPANY_MAP_GRAPH_LIMITS

export interface Look {
  orgId: string
  userId: string
  /** The line on which this page hears. */
  window: string
  /** `object/order`, or null: no entry is open. */
  entry: string | null
}
const ID = /^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i

const payloadOf = ({ orgId, userId, window, entry }: Look, isGone: boolean): string => JSON.stringify([orgId, userId, window, isGone ? false : entry])
function lookIn(payload: string): { look: Look; isGone: boolean } | null {
  let said: unknown
  try {
    said = JSON.parse(payload)
  } catch {
    return null
  }
  if (!Array.isArray(said) || said.length !== 4) return null
  const [orgId, userId, window, entry] = said as unknown[]
  if (![orgId, userId, window].every((id) => typeof id === 'string' && ID.test(id)) || !(entry === null || entry === false || (typeof entry === 'string' && entry.length <= L.keyChars))) return null
  return { look: { orgId: orgId as string, userId: userId as string, window: window as string, entry: entry === false ? null : entry }, isGone: entry === false }
}

/** In the transaction of the request: the others hear of it when it is through. */
export const tellLook = async (tx: OrgTx, look: Look, isGone: boolean): Promise<void> => void (await tx.named('company_map.looking')`select pg_notify(${LOOKING_CHANNEL}, ${payloadOf(look, isGone)})`)

export class Looking {
  private readonly byOrg = new Map<string, Map<string, Look & { until: number }>>()
  private readonly soon = new Map<string, ReturnType<typeof setTimeout>>()
  private readonly counts = new Map<string, number>()
  private sweeper: ReturnType<typeof setInterval> | null = null

  constructor(private readonly deps: { db: Pick<Db, 'notify' | 'listen'>; onChange: (orgId: string) => void; onError: (err: unknown) => void; looksForMs?: number }) {}

  async listen(): Promise<{ unlisten(): Promise<void> }> {
    const subscription = await this.deps.db.listen(LOOKING_CHANNEL, (payload) => {
      const said = lookIn(payload)
      if (said) this.hear(said.look, said.isGone)
    })
    this.sweeper ??= setInterval(() => this.sweep(), Math.min(this.looksFor / 5, 5_000))
    return subscription
  }
  private get looksFor(): number {
    return this.deps.looksForMs ?? LOOKS_FOR_MS
  }

  private hear(look: Look, isGone: boolean): void {
    const { orgId, userId, window } = look
    const all = this.byOrg.get(orgId) ?? new Map<string, Look & { until: number }>()
    const before = all.get(`${userId} ${window}`)
    if (before && !isGone && before.entry === look.entry) {
      before.until = Date.now() + this.looksFor
      return
    }
    // the one that did something last stands at the end
    all.delete(`${userId} ${window}`)
    if (!isGone) {
      const own = [...all].filter(([, one]) => one.userId === userId)
      for (const [key] of own.slice(0, Math.max(own.length + 1 - COMPANY_MAP_LIMITS.streams, 0))) all.delete(key)
      all.set(`${userId} ${window}`, { ...look, until: Date.now() + this.looksFor })
    }
    if (all.size > 0) this.byOrg.set(orgId, all)
    else this.byOrg.delete(orgId)
    if (!isGone || before) this.changed(orgId)
  }
  /** Nothing was heard of these pages: the computer sleeps, or the instance that they were at is gone. */
  private sweep(): void {
    for (const [orgId, all] of this.byOrg) {
      const over = [...all].filter(([, { until }]) => until <= Date.now())
      for (const [key] of over) all.delete(key)
      if (all.size === 0) this.byOrg.delete(orgId)
      if (over.length > 0) this.changed(orgId)
    }
  }
  private changed(orgId: string): void {
    this.counts.set(orgId, (this.counts.get(orgId) ?? 0) + 1)
    if (this.soon.has(orgId)) return
    this.soon.set(orgId, setTimeout(() => {
      this.soon.delete(orgId)
      this.deps.onChange(orgId)
    }, TOLD_EVERY_MS))
  }

  /** Counts the changes in who looks. */
  state(orgId: string): number {
    return this.counts.get(orgId) ?? 0
  }
  /** Nobody listens in this organisation any more. */
  forget(orgId: string): void {
    if (!this.byOrg.has(orgId)) this.counts.delete(orgId)
  }
  isLooking({ orgId, userId, window }: Omit<Look, 'entry'>): boolean {
    return this.byOrg.get(orgId)?.has(`${userId} ${window}`) ?? false
  }
  /** Everybody but this person, each with what they have open, the one of their last page first. */
  others(orgId: string, userId: string): Map<string, string[]> {
    const all = new Map<string, string[]>()
    for (const one of [...(this.byOrg.get(orgId)?.values() ?? [])].reverse()) {
      if (one.userId === userId) continue
      const open = all.get(one.userId) ?? []
      if (one.entry !== null && !open.includes(one.entry)) open.push(one.entry)
      all.set(one.userId, open)
    }
    return all
  }
  /** The line of a page ended. */
  gone(look: Omit<Look, 'entry'>): void {
    if (!this.isLooking(look)) return
    this.hear({ ...look, entry: null }, true)
    void this.deps.db.notify(LOOKING_CHANNEL, payloadOf({ ...look, entry: null }, true)).catch(this.deps.onError)
  }
  close(): void {
    if (this.sweeper) clearInterval(this.sweeper)
    for (const timer of this.soon.values()) clearTimeout(timer)
    this.soon.clear()
  }
}

/** Who of these is named to this person, and with what: members who may read the map now, and only entries that this person sees. */
export async function lookersFor(tx: OrgTx, viewer: Viewer, others: ReadonlyMap<string, readonly string[]>): Promise<{ people: CompanyMapLooker[]; more: number }> {
  if (others.size === 0) return { people: [], more: 0 }
  const members = await tx.named('company_map.lookers')<{ id: string; name: string | null }>`
    select u.id, u.display_name as name from memberships m join users u on u.id = m.user_id
    where m.org_id = ${tx.orgId} and m.user_id = any(${uuidList(tx, [...others.keys()])}) and ${isActiveRow(tx)} and ${memberMay(tx, 'company_map.read')}
    order by lower(u.display_name) nulls last, u.id`
  const shown = members.slice(0, L.lookers)
  const open = [...new Set(shown.flatMap(({ id }) => others.get(id)!.slice(0, L.opened)))]
  const seen = new Set(open.length === 0 ? [] : (await seenEntries(tx, viewer, open.map(keyOfName))).map(nameOf))
  return { people: shown.map(({ id, name }) => ({ id, name, open: others.get(id)!.slice(0, L.opened).filter((key) => seen.has(key)) })), more: members.length - shown.length }
}
