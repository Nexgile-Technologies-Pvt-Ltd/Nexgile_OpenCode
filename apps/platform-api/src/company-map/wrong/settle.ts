/**
 * DRF-5 (#2450): what became of a change that was proposed, read out of the map itself. Nobody has to press anything here for it: whoever approves the entry on its page, in the graph or with many
 * others has approved it, and whoever turns it down there has said no.
 */
import { changed, type Change, type MapText, withChange } from '@nexgile/agent-ontology/repairs'
import { contentTextOrNull, type EntryContent } from '@nexgile/agent-ontology/entry'
import type { OrgTx } from '@nexgile/db'
import type { CompanyMapKey, MapWrongState } from '@nexgile/platform-client'
import { headThatCounts, type MapRow, readEntry, readTexts } from '../store.ts'
import { EVERYTHING } from '../access.ts'
import { enqueue, lookerOf } from './order.ts'
import type { WrongEnv } from './env.ts'
import { tellPeople } from './tell.ts'
import * as store from './store.ts'

/** What is changed stands in this text already. */
const says = (content: EntryContent, change: Change): boolean => contentTextOrNull(withChange(content, change)) === contentTextOrNull(content)
const keyIn = ({ kind, id }: Change): CompanyMapKey => ({ kind, id })

/** What counts now, of these entries, whoever sees it: a version that waits to be measured does not count yet. */
async function countedOf(tx: OrgTx, keys: readonly CompanyMapKey[]): Promise<Array<MapText & { digest: string }>> {
  const { version, waits } = await headThatCounts(tx)
  return (await readTexts(tx, EVERYTHING, { keys, version, stillCounts: waits })).map(({ kind, content, digest }) => ({ kind, id: String(content.id), content, digest }))
}
/** Whether the draft of an entry, or something that waits beside it, says it. */
export const isProposed = ({ entry }: MapRow, change: Change): boolean => says(entry.content, change) || (entry.proposals ?? []).some(({ content }) => says(content as EntryContent, change))

type Next = Extract<MapWrongState, 'found' | 'in_map' | 'better' | 'refused'> | 'again'
async function nextOf(tx: OrgTx, { state, change }: store.WrongRow): Promise<Next> {
  const changes = change!.entries
  const counted = await countedOf(tx, changes.map(keyIn))
  const isThere = (one: Change): boolean => { const now = counted.find(({ kind, id }) => kind === one.kind && id === one.id); return now !== undefined && says(now.content, one) }
  if (changes.every(isThere)) return 'better'
  const rows = await Promise.all(changes.map((one) => readEntry(tx, keyIn(one))))
  const isWaiting = changes.every((one, at) => isThere(one) || (rows[at] !== null && rows[at]!.removed === undefined && isProposed(rows[at]!, one)))
  if (isWaiting) return state === 'found' ? 'in_map' : state as Next
  if (state === 'in_map') return 'refused'
  // somebody changed the entry meanwhile in another way, or took it out: what was found was found for another map
  const isAsFound = changes.every((one, at) => counted.some(({ kind, id, digest }) => kind === one.kind && id === one.id && digest === change!.of[at]))
  return isAsFound && changed(counted, changes).ok ? 'found' : 'again'
}

/** Brings one up to what the map says now, and tells those who said it. Within the transaction of whoever calls it. Its state after it. */
export async function settle(env: WrongEnv, tx: OrgTx, id: string): Promise<MapWrongState | null> {
  const row = await store.wrongById(tx, id, { lock: true })
  if (!row || (row.state !== 'found' && row.state !== 'in_map') || row.change === null) return row?.state ?? null
  const next = await nextOf(tx, row)
  if (next === row.state) return next
  const at = new Date(env.now())
  if (next === 'again') {
    const looker = await lookerOf(tx, row)
    // nobody who said it may ask any more, and the map is another one
    if (!looker) { await store.putState(tx, id, { state: 'refused', at, by: null }); return 'refused' }
    await store.looksAgain(tx, id, { lookerId: looker.asker.userId, at })
    await enqueue(env, tx, id, at)
    return 'looking'
  }
  await store.putState(tx, id, { state: next, at, by: null })
  if (next === 'better' || next === 'refused') await tellPeople(env, tx, id)
  return next
}
