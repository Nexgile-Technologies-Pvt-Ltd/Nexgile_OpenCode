/**
 * What the requirements say since the work began (QAL-1): which words stand there for an item that nobody began, one in progress and one
 * that is done, a criterion that came or is gone, many of them, and who may say that the item still fits.
 */
import { describe, expect, test } from 'bun:test'
import type { WorkItemReworded } from '@nexgile/platform-client'
import { render, textOf } from '../../__tests__/fixtures'
import { ChangedSince, type ChangedSinceProps } from '../ChangedSince'

const NOW = Date.parse('2026-12-29T12:00:00.000Z')
const line = (criterion: string, then: string | null, now: string | null) => ({ criterion, then, now, since: '2026-12-29T10:00:00.000Z' })
const reworded = (more: Partial<WorkItemReworded> = {}): WorkItemReworded => ({ isBegun: true, key: 'k', lines: [line('1.1', 'Within 30 days', 'Within 14 days')], ...more })
const html = (item: ChangedSinceProps['item'], onFits: ChangedSinceProps['onFits'] = async () => {}) => render(<ChangedSince item={item} onFits={onFits} now={NOW} locale="en" />)
const text = (item: ChangedSinceProps['item'], onFits?: ChangedSinceProps['onFits']) => textOf(html(item, onFits))

describe('what changed since the work began', () => {
  test('both words, since when, and the question that goes with the state', () => {
    const said = text({ status: 'in_progress', reworded: reworded() })
    for (const words of ['A requirement of this item changed after the work on it began', '1.1', 'Before', 'Within 30 days', 'Now', 'Within 14 days', 'Changed 2 hours ago', 'It still fits', 'Does what was built so far hold']) expect(said).toContain(words)
    expect(text({ status: 'done', reworded: reworded() })).toContain('The item was built for the old words')
    const made = text({ status: 'ready', reworded: reworded({ isBegun: false }) })
    expect(made).toContain('changed after the item was made')
    expect(made).not.toContain('the work on it began')
  })

  test('a criterion that came later, and one that is gone', () => {
    const said = text({ status: 'in_progress', reworded: reworded({ lines: [line('1.1', 'Within 30 days', null), line('1.3', null, 'A gift too')] }) })
    expect(said).toContain('2 requirements of this item changed')
    expect(said).toContain('Not in the requirements')
    expect(said).toContain('Was not there yet')
  })

  test('the words that the other one does not have are marked, and only these; a sentence that is another one altogether has no marks', () => {
    const marks = (then: string, now: string) => [...html({ status: 'in_progress', reworded: reworded({ lines: [line('1.1', then, now)] }) }).matchAll(/<mark[^>]*>(.*?)<\/mark>/g)].map((m) => m[1])
    expect(marks('WHEN a buyer asks within 30 days THE SYSTEM SHALL accept', 'WHEN a buyer asks within 14 days THE SYSTEM SHALL accept')).toEqual(['30', '14'])
    expect(marks('THE SYSTEM SHALL ask', 'THE SYSTEM SHALL ask twice')).toEqual(['twice'])
    expect(marks('Offer a return', 'Keep nothing')).toEqual([])
    // the marks of Markdown are not words
    expect(marks('Show `10` lines of **the order**', 'Show `20` lines of the order')).toEqual(['10', '20'])
    expect(marks('Show **the order**', 'Show the order')).toEqual([])
  })

  test('nothing for an item that nothing changed for, and for one that was canceled', () => {
    expect(html({ status: 'in_progress' })).toBe('')
    expect(html({ status: 'canceled', reworded: reworded() })).toBe('')
  })

  test('whoever only reads sees the words and no button', () => {
    const said = html({ status: 'in_progress', reworded: reworded() }, null)
    expect(textOf(said)).toContain('Within 30 days')
    expect(said).not.toContain('<button')
  })

  test('four stand there at once; of more, three and the way to all', () => {
    const lines = (n: number) => Array.from({ length: n }, (_, i) => line(`1.${i + 1}`, `Then ${i + 1}`, `Now ${i + 1}`))
    const rows = (n: number) => html({ status: 'in_progress', reworded: reworded({ lines: lines(n) }) }).match(/data-item-changed-line/g)?.length
    expect([rows(1), rows(4), rows(5), rows(40)]).toEqual([1, 4, 3, 3])
    expect(text({ status: 'in_progress', reworded: reworded({ lines: lines(40) }) })).toContain('Show all 40')
    expect(text({ status: 'in_progress', reworded: reworded({ lines: lines(4) }) })).not.toContain('Show all')
  })

  test('words with marks of Markdown and of HTML are shown, not run', () => {
    const said = html({ status: 'in_progress', reworded: reworded({ lines: [line('1.1', '<img src=x onerror=alert(1)>', '**Bold** `code`')] }) })
    expect(said).not.toContain('<img')
    expect(said).toContain('<strong>')
  })
})
