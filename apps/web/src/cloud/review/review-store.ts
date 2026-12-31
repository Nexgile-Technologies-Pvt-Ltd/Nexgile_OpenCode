/**
 * What the automatic review says of one pull request (PRQ-1, docs/cloud/automatic-review.md), for every card that shows it: `reviews.get`, and what a
 * person does with a finding.
 *
 * One store per pull request, shared by all cards. It asks again every five seconds while a review or an agent works on it, and in the first two minutes
 * of a pull request whose review is about to begin; once a minute while the pull request is open and somebody looks, and not at all otherwise. A read that fails is tried again more and more seldom, and what is known stays.
 */
import { useEffect, useSyncExternalStore } from 'react'
import { isEndedCoworkThread, type PlatformClient, type PullRequestReviewAnswer, type ReviewFinding } from '@nexgile/platform-client'
import { codeOf } from '../../shell/errors'
import { reviewProblem, type ReviewProblem } from './review-words'

export type ReviewClient = Pick<PlatformClient, 'call'>

export const REVIEW_WORKS_MS = 5_000
export const REVIEW_RESTS_MS = 60_000
export const REVIEW_FAILED_MAX_MS = 5 * 60_000
/** A card often stands there before the code host has told of its pull request: so long the first review is waited for. */
export const REVIEW_BEGINS_MS = 2 * 60_000

export interface ReviewState {
  answer: PullRequestReviewAnswer | null
  /** Why the last read failed; `answer` is what was known before. */
  problem: ReviewProblem | null
  isReading: boolean
  /** The review is switched off, or the person may not read this repository: there is nothing to show. */
  isOff: boolean
}

export interface ReviewStore {
  snapshot(): ReviewState
  subscribe(listener: () => void): () => void
  /** Reads while somebody looks; ends with the function that it gives. `isOpen`: the pull request can still change. */
  watch(isOpen: boolean): () => void
  load(): Promise<void>
  /** Each gives null, or why it was refused. */
  again(): Promise<ReviewProblem | null>
  setStatus(findingId: string, status: 'open' | 'closed'): Promise<ReviewProblem | null>
  fix(findingId: string): Promise<ReviewProblem | null>
}

export interface ReviewStoreOptions {
  client: ReviewClient
  orgId: string
  repository: string
  number: number
  setTimer?: (fn: () => void, ms: number) => unknown
  clearTimer?: (handle: unknown) => void
  /** Whether the page is in sight. */
  visible?: () => boolean
  onVisible?: (listener: () => void) => () => void
  now?: () => number
}

const NOTHING: ReviewState = { answer: null, problem: null, isReading: false, isOff: false }

const pageIsVisible = () => typeof document === 'undefined' || document.visibilityState !== 'hidden'
function whenVisible(listener: () => void): () => void {
  if (typeof document === 'undefined') return () => undefined
  document.addEventListener('visibilitychange', listener)
  return () => document.removeEventListener('visibilitychange', listener)
}

export const isReviewing = (answer: PullRequestReviewAnswer | null): boolean => answer?.review?.status === 'queued' || answer?.review?.status === 'running'
/** An agent repairs it now, or waits for an answer of a person. */
export const isBeingFixed = (finding: Pick<ReviewFinding, 'fix'>): boolean => finding.fix !== null && !isEndedCoworkThread(finding.fix.state)

export function createReviewStore(o: ReviewStoreOptions): ReviewStore {
  const setTimer = o.setTimer ?? ((fn, ms) => setTimeout(fn, ms))
  const clearTimer = o.clearTimer ?? ((h) => clearTimeout(h as ReturnType<typeof setTimeout>))
  const visible = o.visible ?? pageIsVisible
  const onVisible = o.onVisible ?? whenVisible
  const now = o.now ?? Date.now
  const listeners = new Set<() => void>()
  const watchers = new Set<{ isOpen: boolean }>()
  let state = NOTHING
  let timer: unknown = null
  let running: Promise<void> | null = null
  let next: Promise<void> | null = null
  let failures = 0
  /** Rises when a person changed something: what was asked for before that says how it was. */
  let changes = 0
  let stopVisible: (() => void) | null = null
  /** When it was first said that there is no review yet. */
  let noneSince: number | null = null

  const set = (patch: Partial<ReviewState>) => {
    state = { ...state, ...patch }
    for (const l of listeners) l()
  }
  const stop = () => {
    if (timer !== null) clearTimer(timer)
    timer = null
  }
  /** Null: nothing more happens by itself. */
  const pause = (): number | null => {
    if (state.isOff) return null
    const works = isReviewing(state.answer) || (state.answer?.findings.some(isBeingFixed) ?? false)
    if (failures > 0) return Math.min(REVIEW_FAILED_MAX_MS, REVIEW_WORKS_MS * 2 ** Math.min(failures, 6))
    if (works) return REVIEW_WORKS_MS
    if (![...watchers].some((w) => w.isOpen)) return null
    return state.answer?.isOn && noneSince !== null && now() - noneSince < REVIEW_BEGINS_MS ? REVIEW_WORKS_MS : REVIEW_RESTS_MS
  }
  const schedule = () => {
    stop()
    const ms = pause()
    if (ms === null || watchers.size === 0 || !visible()) return
    timer = setTimer(() => {
      timer = null
      void load()
    }, ms)
  }
  const read = async (): Promise<void> => {
    stop()
    set({ isReading: true })
    const before = changes
    try {
      const answer = await o.client.call('reviews.get', { params: { orgId: o.orgId }, query: { repository: o.repository, number: o.number } })
      failures = 0
      noneSince = answer.review ? null : (noneSince ?? now())
      set({ isReading: false, isOff: false, problem: null, ...(before === changes ? { answer } : {}) })
    } catch (error) {
      failures++
      const code = codeOf(error)
      const isOff = code === 'feature_disabled' || code === 'forbidden' || code === 'not_found'
      const problem = reviewProblem(error)
      set({ isReading: false, isOff, ...(isOff ? { answer: null } : {}), problem: isOff || problem.silent ? null : problem })
    }
  }
  const load = (): Promise<void> => {
    if (running) {
      next ??= running.then(() => {
        next = null
        return load()
      })
      return next
    }
    running = read().finally(() => {
      running = null
      schedule()
    })
    return running
  }
  const change = async (work: () => Promise<ReviewFinding | null>): Promise<ReviewProblem | null> => {
    try {
      const finding = await work()
      changes++
      if (finding && state.answer) set({ answer: { ...state.answer, findings: state.answer.findings.map((f) => (f.id === finding.id ? finding : f)) } })
      void load()
      return null
    } catch (error) {
      // somebody else, or a new commit, was quicker: the card shows how it is now
      if (codeOf(error) === 'conflict') void load()
      return reviewProblem(error)
    }
  }

  return {
    snapshot: () => state,
    subscribe(listener) {
      listeners.add(listener)
      return () => listeners.delete(listener)
    },
    watch(isOpen) {
      const one = { isOpen }
      const isFirst = watchers.size === 0
      watchers.add(one)
      if (isFirst) {
        stopVisible = onVisible(() => {
          if (visible()) void load()
          else stop()
        })
        if (visible()) void load()
      } else if (!running && timer === null) schedule()
      return () => {
        watchers.delete(one)
        if (watchers.size > 0) return
        stop()
        stopVisible?.()
        stopVisible = null
      }
    },
    load,
    again: () =>
      change(async () => {
        const repositoryId = state.answer?.repositoryId
        if (repositoryId) await o.client.call('reviews.again', { params: { orgId: o.orgId }, body: { repositoryId, number: o.number } })
        return null
      }),
    setStatus: (findingId, status) => change(() => o.client.call('reviews.findings.update', { params: { orgId: o.orgId, findingId }, body: { status } })),
    fix: (findingId) => change(() => o.client.call('reviews.findings.fix', { params: { orgId: o.orgId, findingId } })),
  }
}

const stores = new WeakMap<ReviewClient, Map<string, ReviewStore>>()

export function reviewStoreFor(client: ReviewClient, orgId: string, repository: string, number: number): ReviewStore {
  let all = stores.get(client)
  if (!all) stores.set(client, (all = new Map()))
  const key = `${orgId} ${repository.toLowerCase()} ${number}`
  let store = all.get(key)
  if (!store) all.set(key, (store = createReviewStore({ client, orgId, repository, number })))
  return store
}

const NO_STORE: ReviewStore = { snapshot: () => NOTHING, subscribe: () => () => {}, watch: () => () => {}, load: async () => {}, again: async () => null, setStatus: async () => null, fix: async () => null }

/** Of one pull request, read while `isInSight`. `at` null: nothing is read. */
export function usePullRequestReview(client: ReviewClient, orgId: string, at: { repository: string; number: number } | null, { isOpen, isInSight }: { isOpen: boolean; isInSight: boolean }): { state: ReviewState; store: ReviewStore } {
  const store = at ? reviewStoreFor(client, orgId, at.repository, at.number) : NO_STORE
  const state = useSyncExternalStore(store.subscribe, store.snapshot, store.snapshot)
  useEffect(() => (isInSight ? store.watch(isOpen) : undefined), [store, isOpen, isInSight])
  return { state, store }
}
