import { describe, expect, it } from 'bun:test'
import { WORK_ITEM_STATUSES, type WorkItemStatus } from '@nexgile/platform-client'
import { PR_SYNC_DEFAULTS, doneWithOpenPullRequest, nextStatusFromPullRequests, prSyncSettingsOf, type LinkedRequestState, type PullRequestState } from '../status-rules.ts'

const on = { moveItems: true, doneOnMerge: true }
const prs = (...states: (PullRequestState | null)[]) => states.map((state) => ({ state }))

/** [linked pull requests, status before, status after (null: unchanged)], one row per status of each table row. */
type Row = [string, (PullRequestState | null)[], WorkItemStatus, WorkItemStatus | null]
const ROWS: Row[] = [
  // linked PR is open and not a draft (opened, ready for review, reopened)
  ['open', ['open'], 'backlog', 'in_review'],
  ['open', ['open'], 'ready', 'in_review'],
  ['open', ['open'], 'in_progress', 'in_review'],
  ['open', ['open'], 'in_review', null],
  ['open beside a draft', ['draft', 'open'], 'ready', 'in_review'],
  ['open beside a merged one', ['merged', 'open'], 'in_progress', 'in_review'],
  // linked PR is a draft
  ['draft', ['draft'], 'backlog', 'in_progress'],
  ['draft', ['draft'], 'ready', 'in_progress'],
  ['draft', ['draft'], 'in_progress', null],
  ['draft (converted from ready)', ['draft'], 'in_review', null],
  ['draft beside a merged one', ['merged', 'draft'], 'in_review', null],
  // every linked PR is merged (at least one), and doneOnMerge
  ['merged', ['merged'], 'backlog', 'done'],
  ['merged', ['merged'], 'ready', 'done'],
  ['merged', ['merged'], 'in_progress', 'done'],
  ['merged', ['merged'], 'in_review', 'done'],
  ['two merged', ['merged', 'merged'], 'in_review', 'done'],
  ['merged after one closed without merge', ['closed', 'merged'], 'in_review', 'done'],
  // a PR closes without merge and no other linked PR is open
  ['closed', ['closed'], 'in_review', 'in_progress'],
  ['closed', ['closed'], 'in_progress', null],
  ['closed', ['closed'], 'ready', null],
  ['closed', ['closed'], 'backlog', null],
  ['two closed', ['closed', 'closed'], 'in_review', 'in_progress'],
  ['closed beside an open one', ['closed', 'open'], 'in_review', null],
  ['closed beside a draft', ['closed', 'draft'], 'in_review', null],
  // links not read yet count for nothing
  ['not read', [null], 'ready', null],
  ['not read beside merged', [null, 'merged'], 'in_review', 'done'],
  ['none', [], 'in_review', null],
]

describe('nextStatusFromPullRequests', () => {
  for (const [what, states, before, after] of ROWS) {
    it(`${what}: ${before} → ${after ?? 'unchanged'}`, () => {
      expect(nextStatusFromPullRequests({ status: before }, prs(...states), on)).toBe(after)
    })
  }

  it('anything: done, blocked and canceled stay as they are', () => {
    for (const status of ['done', 'blocked', 'canceled'] as const) {
      for (const states of [['open'], ['draft'], ['merged'], ['closed'], ['closed', 'merged']] as PullRequestState[][]) {
        expect(nextStatusFromPullRequests({ status }, prs(...states), on)).toBeNull()
      }
    }
  })

  it('a pull request that takes the change back does none of the work: open, merged, before and after the work', () => {
    const at = (day: number) => `2026-09-${10 + day}T10:00:00.000Z`
    const work = (day: number) => ({ state: 'merged' as const, mergedAt: at(day) })
    const back = (day: number) => ({ state: 'merged' as const, mergedAt: at(day), takesBack: true })
    const next = (status: WorkItemStatus, list: LinkedRequestState[], isTakenBack = false, settings = on) => nextStatusFromPullRequests({ status }, list, settings, isTakenBack)
    const openBack = { state: 'open' as const, takesBack: true }
    // its opening, its draft and its end move nothing
    for (const status of ['backlog', 'ready', 'in_progress', 'in_review'] as const) {
      for (const state of ['open', 'draft', 'closed', null] as const) expect(next(status, [{ state, takesBack: true }])).toBeNull()
      expect(next(status, [back(1)], true)).toBeNull()
    }
    expect(next('in_review', [{ state: 'open' }, openBack])).toBeNull()
    expect(next('in_review', [work(1), openBack])).toBe('done')
    // what was finished is not any more: once, when it is merged
    expect(next('done', [work(1), back(2)], true)).toBe('in_progress')
    expect(next('done', [work(1), work(1), back(2)], true)).toBe('in_progress')
    expect(next('done', [back(2)], true)).toBe('in_progress')
    expect(next('done', [work(1), back(2), { state: 'open' }], true)).toBe('in_review')
    expect(next('done', [work(1), back(2), { state: 'draft' }], true)).toBe('in_progress')
    // a person said Done again: a later read changes nothing
    expect(next('done', [work(1), back(2)])).toBeNull()
    // an item that somebody opened again does not become Done by the merge that takes its change back
    for (const status of ['backlog', 'ready', 'in_progress'] as const) expect(next(status, [work(1), back(2)], true)).toBeNull()
    expect(next('in_review', [work(1), back(2)], true)).toBe('in_progress')
    // merged again after it: done, whichever is read last; the same second counts as taken back
    expect(next('in_progress', [work(1), back(2), work(3)])).toBe('done')
    expect(next('done', [work(3), back(2)], true)).toBeNull()
    expect(next('in_progress', [work(2), back(2)])).toBeNull()
    // a time that a host does not say
    expect(next('done', [{ state: 'merged' }, back(2)], true)).toBe('in_progress')
    expect(next('done', [work(1), { state: 'merged', takesBack: true }], true)).toBe('in_progress')
    // a person closes the items, nothing moves at all, a person blocked or canceled it
    expect(next('done', [work(1), back(2)], true, { moveItems: true, doneOnMerge: false })).toBeNull()
    expect(next('in_review', [work(1), back(2)], true, { moveItems: true, doneOnMerge: false })).toBe('in_progress')
    expect(next('done', [work(1), back(2)], true, { moveItems: false, doneOnMerge: true })).toBeNull()
    for (const status of ['blocked', 'canceled'] as const) expect(next(status, [work(1), back(2)], true)).toBeNull()
    expect(nextStatusFromPullRequests({ status: 'blocked', blockedSource: 'agent' }, [work(1), back(2)], on, true)).toBeNull()
    expect(doneWithOpenPullRequest({ status: 'done' }, [work(1), openBack])).toBe(false)
  })

  it('Blocked that a program set ends with the merge, and with nothing else', () => {
    for (const blockedSource of ['agent', 'automation', 'mcp', 'api']) {
      const item = { status: 'blocked', blockedSource } as const
      expect(nextStatusFromPullRequests(item, prs('merged'), on)).toBe('done')
      expect(nextStatusFromPullRequests(item, prs('closed', 'merged'), on)).toBe('done')
      for (const states of [['open'], ['draft'], ['closed'], ['merged', 'open'], ['merged', 'draft'], [null], []] as (PullRequestState | null)[][]) {
        expect(nextStatusFromPullRequests(item, prs(...states), on)).toBeNull()
      }
      expect(nextStatusFromPullRequests(item, prs('merged'), { moveItems: true, doneOnMerge: false })).toBeNull()
      expect(nextStatusFromPullRequests(item, prs('merged'), { moveItems: false, doneOnMerge: true })).toBeNull()
    }
    for (const blockedSource of ['person', 'system', null]) expect(nextStatusFromPullRequests({ status: 'blocked', blockedSource }, prs('merged'), on)).toBeNull()
  })

  it('with doneOnMerge off a merge leaves the item to a person in In review, also when nobody told that it was open, and the other rules still move', () => {
    const off = { moveItems: true, doneOnMerge: false }
    for (const status of ['backlog', 'ready', 'in_progress'] as const) {
      expect(nextStatusFromPullRequests({ status }, prs('merged'), off)).toBe('in_review')
      expect(nextStatusFromPullRequests({ status }, prs('closed', 'merged'), off)).toBe('in_review')
    }
    for (const status of ['done', 'blocked', 'canceled'] as const) expect(nextStatusFromPullRequests({ status }, prs('merged'), off)).toBeNull()
    expect(nextStatusFromPullRequests({ status: 'in_review' }, prs('merged'), off)).toBeNull()
    expect(nextStatusFromPullRequests({ status: 'in_review' }, prs('merged', 'merged'), off)).toBeNull()
    expect(nextStatusFromPullRequests({ status: 'ready' }, prs('open'), off)).toBe('in_review')
  })

  it('with moveItems off nothing moves, whatever the status and pull requests', () => {
    for (const status of WORK_ITEM_STATUSES) {
      for (const state of ['open', 'draft', 'merged', 'closed'] as const) {
        expect(nextStatusFromPullRequests({ status }, prs(state), { moveItems: false, doneOnMerge: true })).toBeNull()
      }
    }
  })

  it('never answers the status the item already has', () => {
    for (const status of WORK_ITEM_STATUSES) {
      for (const states of [['open'], ['draft'], ['merged'], ['closed'], ['open', 'draft'], ['closed', 'merged']] as PullRequestState[][]) {
        expect(nextStatusFromPullRequests({ status }, prs(...states), on)).not.toBe(status)
      }
    }
  })
})

describe('doneWithOpenPullRequest', () => {
  it('is true for a done item with an open or draft link only', () => {
    expect(doneWithOpenPullRequest({ status: 'done' }, prs('merged', 'open'))).toBe(true)
    expect(doneWithOpenPullRequest({ status: 'done' }, prs('draft'))).toBe(true)
    expect(doneWithOpenPullRequest({ status: 'done' }, prs('merged', 'closed', null))).toBe(false)
    expect(doneWithOpenPullRequest({ status: 'in_review' }, prs('open'))).toBe(false)
  })
})

describe('prSyncSettingsOf', () => {
  it('fills missing or malformed keys with the defaults', () => {
    expect(prSyncSettingsOf(undefined)).toEqual({ ...PR_SYNC_DEFAULTS })
    expect(prSyncSettingsOf({})).toEqual({ ...PR_SYNC_DEFAULTS })
    expect(prSyncSettingsOf({ prSync: [] })).toEqual({ ...PR_SYNC_DEFAULTS })
    expect(prSyncSettingsOf({ prSync: { moveItems: 'no', doneOnMerge: false } })).toEqual({ moveItems: true, doneOnMerge: false, commentOnPr: false })
    expect(prSyncSettingsOf({ prSync: { moveItems: false, doneOnMerge: true, commentOnPr: true, other: 1 } })).toEqual({ moveItems: false, doneOnMerge: true, commentOnPr: true })
  })

  it('has the issue defaults', () => {
    expect(PR_SYNC_DEFAULTS).toEqual({ moveItems: true, doneOnMerge: true, commentOnPr: false })
  })
})
