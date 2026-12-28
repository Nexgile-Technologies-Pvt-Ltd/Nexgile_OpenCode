/** DFT-2: the words of a mark on a document. Without a database; what it does in one is differences-marks.integration.ts. */
import { describe, expect, test } from 'bun:test'
import { markText, settledNote } from '../differences/marks.ts'

type Other = Parameters<typeof markText>[2][number]
const difference = { number: 12, question: 'How long is a basket kept?', url: 'https://app.example.test/o/acme/specs/SHOP/differences/12' }
const COMMIT = '7c2e9a4f00000000000000000000000000000000'
const code = (extra: Partial<Other> = {}): Other => ({ kind: 'code', value: '60 days', says: 'const KEEP_DAYS = 60', commit: COMMIT, path: 'jobs/clear.ts', ...extra })
const text = (kind: 'requirement' | 'design', value: string | null = '90 days'): Other => ({ kind, value, says: 'kept for 90 days', commit: null, path: null })
const link = '[Difference 12](https://app.example.test/o/acme/specs/SHOP/differences/12): How long is a basket kept?'
const first = (...of: Parameters<typeof markText>) => markText(...of).split('\n\n')[0]!

describe('the words of a mark', () => {
  test('the code: its value, the question with the link, and where the code is', () => {
    expect(markText(difference, { kind: 'requirement' }, [code()], true)).toBe(`The code says something else: \`60 days\`.\n\n${link}\n\nSource: commit 7c2e9a4, jobs/clear.ts`)
  })

  test('without a value the first line of the code that has words, and no more than a part of a long one', () => {
    expect(first(difference, { kind: 'design' }, [code({ value: null, says: '\n  \nconst KEEP_DAYS = 60\nconst OTHER = 1' })], true)).toBe('The code says something else: `const KEEP_DAYS = 60`.')
    expect(first(difference, { kind: 'design' }, [code({ value: null, says: 'x'.repeat(5000) })], true).length).toBeLessThan(200)
    expect(first(difference, { kind: 'design' }, [code({ value: null, says: null })], true)).toBe('The code says something else.')
  })

  test('the other documents by what they are; the value of the code says whose it is', () => {
    expect(first(difference, { kind: 'requirement' }, [code(), text('design')], true)).toBe('The code and the design say something else (the code: `60 days`).')
    expect(first(difference, { kind: 'requirement' }, [text('design')], true)).toBe('The design says something else.')
    expect(first(difference, { kind: 'design' }, [text('requirement'), text('design')], true)).toBe('The requirement and another design say something else.')
    expect(first(difference, { kind: 'requirement' }, [text('requirement')], true)).toBe('Another requirement says something else.')
  })

  test('several places of the code: each value once, each file once, and of another commit none', () => {
    const said = markText(difference, { kind: 'requirement' }, [code(), code({ path: 'jobs/other.ts' }), code({ value: '30 days' }), code({ path: 'old.ts', commit: 'b'.repeat(40) })], true)
    expect(said).toStartWith('The code says something else: `60 days` and `30 days`.')
    expect(said).toEndWith('Source: commit 7c2e9a4, jobs/clear.ts, jobs/other.ts')
  })

  test('where the organisation keeps the code to who may read it, nothing of it is there', () => {
    const said = markText(difference, { kind: 'requirement' }, [code()], false)
    expect(said).toBe(`The code says something else.\n\n${link}`)
  })

  test('what an agent or a file wrote stays words: no link, no formatting, no end of the code span', () => {
    const said = markText({ ...difference, question: 'See [here](https://bad.test) **now** <img> & `x`?' }, { kind: 'requirement' }, [code({ value: '60` | [x](https://bad.test)' })], true)
    expect(said).toContain(String.raw`: See \[here\](https://bad.test) \*\*now\*\* \<img\> \& \`x\`?`)
    expect(said).toContain("`60' | [x](https://bad.test)`")
  })
})

test('why a mark is resolved', () => {
  const [requirement, design, program] = [
    { position: 1, kind: 'requirement', says: 'kept for 90 days', value: '90 days' },
    { position: 2, kind: 'design', says: 'kept for 30 days', value: '30 days' },
    { position: 3, kind: 'code', says: 'KEEP_DAYS = 60', value: '60 days' },
  ] as const
  type Decided = Parameters<typeof settledNote>[0]
  const said = (state: Decided['state'], endedWhy: Decided['endedWhy'] = null, sameAs: number | null = null, rightPosition: number | null = null, place: Parameters<typeof settledNote>[1] = requirement) => settledNote({ state, endedWhy, sameAs, rightPosition, places: [requirement, design, program] }, place)
  expect(said('code_wrong')).toBe('This document is right, and the code has to change.')
  expect(said('not_a_difference')).toBe('This is no difference: both are fine as they are.')
  expect(said('gone', 'agree')).toBe('Both sides say the same now.')
  expect([said('gone', 'same', 7), said('gone', 'same')]).toEqual(['This is the same as difference 7.', 'This is the same as another difference.'])
  // the side that a person named is right, and what says the same as it
  expect(said('code_wrong', null, null, 1)).toBe('This document is right, and the code has to change.')
  expect(said('text_wrong', null, null, 1)).toBe('This document is right, and another one has to change.')
  expect(said('text_wrong', null, null, 3, { ...design, value: '60 days' })).toBe('This document is right, and another one has to change.')
  // the others may have to change, so only the end of their passage settles them
  expect([said('code_wrong', null, null, 1, design), said('text_wrong', null, null, 3)]).toEqual(['This passage is no longer there.', 'This passage is no longer there.'])
  // the difference goes on without this passage
  expect(said('open')).toBe('This passage is no longer there.')
})
