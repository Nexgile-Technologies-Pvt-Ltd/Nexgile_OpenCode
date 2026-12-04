/**
 * SPC-09 step 5 in the web app: when the open document's links are read again. A finished check sends no event, so
 * the page reads the links after the check they say is queued, and keeps reading while it has not run, for at most
 * two minutes past its time; "Check again" reads until the check's last try is newer than before.
 */
import { afterEach, describe, expect, test } from 'bun:test'
import type { DocumentLinkList } from '@nexgile/platform-client'
import { CHECK_PICKUP_MS, CHECK_POLL_MS, CHECK_WAIT_MAX_MS, followCheck, linksView, nextReadDelay, resetLinks } from '../links-store'

const NOW = Date.parse('2026-12-04T10:00:30.000Z')
const check = (over: Partial<DocumentLinkList['check']> = {}): DocumentLinkList['check'] => ({ repositoryId: 'r', checkedAt: null, commitSha: null, attemptedAt: null, nextCheckAt: null, error: null, paused: false, ...over })
const list = (over: Partial<DocumentLinkList['check']> = {}): DocumentLinkList => ({ items: [], check: check(over), filePath: '.nexgile/steering/design-auth.md', repositoryId: 'r' })

afterEach(() => resetLinks())

describe('a queued check', () => {
  test('is read a moment after its time, again while it has not run, and not past two minutes; never while paused', () => {
    expect(nextReadDelay(list(), NOW)).toBeNull()
    // the end of the minute of a change
    expect(nextReadDelay(list({ nextCheckAt: '2026-12-04T10:01:00.000Z' }), NOW)).toBe(30_000 + CHECK_PICKUP_MS)
    // its time has passed (the job is running or about to): soon
    expect(nextReadDelay(list({ nextCheckAt: '2026-12-04T10:00:00.000Z' }), NOW)).toBe(CHECK_PICKUP_MS)
    expect(nextReadDelay(list({ nextCheckAt: new Date(NOW - CHECK_WAIT_MAX_MS - 1).toISOString() }), NOW)).toBeNull()
    expect(nextReadDelay(list({ nextCheckAt: '2026-12-04T10:01:00.000Z', paused: true }), NOW)).toBeNull()
  })
})

describe('Check again', () => {
  test('reads until the last try is newer than before, then stops', async () => {
    const answers = [list({ attemptedAt: '2026-12-04T09:00:00.000Z' }), list({ attemptedAt: '2026-12-04T10:00:31.000Z', checkedAt: '2026-12-04T10:00:31.000Z' })]
    let reads = 0
    const waits: number[] = []
    const client = { call: async () => answers[Math.min(reads++, answers.length - 1)]! }
    await followCheck(client as never, 'o', 'doc-1', '2026-12-04T09:00:00.000Z', async ms => void waits.push(ms))
    expect(reads).toBe(2)
    expect(waits).toEqual([CHECK_POLL_MS[0], CHECK_POLL_MS[1]])
    expect(linksView('doc-1')).toMatchObject({ status: 'ready', list: { check: { checkedAt: '2026-12-04T10:00:31.000Z' } } })
  })

  test('a check that never runs: five reads, then the button is free again', async () => {
    let reads = 0
    const client = { call: async () => (reads++, list({ attemptedAt: '2026-12-04T09:00:00.000Z' })) }
    await followCheck(client as never, 'o', 'doc-2', '2026-12-04T09:00:00.000Z', async () => {})
    expect(reads).toBe(CHECK_POLL_MS.length)
  })
})
