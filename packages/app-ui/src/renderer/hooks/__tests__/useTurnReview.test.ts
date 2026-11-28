import { describe, expect, it } from 'bun:test'
import { formatHunkQuestion } from '../useTurnReview'

describe('formatHunkQuestion', () => {
  it('quotes the change as a diff with its location, then the question', () => {
    const text = formatHunkQuestion({
      filePath: '/p/notes.txt',
      hunk: { id: 'h', oldStart: 1, oldLines: ['two\n'], newStart: 1, newLines: ['TWO\n', 'more\n'] },
      question: 'Why uppercase?',
    })
    expect(text).toBe([
      'About this change in `/p/notes.txt` (lines 2–3):',
      '',
      '```diff',
      '-two',
      '+TWO',
      '+more',
      '```',
      '',
      'Why uppercase?',
    ].join('\n'))
  })

  it('names removed lines for a pure deletion and avoids breaking out of the fence', () => {
    const text = formatHunkQuestion({
      filePath: 'a.md',
      hunk: { id: 'h', oldStart: 4, oldLines: ['```js\n'], newStart: 4, newLines: [] },
      question: 'Is this safe?',
    })
    expect(text).toContain('(removed line 5)')
    expect(text).toContain('~~~~diff\n-```js\n~~~~')
  })
})
