/** PRQ-5: the lines that a comment is about, in the difference of a later commit. */
import { describe, expect, test } from 'bun:test'
import { ChangedLines, linesAt, markedAgain, markOf } from '../lines.ts'
import type { Change } from '../read.ts'
import { sameText, thereAlready } from '../review/send.ts'

const file = (path: string, rows: string[], from = 1, previousPath: string | null = null): Change => {
  const count = (signs: string) => rows.filter((r) => signs.includes(r[0]!)).length
  return { path, previousPath, status: 'modified', additions: count('+'), deletions: count('-'), without: null, patch: `@@ -${from},${count(' -')} +${from},${count(' +')} @@\n${rows.join('\n')}` } as unknown as Change
}
const FIRST = [' a', '-old b', '+b', '+c', ' }', ' d', '+}', ' e']
const before = new ChangedLines([file('src/a.ts', FIRST)])
const kept = (from: number, to = from, side: 'old' | 'new' = 'new', changed = before) => {
  const place = { path: 'src/a.ts', side, from, to }
  return { ...place, print: markOf(linesAt(place, changed)!) }
}

describe('lines', () => {
  test('with what stands around them; not when one of them is not in the difference', () => {
    expect(linesAt({ path: 'src/a.ts', side: 'new', from: 2, to: 3 }, before)).toEqual({ before: 'a', lines: ['b', 'c'], after: '}' })
    expect(linesAt({ path: 'src/a.ts', side: 'old', from: 2, to: 2 }, before)).toMatchObject({ lines: ['old b'] })
    for (const [from, to] of [[7, 9], [9, 9], [90, 90]] as const) expect(linesAt({ path: 'src/a.ts', side: 'new', from, to }, before)).toBeNull()
    expect(linesAt({ path: 'src/none.ts', side: 'new', from: 1, to: 1 }, before)).toBeNull()
  })

  test('found again where they moved to, and never on others', () => {
    const later = new ChangedLines([file('src/a.ts', ['+zero', ...FIRST])])
    expect(markedAgain(kept(2, 3), later)).toMatchObject({ from: 3, to: 4 })
    expect(markedAgain(kept(2, 2, 'old'), later)).toMatchObject({ side: 'old', from: 2, to: 2 })
    // a line that stands twice is the one with the same neighbours
    expect(markedAgain(kept(4), later)).toMatchObject({ from: 5 })
    expect(markedAgain(kept(6), later)).toMatchObject({ from: 7 })
    // changed, or gone
    expect(markedAgain(kept(2, 3), new ChangedLines([file('src/a.ts', [' a', '+b', '+c changed', ' }'])]))).toBeNull()
    expect(markedAgain(kept(3), new ChangedLines([file('src/a.ts', [' a', ' }', ' d'])]))).toBeNull()
    expect(markedAgain(kept(3), new ChangedLines([]))).toBeNull()
  })

  test('a line that stands in many places is not guessed when nothing says which', () => {
    const twice = new ChangedLines([file('src/a.ts', ['+x', '+}', '+y', '+x', '+}', '+y'], 40)])
    expect(markedAgain(kept(4), twice)).toBeNull()
  })

  test('a renamed file is followed', () => {
    expect(markedAgain(kept(2, 3), new ChangedLines([file('src/new.ts', FIRST, 1, 'src/a.ts')]))).toMatchObject({ path: 'src/new.ts', from: 2, to: 3 })
  })
})

describe('what stands at the host after a try without an answer', () => {
  const at = new Date('2026-12-10T10:00:00Z')
  const said = (body: string, over: Record<string, unknown> = {}, author = 'me') => ({
    key: body, path: null, spot: null, ...over, comments: [{ id: body, body, at: (over['at'] as string) ?? '2026-12-10T10:00:01Z', author: { login: author }, ...(over['comment'] as object ?? {}) }],
  })
  const draft = (id: string, body: string, over: Record<string, unknown> = {}) => ({ id, body, place: null, replyTo: null, triedAt: at, ...over })
  const look = (conversations: unknown[], drafts: unknown[], row: Record<string, unknown> = {}) => thereAlready({ conversations } as never, {
    isMine: (a) => a?.login === 'me', textOf: (b) => b, drafts: drafts as never, spotOf: (d) => (d as never as { place: never }).place, row: { body: '', bodyTriedAt: null, decisionTriedAt: null, ...row } as never, decision: 'comment',
  })

  test('the text of the review, once, of this person, and not from before the try', () => {
    const row = { body: 'Good work', bodyTriedAt: at }
    expect(look([said('Good work')], [], row).body).toBe(true)
    expect(look([said('Good work\r\n')], [], row).body).toBe(true)
    expect(look([said('Good work', {}, 'other')], [], row).body).toBe(false)
    expect(look([said('Good work', { at: '2026-12-10T08:00:00Z' })], [], row).body).toBe(false)
    expect(look([said('Good work')], [], { body: 'Good work' }).body).toBe(false)
  })

  test('two comments with the same words are two', () => {
    const spot = (from: number) => ({ path: 'a.ts', side: 'new', from, to: from })
    const drafts = [draft('1', 'Same', { place: spot(3) }), draft('2', 'Same', { place: spot(9) })]
    expect(look([said('Same', { path: 'a.ts', spot: spot(9) })], drafts).comments).toEqual(['2'])
    expect(look([said('Same', { path: 'a.ts', spot: spot(3) }), said('Same', { path: 'a.ts', spot: spot(9) })], drafts).comments).toEqual(['1', '2'])
    expect(look([], drafts).comments).toEqual([])
  })

  test('texts are compared as hosts give them back', () => {
    expect(sameText('a  \r\nb\n')).toBe(sameText('a\nb'))
  })
})
