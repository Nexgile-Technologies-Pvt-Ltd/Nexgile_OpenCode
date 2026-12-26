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
})
