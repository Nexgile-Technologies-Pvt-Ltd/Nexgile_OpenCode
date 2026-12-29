/** The open comments in the Approve dialog: the first of them by their words, what people wrote before what an agent found. */
import { describe, expect, test } from 'bun:test'
import { en, render, textOf } from '../../__tests__/fixtures'
import { comment, thread } from '../../comments/__tests__/fixtures'
import { firstToSettle, OpenCommentsView } from '../OpenComments'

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
