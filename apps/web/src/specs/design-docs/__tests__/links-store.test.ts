/**
 * SPC-09 step 5 in the web app: when the open document's links are read again. A finished check sends no event, so
 * the page reads the links after the check they say is queued, and keeps reading while it has not run, for at most
 * two minutes past its time; "Check again" reads until the check's last try is newer than before. BRN-3.3: a document
 * with code links its repository checks is read every 30 s besides, for the checks a push queues, which send no event.
 */
import { afterEach, describe, expect, test } from 'bun:test'
import type { DocumentLinkList } from '@nexgile/platform-client'
import { CHECK_PICKUP_MS, CHECK_POLL_MS, CHECK_WAIT_MAX_MS, CODE_LINKS_READ_MS, followCheck, linksView, nextReadDelay, pushReadDelay, resetLinks } from '../links-store'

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

describe('the checks a push queues (BRN-3.3)', () => {
  type Link = DocumentLinkList['items'][number]
  const link = (over: Partial<Link>): Link => ({ id: '0191a2b3-c4d5-7e6f-8a9b-0c1d2e3f4a5b', kind: 'code', href: '#[[file:src/a.ts]]', targetPath: 'src/a.ts', targetDocumentId: null, lineFrom: null, lineTo: null, status: 'ok', checkedCommitSha: null, checkedAt: null, ...over })
  const withItems = (items: Link[], over: Partial<DocumentLinkList['check']> = {}, repositoryId: string | null = 'r'): DocumentLinkList => ({ ...list(over), items, repositoryId })

  test('a document with code links its repository checks is read every 30 s, whatever their status', () => {
    expect(CODE_LINKS_READ_MS).toBe(30_000)
    for (const status of ['ok', 'missing', 'unchecked'] as const) expect(pushReadDelay(withItems([link({ status })]))).toBe(CODE_LINKS_READ_MS)
  })

  test('not without code links, without a repository, with only links outside it, or while the checks are paused', () => {
    expect(pushReadDelay(withItems([]))).toBeNull()
    expect(pushReadDelay(withItems([link({ kind: 'document', targetDocumentId: 'd' }), link({ kind: 'external', href: 'https://example.test', targetPath: null, status: 'unchecked' })]))).toBeNull()
    expect(pushReadDelay(withItems([link({ targetPath: null, status: 'outside_repo', href: '../../../../x.ts' })]))).toBeNull()
    expect(pushReadDelay(withItems([link({})], {}, null))).toBeNull()
    expect(pushReadDelay(withItems([link({})], { paused: true }))).toBeNull()
  })

  test('a queued check is waited for first: its read is sooner', () => {
    const queued = withItems([link({})], { nextCheckAt: '2026-12-04T10:00:40.000Z' })
    expect(nextReadDelay(queued, NOW) ?? pushReadDelay(queued)).toBe(10_000 + CHECK_PICKUP_MS)
    const none = withItems([link({})])
    expect(nextReadDelay(none, NOW) ?? pushReadDelay(none)).toBe(CODE_LINKS_READ_MS)
  })
})
