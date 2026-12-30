/** The open comments in the Approve dialog: the first of them by their words, what people wrote before what an agent found. */
import { describe, expect, test } from 'bun:test'
import { en, render, textOf } from '../../__tests__/fixtures'
import { comment, thread } from '../../comments/__tests__/fixtures'
import { firstToSettle, OpenCommentsView, threadsToSettle } from '../OpenComments'

const HREF = '/o/acme/specs/SHOP/s/sign-in/requirements'
const asked = (n: number, body: string, extra: Partial<ReturnType<typeof thread>> = {}) => {
  const id = `00000000-0000-4000-8000-00000000000${n}`
  return thread({ id, createdAt: `2026-12-0${n}T10:00:00.000Z`, comments: [comment({ threadId: id, body, authorName: 'Ben Okafor' })], ...extra })
}
const view = (threads: ReturnType<typeof asked>[], props: Partial<Parameters<typeof OpenCommentsView>[0]> = {}) =>
  render(<OpenCommentsView threads={threads} count={threads.length} blocks={false} href={HREF} onLeave={() => undefined} {...props} />)

describe('the open comments of what is approved', () => {
  const four = [asked(1, 'A finding', { byAgent: true }), asked(4, 'The last one'), asked(2, 'Why **15** minutes?'), asked(3, 'Who decides?')]

  test('three by their words, those of people first and the oldest at the top; each leads to its thread, and the rest is counted', () => {
    expect(firstToSettle(four).map((t) => t.comments[0]!.body)).toEqual(['Why **15** minutes?', 'Who decides?', 'The last one'])
    const html = view(four)
    expect(textOf(html)).toContain('Ben Okafor: Why 15 minutes?')
    expect(html).toContain(`href="${HREF}?thread=${four[2]!.id}"`)
    expect(html).not.toContain('A finding')
    expect(textOf(html)).toContain('Show all 4 open comments')
    expect(view(four.slice(1))).not.toContain('data-approve-comments-all')
  })

  test('a question of somebody is found behind more findings of an agent than one page holds, and no page is read for nothing', async () => {
    const many = (count: number, byAgent: boolean, from = 0) =>
      Array.from({ length: count }, (_, n) => thread({ id: `t${from + n}`, byAgent, createdAt: new Date(Date.UTC(2026, 10, 1) + (from + n) * 60_000).toISOString() }))
    const read = async (all: ReturnType<typeof thread>[]) => {
      const asked: unknown[] = []
      const call = async (route: string, { query }: { query: { status: string; limit: number; cursor?: string } }) => {
        asked.push([route, query.status, query.cursor ?? null])
        const from = Number(query.cursor ?? 0)
        const next = from + query.limit
        return { items: all.slice(from, next), nextCursor: next < all.length ? String(next) : null }
      }
      const threads = await threadsToSettle({ call } as never, { orgId: 'o', documentId: 'd' })
      return { shown: firstToSettle(threads).map((t) => t.id), asked }
    }
    const list = 'specs.comments.listThreads'
    // 130 findings, then two questions
    expect(await read([...many(130, true), ...many(2, false, 130)])).toEqual({ shown: ['t130', 't131', 't0'], asked: [[list, 'open', null], [list, 'open', '100']] })
    // three questions on the first page: they are the oldest of all, whatever follows
    expect(await read([...many(3, false), ...many(300, true, 3)])).toEqual({ shown: ['t0', 't1', 't2'], asked: [[list, 'open', null]] })
    // exactly one page
    expect((await read(many(100, true))).asked).toHaveLength(1)
    expect(await read([])).toEqual({ shown: [], asked: [[list, 'open', null]] })
  })

  test('a comment whose words are deleted says so; while they are read, or where nothing can be pressed, the number alone', () => {
    const gone = asked(1, '')
    gone.comments[0]!.deletedAt = '2026-12-02T10:00:00.000Z'
    expect(textOf(view([gone]))).toContain(en('specs.comments.thread.deleted'))
    for (const html of [view([], { count: 2 }), view(four, { href: null }), view(four, { onLeave: undefined })]) {
      expect(html).not.toContain('data-approve-comment=')
      expect(html).not.toContain('data-approve-comments-all')
    }
    expect(textOf(view([], { count: 2, blocks: true }))).toContain(`2 open comment threads ${en('specs.approvals.approve.blocks')}`)
    expect(textOf(view([], { count: 0, blocks: true }))).not.toContain(en('specs.approvals.approve.blocks'))
  })
})
