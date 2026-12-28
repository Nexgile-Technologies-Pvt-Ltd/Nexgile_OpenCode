/** MAP-5: what a drift check says of code that is not to be touched: which lines a difference changes, which marks a pull request touches, and the lines of its comment. */
import { describe, expect, test } from 'bun:test'
import { DRIFT_MARKS_MAX, type DriftReport } from '@nexgile/platform-client'
import { marksTouched, touchesLines, touchOf, type DriftMarks, type ShownMark } from '../do-not-touch.ts'
import { MARKS_HEADING, markLine, verdictOutput } from '../summary.ts'
import type { ChangedFile } from '../uncovered.ts'

const patch = (from: number, ...lines: string[]) => [`@@ -${from},${lines.filter((l) => !l.startsWith('+')).length} +${from},${lines.filter((l) => !l.startsWith('-')).length} @@ export function clear() {`, ...lines].join('\n')
const file = (path: string, more: Partial<ChangedFile> = {}): ChangedFile => ({ path, removed: false, ...more })

describe('whether a difference changes lines 12 to 14', () => {
  const touches = (from: number, ...lines: string[]) => touchesLines(patch(from, ...lines), 12, 14)
  test('one of them is taken away or written anew', () => {
    expect(touches(11, ' before', '-const at = 3', '+const at = 0', ' after')).toBe(true)
    expect(touches(13, ' middle', '-the last one')).toBe(true)
  })
  test('something is put between two of them', () => {
    expect(touches(12, ' the first', '+one more', ' the second')).toBe(true)
  })
  test('other lines of the file change, right above and right below too', () => {
    expect(touches(10, ' ten', '-eleven', '+eleven anew', ' twelve')).toBe(false)
    expect(touches(11, ' eleven', '+put above the first', ' twelve')).toBe(false)
    expect(touches(14, ' fourteen', '+put below the last', ' fifteen')).toBe(false)
    expect(touches(14, ' fourteen', '-fifteen', '+other')).toBe(false)
    expect(touches(40, '-far', '+away')).toBe(false)
  })
  test('the second part of a difference counts by its own numbers, and a line that looks like a head is code', () => {
    expect(touchesLines(`${patch(1, ' one', '+two')}\n${patch(13, '-thirteen')}`, 12, 14)).toBe(true)
    expect(touchesLines(`${patch(1, ' one', '+two')}\n${patch(30, '-thirty')}`, 12, 14)).toBe(false)
    expect(touches(11, ' eleven', '+@@ -13,1 +13,1 @@')).toBe(false)
    expect(touches(12, '-twelve', '\\ No newline at end of file')).toBe(true)
  })
  test('what is no difference says nothing', () => {
    for (const text of ['', 'Binary files differ', '-twelve\n-thirteen', '@@ broken @@\n-x']) expect(touchesLines(text, 12, 14)).toBe(false)
  })
})

describe('how a changed file touches a place', () => {
  const at = { lineFrom: 12, lineTo: 14, text: 'const startsAt = clock(3, 10)\n}' }
  test('its lines, the file, or nobody can say', () => {
    expect(touchOf(file('a.ts', { patch: patch(12, '-const startsAt = clock(3, 10)', '+const startsAt = clock(0, 0)') }), at)).toBe('lines')
    expect(touchOf(file('a.ts', { patch: patch(40, '-far', '+away') }), at)).toBe('file')
    expect(touchOf(file('a.ts'), at)).toBe('unknown')
  })
  test('a file that is removed, and a whole file that is marked', () => {
    expect(touchOf(file('a.ts', { removed: true }), at)).toBe('lines')
    expect(touchOf(file('a.ts', { patch: patch(40, '+x') }), { lineFrom: null, lineTo: null, text: null })).toBe('lines')
  })
  test('one line: from it to itself', () => {
    expect(touchOf(file('a.ts', { patch: patch(12, '-x') }), { lineFrom: 12, lineTo: null, text: null })).toBe('lines')
    expect(touchOf(file('a.ts', { patch: patch(13, '-x') }), { lineFrom: 12, lineTo: null, text: null })).toBe('file')
  })
  test('a file with another name only is not changed', () => {
    expect(touchOf(file('b.ts', { from: 'a.ts' }), at)).toBe('file')
  })
  test('a branch from before other lines were added: the words are found where the numbers are old', () => {
    expect(touchOf(file('a.ts', { patch: patch(4, '-  const startsAt = clock(3, 10)', '+  const startsAt = clock(0, 0)') }), at)).toBe('lines')
    // a bracket stands everywhere
    expect(touchOf(file('a.ts', { patch: patch(4, '-}', '+};') }), at)).toBe('file')
  })
})

describe('the marks a pull request touches', () => {
  const place = (pointId: string, path: string, lineFrom: number | null = 12) => ({ pointId, path, lineFrom, lineTo: lineFrom, text: null })
  test('each once, with the place that is changed most; those whose lines change first', () => {
    const changed = [file('a.ts', { patch: patch(40, '+x') }), file('b.ts', { patch: patch(12, '-x') }), file('c.bin')]
    expect(marksTouched(changed, [place('one', 'a.ts'), place('two', 'c.bin'), place('three', 'a.ts'), place('three', 'b.ts'), place('four', 'elsewhere.ts')])).toEqual({
      items: [
        { pointId: 'three', path: 'b.ts', lineFrom: 12, lineTo: 12, touch: 'lines' },
        { pointId: 'two', path: 'c.bin', lineFrom: 12, lineTo: 12, touch: 'unknown' },
        { pointId: 'one', path: 'a.ts', lineFrom: 12, lineTo: 12, touch: 'file' },
      ],
      total: 3,
    })
  })
  test('a file the pull request gives another name is found by its old one', () => {
    expect(marksTouched([file('new.ts', { from: 'old.ts', patch: patch(12, '-x') })], [place('one', 'old.ts')]).items).toMatchObject([{ pointId: 'one', path: 'old.ts', touch: 'lines' }])
  })
  test(`at most ${DRIFT_MARKS_MAX}, with how many there are`, () => {
    const many = marksTouched([file('a.ts')], [...Array(DRIFT_MARKS_MAX + 5)].map((_, i) => place(`p${i}`, 'a.ts')))
    expect([many.items.length, many.total]).toEqual([DRIFT_MARKS_MAX, DRIFT_MARKS_MAX + 5])
  })
  test('nothing changed, or nothing marked', () => {
    expect(marksTouched([], [place('one', 'a.ts')])).toEqual({ items: [], total: 0 })
    expect(marksTouched([file('a.ts')], [])).toEqual({ items: [], total: 0 })
  })
})

describe('in the comment of the pull request', () => {
  const mark: ShownMark = { key: 'OP-7', url: 'https://app.example.test/o/acme-dev/specs/SHOP/open-points/OP-7', title: 'The clearing job runs at 03:10, not at midnight', path: 'src/clearing.ts', lineFrom: 12, lineTo: 14, touch: 'lines', isKept: true }
  test('says what the product does, where, and what the pull request does to it', () => {
    expect(markLine(mark)).toBe('- [OP-7](https://app.example.test/o/acme-dev/specs/SHOP/open-points/OP-7) `The clearing job runs at 03:10, not at midnight`, in `src/clearing.ts`, lines 12 to 14. It is kept on purpose. This pull request changes it: ask before you merge.')
    expect(markLine({ ...mark, lineTo: 12, touch: 'file' })).toContain('`src/clearing.ts`, line 12. It is kept on purpose. This pull request changes other lines of the file.')
    expect(markLine({ ...mark, lineFrom: null, lineTo: null, isKept: false, touch: 'unknown' })).toContain('`src/clearing.ts`. Nobody has decided yet whether it stays. This pull request changes the file: ask before you merge.')
  })
  test('a title cannot write into the comment', () => {
    const line = markLine({ ...mark, title: '`@acme/admins` <img src=x> [press](https://evil.test) | a', path: 'a`b|c.ts' })
    const outside = line.replace(/`[^`]*`/g, '')
    for (const said of ['@acme', '<img', 'evil.test', '`']) expect(outside).not.toContain(said)
    expect(line.split('\n')).toHaveLength(1)
  })

  const doNotTouch = (items: number, total = items): DriftMarks => ({ items: [...Array(items)].map((_, i) => ({ pointId: `00000000-0000-4000-8000-${String(i).padStart(12, '0')}`, path: 'src/clearing.ts', lineFrom: 12, lineTo: 14, touch: 'lines' as const })), total })
  const verdict = (marks: DriftMarks | null): NonNullable<DriftReport['verdict']> => ({ items: [], unexpected: [], specUpdates: [], ...(marks ? { doNotTouch: marks } : {}) })
  const counts = { items: 1, matches: 1, partial: 0, differs: 0, notAddressed: 0, specUpdates: 0, unexpected: 0, suggestions: 0 }
  const write = (marks: ShownMark[], more: { isPublic?: boolean; stored?: DriftMarks } = {}) => {
    const stored = more.stored ?? doNotTouch(marks.length)
    return verdictOutput({ repositoryPrivate: !more.isPublic, counts: { ...counts, doNotTouch: stored.total }, verdict: verdict(stored), detailsUrl: 'https://app.example.test/x', itemUrl: (key) => `https://app.example.test/${key}`, reviewUrl: null, marks: more.isPublic ? [] : marks })
  }
  test('a private repository has the list under its heading, a public one how many alone', () => {
    const shown = write([mark])
    const text = JSON.stringify(shown)
    expect(text).toContain(MARKS_HEADING)
    expect(text).toContain('OP-7')
    expect(text).toContain('1 thing not to be touched in the files it changes')
    const hidden = JSON.stringify(write([mark], { isPublic: true }))
    expect(hidden).toContain('1 thing not to be touched in the files it changes')
    for (const secret of ['OP-7', 'clearing', '03:10']) expect(hidden).not.toContain(secret)
  })
  test('those that are not listed are counted', () => {
    expect(JSON.stringify(write([mark, mark], { stored: { ...doNotTouch(2), total: 9 } }))).toContain('- and 7 more')
  })
  test('without one, the comment is what it was', () => {
    const output = JSON.stringify(verdictOutput({ repositoryPrivate: true, counts, verdict: verdict(null), detailsUrl: 'https://app.example.test/x', itemUrl: (key) => `https://app.example.test/${key}`, reviewUrl: null }))
    expect(output).not.toContain('not to be touched')
    expect(output).not.toContain(MARKS_HEADING)
  })
})
