/** The end of a reading: everything that is new comes into the base with one change, in the transaction that writes the report. So a program that is killed has done both or nothing. */
import type { Clock, Json } from '../contracts/index.ts'
import { peopleNamed } from '../people/index.ts'
import { addAreaEvent } from '../record/index.ts'
import {
  addChange, addNotices, type AreaTx, endReading, getBase, getSource, holdReading, type HeldReading, type KnownPage, lastOf, type MadeBy, type NewItem, noteSourceTold, type PageResult, pagesBesideBase, reportPages, type SourceAbout, type SourceRow, type Store,
} from '../store/index.ts'
import { isTaken } from './addresses.ts'
import { addressesOf, websiteOf } from './settings.ts'
import { type PageNow, type PageSaid, settle } from './settle.ts'
import { canBeRead } from './site.ts'
import { type Ended, noStartOf } from './website.ts'

/** So many readings in a row came to no good end before the owner hears it: a site is down for a night. */
export const TELL_AFTER = 2

const MARK = 'source:'
export const madeBySource = (id: string): MadeBy => ({ kind: 'system', id: `${MARK}${id}` })
/** The source that has made this. Null: it was somebody else. */
export const sourceIn = ({ kind, id }: MadeBy): string | null => (kind === 'system' && id.startsWith(MARK) ? id.slice(MARK.length) : null)

export interface Finished {
  state: 'done' | 'in_part' | 'failed'
  change: number | null
  counts: Record<string, number>
}

/** Null: another program has it by now, or a person has ended it. */
export function finishReading({ store, clock }: { store: Store; clock: Pick<Clock, 'now'> }, areaId: string, held: HeldReading, ended: Extract<Ended, { kind: 'read' | 'given_up' }>): Promise<Finished | null> {
  return store.inArea(areaId, async (tx) => {
    const now = clock.now()
    const { source: id, number } = held
    // in the order in which everybody holds them: the base, the source, the reading
    const first = await getSource(tx, id)
    const base = first && (await getBase(tx, first.base, { holds: true }))
    const source = base && (await getSource(tx, id, { holds: true }))
    if (!source || !(await holdReading(tx, held, now))) return null
    const all = await pagesBesideBase(tx, base, source)
    const isAsked = ({ asked }: KnownPage) => asked === number
    const why = ended.kind === 'given_up' ? ended.why : noStartOf(startsOf(all.filter(isAsked))) === null ? null : 'no_answer'
    const aboutWhy = ended.kind === 'given_up' ? ended.aboutWhy : why === null ? null : noStartOf(startsOf(all.filter(isAsked)))
    const isWhole = why === null
    const isNothing = !isWhole && (ended.kind === 'read' || !all.some((page) => isAsked(page) && (page.said === 'page' || page.said === 'same')))
    let finished: Finished
    if (isNothing) finished = { state: 'failed', change: null, counts: {} }
    else {
      const { change, counts } = await take(tx, { source, number, all, isWhole }, now)
      finished = { state: isWhole ? 'done' : 'in_part', change, counts }
    }
    const { state, change, counts } = finished
    await endReading(tx, id, number, { state, why, aboutWhy, counts: isNothing ? null : counts, change }, now)
    if (!isWhole) await tellOwner(tx, id, base.owner, now)
    // one that has found nothing new says nothing that somebody would look for in ten years
    if (change !== null || !isWhole) await addAreaEvent(tx, clock, { type: 'base.source_read', v: 1, actor: { kind: 'system' }, details: { base: base.id, source: id, reading: number, state, ...(why !== null && { why }), ...(change !== null && { change }), ...(!isNothing && { pages: counts as Json }) } })
    return finished
  }, 'sources.finish')
}

/** The first pages, or those to which they lead. */
function startsOf(asked: readonly KnownPage[]): KnownPage[] {
  const byAddress = new Map(asked.map((page) => [page.address, page]))
  return asked.filter(({ depth }) => depth === 0).map((page) => {
    let at = page
    for (let leads = 0; at.said === 'moved' && at.leadsTo !== null && byAddress.has(at.leadsTo) && leads < 10; leads++) at = byAddress.get(at.leadsTo)!
    return at
  })
}

async function take(tx: AreaTx, { source, number, all, isWhole }: { source: SourceRow; number: number; all: KnownPage[]; isWhole: boolean }, now: Date): Promise<{ change: number | null; counts: Record<string, number> }> {
  const settings = websiteOf(source.settings)
  const { hosts } = addressesOf(settings.start)
  const takes = (address: string) => ((url) => hosts.has(url.host) && canBeRead(url, settings.files) && isTaken(settings, url))(new URL(address))
  const pages = all.map((page): PageNow => {
    // its file came, and the look for viruses has refused it
    const isRefused = page.file?.state === 'refused'
    return {
      ...page, isAsked: page.asked === number, isLinked: page.linked === number, isTaken: takes(page.address),
      said: isRefused ? 'other' : (page.said as PageSaid | null), why: isRefused ? (page.file!.why ?? 'unreadable') : page.why,
    }
  })
  const byAddress = new Map(all.map((page) => [page.address, page]))
  const { ends, forgotten } = settle(pages, { isWhole })
  const puts = ends.filter(({ does }) => does === 'put').map(({ address }) => address)
  const last = await lastOf(tx, { id: source.base, shelf: (await getBase(tx, source.base))!.shelf }, puts)
  const items: NewItem[] = []
  for (const end of ends) {
    if (end.does === 'remove') items.push({ what: 'remove', name: end.address })
    if (end.does !== 'put') continue
    const page = byAddress.get(end.address)!
    if (page.file === null || !['waiting', 'ready'].includes(page.file.state)) {
      // its text is not here: somebody has changed the base while it was read. The next reading asks for the whole page
      Object.assign(end, { group: page.hasDocument ? 'missing' : 'unreadable', why: 'next_time', does: null })
      continue
    }
    const { isFile = false, notes = [], noticed = [], anchors = {} } = (page.about ?? {}) as Partial<SourceAbout> & { isFile?: boolean }
    items.push({
      what: 'put', name: page.address, title: isFile ? null : page.title, address: page.address, changedOn: page.changedOn, source: source.id, readers: null, fields: last.get(page.address)?.fields ?? {}, file: page.file.id,
      about: { mark: page.mark!, notes, noticed, anchors, marks: page.marks },
    })
  }
  const change = items.length === 0 ? null : await addChange(tx, source.base, madeBySource(source.id), items, now)
  if (items.length > 0 && change === null) throw new Error('The files of a reading are not here any more.')
  const results = ends.map(({ address, group, why, sameAs, missed, does }): PageResult => ({ address, group, why, sameAs, missed, change: does === null ? null : change, isBrought: does === 'put' }))
  await reportPages(tx, source.id, results, forgotten)
  const counts: Record<string, number> = {}
  for (const { group, address } of ends) {
    counts[group] = (counts[group] ?? 0) + 1
    if (byAddress.get(address)!.marks.length > 0 && ['new', 'changed', 'same'].includes(group)) counts.marked = (counts.marked ?? 0) + 1
  }
  return { change, counts }
}

async function tellOwner(tx: AreaTx, id: string, owner: string, now: Date): Promise<void> {
  const { failures, messageId } = (await getSource(tx, id))!
  if (failures < TELL_AFTER || messageId !== null) return
  const people = await peopleNamed(tx, [owner])
  if (people.length === 0) return
  const message = Bun.randomUUIDv7()
  await noteSourceTold(tx, id, message)
  await addNotices(tx, { about: 'base', id: message }, 'changed', people.map((person) => person.id), now)
}
