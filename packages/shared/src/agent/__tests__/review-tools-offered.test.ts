/**
 * #2305: who is offered `review_comments` and `answer_review`: a thread and a Coding chat while a Git host other than GitHub is connected.
 */
import { afterEach, describe, expect, it } from 'bun:test'
import type { PrWatchToolCallbacks, ReviewToolCallbacks, ThreadReportToolCallbacks } from '@nexgile/session-tools-core'
import {
  mergeSessionScopedToolCallbacks, sessionReadsReviews, setThreadReportCallbacks, unregisterSessionScopedToolCallbacks,
} from '../session-scoped-tool-callback-registry.ts'

let isConnected = true
const reviews: ReviewToolCallbacks = { isHere: () => isConnected, comments: async () => ({ message: '' }), answer: async () => ({ message: '' }) }
const thread = (own?: ReviewToolCallbacks) => ({ ...(own ? { reviews: own } : {}) }) as unknown as ThreadReportToolCallbacks
const chat = { prWatch: { reviews } as unknown as PrWatchToolCallbacks }

afterEach(() => {
  isConnected = true
  setThreadReportCallbacks('s', undefined)
  unregisterSessionScopedToolCallbacks('s')
})

describe('the tools for review comments', () => {
  it('come and go with the connection of such a host, for a chat and for a thread', () => {
    expect([undefined, '', 's'].map(sessionReadsReviews)).toEqual([false, false, false])
    mergeSessionScopedToolCallbacks('s', chat)
    expect(sessionReadsReviews('s')).toBe(true)
    setThreadReportCallbacks('s', thread(reviews))
    expect(sessionReadsReviews('s')).toBe(true)
    isConnected = false
    expect(sessionReadsReviews('s')).toBe(false)
    expect(sessionReadsReviews('other')).toBe(false)
  })

  it('a thread has those of its own requests, never those of a chat', () => {
    mergeSessionScopedToolCallbacks('s', chat)
    setThreadReportCallbacks('s', thread())
    expect(sessionReadsReviews('s')).toBe(false)
  })
})
