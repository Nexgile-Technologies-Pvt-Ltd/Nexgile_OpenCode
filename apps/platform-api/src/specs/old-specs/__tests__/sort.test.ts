/** RUL-9 step 2: which old files a plan reads, in what order, and which of near-copies is read whole. */
import { describe, expect, test } from 'bun:test'
import { OLD_SPEC_LIMITS } from '@nexgile/platform-client'
import { verdictOf } from '../service.ts'
import { nextRun, runsLeft, sortFiles, type FileNow, type SortedFile } from '../sort.ts'

const file = (id: string, more: Partial<FileNow> = {}): FileNow => ({ id, name: `${id}.docx`, version: 1, leftOut: null, characters: 1_000, changedAt: 0, ...more })
const row = (id: string, position: number, more: Partial<SortedFile> = {}): SortedFile => ({ fileId: id, position, state: 'waiting', reason: null, copyOf: null, version: 1, readTo: 0, characters: 1_000, tries: 0, error: null, ...more })
const pair = (a: string, b: string, agreement = 90) => ({ a: { id: a, name: a }, b: { id: b, name: b }, agreement })
const short = (rows: readonly SortedFile[]) => rows.map((r) => [r.fileId, r.state, r.copyOf ?? r.reason])
const ids = (rows: readonly SortedFile[]) => rows.map((r) => r.fileId)
const many = (n: number, more: (i: number) => Partial<SortedFile> = () => ({})) => Array.from({ length: n }, (_, i) => row(`f${i + 1}`, i + 1, more(i + 1)))

describe('what becomes of the files of a folder', () => {
  test('files wait in their order; without a text they are left out, with the reason', () => {
    const { rows, tooMany } = sortFiles([], [file('a'), file('b', { version: null, leftOut: 'empty' }), file('c', { leftOut: 'unreadable' }), file('d', { version: null, leftOut: 'not_ready' }), file('e', { version: null })], [])
    expect(short(rows)).toEqual([['a', 'waiting', null], ['b', 'left_out', 'empty'], ['c', 'left_out', 'unreadable'], ['d', 'left_out', 'not_ready'], ['e', 'left_out', 'empty']])
    expect(rows.map((r) => r.position)).toEqual([1, 2, 3, 4, 5])
    expect(tooMany).toBe(0)
  })

  test('more files than a plan holds are counted, and none of those it has leaves for a new one', () => {
    const files = Array.from({ length: OLD_SPEC_LIMITS.files + 3 }, (_, i) => file(`f${i}`))
    const first = sortFiles([], files, [])
    expect([first.rows.length, first.tooMany]).toEqual([OLD_SPEC_LIMITS.files, 3])
    const again = sortFiles(first.rows, [file('new'), ...files], [])
    expect([again.rows.length, again.tooMany, again.rows.some((r) => r.fileId === 'new')]).toEqual([OLD_SPEC_LIMITS.files, 4, false])
  })

  test('a file that was compared waits again with another version, and only then', () => {
    const done = { state: 'done' as const, version: 2 }
    const before = [row('same', 1, done), row('changed', 2, done), row('reading', 3, done), row('gone', 4, done), row('waited', 5), row('left', 6), row('working', 7, { state: 'comparing' }), row('failed', 8, { state: 'failed', tries: 3, error: 'no_verdict' })]
    const { rows } = sortFiles(before, [file('same', { version: 2 }), file('changed', { version: 3 }), file('reading', { version: 2, leftOut: 'not_ready' }), file('waited'), file('working', { version: 9 }), file('failed', { version: 2 })], [])
    expect(short(rows)).toEqual([['same', 'done', null], ['changed', 'waiting', null], ['reading', 'done', null], ['gone', 'done', null], ['waited', 'waiting', null], ['working', 'comparing', null], ['failed', 'waiting', null]])
    expect(rows.at(-1)).toMatchObject({ version: 2, tries: 0, error: null })
    // the same version: a file that failed stays so, and one that was tried keeps its tries
    expect(sortFiles([row('failed', 1, { state: 'failed' }), row('tried', 2, { tries: 2, readTo: 40 })], [file('failed'), file('tried')], []).rows).toMatchObject([{ state: 'failed' }, { tries: 2, readTo: 40 }])
    // half of an old version is no beginning of the new one
    expect(sortFiles([row('part', 1, { readTo: 40, tries: 1 })], [file('part', { version: 2 })], []).rows).toMatchObject([{ readTo: 0, tries: 0, version: 2 }])
  })

  test('a file that was left out waits once it has a text, and one that waited is left out once it has none', () => {
    expect(short(sortFiles([row('a', 1, { state: 'left_out', reason: 'not_ready', version: null }), row('b', 2)], [file('a'), file('b', { version: null, leftOut: 'unreadable' })], []).rows)).toEqual([['a', 'waiting', null], ['b', 'left_out', 'unreadable']])
  })
})

describe('near-copies', () => {
  test('the newest is read whole, and the others are its copies', () => {
    const files = [file('v1', { changedAt: 1 }), file('v2', { changedAt: 2 }), file('v3', { changedAt: 3 }), file('other')]
    expect(short(sortFiles([], files, [pair('v1', 'v2'), pair('v2', 'v3')]).rows)).toEqual([['v1', 'waiting', 'v3'], ['v2', 'waiting', 'v3'], ['v3', 'waiting', null], ['other', 'waiting', null]])
  })

  test('one that was compared stays the original, also when a newer one comes; one that is empty or failed is none', () => {
    const files = [file('old', { changedAt: 1 }), file('new', { changedAt: 9 })]
    expect(short(sortFiles([row('old', 1, { state: 'done' })], files, [pair('old', 'new')]).rows)).toEqual([['old', 'done', null], ['new', 'waiting', 'old']])
    expect(short(sortFiles([row('old', 1, { state: 'comparing' })], files, [pair('old', 'new')]).rows)).toEqual([['old', 'comparing', null], ['new', 'waiting', 'old']])
    expect(short(sortFiles([row('old', 1, { state: 'failed' })], files, [pair('old', 'new')]).rows)).toEqual([['old', 'failed', null], ['new', 'waiting', null]])
    expect(short(sortFiles([row('old', 1, { readTo: 500 })], files, [pair('old', 'new')]).rows)).toEqual([['old', 'waiting', null], ['new', 'waiting', 'old']])
    expect(short(sortFiles([], [file('old', { leftOut: 'empty' }), file('new')], [pair('old', 'new')]).rows)).toEqual([['old', 'left_out', 'empty'], ['new', 'waiting', null]])
  })

  test('two copies are never the copies of each other, and one is none any more when a person says that both count', () => {
    const before = [row('a', 1, { state: 'done', copyOf: 'gone' }), row('b', 2, { copyOf: 'gone' }), row('c', 3, { copyOf: 'b' })]
    const { rows } = sortFiles(before, [file('a'), file('b'), file('c', { changedAt: 5 })], [pair('a', 'b'), pair('b', 'c')])
    const leaders = rows.filter((r) => r.copyOf === null || r.state === 'done')
    expect(leaders.length).toBeGreaterThan(0)
    for (const r of rows) if (r.state === 'waiting' && r.copyOf) expect(rows.find((o) => o.fileId === r.copyOf)?.copyOf).not.toBe(r.fileId)
    expect(short(sortFiles([row('b', 1, { copyOf: 'a', readTo: 7 })], [file('b')], []).rows)).toEqual([['b', 'waiting', null]])
  })
})

describe('the next run', () => {
  test('ten files at once, in their order', () => {
    expect(ids(nextRun(many(25)))).toEqual(ids(many(10)))
    expect(ids(nextRun(many(3)))).toEqual(['f1', 'f2', 'f3'])
    expect(nextRun(many(3, () => ({ state: 'done' })))).toEqual([])
    expect(nextRun([])).toEqual([])
  })

  test('as far as their text fits; a longer one goes alone', () => {
    const half = OLD_SPEC_LIMITS.charsPerRun / 2
    expect(ids(nextRun(many(5, () => ({ characters: half }))))).toEqual(['f1', 'f2'])
    expect(ids(nextRun(many(5, (i) => ({ characters: i === 1 ? half * 5 : 10 }))))).toEqual(['f1'])
    // its last part leaves room for others
    expect(ids(nextRun(many(3, (i) => (i === 1 ? { characters: half * 5, readTo: half * 5 - 10 } : { characters: 10 }))))).toEqual(['f1', 'f2', 'f3'])
  })

  test('files of a run that failed go after the others, in smaller runs, and alone in the end', () => {
    expect(ids(nextRun(many(12, (i) => ({ tries: i <= 10 ? 1 : 0 }))))).toEqual(['f11', 'f12'])
    expect(ids(nextRun(many(10, () => ({ tries: 1 }))))).toEqual(['f1', 'f2', 'f3'])
    expect(ids(nextRun(many(10, () => ({ tries: 2 }))))).toEqual(['f1'])
  })

  test('a copy comes with its original; one whose original was compared before comes when nothing else waits', () => {
    const rows = [row('a', 1, { copyOf: 'c' }), row('b', 2, { copyOf: 'x' }), row('c', 3), row('d', 4)]
    expect(ids(nextRun(rows))).toEqual(['c', 'd', 'a'])
    expect(ids(nextRun([row('a', 1, { copyOf: 'c' }), row('b', 2, { copyOf: 'x' })]))).toEqual(['a', 'b'])
  })

  test('how many are left', () => {
    expect([0, 1, 10, 11, 60].map((n) => runsLeft(many(n)))).toEqual([0, 1, 1, 2, 6])
    expect(runsLeft(many(10, () => ({ state: 'comparing' })))).toBe(1)
    expect(runsLeft(many(2, (i) => ({ characters: i === 1 ? OLD_SPEC_LIMITS.charsPerRun * 2.5 : 10 })))).toBe(3)
    expect(runsLeft(many(60, () => ({ state: 'left_out' })))).toBe(0)
  })
})

test('the verdict of a file', () => {
  const v = (state: SortedFile['state'], more: { copyOf?: string; covered?: boolean } = {}, differs = 0) => verdictOf({ state, copyOf: null, covered: null, ...more }, differs)
  expect([v('waiting'), v('comparing', { copyOf: 'x' }), v('failed'), v('left_out')]).toEqual(['waiting', 'waiting', 'failed', 'left_out'])
  expect([v('done', { covered: true }, 2), v('done', { covered: true }), v('done', { covered: false }), v('done', { copyOf: 'x', covered: true }, 3)]).toEqual(['differs', 'agrees', 'nothing_covered', 'copy'])
})
