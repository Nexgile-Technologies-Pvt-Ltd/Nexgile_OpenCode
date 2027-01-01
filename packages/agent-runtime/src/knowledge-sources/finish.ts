/** The end of a reading: everything that is new comes into the base with one change, in the transaction that writes the report. So a program that is killed has done both or nothing. */
import type { Clock, Json } from '../contracts/index.ts'
import { NOBODY } from '../knowledge-bases/rights.ts'
import { missedBy, peopleNamed } from '../people/index.ts'
import { addAreaEvent } from '../record/index.ts'
import {
  addChange, addNotices, type AreaTx, type BaseRow, begunBefore, doubtWatchOf, dropUnusedReaders, type EndOfReading, endReading, getBase, getOpenReading, getSource, holdReading, type HeldReading, type KnownPage, lastOf, type MadeBy, type NewItem, newsAfterReading, noteSourceTold, type PageResult, pagesBesideBase, reportPages, rightsFrom, setAddresses, type SourceAbout, type SourceRow, type Store,
} from '../store/index.ts'
import { hasRoute, isTaken } from './addresses.ts'
import { addressesOf, websiteOf } from './settings.ts'
import { type PageNow, type PageSaid, settle } from './settle.ts'
import { canBeRead } from './site.ts'
import type { Ended, WhyGivenUp } from './ending.ts'
import { isSystem, systemOf } from './there.ts'
import { noStartOf } from './website.ts'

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
    const reading = source && (await getOpenReading(tx, id))
    if (!source || !reading || !(await holdReading(tx, held, now))) return null
    const all = await pagesBesideBase(tx, base, source)
    const isAsked = ({ asked }: KnownPage) => asked === number
    const isOfSystem = isSystem(source.kind)
    // a document system says itself what it has, so it has no first pages that could be away
    const noStart = isOfSystem ? null : noStartOf(startsOf(all.filter(isAsked)))
    const why = ended.kind === 'given_up' ? ended.why : noStart === null ? null : noStart === 'no_browser' ? noStart : 'no_answer'
    const aboutWhy = ended.kind === 'given_up' ? ended.aboutWhy : noStart === 'no_browser' ? null : noStart
    const isWhole = why === null
    const isNothing = !isWhole && (ended.kind === 'read' || !all.some((page) => isAsked(page) && (page.said === 'page' || page.said === 'same')))
    let finished: Finished
    let one: EndOfReading['one'] = null
    if (isNothing) finished = { state: 'failed', change: null, counts: {} }
    else {
      const { change, counts, items } = await take(tx, { source, base, number, all, isWhole }, now)
      if (isOfSystem) one = oneOf(items, await begunBefore(tx, id, number))
      finished = { state: isWhole ? 'done' : 'in_part', change, counts }
    }
    const { state, change, counts } = finished
    if (isOfSystem && !isNothing) await setAddresses(tx, base, id)
    if (isOfSystem && isWhole) {
      await rightsFrom(tx, id, reading.begunAt)
      await dropUnusedReaders(tx, id)
    }
    // it was read because it was its time, and there was something of which no notice has told
    if (isOfSystem && reading.askedBy.kind === 'system' && reading.because === null && reading.heard === 0 && (change !== null || reading.rights > 0)) await doubtWatchOf(tx, id, now)
    await endReading(tx, id, number, { state, why, aboutWhy, counts: isNothing ? null : counts, change, one }, now)
    await newsAfterReading(tx, id, number, state, now)
    if (!isWhole) await tellOwner(tx, id, base.owner, now)
    // one that has found nothing new says nothing that somebody would look for in ten years
    if (change !== null || !isWhole) await addAreaEvent(tx, clock, { type: 'base.source_read', v: 1, actor: { kind: 'system' }, details: { base: base.id, source: id, reading: number, state, ...(why !== null && { why }), ...(change !== null && { change }), ...(!isNothing && { pages: counts as Json }) } })
    return finished
  }, 'sources.finish')
}

/** Ends it with nothing of what it has read: that cannot be brought in. What answered before goes on answering, and the next reading asks for everything that is new. */
export function failReading({ store, clock }: { store: Store; clock: Pick<Clock, 'now'> }, areaId: string, held: HeldReading, why: WhyGivenUp): Promise<Finished | null> {
  return store.inArea(areaId, async (tx) => {
    const now = clock.now()
    const { source: id, number } = held
    const first = await getSource(tx, id)
    const base = first && (await getBase(tx, first.base, { holds: true }))
    if (!base || !(await getSource(tx, id, { holds: true })) || !(await holdReading(tx, held, now))) return null
    await endReading(tx, id, number, { state: 'failed', why }, now)
    await newsAfterReading(tx, id, number, 'failed', now)
    await tellOwner(tx, id, base.owner, now)
    await addAreaEvent(tx, clock, { type: 'base.source_read', v: 1, actor: { kind: 'system' }, details: { base: base.id, source: id, reading: number, state: 'failed', why } })
    return { state: 'failed', change: null, counts: {} }
  }, 'sources.fail')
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

/** How the pages of a website are now, and which of them the settings take. */
function pagesOfSite({ settings: given }: SourceRow, number: number, all: readonly KnownPage[]): PageNow[] {
  const settings = websiteOf(given)
  const { hosts } = addressesOf(settings.start)
  const takes = (address: string) => ((url) => hosts.has(url.host) && (settings.read !== 'plain' || !hasRoute(address)) && canBeRead(url, settings.files) && isTaken(settings, url))(new URL(address))
  return all.map((page) => ({ ...page, ...saidNow(page), isAsked: page.asked === number, isLinked: page.linked === number, isTaken: takes(page.address) }))
}
/** The same for the files of a document system: what this reading does not want is not there any more, or it is somewhere else now. */
function filesOfSystem(number: number, all: readonly KnownPage[]): PageNow[] {
  return all.map((page): PageNow => {
    const isWanted = page.reading === number
    return { ...page, ...(isWanted ? saidNow(page) : { said: 'gone' as const, why: page.isThere ? 'elsewhere' : 'not_found' }), digest: null, isAsked: !isWanted || page.asked === number, isLinked: isWanted, isTaken: true }
  })
}
/** Its file came, and the look for viruses can have refused it. */
const saidNow = ({ file, said, why }: KnownPage): { said: PageSaid | null; why: string | null } => (file?.state === 'refused' ? { said: 'other', why: file.why ?? 'unreadable' } : { said: said as PageSaid | null, why })

async function take(tx: AreaTx, { source, base, number, all, isWhole }: { source: SourceRow; base: BaseRow; number: number; all: KnownPage[]; isWhole: boolean }, now: Date): Promise<{ change: number | null; counts: Record<string, number>; items: NewItem[] }> {
  const isOfSystem = isSystem(source.kind)
  const hasRights = isOfSystem && systemOf(source.settings).rights === 'there'
  // a file that no document ever came from, and that is not there any more, is nothing that somebody has to know
  const isPast = (page: KnownPage) => isOfSystem && isWhole && page.reading !== number && !page.hasDocument && !page.isLeftOut
  const pages = isOfSystem ? filesOfSystem(number, all.filter((page) => !isPast(page) && (isWhole || page.reading === number))) : pagesOfSite(source, number, all)
  const byAddress = new Map(all.map((page) => [page.address, page]))
  const { ends, forgotten } = settle(pages, { isWhole, ...(isOfSystem && { goneAfter: 1 }) })
  forgotten.push(...all.filter(isPast).map(({ address }) => address))
  const puts = ends.filter(({ does }) => does === 'put').map(({ address }) => address)
  const last = await lastOf(tx, base, puts)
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
    const { isFile = false, notes = [], noticed = [], anchors = {}, madeAt } = (page.about ?? {}) as Partial<SourceAbout> & { isFile?: boolean; madeAt?: string }
    items.push({
      what: 'put', name: page.address, title: isFile && !isOfSystem ? null : page.title, address: isOfSystem ? page.url : page.address, changedOn: page.changedOn, madeOn: madeAt === undefined ? null : new Date(madeAt), source: source.id,
      // nobody has said yet who may read it there, so nobody may
      readers: !hasRights || page.readersAt !== null ? page.readers : [NOBODY], fields: last.get(page.address)?.fields ?? {}, file: page.file.id,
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
  return { change, counts, items }
}

/** What the list of what came in names of it: the document that was changed last. `after`: a file that somebody has moved here was changed long before, and says nothing about how long this took. */
function oneOf(items: readonly NewItem[], after: Date | null): EndOfReading['one'] {
  const puts = items.flatMap((item) => (item.what === 'put' ? [{ name: item.name, what: item.what, at: item.changedOn ?? null }] : [])).toSorted((a, b) => (b.at?.getTime() ?? 0) - (a.at?.getTime() ?? 0))
  const one = puts[0] ?? items.find(({ what }) => what === 'remove')
  if (!one) return null
  const since = after === null ? undefined : puts.findLast(({ at }) => at !== null && at > after)
  return { name: one.name, what: one.what, changedAt: since?.at ?? null }
}

async function tellOwner(tx: AreaTx, id: string, owner: string, now: Date): Promise<void> {
  const { failures, messageId } = (await getSource(tx, id))!
  if (failures < TELL_AFTER) return
  const people = await peopleNamed(tx, [owner])
  // told once, and once more when somebody else is the owner now
  if (people.length === 0 || (messageId !== null && (await missedBy(tx, people, [messageId])).size === 0)) return
  const message = Bun.randomUUIDv7()
  await noteSourceTold(tx, id, message)
  await addNotices(tx, { about: 'base', id: message }, 'changed', people.map((person) => person.id), now)
}
