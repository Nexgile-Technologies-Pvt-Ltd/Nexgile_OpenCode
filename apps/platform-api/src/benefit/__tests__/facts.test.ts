import { describe, expect, test } from 'bun:test'
import { CO_AUTHOR_TRAILER } from '@nexgile/shared/config'
import { threadTrailer } from '@nexgile/shared/threads/worktrees'
import { madeBy, type CommitToRead, type RequestToRead } from '../../specs/repo-sync/request-to-read.ts'
import { changedAfterwards, readFact, madeByOf, openFact, takesBackOf, type KnownThread } from '../facts.ts'

const BOT = 'nexgile[bot]'
const OPENED = '2026-12-01T10:00:00.000Z'
const request = (over: Partial<RequestToRead> = {}): RequestToRead => ({
  number: 7, title: 'Round the price', state: 'merged', url: 'https://github.com/northwind/shop/pull/7', headRef: 'round-price', baseRef: 'main', headSha: 'a'.repeat(40), baseSha: 'b'.repeat(40), author: { id: '1', login: 'ada', name: 'Ada' },
  isByProgram: false, openedAt: OPENED, changedAt: '2026-12-02T10:00:00.000Z', body: 'Why.', checks: [], summary: { checks: 'none', review: 'none' }, reviewers: [], approvalsMissing: null, additions: 1, deletions: 0, files: 1, commits: 1,
  mergedAt: '2026-12-01T13:30:00.000Z', closedAt: null, mergeCommit: 'C0FFEE'.padEnd(40, '0'), ...over,
})
const commit = (over: Partial<CommitToRead> = {}): CommitToRead => ({ sha: 'd'.repeat(40), title: 'Round it', author: 'Ada', at: '2026-12-01T11:00:00.000Z', ...over })
const thread: KnownThread = { work: 'message', userId: 'u1', threadId: 'thr_a1b2c3d4e5f6' }
const ended = (r: Partial<RequestToRead>, commits: CommitToRead[] = [], known: KnownThread | null = null) => readFact(request(r), { commits, isMore: false }, { fullName: 'northwind/shop', known, botLogin: BOT })!

describe('who made a pull request', () => {
  const made = (over: Partial<RequestToRead>, known: KnownThread | null = null) => madeByOf(request(over), known, BOT)
  test('a thread of ours, by its branch, by what it wrote, or because the platform began it', () => {
    expect([made({ headRef: 'nexgile/thread-a1b2c3d4/round-price' }), made({ headRef: 'round-price', body: 'Rounds the price.\n\nWritten by Nexgile OpenCode.' }), made({}, thread), made({ author: { id: '9', login: 'Nexgile[bot]', name: 'Nexgile[bot]' } })]).toEqual(Array(4).fill('agent'))
  })
  test("our App by the name that GitHub's GraphQL gives it, and not a person who is called the same", () => {
    const named = { id: '9', login: 'Nexgile', name: 'Nexgile' }
    expect([made({ author: named, isByProgram: true }), made({ author: named })]).toEqual(['agent', 'person'])
  })
  test('people', () => {
    expect([made({}), made({ author: null }), made({ headRef: 'thread-price' }), made({ headRef: 'feature/nexgile/thread-1' })]).toEqual(['person', 'person', 'person', 'person'])
  })
  test('other programs, and what the platform exports by itself', () => {
    expect([made({ isByProgram: true }), made({ author: { id: '3', login: 'dependabot[bot]', name: 'dependabot[bot]' } }), made({ author: { id: '3', login: 'renovate', name: 'renovate' } }), made({ headRef: 'nexgile/specs/orders' }), made({ headRef: 'nexgile/wiki' })]).toEqual(Array(5).fill('program'))
  })
})

describe('changed by a person afterwards', () => {
  const at = new Date(OPENED)
  const changed = (commits: CommitToRead[], isMore = false) => changedAfterwards({ commits, isMore }, at, BOT)
  test('a commit of a person after it was opened, and not one from before', () => {
    expect([changed([commit()]), changed([commit({ at: '2026-12-01T09:59:59Z' })]), changed([commit({ at: OPENED })]), changed([])]).toEqual([true, false, false, false])
  })
  test('not what an agent or a program added, and not bringing it up to date', () => {
    expect(changed([commit({ isAgents: true }), commit({ author: 'nexgile[bot]' }), commit({ author: 'pre-commit-ci[bot]' }), commit({ title: "Merge branch 'main' into round-price" }), commit({ title: 'Merge remote-tracking branch origin/main' })])).toBe(false)
    expect([changed([commit({ title: 'Merge the two price tables' })]), changed([commit({ title: 'Merged prices' })])]).toEqual([true, true])
  })
  test('nobody knows, when there are more commits than were read or one has no time', () => {
    expect([changed([commit({ at: '2026-12-01T09:00:00Z' })], true), changed([commit({ at: null })]), changed([commit(), commit({ at: null })], true)]).toEqual([null, null, true])
  })
})

describe('what it takes back', () => {
  const back = (over: Partial<RequestToRead>) => takesBackOf(request(over), 'northwind/shop')
  test('the numbers and commits that the hosts write when somebody presses Revert', () => {
    expect(back({ headRef: 'revert-12-round-price', body: 'Reverts northwind/shop#12' })).toEqual({ takesBack: [12], takesBackCommits: [] })
    expect(back({ title: 'Revert "Round the price (#12)"', body: 'This reverts commit C0FFEE1234.' })).toEqual({ takesBack: [12], takesBackCommits: ['c0ffee1234'] })
    expect(back({ title: 'Revert "Round the price"', body: 'This reverts merge commit c0ffee1234abcd' }).takesBackCommits).toEqual(['c0ffee1234abcd'])
  })
  test('nothing from an ordinary one, and nothing of another repository', () => {
    expect(back({ body: 'See #12 and commit c0ffee1234.' })).toEqual({ takesBack: [], takesBackCommits: [] })
    expect(back({ body: 'Reverts northwind/other#12' }).takesBack).toEqual([])
  })
})

describe('the fact of one', () => {
  test('merged', () => {
    expect(ended({ headRef: 'nexgile/thread-a1b2c3d4/round' }, [commit({ isAgents: true, thread: 'a1b2c3d4' }), commit({ isAgents: true, thread: 'a1b2c3d4' })])).toEqual({
      number: 7, state: 'merged', madeBy: 'agent', work: '', userId: null, threads: ['a1b2c3d4'], openedAt: new Date(OPENED), endedAt: new Date('2026-12-01T13:30:00.000Z'), isChanged: false, takesBack: [], takesBackCommits: [], mergeCommit: 'c0ffee'.padEnd(40, '0'),
    })
  })
  test('closed: its time, or that of its last change where the host does not say it; nobody asks whether it was changed', () => {
    expect(ended({ state: 'closed', mergedAt: null, closedAt: '2026-12-03T10:00:00Z', body: 'Reverts #3' })).toMatchObject({ state: 'closed', endedAt: new Date('2026-12-03T10:00:00Z'), isChanged: null, mergeCommit: null, takesBack: [] })
    expect(ended({ state: 'closed', mergedAt: null, closedAt: null }).endedAt).toEqual(new Date('2026-12-02T10:00:00.000Z'))
  })
  test('a clock that runs behind gives no time below nothing; without a day it is nothing', () => {
    expect(ended({ mergedAt: '2026-12-01T09:00:00Z' }).endedAt).toEqual(new Date(OPENED))
    expect(openFact(request({ openedAt: null }), null, BOT)).toBeNull()
    expect(ended({ state: 'open', mergedAt: null })).toMatchObject({ state: 'open', endedAt: null })
  })
  test('one of an agent that is open has the thread of its commits', () => {
    expect(ended({ state: 'draft', mergedAt: null, headRef: 'nexgile/thread-a1b2c3d4/round' }, [commit({ isAgents: true, thread: 'a1b2c3d4' })])).toMatchObject({ state: 'open', madeBy: 'agent', threads: ['a1b2c3d4'], isChanged: null })
  })
  test('a thread that the platform began says whose it is and what it was for; its commits name the others', () => {
    expect(ended({}, [commit({ isAgents: true, thread: 'ffff0000' })], thread)).toMatchObject({ madeBy: 'agent', work: 'message', userId: 'u1', threads: ['a1b2c3d4', 'ffff0000'] })
    expect(ended({}, [commit({ thread: 'ffff0000' })]).threads).toEqual([])
  })
})

test('the trailer of a thread, and the line that every commit of an agent ends with, are found again', () => {
  expect(madeBy(`Round it\n\nWhy.\n\n${threadTrailer('proj_01234567', 'thr_a1b2c3d4e5f6')}\n${CO_AUTHOR_TRAILER}`)).toEqual({ isAgents: true, thread: 'a1b2c3d4' })
  expect(madeBy(`Round it\n\n${CO_AUTHOR_TRAILER}`)).toMatchObject({ isAgents: true })
  expect(madeBy('Round it\n\nCo-Authored-By: Ada <ada@example.test>').isAgents ?? false).toBe(false)
})
