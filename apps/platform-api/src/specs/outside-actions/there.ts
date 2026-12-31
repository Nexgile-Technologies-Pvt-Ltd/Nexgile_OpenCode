/**
 * NXT-1: the kinds of entries that are done in another system, each a small piece of code (docs/specs/outside-actions.md): what stands there
 * now, doing it, looking whether it was done, and taking it back. Everything here goes through the session of the person who said yes.
 *
 * - `now` reads and never writes. It says when it is another one there than in the entry: nothing is written then.
 * - `write` makes one call that writes. A problem that it throws may come after the other system did it: the caller never calls it again, and
 *   asks `find`.
 * - `find` looks for exactly what the entry says, among what was not there before the call.
 */
import { trackerName, type OutsideActionReason, type OutsideContent, type TrackerConnectionKind } from '@nexgile/platform-client'
import { literalMarkdown, visibleLine, visibleText } from '@nexgile/spec-model/outside-text'
import type { ConnectionSession } from '../../knowledge/connections/session.ts'
import { commentAddress, ticketAddress, type ReadTicket, type TrackerClient } from '../../trackers/client.ts'
import { productOf } from '../../trackers/products.ts'
import { ticketQuery } from '../../trackers/send/send.ts'
import type { TrackerRow } from '../../trackers/store.ts'
import type { Refused, TicketWriter } from '../../trackers/writer.ts'
import { ConfluencePages, type PageThere } from '../publishing/confluence.ts'
import { plainText } from './content.ts'
import { timesIn, withoutParagraph, withParagraph, withPassage } from './storage.ts'
import type { ActionRow } from './store.ts'

/** What is found there later may say that it was made this much before we asked: clocks differ. */
const EARLIER_MS = 10 * 60_000
/** Pages of tickets that changed lately, which are looked through for one of the same title. */
const [LATELY_PAGES, LATELY_SIZE] = [10, 100]
/** Somebody else changed the page between our reading and our writing: nothing was written, so it is read again. */
const EDITED_TIMES = 4
const WORDS = 1_000

export type Before = NonNullable<ActionRow['before']>
export type Result = NonNullable<ActionRow['result']>
export type Now =
  /** It is as the entry says. */
  | { is: 'ready'; before: Before }
  /** Another one than in the entry; `base` is what stands there now. */
  | { is: 'changed'; base: Partial<OutsideContent> }
  | { is: 'no'; reason: OutsideActionReason; words?: string }
export type Written = { is: 'done'; result: Result } | { is: 'no'; reason: OutsideActionReason; words?: string }

/** One entry in the hands of the person who said yes. */
export interface Hand {
  now(): Promise<Now>
  write(before: Before): Promise<Written>
  /** What came of a call whose answer nobody heard; null: it is not there. */
  find(before: Before, since: Date): Promise<Result | null>
  /** Puts back what stood there. Absent where the system has no way back. */
  back?(before: Before): Promise<Written>
  /** Whether what stood there before is there again. */
  isBack?(before: Before): Promise<boolean>
}

const said = (words: string) => visibleText(words).slice(0, WORDS) || undefined
const refusedTicket = (r: Refused): Written => (r.gone ? { is: 'no', reason: 'gone_there' } : { is: 'no', reason: 'refused_there', words: said([r.words, ...(r.wants ?? [])].filter(Boolean).join(' ')) })

/** The text there is the one that was sent: with no form in it, or as the tracker writes ours. */
export const readsAs = (kind: TrackerConnectionKind, there: string, text: string): boolean =>
  plainText(there) === text || productOf(kind).forms.thereAndBack(literalMarkdown(text)).some((ours) => ours.trim() === there.trim())

export function ticketHand(session: ConnectionSession, tracker: TrackerRow, a: ActionRow, now: () => number): Hand {
  const { kind } = tracker
  const product = productOf(kind)
  const { content: c, target } = a
  let client: Promise<TrackerClient> | null = null
  const reader = () =>
    (client ??= (async () => {
      const made = product.client(session)
      await made.open()
      return made
    })())
  const writer: TicketWriter = product.writer(session, tracker)
  const query = { ...ticketQuery(tracker) }
  const read = async (ticket: string, comments = false): Promise<ReadTicket | null> => (await (await reader()).some([ticket], { ...query, comments })).find((t) => t.externalId === ticket) ?? null
  const url = (key: string) => ticketAddress(tracker.address, key)

  /** Tickets of the project with this title that were made lately. */
  async function sameTitle(since: Date): Promise<ReadTicket[]> {
    const from = new Date(since.getTime() - EARLIER_MS)
    const found: ReadTicket[] = []
    let cursor: Awaited<ReturnType<TrackerClient['tickets']>>['next'] = null
    for (let page = 0; page < LATELY_PAGES; page++) {
      const { tickets, next }: Awaited<ReturnType<TrackerClient['tickets']>> = await (await reader()).tickets({ ...query, from: cursor, since: from, size: LATELY_SIZE })
      found.push(...tickets.filter((t) => visibleLine(t.title) === c.title && t.createdAt >= from))
      if (!next) break
      cursor = next
    }
    return found
  }
  const isAsMade = (t: ReadTicket) => visibleLine(t.title) === c.title && readsAs(kind, t.body, c.text!)
  /** What was written is there; when nobody can read it back, nobody says that it is right. */
  const checked = (check: () => Promise<boolean | null>): Promise<boolean | null> => check().catch(() => null)

  if (a.kind === 'ticket_create') {
    return {
      now: async () => ({ is: 'ready', before: { same: (await sameTitle(new Date(now()))).map((t) => t.externalId) } }),
      async write() {
        const made = await writer.create({ project: tracker.externalId, type: target.typeId!, title: c.title!, purpose: literalMarkdown(c.text!) })
        if (!('id' in made)) return refusedTicket(made)
        const isAsSeen = await checked(async () => {
          const there = await read(made.id)
          return there && isAsMade(there)
        })
        return { is: 'done', result: { key: made.key, url: url(made.key), isAsSeen } }
      },
      async find(before, since) {
        const made = (await sameTitle(since)).filter((t) => !before.same?.includes(t.externalId)).find(isAsMade)
        return made ? { key: made.key, url: url(made.key), isAsSeen: true } : null
      },
    }
  }

  const ticket = target.ticket!
  if (a.kind === 'ticket_comment') {
    const same = (t: ReadTicket | null) => (t?.comments?.read ?? []).filter((m) => readsAs(kind, m.body, c.text!))
    const resultOf = (key: string, comment: string | null, isAsSeen: boolean | null): Result => ({ key, url: comment === null ? url(key) : commentAddress(kind, tracker.address, key, comment), isAsSeen })
    const find = async (before: Before): Promise<Result | null> => {
      const there = await read(ticket, true)
      const made = same(there).findLast((m) => !before.same?.includes(m.externalId))
      return there && made ? resultOf(there.key, made.externalId, true) : null
    }
    return {
      async now() {
        const there = await read(ticket, true)
        return there ? { is: 'ready', before: { same: same(there).map((m) => m.externalId) } } : { is: 'no', reason: 'gone_there' }
      },
      async write(before) {
        const refused = await writer.comment(ticket, literalMarkdown(c.text!))
        if (refused) return refusedTicket(refused)
        const made = await find(before).catch(() => null)
        return { is: 'done', result: made ?? resultOf(target.key!, null, null) }
      },
      find: (before) => find(before),
    }
  }

  /** Of the ticket what the entry changes. */
  const stateOf = (t: ReadTicket): Partial<OutsideContent> => ({
    ...(c.title === null ? {} : { title: visibleLine(t.title) }),
    ...(c.text === null ? {} : { text: plainText(t.body) }),
    ...(c.status === null ? {} : { status: { id: t.statusId, name: visibleLine(t.status) } }),
  })
  const isLike = (t: ReadTicket, w: { title?: string | null | undefined; text?: string | null | undefined; status?: { id: string } | null | undefined }): boolean =>
    (w.title == null || visibleLine(t.title) === w.title) && (w.text == null || readsAs(kind, t.body, w.text)) && (w.status == null || t.statusId === w.status.id)
  const change = async (to: { title?: string | null | undefined; text?: string | null | undefined; status?: { id: string; name: string } | null | undefined }): Promise<Written | null> => {
    if (to.status) {
      const way = (await writer.transitions(ticket)).find((t) => t.to.id === to.status!.id)
      if (!way) return { is: 'no', reason: 'refused_there', words: `${trackerName(kind)} does not let you set the status "${to.status.name}" now.` }
      const needs = [...way.needs, ...(way.needsResolution ? ['resolution'] : [])]
      if (needs.length > 0) return { is: 'no', reason: 'refused_there', words: said(`For the status "${to.status.name}" ${trackerName(kind)} asks for: ${needs.join(', ')}.`) }
      const refused = await writer.move(ticket, way.id, null)
      return refused && refusedTicket(refused)
    }
    const refused = await writer.edit(ticket, { ...(to.title == null ? {} : { title: to.title }), ...(to.text == null ? {} : { purpose: literalMarkdown(to.text) }) })
    return refused && refusedTicket(refused)
  }
  const readBack = (w: Parameters<typeof isLike>[1]) =>
    checked(async () => {
      const there = await read(ticket)
      return there && isLike(there, w)
    })
  const resultOf = (isAsSeen: boolean | null): Result => ({ key: target.key, url: url(target.key!), isAsSeen })
  return {
    async now() {
      const there = await read(ticket)
      if (!there) return { is: 'no', reason: 'gone_there' }
      const base = stateOf(there)
      if (c.text !== null && base.text === null) return { is: 'no', reason: 'passage_formatted' }
      if ((c.title !== null && base.title !== a.base.title) || (c.text !== null && base.text !== a.base.text) || (c.status !== null && base.status?.id !== a.base.status?.id)) return { is: 'changed', base }
      return { is: 'ready', before: { ...(base.title == null ? {} : { title: base.title }), ...(base.text == null ? {} : { text: base.text }), ...(base.status ? { status: base.status } : {}) } }
    },
    write: async () => (await change(c)) ?? { is: 'done', result: resultOf(await readBack(c)) },
    async find() {
      const there = await read(ticket)
      return there && isLike(there, c) ? resultOf(true) : null
    },
    async back(before) {
      const there = await read(ticket)
      if (!there) return { is: 'no', reason: 'gone_there' }
      if (!isLike(there, c)) return { is: 'no', reason: 'changed_since' }
      return (await change(before)) ?? { is: 'done', result: resultOf(await readBack(before)) }
    },
    async isBack(before) {
      const there = await read(ticket)
      return there !== null && isLike(there, before)
    },
  }
}

export function pageHand(session: ConnectionSession, a: ActionRow): Hand {
  // it changes a page that is there, so the space that new ones would go to says nothing
  const pages = new ConfluencePages(session, { kind: 'space', id: '', key: '', name: '', url: '', homepage: null })
  const { content: c } = a
  const id = a.target.page!
  const there = c.was === null ? (storage: string) => withParagraph(storage, c.after!, c.text!) : (storage: string) => withPassage(storage, c.was!, c.text!)
  const undone = c.was === null ? (storage: string) => withoutParagraph(storage, c.after!, c.text!) : (storage: string) => withPassage(storage, c.text!, c.was!)
  /** A paragraph that was added stands behind the sentence, and only then it can go again. */
  const isThere = (storage: string) => (c.was === null ? typeof undone(storage) !== 'string' : timesIn(storage, c.text!) > 0 && (c.text!.includes(c.was) || timesIn(storage, c.was) === 0))
  const resultOf = (page: PageThere, isAsSeen: boolean | null): Result => ({ key: null, url: page.url, isAsSeen })

  /** Reads the page, changes it, and writes it when nobody wrote it since: another try writes nothing twice. */
  async function put(change: (storage: string) => { storage: string } | OutsideActionReason, message: string, check: (storage: string) => boolean): Promise<Written> {
    for (let i = 0; i < EDITED_TIMES; i++) {
      const page = await pages.text(id, null)
      if (!page) return { is: 'no', reason: 'gone_there' }
      const next = change(page.storage)
      if (typeof next === 'string') return { is: 'no', reason: next }
      const now = await pages.update(page, page.title, next.storage, message, false)
      if (now === 'gone') return { is: 'no', reason: 'gone_there' }
      if (now === 'taken') return { is: 'no', reason: 'title_taken' }
      if (now === 'edited') continue
      const isAsSeen = await pages.text(id, null).then((p) => p && check(p.storage), () => null)
      return { is: 'done', result: resultOf(now, isAsSeen) }
    }
    return { is: 'no', reason: 'changed_there' }
  }
  return {
    async now() {
      const page = await pages.text(id, null)
      if (!page) return { is: 'no', reason: 'gone_there' }
      const next = there(page.storage)
      return typeof next === 'string' ? { is: 'no', reason: next } : { is: 'ready', before: {} }
    },
    write: () => put(there, 'Changed from Nexgile', isThere),
    async find() {
      const page = await pages.text(id, null)
      return page && isThere(page.storage) ? resultOf(page, true) : null
    },
    back: () => put((storage) => (isThere(storage) ? undone(storage) : 'changed_since'), 'Taken back from Nexgile', (storage) => !isThere(storage)),
    async isBack() {
      const page = await pages.text(id, null)
      return page !== null && !isThere(page.storage)
    },
  }
}
