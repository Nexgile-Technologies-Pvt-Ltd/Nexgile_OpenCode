/** QAL-1: which notices are read once their page is in front of the person. */
import { describe, expect, test } from 'bun:test'
import { opensThis, readByVisit, readWithThread } from '../visited'
import { item, itemId } from './fixtures'

const at = (url: string) => {
  const { pathname, search } = new URL(url, 'https://app.test')
  return { pathname, search }
}

describe('opensThis', () => {
  test.each([
    ['/o/a/specs/SHOP/items/SHOP-4', '/o/a/specs/SHOP/items/SHOP-4', true],
    // what else the page has in its address says nothing against it
    ['/o/a/specs/SHOP/items/SHOP-4', '/o/a/specs/SHOP/items/SHOP-4?panel=agent', true],
    ['/o/a/specs/SHOP/items/SHOP-4', '/o/a/specs/SHOP/items/SHOP-40', false],
    // a comment of a document that is open is read with its thread, not with the document
    ['/o/a/specs/SHOP/s/x/design?thread=t1', '/o/a/specs/SHOP/s/x/design', false],
    ['/o/a/specs/SHOP/s/x/design?thread=t1', '/o/a/specs/SHOP/s/x/design?thread=t2', false],
    ['/o/a/specs/SHOP/s/x/design?thread=t1', '/o/a/specs/SHOP/s/x/design?panel=comments&thread=t1', true],
    ['/o/a/specs/SHOP/releases#release-fixes', '/o/a/specs/SHOP/releases', true],
    ['/o/a/specs/SHOP/knowledge?meetings=arriving#x', '/o/a/specs/SHOP/knowledge', false],
  ])('%s on %s: %p', (link, page, expected) => expect(opensThis(link, at(page))).toBe(expected))
  test('without a link nothing', () => expect(opensThis(null, at('/'))).toBe(false))
})

test('unread, from before the page was opened, and of this page only', () => {
  const link = (i: { id: string }) => (i.id === itemId(4) ? '/elsewhere' : '/here')
  const items = [
    item(1, { createdAt: '2026-12-01T10:00:00.000Z' }),
    item(2, { createdAt: '2026-12-01T10:00:00.000Z', readAt: '2026-12-01T10:30:00.000Z' }),
    // it came while the page was on the screen
    item(3, { createdAt: '2026-12-01T12:00:00.000Z' }),
    item(4, { createdAt: '2026-12-01T10:00:00.000Z' }),
  ]
  expect(readByVisit(items, Date.parse('2026-12-01T11:00:00.000Z'), at('/here'), link)).toEqual([itemId(1)])
})

test('a thread that was opened reads what was said about it, and nothing about another', () => {
  const items = [
    item(1, { type: 'specs.comment.mentioned', payload: { threadId: 't1' } }),
    item(2, { type: 'specs.comment.replied', payload: { threadId: 't1' } }),
    item(3, { type: 'specs.comment.replied', payload: { threadId: 't2' } }),
    item(4, { type: 'thread.finished', payload: { threadId: 't1' } }),
    item(5, { type: 'specs.comment.replied', payload: { threadId: 't1' }, readAt: '2026-12-01T10:30:00.000Z' }),
  ]
  expect(readWithThread(items, 't1')).toEqual([itemId(1), itemId(2)])
})
