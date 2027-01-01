import { describe, expect, test } from 'bun:test'
import { countWaiting, EVERYTHING, groupOf, groupWork, hasWords, nextWaiting, startOfDay, waitsForMe, whileAsleep, workKey } from '../list.ts'
import type { WorkEntry, WorkItem, WorkPlace } from '../types.ts'

const DAY = Date.parse('2026-12-30T00:00:00.000Z')
const HERE: WorkPlace = { side: 'computer', workspaceId: 'here', workspaceName: 'My Workspace' }
const CLOUD: WorkPlace = { side: 'cloud', orgId: 'o1', orgSlug: 'acme-dev', orgName: 'Acme', workspaceId: 'w1', workspaceName: 'shop-demo', isAsleep: false, mayApprove: true, mayStart: true }

function item(id: string, more: Partial<WorkEntry> = {}, at: WorkPlace = CLOUD): WorkItem {
  return {
    kind: 'thread', id, project: null, title: id, state: 'finished', isWaiting: false, isInTurn: false, ask: null, doing: null, result: null, repository: null, folder: null, branch: null,
    costUsd: 0, pullRequest: null, isClosed: false, startedAt: '2026-12-30T08:00:00.000Z', changedAt: '2026-12-30T10:00:00.000Z', key: workKey(at, 'thread', id), at, ...more,
  }
}
const asks = (id: string, minute: number, more: Partial<WorkEntry> = {}, at?: WorkPlace) =>
  item(id, { state: 'waits', isWaiting: true, isInTurn: true, ask: { id: `a-${id}`, kind: 'approve', does: 'run', text: 'bun test', reason: null }, changedAt: `2026-12-30T10:${String(minute).padStart(2, '0')}:00.000Z`, ...more }, at)
const ids = (items: readonly WorkItem[]) => items.map(({ id }) => id)

describe('who waits for whom', () => {
  test('in the middle of a turn whoever may approve, between turns whoever may start work', () => {
    const between = (at: WorkPlace) => waitsForMe(asks('x', 0, { isInTurn: false }, at))
    const during = (at: WorkPlace) => waitsForMe(asks('x', 0, {}, at))
    const may = (mayApprove: boolean, mayStart: boolean): WorkPlace => ({ ...CLOUD, mayApprove, mayStart })
    expect([may(true, true), may(true, false), may(false, true), may(false, false), HERE].map(at => [during(at), between(at)])).toEqual([[true, true], [true, false], [false, true], [false, false], [true, true]])
    // What waits for somebody else is work under way for whoever only looks
    expect(groupOf(asks('x', 0, {}, may(false, false)), DAY)).toBe('works')
  })

  test('a workspace that sleeps: its turns stopped, and what was asked between them still waits', () => {
    expect(whileAsleep(asks('x', 0, { doing: 'Runs the tests' }))).toMatchObject({ state: 'stopped', isWaiting: false, isInTurn: false, ask: null, doing: null })
    const between = asks('x', 0, { isInTurn: false })
    expect(whileAsleep(between)).toBe(between)
  })
})

describe('groups', () => {
  test('finished means today, and not put away', () => {
    const at = (changedAt: string, more: Partial<WorkEntry> = {}) => groupOf(item('x', { changedAt, ...more }), DAY)
    expect([at('2026-12-30T00:00:00.000Z'), at('2026-12-29T23:59:59.999Z'), at('2026-12-30T09:00:00.000Z', { isClosed: true })]).toEqual(['finished', 'older', 'older'])
    expect((['works', 'queued', 'failed', 'stopped'] as const).map(state => groupOf(item('x', { state }), DAY))).toEqual(['works', 'works', 'finished', 'finished'])
  })

  test('whoever waits longest is first, everything else begins with the latest; the same moment has one order', () => {
    const items = [asks('late', 9), asks('early', 1), asks('b', 5), asks('a', 5), item('old', { changedAt: '2026-12-30T01:00:00.000Z' }), item('new', { changedAt: '2026-12-30T11:00:00.000Z' })]
    for (const order of [items, items.toReversed()]) {
      const groups = groupWork(order, EVERYTHING, DAY)
      expect([ids(groups.waits), ids(groups.finished)]).toEqual([['early', 'a', 'b', 'late'], ['new', 'old']])
    }
  })

  test('the filter: a group, a side, words, and all of them together', () => {
    const items = [asks('one', 1, {}, HERE), asks('two', 2), item('three', { state: 'works' }), item('four', {}, HERE)]
    const left = (filter: Partial<typeof EVERYTHING>) => ids(Object.values(groupWork(items, { ...EVERYTHING, ...filter }, DAY)).flat())
    expect(left({})).toEqual(['one', 'two', 'three', 'four'])
    expect(left({ group: 'waits' })).toEqual(['one', 'two'])
    expect(left({ side: 'computer' })).toEqual(['one', 'four'])
    expect(left({ side: 'cloud', group: 'works', words: 'THREE shop' })).toEqual(['three'])
    expect(left({ words: 'nothing of it' })).toEqual([])
  })

  test('words: each one somewhere, in whatever case, with or without accents, in what the row and the card say', () => {
    const one = item('x', {
      title: 'Prüfe die Rechnungen', project: { id: 'p', name: 'Billing' }, ask: { id: 'a', kind: 'question', text: 'CSV or JSON?', choices: [] }, doing: 'Reads', result: 'Wrote it',
      repository: 'acme/shop', folder: '~/billing', branch: 'fix/x', pullRequest: { number: 214, url: 'https://github.com/a/b/pull/214', state: null },
    })
    for (const words of ['prufe RECHNUNGEN', 'billing json', '#214', 'fix/x acme/shop', 'shop-demo', '  ', 'ＣＳＶ']) expect([words, hasWords(one, words)]).toEqual([words, true])
    for (const words of ['prufe nothing', '#2145']) expect([words, hasWords(one, words)]).toEqual([words, false])
  })

  test('the day begins at midnight where the person is', () => {
    const start = new Date(startOfDay(new Date(2026, 11, 30, 17, 5).getTime()))
    expect([start.getFullYear(), start.getMonth(), start.getDate(), start.getHours(), start.getMinutes()]).toEqual([2026, 11, 30, 0, 0])
  })
})

describe('the next that waits', () => {
  const items = [asks('c', 9), asks('a', 1), asks('b', 5, {}, HERE), item('done')]
  test('one after the other, then around again', () => {
    const seen: string[] = []
    let last: WorkItem | null = null
    for (let i = 0; i < 4; i++) seen.push((last = nextWaiting(items, last))!.id)
    expect(seen).toEqual(['a', 'b', 'c', 'a'])
  })
  test('goes on where the last one was, also when that was answered', () => {
    expect(nextWaiting(items.filter(({ id }) => id !== 'b'), items[2]!)!.id).toBe('c')
    expect(nextWaiting(items.filter(({ id }) => id !== 'c'), items[0]!)!.id).toBe('a')
  })
  test('the only one is the next one again, and nothing is nothing', () => {
    expect(nextWaiting([items[0]!], items[0]!)!.id).toBe('c')
    expect(nextWaiting([items[3]!], null)).toBeNull()
    expect([countWaiting(items), countWaiting([])]).toEqual([3, 0])
  })
})
