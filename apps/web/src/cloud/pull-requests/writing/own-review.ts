/**
 * What a person writes about a pull request (PRQ-5): the text of their review and their comments. The platform keeps each word about a second after it was
 * typed; until then this tab keeps it too, so that a reload, a new commit and the end of the sign-in take nothing away.
 *
 * - One save of a text runs at a time. What was typed meanwhile goes with the next one.
 * - Somebody who has the page open twice sees both texts when they differ, and says which one stays: nothing is overwritten in silence.
 * - While the review is on its way to the Git host, nothing of it changes.
 *
 * No React in here: `use-own-review.ts` puts it on the page.
 */
import { PULL_REQUEST_REVIEW_LIMITS as L, type PullRequestDecision, type PullRequestDraft, type PullRequestDraftBody, type PullRequestOwnReviewAnswer, type PullRequestPlace, type PullRequestSending } from '@nexgile/platform-client'
import { codeOf, reasonOf, statusOf } from '../../../shell/errors'
import type { WordStorage } from '../../../shell/steady-storage'
import type { PullRequestClient } from '../differences'
import { isGone } from '../../use-answer'

export type NewPlace = NonNullable<PullRequestDraftBody['at']>

/** The text of the review is one of the texts, under a name that no comment has. */
export const REVIEW = 'review'

export interface Text {
  id: string
  /** As it stands on the page. */
  body: string
  /** As the platform has it; null: it has never seen this comment. */
  stored: string | null
  /** Of `stored`. */
  version: number
  /** What was sent since then and may have arrived, although no answer said so. */
  tried: readonly string[]
  /** Where a new comment goes. */
  at: NewPlace | null
  /** What the platform says about a comment. */
  known: PullRequestDraft | null
  /** Somebody writes in it now. */
  isOpen: boolean
  isSaving: boolean
  /** Why it is not stored. */
  error: unknown
  /** Another tab stored something else meanwhile; `body` null: it was sent or deleted there. */
  other: { body: string | null; version: number } | null
}

export interface OwnReview {
  /** What the platform answered last; null: not yet. */
  answer: PullRequestOwnReviewAnswer | null
  /** Why there is no answer. */
  error: unknown
  isReading: boolean
  review: Text
  /** In the order in which they were written. */
  comments: readonly Text[]
  /** Not all words are stored yet. */
  isUnsaved: boolean
  /** It is on its way to the Git host. */
  isLocked: boolean
}

export interface OwnReviewStore {
  subscribe(listener: () => void): () => void
  now(): OwnReview
  text(id: string): Text | null
  /** Asks the platform, for the lines of this commit. */
  read(head: string): void
  again(): void
  /** A new comment, in which somebody writes at once. Its id; the one that is written there already when there is one. */
  begin(at: NewPlace): string
  type(id: string, body: string): void
  open(id: string): void
  /** Somebody stops writing in it: an empty new one goes, an empty old one has its words again. */
  close(id: string): void
  remove(id: string): Promise<void>
  /** A comment whose lines are gone goes into the text of the review, with the name of its place. */
  moveIntoReview(id: string, place: string): Promise<void>
  /** `mine`: what stands here is stored over the other one. */
  settle(id: string, take: 'mine' | 'other'): void
  /** Tries to store everything now. Whether all of it is. */
  store(): Promise<boolean>
  send(head: string, decision: PullRequestDecision, asMe: boolean): Promise<void>
  stop(): void
}

export const SAVE_AFTER_MS = 1_000
/** While the review goes to the Git host. */
export const SENDING_MS = 1_500
const RETRY_MS = 5_000
/** Of these the platform may have taken any one. */
const TRIED_MOST = 5
const RETRY_MAX_MS = 60_000

/** Not all words could be stored, so nothing was sent. */
export class NotStored extends Error {
  constructor(/** The first text that is not. */ readonly id: string) {
    super('not stored')
  }
}

/** The words of a comment do not fit into the text of the review any more. */
export class TooLong extends Error {}

export interface OwnReviewOptions {
  client: PullRequestClient
  at: { orgId: string; repositoryId: string; number: number }
  /** What this tab keeps, under a name that holds the person. */
  storage: WordStorage
  key: string
  newId?: () => string
  setTimer?: (run: () => void, ms: number) => unknown
  clearTimer?: (timer: unknown) => void
}

const isBlank = (text: string): boolean => text.trim() === ''
export const isUnsavedText = (text: Text): boolean => text.body !== text.stored
const isOnItsWay = (sending: PullRequestSending | null | undefined): boolean => sending?.state === 'sending'

type Kept = Pick<Text, 'id' | 'body' | 'stored' | 'version' | 'tried' | 'at'>
/** What this tab kept; whatever else stands there is nothing. */
function keptIn(storage: WordStorage, key: string): Kept[] {
  try {
    const all: unknown = JSON.parse(storage.getItem(key) ?? '[]')
    return Array.isArray(all) ? (all as Kept[]).filter((one) => typeof one?.id === 'string' && typeof one.body === 'string' && typeof one.version === 'number' && (one.id === REVIEW || one.version > 0 || one.at)) : []
  } catch {
    return []
  }
}

export function createOwnReview({ client, at: params, storage, key, newId = () => crypto.randomUUID(), setTimer = (run, ms) => setTimeout(run, ms), clearTimer = (timer) => clearTimeout(timer as ReturnType<typeof setTimeout>) }: OwnReviewOptions): OwnReviewStore {
  const listeners = new Set<() => void>()
  const texts = new Map<string, Text>()
  const fresh = (id: string, more: Partial<Text> = {}): Text => ({ id, body: '', stored: id === REVIEW ? '' : null, version: 0, tried: [], at: null, known: null, isOpen: false, isSaving: false, error: null, other: null, ...more })
  texts.set(REVIEW, fresh(REVIEW))
  for (const { id, body, stored, version, tried, at } of keptIn(storage, key)) texts.set(id, fresh(id, { body, stored, version, tried: Array.isArray(tried) ? tried : [], at }))

  let answer: PullRequestOwnReviewAnswer | null = null
  let error: unknown = null
  let head: string | null = null
  let reading: AbortController | null = null
  let isStopped = false
  /** Each text that the platform took or lost: an answer that was asked for before that is old. */
  let changes = 0
  let failures = 0
  let saveTimer: unknown = null
  let readTimer: unknown = null
  const running = new Map<string, Promise<void>>()
  let snapshot: OwnReview

  const locked = () => isOnItsWay(answer?.sending)
  const make = (): OwnReview => {
    const comments = [...texts.values()].filter((text) => text.id !== REVIEW)
    return { answer, error: answer === null ? error : null, isReading: reading !== null, review: texts.get(REVIEW)!, comments, isUnsaved: [...texts.values()].some(isMissing), isLocked: locked() }
  }
  const keep = () => {
    const unsaved = [...texts.values()].filter((text) => isUnsavedText(text) && !(text.id !== REVIEW && isBlank(text.body))).map(({ id, body, stored, version, tried, at }): Kept => ({ id, body, stored, version, tried, at }))
    if (unsaved.length > 0) storage.setItem(key, JSON.stringify(unsaved))
    else storage.removeItem(key)
  }
  const tell = () => {
    snapshot = make()
    if (!isStopped) for (const listener of [...listeners]) listener()
  }
  const change = (id: string, more: Partial<Text>) => {
    const text = texts.get(id)
    if (text) texts.set(id, { ...text, ...more })
  }

  // ── storing ──
  const mayStore = (text: Text): boolean => isUnsavedText(text) && text.other === null && !(text.id !== REVIEW && isBlank(text.body))
  const save = (id: string): Promise<void> => {
    const already = running.get(id)
    if (already) return already
    const text = texts.get(id)
    if (!text || !mayStore(text) || answer === null || locked()) return Promise.resolve()
    const { body, version } = text
    change(id, { isSaving: true, tried: [...text.tried.filter((one) => one !== body), body].slice(-TRIED_MOST) })
    keep()
    tell()
    const run = (async () => {
      try {
        const done = id === REVIEW
          ? await client.call('pullRequestReview.save', { params, body: { body, version } })
          : await client.call('pullRequestReview.saveDraft', { params: { ...params, draftId: id }, body: { body, version, ...(version === 0 && text.at ? { at: text.at } : {}) } })
        changes++
        failures = 0
        change(id, { stored: body, version: done.version, tried: [], isSaving: false, error: null })
      } catch (failed) {
        change(id, { isSaving: false })
        const reason = reasonOf(failed)
        // the answer to the next question says what is there now
        if (reason === 'changed' || reason === 'being_sent' || (id !== REVIEW && version > 0 && statusOf(failed) === 404)) again()
        else {
          failures++
          change(id, { error: failed })
        }
      } finally {
        running.delete(id)
      }
      keep()
      tell()
      plan()
    })()
    running.set(id, run)
    return run
  }
  /** What cannot be cured by trying again: the platform read it, and said no. */
  const isRefused = (failed: unknown): boolean => { const status = statusOf(failed); return status !== undefined && status >= 400 && status < 500 && status !== 429 && status !== 408 }
  const plan = () => {
    clearTimer(saveTimer)
    saveTimer = null
    if (isStopped || answer === null || locked()) return
    const waiting = [...texts.values()].filter((text) => mayStore(text) && !text.isSaving && !(text.error !== null && isRefused(text.error)))
    if (waiting.length === 0) return
    const ms = waiting.some((text) => text.error === null) ? SAVE_AFTER_MS : Math.min(RETRY_MAX_MS, RETRY_MS * 2 ** Math.min(6, failures - 1))
    saveTimer = setTimer(() => { for (const { id } of waiting) void save(id) }, ms)
  }
  /** Words that are not at the platform, and are some. */
  const isMissing = (text: Text): boolean => isUnsavedText(text) && !(text.stored === null && isBlank(text.body))
  /** The first text that could not be stored; null: all are. */
  const storeAll = async (): Promise<string | null> => {
    clearTimer(saveTimer)
    saveTimer = null
    // twice: what was typed while a save ran goes with the next one
    for (let n = 0; n < 2; n++) await Promise.all([...texts.values()].filter((text) => running.has(text.id) || mayStore(text)).map(({ id }) => save(id)))
    return [...texts.values()].find(isMissing)?.id ?? null
  }

  // ── reading ──
  const meet = (id: string, theirs: { body: string; version: number }, known: PullRequestDraft | null) => {
    const text = texts.get(id)
    if (!text) return void texts.set(id, fresh(id, { body: theirs.body, stored: theirs.body, version: theirs.version, known }))
    if (!isUnsavedText(text) || text.body === theirs.body) return change(id, { body: theirs.body, stored: theirs.body, version: theirs.version, tried: [], known, other: null, error: null })
    // what is there are the words that were typed on: also those whose save has arrived, although its answer did not
    const isSame = theirs.version === text.version || theirs.body === text.stored || text.tried.includes(theirs.body)
    change(id, isSame ? { version: theirs.version, stored: theirs.body, tried: [], known, other: null } : { known, other: { body: theirs.body, version: theirs.version } })
  }
  const take = (now: PullRequestOwnReviewAnswer) => {
    answer = now
    error = null
    meet(REVIEW, now, null)
    const there = new Set(now.drafts.map((draft) => draft.id))
    for (const draft of now.drafts) meet(draft.id, draft, draft)
    for (const text of [...texts.values()]) {
      if (text.id === REVIEW || there.has(text.id) || (text.stored === null && text.version === 0)) continue
      if (isUnsavedText(text) && !isBlank(text.body)) change(text.id, { other: { body: null, version: 0 } })
      else texts.delete(text.id)
    }
    // the platform names them in the order in which they were written, and what it does not know yet is the newest
    const order = new Map(now.drafts.map((draft, n) => [draft.id, n]))
    const sorted = [...texts.values()].sort((a, b) => (order.get(a.id) ?? Infinity) - (order.get(b.id) ?? Infinity) || 0)
    texts.clear()
    for (const text of sorted) texts.set(text.id, text)
  }
  const planRead = () => {
    clearTimer(readTimer)
    readTimer = !isStopped && locked() ? setTimer(again, SENDING_MS) : null
  }
  function again() {
    if (head === null || isStopped) return
    reading?.abort()
    const mine = (reading = new AbortController())
    const [asked, before] = [head, changes]
    void client.call('pullRequestReview.get', { params, query: { head: asked } }, { signal: mine.signal }).then(
      (now) => {
        if (reading !== mine) return
        reading = null
        // something was stored while the answer was on its way: it may not know that yet
        if (before !== changes || running.size > 0) return void Promise.allSettled(running.values()).then(() => { if (reading === null) again() })
        take(now)
        keep()
        tell()
        planRead()
        plan()
      },
      (failed: unknown) => {
        if (reading !== mine) return
        reading = null
        error = failed
        if (isGone(failed)) answer = null
        tell()
        planRead()
      },
    )
    tell()
  }

  async function remove(id: string): Promise<void> {
    // one that is on its way to the platform is there a moment later
    await running.get(id)
    const text = texts.get(id)
    if (!text) return
    if (text.version > 0 && text.other?.body !== null) {
      try {
        await client.call('pullRequestReview.deleteDraft', { params: { ...params, draftId: id } })
      } catch (failed) {
        // somebody else was faster
        if (codeOf(failed) !== 'not_found') {
          if (reasonOf(failed) === 'being_sent') again()
          throw failed
        }
      }
      changes++
    }
    texts.delete(id)
    keep()
    tell()
  }

  snapshot = make()
  return {
    subscribe(listener) {
      listeners.add(listener)
      return () => listeners.delete(listener)
    },
    now: () => snapshot,
    text: (id) => texts.get(id) ?? null,
    read(next) {
      if (next === head) return
      head = next
      again()
    },
    again,
    begin(at) {
      const same = [...texts.values()].find((text) => text.id !== REVIEW && text.other === null && isAtSame(text, at) && (isBlank(text.body) || text.isOpen))
      const id = same?.id ?? newId()
      if (!same) texts.set(id, fresh(id, { at }))
      change(id, { isOpen: true })
      tell()
      return id
    },
    type(id, body) {
      const text = texts.get(id)
      if (!text || locked()) return
      // who types again has seen why it was refused
      change(id, { body, error: text.error !== null && isRefused(text.error) ? null : text.error })
      keep()
      tell()
      plan()
    },
    open(id) {
      change(id, { isOpen: true })
      tell()
    },
    close(id) {
      const text = texts.get(id)
      if (!text) return
      if (id !== REVIEW && isBlank(text.body)) {
        if (text.stored === null) texts.delete(id)
        else change(id, { body: text.stored, isOpen: false })
      } else change(id, { isOpen: false })
      keep()
      tell()
      void save(id)
    },
    remove,
    async moveIntoReview(id, place) {
      const [text, review] = [texts.get(id), texts.get(REVIEW)!]
      if (!text || locked()) return
      if (review.other) throw new NotStored(REVIEW)
      const part = `${place}\n${text.body}`.trim()
      // the press before this one put it there, and could not store it
      const body = review.body.endsWith(part) ? review.body : [review.body.trimEnd(), part].filter(Boolean).join('\n\n')
      if (body.length > L.bodyChars) throw new TooLong()
      change(REVIEW, { body })
      keep()
      tell()
      // first the words are there, then they go here
      const missing = await storeAll()
      if (missing !== null) throw new NotStored(missing)
      await remove(id)
    },
    settle(id, take) {
      const text = texts.get(id)
      if (!text?.other) return
      const { body, version } = text.other
      if (take === 'other') {
        if (body === null) texts.delete(id)
        else change(id, { body, stored: body, version, other: null })
      } else if (body !== null) change(id, { stored: body, version, other: null })
      else {
        // it is gone there, so the words of this one are a new comment at the same place
        texts.delete(id)
        if (text.at) {
          const next = newId()
          texts.set(next, fresh(next, { body: text.body, at: text.at, isOpen: text.isOpen }))
        } else change(REVIEW, { body: [texts.get(REVIEW)!.body.trimEnd(), text.body].filter(Boolean).join('\n\n') })
      }
      keep()
      tell()
      plan()
    },
    store: async () => (await storeAll()) === null,
    async send(at, decision, asMe) {
      const missing = await storeAll()
      if (missing !== null || answer === null) throw new NotStored(missing ?? REVIEW)
      // an empty field in which nobody wrote anything is no comment
      for (const text of [...texts.values()]) if (text.id !== REVIEW && text.stored === null) texts.delete(text.id)
      const drafts = [...texts.values()].filter((text) => text.id !== REVIEW).map(({ id, version }) => ({ id, version }))
      try {
        const { sending } = await client.call('pullRequestReview.send', { params, body: { head: at, decision, asMe, version: texts.get(REVIEW)!.version, drafts } })
        changes++
        answer = { ...answer, sending }
        for (const { id } of drafts) change(id, { isOpen: false })
      } catch (failed) {
        // what it says is there now shows why
        again()
        throw failed
      }
      tell()
      planRead()
    },
    stop() {
      void storeAll()
      isStopped = true
      reading?.abort()
      reading = null
      clearTimer(saveTimer)
      clearTimer(readTimer)
      listeners.clear()
    },
  }
}

const samePlace = (a: PullRequestPlace, b: PullRequestPlace): boolean => a.path === b.path && a.side === b.side && a.from === b.from && a.to === b.to
/** Whether a new comment would stand exactly there. */
function isAtSame({ at, known }: Text, to: NewPlace): boolean {
  if ('replyTo' in to) return (at && 'replyTo' in at ? at.replyTo : known?.replyTo) === to.replyTo
  if (at && 'place' in at) return at.head === to.head && samePlace(at.place, to.place)
  return known?.place != null && samePlace(known.place, to.place)
}
