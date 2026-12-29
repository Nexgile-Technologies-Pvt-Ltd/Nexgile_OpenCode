/** The line about begun work in the dialogs Reopen and Approve (QAL-1). */
import { describe, expect, test } from 'bun:test'
import { render, textOf } from '../../__tests__/fixtures'
import { BegunWorkLine } from '../BegunWork'

const item = (n: number, assigneeName: string | null = null, title = `Take it back ${n}`) => ({ key: `NEX-${n}`, title, assigneeName })

describe('work that was begun, in the dialogs', () => {
  test('nothing without any, one with who builds it, three, and that there are more', () => {
    expect(render(<BegunWorkLine items={[]} at="reopen" />)).toBe('')
    expect(textOf(render(<BegunWorkLine items={[item(3, 'Mia Member')]} at="reopen" />))).toBe('Work is going on for these requirements: NEX-3 Take it back 3 (Mia Member). Whoever has it is told once a new text is approved and says something else.')
    expect(textOf(render(<BegunWorkLine items={[item(3, 'Mia Member'), item(4), item(5)]} at="approve" />))).toContain('NEX-3 Take it back 3 (Mia Member), NEX-4 Take it back 4, and NEX-5 Take it back 5')
    const many = textOf(render(<BegunWorkLine items={[item(3), item(4), item(5), item(6)]} at="reopen" />))
    expect(many).toContain('NEX-5')
    expect(many).not.toContain('NEX-6')
    expect(many).toContain(', and others. Whoever has it')
  })

  test('a long title is cut, and one with marks of HTML is text', () => {
    const html = render(<BegunWorkLine items={[item(3, null, `<b>${'long '.repeat(60)}</b>`)]} at="reopen" />)
    expect(html).toContain('&lt;b&gt;')
    expect(textOf(html).length).toBeLessThan(260)
  })
})
