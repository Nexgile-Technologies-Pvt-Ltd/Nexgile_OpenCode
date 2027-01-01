/**
 * RVW-4: the change that a finding offers, without React: which of its two places the main button changes, the words of each answer, and
 * the presses of a page (`OfferDesk`): what is being taken now, and what the last press did, so that it can be undone as one step.
 */
import type { CommentOffer, DecidedFlag, OfferReason, OfferSide, PlatformClient, SpecCommentThread, TakeBackReason, TakenOffer } from '@nexgile/platform-client'
import { serverNow } from '../../server-clock'
import { suggestionErrorKey } from '../suggestions/errors'
import { lastCheck } from './ask-agent'
import type { ReadablePlace } from './other-place'
import type { CommentStore } from './store'

export interface OfferedChange {
  side: OfferSide
  offer: CommentOffer
  /** The words that it was offered for. */
  before: string
  /** The other document, for the change of the place that the finding contradicts. */
  place: ReadablePlace | null
}

/** The change of one side of an open finding. The mark of a difference between code and documents has none: its question is answered there. */
export function changeOn(thread: SpecCommentThread, side: OfferSide): OfferedChange | null {
  // RVW-6: a normal comment offers a change once the agent found it right
  if (thread.status !== 'open' || (thread.kind === null && !lastCheck(thread)) || thread.difference) return null
  const { anchor, offer, other } = thread
  if (side === 'here') return offer && anchor.type === 'range' ? { side, offer, before: anchor.quote.exact, place: null } : null
  return other?.readable && other.offer && other.document ? { side, offer: other.offer, before: other.quote ?? '', place: other } : null
}

/** What the main button of a finding does: it changes this document, or the other one where only that change is offered. */
export const mainChange = (thread: SpecCommentThread): OfferedChange | null => changeOn(thread, 'here') ?? changeOn(thread, 'there')

/** What the menu beside it offers instead. */
export const insteadChange = (thread: SpecCommentThread): OfferedChange | null => (changeOn(thread, 'here') ? changeOn(thread, 'there') : null)

export const OFFER_REASON_WORDS: Readonly<Record<OfferReason, string>> = {
  may_not_accept: 'specs.comments.offers.reason.mayNotAccept',
  approved: 'specs.comments.offers.reason.approved',
  not_accepted: 'specs.comments.offers.reason.notAccepted',
  text_waits: 'specs.comments.offers.reason.textWaits',
  gone: 'specs.comments.offers.reason.gone',
  settled: 'specs.comments.offers.reason.settled',
  no_offer: 'specs.comments.offers.reason.noOffer',
  changed: 'specs.comments.offers.reason.changed',
  rewritten: 'specs.comments.offers.reason.rewritten',
  other_waits: 'specs.comments.offers.reason.otherWaits',
  not_waiting: 'specs.comments.offers.reason.notWaiting',
  may_not_suggest: 'specs.comments.offers.reason.mayNotSuggest',
  full: 'specs.comments.offers.reason.full',
}

/** SOU-2: why a flag was not decided: what holds for every change, and the words for an answer that keeps the text. */
export const flagReasonWords = (item: DecidedFlag, isKept: boolean): string | null => {
  if (item.reason === null) return null
  if (item.reason === 'no_such_answer') return 'specs.comments.flags.reason.noSuchAnswer'
  if (isKept && item.reason === 'may_not_accept') return 'specs.comments.flags.reason.mayNotKeep'
  return OFFER_REASON_WORDS[item.reason]
}

export const TAKE_BACK_REASON_WORDS: Readonly<Record<TakeBackReason, string>> = {
  gone: 'specs.comments.offers.back.gone',
  decided: 'specs.comments.offers.back.decided',
  not_yours: 'specs.comments.offers.back.notYours',
  changed: 'specs.comments.offers.back.changed',
  approved: 'specs.comments.offers.back.approved',
}

/** One finding of a press, as the person saw it. */
export interface OfferPick {
  thread: SpecCommentThread
  change: OfferedChange
  /** "Missing, 2 of 3", for the answer that is about several. */
  name: string
}

/** What one press does with a finding: the change that it offers (`text`), or the one that waits for it already. */
interface Pressed {
  thread: SpecCommentThread
  name: string
  side: OfferSide
  text: string
  waiting?: string
}

export interface OfferStep {
  /** `take`: how many changes are in the text and how many wait. `back`: how many were taken back. */
  accepted: number
  waits: number
  back: number
  /** SOU-2: a flag was decided and its text stays; on how many other pages the same was decided, and on how many it was not. */
  kept: number
  elsewhere: number
  notElsewhere: number
  /** Why some of them wait, or were not taken. */
  notes: readonly { name: string; key: string }[]
  /** More than one finding was pressed, so that the notes name theirs. */
  isOfSeveral: boolean
  /** The suggestions that **Undo** takes back. */
  undo: readonly string[]
  /** The sentence of a request that failed. */
  failed: string | null
}

export interface OfferDesk {
  subscribe(listener: () => void): () => void
  version(): number
  /** The change of this finding is being taken, or taken back. */
  isBusy(threadId: string): boolean
  /** The step is being undone. */
  isUndoing(): boolean
  /** The change does not fit the words that stand there now: the text shows it, or the server said so. */
  isOld(thread: SpecCommentThread, side: OfferSide): boolean
  /** What the last press did, as it is now: a change that waited then and that somebody decided on since does not wait any more. */
  step(): OfferStep | null
  putAway(): void
  /** Takes the change of each finding; answers those that are settled or wait now. A finding whose change is being taken already is left out. */
  take(picks: readonly OfferPick[], accept: boolean): Promise<string[]>
  /** Accepts the change that waits for a finding, whoever made it from whatever: its own, or an answer to its question (RVW-5). */
  accept(thread: SpecCommentThread, name: string): Promise<string[]>
  /** SOU-2: takes one of the answers of a flag, here and in the flags of `also` on other pages. */
  decide(thread: SpecCommentThread, name: string, answer: FlagPress): Promise<string[]>
  /** Takes back what `suggestionIds` did; answers their findings. */
  takeBack(suggestionIds: readonly string[]): Promise<string[]>
  /** Undoes the last step. */
  undo(): Promise<string[]>
}

/** SOU-2: the answer that a person takes, by its place in the question of `madeAt`. */
export interface FlagPress {
  madeAt: string
  n: number
  /** The answer leaves the text as it is. */
  isKept: boolean
  side: OfferSide
  accept: boolean
  reason?: string | undefined
  /** The same flag on other pages, by their threads. */
  also: readonly string[]
}

export interface OfferDeskDeps {
  client: Pick<PlatformClient, 'call'>
  store: CommentStore
  /** The person who presses, for what the page shows until the threads are read again. */
  me(): { id: string; name: string | null }
}

/** The finding as the page shows it once its change was taken by `person`, until the threads are read again. */
export function settledBy(thread: SpecCommentThread, item: TakenOffer, side: OfferSide | null, person: { id: string; name: string | null }): SpecCommentThread {
  const isAccepted = item.state === 'accepted'
  const author = thread.suggestion ?? { authorUserId: person.id, authorName: person.name }
  return {
    ...thread,
    ...(isAccepted ? { status: 'resolved' as const, resolvedBy: person.id, resolvedByName: person.name, resolvedAt: new Date(serverNow()).toISOString() } : {}),
    suggestion: { id: item.suggestionId, documentId: item.documentId, status: isAccepted ? 'accepted' : 'pending', side, authorUserId: author.authorUserId, authorName: author.authorName, canUndo: isAccepted },
  }
}

/** SOU-2: a flag as the page shows it once a person decided it. */
function decidedNow(thread: SpecCommentThread, item: DecidedFlag, side: OfferSide, person: { id: string; name: string | null }): SpecCommentThread {
  if (item.state !== 'kept') return settledBy(thread, item as TakenOffer, side, person)
  return { ...thread, status: 'resolved', resolvedBy: person.id, resolvedByName: person.name, resolvedAt: new Date(serverNow()).toISOString(), ...(thread.flag ? { flag: { ...thread.flag, kept: true } } : {}) }
}

const EMPTY: OfferStep = { accepted: 0, waits: 0, back: 0, kept: 0, elsewhere: 0, notElsewhere: 0, notes: [], isOfSeveral: false, undo: [], failed: null }

export function createOfferDesk({ client, store, me }: OfferDeskDeps): OfferDesk {
  const listeners = new Set<() => void>()
  const busy = new Set<string>()
  /** The change that did not fit, by its finding and side, as the finding was then: one that is written again since can be pressed. */
  const old = new Map<string, string>()
  /** What each finding of the last step was called. */
  let names: ReadonlyMap<string, string> = new Map()
  let step: OfferStep | null = null
  /** The findings of the last step whose change waited then, by its suggestion. */
  let waited: ReadonlyMap<string, string> = new Map()
  let isUndoing = false
  let version = 0
  const emit = () => {
    version++
    for (const listener of [...listeners]) listener()
  }

  const stepNow = (): OfferStep | null => {
    if (!step || waited.size === 0) return step
    const now = { ...step, waits: 0, undo: [...step.undo] }
    for (const [suggestionId, threadId] of waited) {
      const thread = store.get(threadId)
      const state = !thread ? 'pending' : thread.suggestion?.id === suggestionId ? thread.suggestion.status : null
      if (state === 'pending') now.waits++
      else if (state === 'accepted') now.accepted++
      else now.undo = now.undo.filter((id) => id !== suggestionId)
    }
    const isOver = now.accepted + now.waits + now.back + now.kept + now.elsewhere === 0 && now.failed === null
    return isOver ? null : now
  }

  /** One press, on one finding or on several. */
  const press = async (all: readonly Pressed[], accept: boolean): Promise<string[]> => {
    const picks = all.filter((pick) => !busy.has(pick.thread.id))
    if (picks.length === 0) return []
    for (const { thread } of picks) busy.add(thread.id)
    names = new Map(picks.map((pick) => [pick.thread.id, pick.name]))
    step = null
    emit()
    const taken: { pick: Pressed; item: TakenOffer }[] = []
    let failed: string | null = null
    try {
      // the findings of one request are about the same side
      for (const side of ['here', 'there'] as const) {
        const theirs = picks.filter((pick) => pick.side === side)
        if (theirs.length === 0) continue
        const waiting = theirs.flatMap((pick) => pick.waiting ?? [])
        const { items } = await client.call('specs.offers.take', {
          params: { orgId: store.orgId, documentId: store.documentId },
          body: { threadIds: theirs.map((pick) => pick.thread.id), ...(waiting.length > 0 ? { waiting } : { texts: theirs.map((pick) => pick.text) }), side, accept },
        })
        const byThread = new Map(items.map((item) => [item.threadId, item]))
        for (const pick of theirs) {
          const item = byThread.get(pick.thread.id)
          if (item) taken.push({ pick, item })
        }
      }
    } catch (error) {
      failed = suggestionErrorKey(error)
    }
    const done = taken.filter(({ item }) => item.state !== 'refused')
    for (const { pick, item } of taken) if (item.reason === 'changed') old.set(`${pick.thread.id}:${pick.side}`, pick.thread.updatedAt)
    for (const { thread } of picks) busy.delete(thread.id)
    step = {
      ...EMPTY,
      accepted: done.filter(({ item }) => item.state === 'accepted').length,
      waits: done.filter(({ item }) => item.state === 'waits').length,
      notes: taken.flatMap(({ pick, item }) => (item.reason ? [{ name: pick.name, key: OFFER_REASON_WORDS[item.reason] }] : [])),
      isOfSeveral: picks.length > 1,
      undo: done.flatMap(({ item }) => (item.suggestionId ? [item.suggestionId] : [])),
      failed,
    }
    waited = new Map(done.flatMap(({ pick, item }) => (item.state === 'waits' && item.suggestionId ? [[item.suggestionId, pick.thread.id] as const] : [])))
    // a finding that somebody changed meanwhile is read again too, and so is one whose request failed: it may have gone through
    store.change(done.map(({ pick, item }) => settledBy(store.get(pick.thread.id) ?? pick.thread, item, pick.side, me())))
    emit()
    return done.map(({ pick }) => pick.thread.id)
  }

  const desk: OfferDesk = {
    subscribe(listener) {
      listeners.add(listener)
      return () => listeners.delete(listener)
    },
    version: () => version,
    isBusy: (threadId) => busy.has(threadId),
    isUndoing: () => isUndoing,
    isOld: (thread, side) => (side === 'here' && store.outdated().has(thread.id)) || old.get(`${thread.id}:${side}`) === thread.updatedAt,
    step: stepNow,
    putAway() {
      step = null
      emit()
    },
    take: (picks, accept) => press(picks.map(({ thread, change, name }) => ({ thread, name, side: change.side, text: change.offer.text })), accept),
    async accept(thread, name) {
      const { id, status, side } = thread.suggestion ?? {}
      return id && side && status === 'pending' ? press([{ thread, name, side, text: '', waiting: id }], true) : []
    },
    async decide(thread, name, { madeAt, n, isKept, side, accept, reason, also }) {
      if (busy.has(thread.id)) return []
      busy.add(thread.id)
      names = new Map([[thread.id, name]])
      step = null
      emit()
      let items: readonly DecidedFlag[] = []
      let failed: string | null = null
      try {
        ;({ items } = await client.call('specs.flags.decide', {
          params: { orgId: store.orgId, documentId: store.documentId, threadId: thread.id },
          body: { madeAt, n, accept, ...(reason ? { reason } : {}), ...(also.length > 0 ? { also: [...also] } : {}) },
        }))
      } catch (error) {
        failed = suggestionErrorKey(error)
      }
      busy.delete(thread.id)
      const [here, ...others] = items
      const isDone = here !== undefined && here.state !== 'refused'
      if (here?.reason === 'changed') old.set(`${thread.id}:${side}`, thread.updatedAt)
      const why = here && flagReasonWords(here, isKept)
      const elsewhere = others.filter((item) => item.state !== 'refused').length
      step = {
        ...EMPTY,
        accepted: here?.state === 'accepted' ? 1 : 0,
        waits: here?.state === 'waits' ? 1 : 0,
        kept: here?.state === 'kept' ? 1 : 0,
        elsewhere,
        notElsewhere: others.length - elsewhere,
        notes: why ? [{ name, key: why }] : [],
        undo: isDone && here.suggestionId ? [here.suggestionId] : [],
        failed,
      }
      waited = here?.state === 'waits' && here.suggestionId ? new Map([[here.suggestionId, thread.id]]) : new Map()
      const now = store.get(thread.id) ?? thread
      if (isDone) store.change([decidedNow(now, here, side, me())])
      // somebody else was faster, or the answer was lost on its way: the comments say how it stands
      else void store.refresh()
      emit()
      return isDone ? [thread.id] : []
    },
    async takeBack(suggestionIds) {
      const findingOf = (suggestionId: string) => store.list().find((thread) => thread.suggestion?.id === suggestionId)
      const theirs = suggestionIds.flatMap((id) => findingOf(id)?.id ?? [])
      if (suggestionIds.length === 0 || theirs.some((id) => busy.has(id))) return []
      for (const id of theirs) busy.add(id)
      emit()
      let next: OfferStep = { ...EMPTY, isOfSeveral: suggestionIds.length > 1 }
      const open: SpecCommentThread[] = []
      try {
        const { items } = await client.call('specs.offers.takeBack', { params: { orgId: store.orgId, documentId: store.documentId }, body: { suggestionIds: [...suggestionIds] } })
        const notes: { name: string; key: string }[] = []
        for (const { suggestionId, reason } of items) {
          const thread = findingOf(suggestionId)
          if (reason) notes.push({ name: names.get(thread?.id ?? '') ?? '', key: TAKE_BACK_REASON_WORDS[reason] })
          else if (thread) open.push({ ...thread, status: 'open', resolvedBy: null, resolvedByName: null, resolvedAt: null, suggestion: null })
        }
        next = { ...next, back: items.filter((item) => item.state === 'taken_back').length, notes }
      } catch (error) {
        next = { ...next, undo: suggestionIds, failed: suggestionErrorKey(error) }
      }
      for (const id of theirs) busy.delete(id)
      step = next
      waited = new Map()
      store.change(open)
      emit()
      return open.map((thread) => thread.id)
    },
    async undo() {
      const undo = stepNow()?.undo ?? []
      if (isUndoing || undo.length === 0) return []
      isUndoing = true
      emit()
      try {
        return await desk.takeBack(undo)
      } finally {
        isUndoing = false
        emit()
      }
    },
  }
  return desk
}
