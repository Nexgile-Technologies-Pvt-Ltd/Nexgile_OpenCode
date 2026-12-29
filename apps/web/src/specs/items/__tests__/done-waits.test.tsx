/**
 * Done while something it waits for is open: what counts as open, how it is read, and the dialog's words. The store's
 * part (a No puts the row or the card back) is in `views/__tests__/table-store.test.ts`.
 */
import { describe, expect, test } from 'bun:test'
import type { PlatformClient } from '@nexgile/platform-client'
import { openWaitsOf, readOpenWaits } from '../done-waits'
import { DoneWaitsList } from '../DoneWaitsDialog'
import { en, render } from '../../__tests__/fixtures'

const wait = (n: number, status: 'backlog' | 'ready' | 'blocked' | 'in_progress' | 'in_review' | 'done' | 'canceled') => ({ key: `NEX-${n}`, status, dueDate: null })

describe('openWaitsOf', () => {
  test('every status but Done and Canceled is open; an item that waits for nothing open is left out', () => {
    const waitsFor = [wait(2, 'backlog'), wait(3, 'ready'), wait(4, 'blocked'), wait(5, 'in_progress'), wait(6, 'in_review'), wait(7, 'done'), wait(8, 'canceled')]
    expect(openWaitsOf([{ key: 'NEX-1', waitsFor }])[0]!.items.map((i) => i.key)).toEqual(['NEX-2', 'NEX-3', 'NEX-4', 'NEX-5', 'NEX-6'])
    expect(openWaitsOf([{ key: 'NEX-1', waitsFor: [wait(7, 'done'), wait(8, 'canceled')] }, { key: 'NEX-9' }, { key: 'NEX-10', waitsFor: [] }])).toEqual([])
  })

  test('an open request to another project counts; an item set to Done in the same change does not', () => {
    expect(openWaitsOf([{ key: 'NEX-1', openRequests: 2 }])).toEqual([{ key: 'NEX-1', items: [], requests: 2 }])
    expect(openWaitsOf([{ key: 'NEX-1', waitsFor: [wait(2, 'ready')] }], new Set(['NEX-1', 'NEX-2']))).toEqual([])
  })
})

describe('readOpenWaits', () => {
  const clientOf = (answer: (id: string, query: { id: string[] }) => unknown) => {
    const calls: Array<{ id: string; query: { id: string[] } }> = []
    const client = { call: async (id: string, input: { query: { id: string[] } }) => (calls.push({ id, query: input.query }), answer(id, input.query)) } as unknown as Pick<PlatformClient, 'call'>
    return { client, calls }
  }

  test('reads what the items wait for now, not what an old row says', async () => {
    const { client, calls } = clientOf(() => ({ items: [{ id: 'a', key: 'NEX-1', waitsFor: [wait(2, 'in_progress')] }], nextCursor: null }))
    const found = await readOpenWaits(client, { orgId: 'o', projectId: 'p' }, [{ id: 'a', key: 'NEX-1', waitsFor: [wait(2, 'done')] }])
    expect(found).toEqual([{ key: 'NEX-1', items: [{ key: 'NEX-2', status: 'in_progress' }], requests: 0 }])
    expect(calls).toEqual([{ id: 'specs.workItems.list', query: { id: ['a'], fields: ['waitsFor'], limit: 50 } as never }])
  })

  test('50 items a read (the most a filter takes); My work reads its own route', async () => {
    const { client, calls } = clientOf(() => ({ items: [], nextCursor: null }))
    const items = Array.from({ length: 120 }, (_, n) => ({ id: `i${n}`, key: `NEX-${n + 1}` }))
    await readOpenWaits(client, { orgId: 'o', projectId: null }, items)
    expect(calls.map((c) => [c.id, c.query.id.length])).toEqual([['specs.workItems.myWork', 50], ['specs.workItems.myWork', 50], ['specs.workItems.myWork', 20]])
  })

  test('WRK-3: the lines without a test or with a failed one, of each project apart, 50 items a read; a refusal says nothing of them', async () => {
    const line = (state: string, words: string, ticked = false) => ({ criterion: null, text: words, state, ticked, counts: {}, tests: [] })
    const calls: Array<{ id: string; projectId?: string; items: number }> = []
    const client = { call: async (id: string, input: { params: { projectId?: string }; query: { id?: string[]; item?: string[] } }) => {
      calls.push({ id, ...(input.params.projectId ? { projectId: input.params.projectId } : {}), items: (input.query.id ?? input.query.item)!.length })
      if (id !== 'specs.lineTests.list') return { items: [], nextCursor: null }
      if (input.params.projectId === 'closed') throw new Error('403')
      return { items: input.query.item!.map((itemId) => ({ itemId, key: 'X-1', lines: itemId === 'a0' ? [line('none', 'No basket is lost'), line('passed', 'Fine'), line('failed', 'It is quick', true), line('none', 'By eye', true)] : [line('passed', 'Fine')] })), runs: true, allowed: [] }
    } } as unknown as Pick<PlatformClient, 'call'>
    const items = [...Array.from({ length: 60 }, (_, n) => ({ id: `a${n}`, key: `A-${n}`, projectId: 'a' })), { id: 'b', key: 'B-1', projectId: 'closed' }]
    expect(await readOpenWaits(client, { orgId: 'o', projectId: null }, items, { withLines: true })).toEqual([{ key: 'A-0', items: [], requests: 0, lines: [{ text: 'No basket is lost', why: 'none' }, { text: 'It is quick', why: 'failed' }] }])
    expect(calls.filter((c) => c.id === 'specs.lineTests.list')).toEqual([{ id: 'specs.lineTests.list', projectId: 'a', items: 50 }, { id: 'specs.lineTests.list', projectId: 'a', items: 10 }, { id: 'specs.lineTests.list', projectId: 'closed', items: 1 }])
    // Nobody asked for the lines: they are not read
    calls.length = 0
    await readOpenWaits(client, { orgId: 'o', projectId: 'a' }, items.slice(0, 1))
    expect(calls.map((c) => c.id)).toEqual(['specs.workItems.list'])
  })

  test('an item that waits for something and has open lines is named once, with both', async () => {
    const { client } = clientOf((id) => (id === 'specs.lineTests.list' ? { items: [{ itemId: 'a', key: 'NEX-1', lines: [{ criterion: '1.2', text: 'WHEN …', state: 'draft', ticked: false }] }] } : { items: [{ id: 'a', key: 'NEX-1', waitsFor: [wait(2, 'ready')] }], nextCursor: null }))
    expect(await readOpenWaits(client, { orgId: 'o', projectId: 'p' }, [{ id: 'a', key: 'NEX-1' }], { withLines: true })).toEqual([{ key: 'NEX-1', items: [{ key: 'NEX-2', status: 'ready' }], requests: 0, lines: [{ text: 'WHEN …', why: 'none' }] }])
  })

  test('when it cannot be read, what the page has is used', async () => {
    const { client } = clientOf(() => { throw new Error('offline') })
    expect(await readOpenWaits(client, { orgId: 'o', projectId: 'p' }, [{ id: 'a', key: 'NEX-1', waitsFor: [wait(2, 'ready')] }, { id: 'b', key: 'NEX-3' }])).toEqual([{ key: 'NEX-1', items: [{ key: 'NEX-2', status: 'ready' }], requests: 0 }])
  })
})

describe('the dialog', () => {
  test("names a status of the project's own as the board does", () => {
    const waits = openWaitsOf([{ key: 'NEX-1', waitsFor: [{ key: 'NEX-2', status: 'in_review', statusName: 'Ready for release' }] }])
    expect(render(<DoneWaitsList waits={waits} />)).toContain('<li>NEX-2 (Ready for release)</li>')
  })

  test('one item: what it waits for; several: which one waits for what; a long list is cut with the number left', () => {
    const one = render(<DoneWaitsList waits={[{ key: 'NEX-1', items: [{ key: 'NEX-2', status: 'in_progress' }], requests: 1 }]} />)
    expect(one).toContain('<li>NEX-2 (In progress)</li>')
    expect(one).toContain('<li>1 open request to another project</li>')
    const many = render(<DoneWaitsList waits={[{ key: 'NEX-1', items: [{ key: 'NEX-2', status: 'ready' }], requests: 0 }, { key: 'NEX-3', items: Array.from({ length: 12 }, (_, n) => ({ key: `NEX-${n + 10}`, status: 'backlog' as const })), requests: 0 }]} />)
    expect(many).toContain('NEX-1 waits for NEX-2 (Ready)')
    expect(many).toContain('and 3 more')
    expect(many.match(/<li>/g)).toHaveLength(11)
    expect(en('specs.workItems.doneWaits.title', { key: 'NEX-1' })).toBe('NEX-1 waits for work that is not done')
  })

  test('WRK-3: a line says why it is named, and of which item when there are several; a long one is cut', () => {
    const lines = [{ text: 'No basket is lost', why: 'none' as const }, { text: `It is quick ${'and quicker '.repeat(20)}`, why: 'failed' as const }, { text: 'The higher number wins', why: 'wrong' as const }]
    const one = render(<DoneWaitsList waits={[{ key: 'NEX-1', items: [], requests: 0, lines }]} />)
    expect(one).toContain('<li>No test: No basket is lost</li>')
    expect(one).toContain('<li>Did not hold in the app: The higher number wins</li>')
    expect(one).toMatch(/<li>A test failed: It is quick [a-z ]{100,140}…<\/li>/)
    const many = render(<DoneWaitsList waits={[{ key: 'NEX-1', items: [{ key: 'NEX-2', status: 'ready' }], requests: 0, lines: lines.slice(0, 1) }, { key: 'NEX-3', items: [], requests: 0, lines: lines.slice(0, 1) }]} />)
    expect(many).toContain('<li>NEX-1 waits for NEX-2 (Ready)</li><li>NEX-1: No test: No basket is lost</li><li>NEX-3: No test: No basket is lost</li>')
  })
})
