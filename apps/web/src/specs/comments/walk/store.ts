/**
 * RVW-5: the walk through the findings of the document on the page: the answer of the server, which card is shown and what the last press
 * did. One for each document as long as the page lives. The finding of the card is the open one of the document's threads, so that its words
 * are marked in the text.
 *
 * - One press at a time: while one is under way, another one does nothing.
 * - The card stays when somebody else answers its finding meanwhile, and says so: nothing goes away under the person's hands.
 * - It takes no answer by itself.
 */
import type { AnswerReviewWalkBody, PlatformClient, ReviewWalk, SpecCommentThread } from '@nexgile/platform-client'
import { codeOf } from '../../../shell/errors'
import { suggestionErrorKey } from '../../suggestions/errors'
import { commentErrorKey, draftKey, type DraftStore } from '../model'
import { OFFER_REASON_WORDS, settledBy, TAKE_BACK_REASON_WORDS, type OfferDesk, type OfferedChange } from '../offers'
import type { CommentStore } from '../store'
import { isWalkAddress, needsMore, nextStep, searchWithWalk, waitsFor } from './model'

/** What the last press did. */
export interface WalkSaid {
  kind: 'waits' | 'accepted' | 'comment' | 'asked' | 'back' | 'refused' | 'failed'
  /** Why it was refused, waits or failed: an i18n key. */
  reason: string | null
  /** The other findings that the answer settles. */
  dropped: number
  /** Who was asked. */
  name: string | null
  /** The answer that **Undo** takes back, and the finding that it goes back to. */
  undo: { suggestionId: string; threadId: string } | null
}

export type WalkBusy = 'start' | 'answer' | 'skip' | 'ask' | 'undo'

export interface WalkState {
  /** Null until it was read. */
  walk: ReviewWalk | null
  /** The card stands in the place of the list. */
  isOpen: boolean
  /** The finding of the card; null at the end. */
  at: string | null
  busy: WalkBusy | null
  said: WalkSaid | null
  /** The last read failed, and nothing was read before. */
  hasFailed: boolean
  /** The person goes on while the agent still writes. */
  isWithout: boolean
}

export interface WalkStore {
  snapshot(): WalkState
  subscribe(listener: () => void): () => void
  /** Reads what stands now; `isOpen` tells the first finding that waits. */
  load(): Promise<void>
  /** Goes on, or begins: also with what the person skipped, or once more for the questions that were not written. */
  start(options?: { again?: boolean; write?: 'missing' | 'again' }): Promise<void>
  /** The page's address leads into it: it goes on where it was. */
  openByAddress(search: string): boolean
  /** **Start** was pressed on another page, which leads here now: `openByAddress` begins it then. */
  want(): void
  stop(): void
  goTo(threadId: string): void
  /** On from a finding that somebody else answered. */
  goOn(): void
  goOnWithout(): void
  answer(threadId: string, answer: Pick<AnswerReviewWalkBody, 'answer' | 'own'>, accept: boolean): Promise<void>
  /** The change that the finding itself offers. */
  takeOffer(thread: SpecCommentThread, change: OfferedChange, accept: boolean): Promise<void>
  skip(threadId: string): Promise<void>
  /** Answers why it was not asked. */
  ask(threadId: string, person: { id: string; name: string }, note: string): Promise<string | null>
  undo(): Promise<void>
  putAway(): void
  draftOf(threadId: string): string
  setDraft(threadId: string, text: string): void
}

export interface WalkStoreDeps {
  client: Pick<PlatformClient, 'call'>
  comments: CommentStore
  desk: OfferDesk
  me(): { id: string; name: string | null }
  drafts: DraftStore
}

const SAID: WalkSaid = { kind: 'waits', reason: null, dropped: 0, name: null, undo: null }

/** Why a press failed. Only an answer is a change: where nothing says more, a Skip is not told that its change could not be applied. */
function whyFailed(busy: WalkBusy, error: unknown): string {
  const key = suggestionErrorKey(error)
  return busy !== 'answer' && key === 'specs.suggestions.errors.notApplied' ? 'specs.comments.walk.failed' : key
}

const pathNow = (): string | null => (typeof window === 'undefined' ? null : window.location.pathname)
function writeAddress(isOpen: boolean): void {
  if (typeof window === 'undefined' || isWalkAddress(window.location.search) === isOpen) return
  const { pathname, search, hash } = window.location
  window.history.replaceState(window.history.state, '', `${pathname}${searchWithWalk(search, isOpen)}${hash}`)
}

export function createWalkStore({ client, comments, desk, me, drafts }: WalkStoreDeps): WalkStore {
  const params = { orgId: comments.orgId, documentId: comments.documentId }
  const listeners = new Set<() => void>()
  const draftAt = (threadId: string) => `${draftKey(comments.documentId, threadId)}.walk`
  let state: WalkState = { walk: null, isOpen: false, at: null, busy: null, said: null, hasFailed: false, isWithout: false }
  // an answer that began before a newer one does not take its place
  let round = 0
  let isShowing = false
  let isWanted = false
  /** The job after which more questions were asked for. */
  let askedAfter: string | null = null
  const set = (patch: Partial<WalkState>) => {
    state = { ...state, ...patch }
    for (const listener of [...listeners]) listener()
  }
  /** The comment of the card is the open one, so that its words are marked in the text. */
  const show = (at: string | null) => {
    isShowing = true
    comments.startNewThread(null)
    comments.select(at)
    isShowing = false
  }
  const first = (walk: ReviewWalk) => nextStep(walk.steps, null, me().id)
  const goTo = (at: string | null, patch: Partial<WalkState> = {}) => {
    set({ ...patch, at })
    if (state.isOpen) show(at)
    writeMore()
  }
  /** One job writes the questions of so many findings: the next ones are asked for before the walk gets there. */
  const writeMore = () => {
    const { walk, at, isOpen } = state
    if (!walk || !isOpen || state.busy || walk.writing.jobId === askedAfter || !needsMore(walk, at, me().id)) return
    askedAfter = walk.writing.jobId
    const mine = ++round
    client.call('specs.reviewWalk.start', { params, body: { write: 'missing' } }).then(
      (next) => mine === round && accept(next),
      () => undefined,
    )
  }
  /** What became of the last answer since it was said to wait: its change was accepted, or refused, and the finding is open again. */
  const saidNow = (walk: ReviewWalk | null): WalkSaid | null => {
    const { said } = state
    if (said?.kind !== 'waits' || !said.undo) return said
    const { threadId } = said.undo
    if (walk?.steps.find((step) => step.threadId === threadId)?.state === 'open') return null
    return comments.get(threadId)?.status === 'resolved' ? { ...said, kind: 'accepted', reason: null } : said
  }
  const accept = (walk: ReviewWalk) => {
    const { at, isOpen } = state
    set({ walk, hasFailed: false, said: saidNow(walk) })
    // nobody began it: the list has the button for that
    if (isOpen && walk.id === null) close()
    // the card stays where it is, unless its finding is no part of the walk any more, or there was none
    else if (isOpen && !walk.steps.some((step) => step.threadId === at)) goTo(first(walk))
    writeMore()
  }
  const close = () => {
    writeAddress(false)
    set({ isOpen: false, said: null, isWithout: false })
  }

  // a mark that is pressed in the text: its card, or its thread when it is none that waits
  comments.subscribe(() => {
    if (!state.isOpen || isShowing) return
    const said = saidNow(state.walk)
    if (said !== state.said) set({ said })
    const chosen = comments.selected()
    if (chosen === state.at && !comments.newThread()) return
    const step = chosen === null ? undefined : state.walk?.steps.find((one) => one.threadId === chosen)
    if (step && waitsFor(step, me().id) && !comments.newThread()) set({ at: chosen, said: null })
    else close()
  })

  /** One press: its request, and what is shown while it is under way. Null when it failed, or another one is under way. */
  const press = async <T>(busy: WalkBusy, action: () => Promise<T>): Promise<T | null> => {
    if (state.busy) return null
    round++
    set({ busy, said: null })
    try {
      const answer = await action()
      round++
      state = { ...state, busy: null }
      return answer
    } catch (error) {
      set({ busy: null, said: { ...SAID, kind: 'failed', reason: whyFailed(busy, error) } })
      // it may have gone through all the same
      void load()
      return null
    }
  }

  const load = async () => {
    // the answer to the press that is under way is newer
    if (state.busy) return
    const mine = ++round
    try {
      const walk = await client.call('specs.reviewWalk.get', { params })
      if (mine === round) accept(walk)
    } catch {
      if (mine === round && !state.walk) set({ hasFailed: true })
    }
  }
  const droppedBy = (walk: ReviewWalk, threadId: string) => walk.steps.filter((step) => step.because === threadId).length
  /** On to the next one, with what became of this one. */
  const done = (walk: ReviewWalk, threadId: string, said: WalkSaid | null) => {
    const key = draftAt(threadId)
    const text = drafts.get(key)
    drafts.set(key, '')
    if (text !== '') drafts.sent?.(key, text)
    goTo(nextStep(walk.steps, threadId, me().id), { walk, said })
  }

  const start: WalkStore['start'] = async ({ again = false, write = 'missing' } = {}) => {
    const from = pathNow()
    const walk = await press('start', () => client.call('specs.reviewWalk.start', { params, body: { again, write } }))
    if (!walk) return
    // whoever has gone on to another page by then keeps the address of that one
    if (pathNow() === from) writeAddress(true)
    const stays = state.isOpen && walk.steps.some((step) => step.threadId === state.at && waitsFor(step, me().id))
    goTo(stays ? state.at : first(walk), { walk, isOpen: true, hasFailed: false, isWithout: false })
  }

  return {
    snapshot: () => state,
    subscribe(listener) {
      listeners.add(listener)
      return () => listeners.delete(listener)
    },
    load,
    start,
    openByAddress(search) {
      if (!isWalkAddress(search)) {
        // it was left open on this page, and the person came back without it
        if (state.isOpen) set({ isOpen: false, said: null, isWithout: false })
        return false
      }
      if (isWanted) {
        isWanted = false
        set({ isOpen: true, walk: null, at: null })
        void start()
      } else if (!state.isOpen) {
        // what is known of it may be hours old
        set({ isOpen: true, walk: null, at: null })
        void load()
      }
      return true
    },
    want() {
      isWanted = true
    },
    stop() {
      close()
      show(null)
    },
    goTo: (threadId) => goTo(threadId, { said: null }),
    goOn() {
      if (state.walk) goTo(nextStep(state.walk.steps, state.at, me().id), { said: null })
    },
    goOnWithout: () => set({ isWithout: true }),
    async answer(threadId, answer, isAccepted) {
      const answered = await press('answer', () => client.call('specs.reviewWalk.answer', { params, body: { threadId, ...answer, accept: isAccepted } }))
      if (!answered) return
      const { item, walk } = answered
      if (item?.state === 'refused') {
        set({ walk, said: { ...SAID, kind: 'refused', reason: item.reason && OFFER_REASON_WORDS[item.reason] } })
        return
      }
      const thread = comments.get(threadId)
      if (item && thread) comments.change([settledBy(thread, item, null, me())])
      else void comments.refresh()
      const undo = item?.suggestionId ? { suggestionId: item.suggestionId, threadId } : null
      done(walk, threadId, { ...SAID, kind: item ? (item.state === 'accepted' ? 'accepted' : 'waits') : 'comment', reason: item?.reason ? OFFER_REASON_WORDS[item.reason] : null, dropped: droppedBy(walk, threadId), undo })
    },
    async takeOffer(thread, change, isAccepted) {
      const taken = await press(
        'answer',
        async () => {
          const ids = await desk.take([{ thread, change, name: '' }], isAccepted)
          return { ids, step: desk.step(), walk: await client.call('specs.reviewWalk.get', { params }) }
        },
      )
      if (!taken) return
      const { ids, step, walk } = taken
      desk.putAway()
      const reason = step?.notes[0]?.key ?? null
      if (ids.length === 0) {
        set({ walk, said: { ...SAID, kind: step?.failed ? 'failed' : 'refused', reason: step?.failed ?? reason } })
        return
      }
      const [suggestionId] = step?.undo ?? []
      done(walk, thread.id, { ...SAID, kind: step && step.accepted > 0 ? 'accepted' : 'waits', reason, undo: suggestionId ? { suggestionId, threadId: thread.id } : null })
    },
    async skip(threadId) {
      const walk = await press('skip', () => client.call('specs.reviewWalk.skip', { params, body: { threadId } }))
      if (walk) done(walk, threadId, null)
    },
    async ask(threadId, person, note) {
      if (state.busy) return null
      round++
      set({ busy: 'ask', said: null })
      // what it says when it failed stands in its own form, with the words that were typed
      try {
        const walk = await client.call('specs.reviewWalk.ask', { params, body: { threadId, userId: person.id, ...(note.trim() ? { note: note.trim() } : {}) } })
        round++
        void comments.refresh()
        done(walk, threadId, { ...SAID, kind: 'asked', name: person.name })
        return null
      } catch (error) {
        return codeOf(error) === 'mention_not_member' ? 'specs.comments.walk.ask.cannotRead' : commentErrorKey(error)
      } finally {
        set({ busy: null })
      }
    },
    async undo() {
      const undo = state.said?.undo
      if (!undo) return
      const answer = await press(
        'undo',
        async () => {
          const { items } = await client.call('specs.offers.takeBack', { params, body: { suggestionIds: [undo.suggestionId] } })
          return { reason: items[0]?.reason ?? null, walk: await client.call('specs.reviewWalk.get', { params }) }
        },
      )
      void comments.refresh()
      if (!answer) return
      if (answer.reason) set({ walk: answer.walk, said: { ...SAID, kind: 'refused', reason: TAKE_BACK_REASON_WORDS[answer.reason] } })
      else goTo(undo.threadId, { walk: answer.walk, said: { ...SAID, kind: 'back' } })
    },
    putAway: () => set({ said: null }),
    draftOf: (threadId) => drafts.get(draftAt(threadId)),
    setDraft(threadId, text) {
      drafts.set(draftAt(threadId), text)
      set({})
    },
  }
}
