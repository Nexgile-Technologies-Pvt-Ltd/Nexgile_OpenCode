/** KNW-1: which rows of the tree of Knowledge are open. */
import { describe, expect, test } from 'bun:test'
import { isRowOpen, leaveRow, openAtStart, toggleRow, togglesOf, type Toggles } from '../open-rows'
import { fileKey, folderKey, groupKey, OURS, sourceKey, type OpenRow } from '../tree-model'

const ours = groupKey('ours')
const [research, interviews, empty] = ['research', 'interviews', 'empty'].map((id) => folderKey(OURS, id)) as [string, string, string]
const nothing = togglesOf(null)
const file = (id: string, ...above: string[]): OpenRow => ({ key: fileKey(OURS, id), above: [ours, ...above] })
const ann = file('ann', research, interviews)
const openOf = (state: Toggles, open: OpenRow | null) => [ours, research, interviews, empty].filter((key) => isRowOpen(state, open, key))

describe('the rows of the tree that are open', () => {
  test('at the start the groups; and what is above the open file, or that folder itself', () => {
    expect(openOf(nothing, null)).toEqual([ours])
    expect(isRowOpen(nothing, null, sourceKey('sp'))).toBe(false)
    expect(openOf(nothing, ann)).toEqual([ours, research, interviews])
    expect(openOf(nothing, { key: empty, above: [ours] })).toEqual([ours, empty])
  })
  test('in a small project its folders too, until somebody closes one', () => {
    const three = [{ id: 'research', fileCount: 20 }, { id: 'interviews', fileCount: 30 }, { id: 'empty', fileCount: 0 }]
    const atStart = openAtStart(three, 27)
    expect(atStart).toEqual([research, interviews, empty])
    const open = (state: Toggles) => [research, interviews, empty].filter((key) => isRowOpen(state, null, key, atStart))
    expect(open(nothing)).toEqual([research, interviews, empty])
    expect(open(toggleRow(nothing, null, interviews, false))).toEqual([research, empty])
    // more than 80 rows, or more than 10 folders
    expect(openAtStart(three, 28)).toEqual([])
    expect(openAtStart(three, Infinity)).toEqual([])
    const many = (n: number) => Array.from({ length: n }, (_, i) => ({ id: String(i), fileCount: 1 }))
    expect([openAtStart(many(10), 0).length, openAtStart(many(11), 0).length]).toEqual([10, 0])
    expect(openAtStart([], 3)).toEqual([])
  })
  test('the person opens and closes them, above the open file too', () => {
    const opened = toggleRow(nothing, ann, empty, true)
    expect(openOf(opened, ann)).toEqual([ours, research, interviews, empty])
    const closed = toggleRow(opened, ann, research, false)
    expect(openOf(closed, ann)).toEqual([ours, interviews, empty])
    expect(openOf(toggleRow(closed, ann, interviews, false), ann)).toEqual([ours, empty])
    expect(openOf(toggleRow(closed, ann, research, true), ann)).toEqual([ours, research, interviews, empty])
    expect(openOf(toggleRow(nothing, null, ours, false), null)).toEqual([])
  })
  test('they stay as they were when another file is opened', () => {
    const left = leaveRow(nothing, ann)
    expect(openOf(left, file('zeta'))).toEqual([ours, research, interviews])
    expect(openOf(left, null)).toEqual([ours, research, interviews])
    // closed while it was open: closed after it, and open again for a file in it
    const closed = leaveRow(toggleRow(nothing, ann, interviews, false), ann)
    expect(openOf(closed, null)).toEqual([ours, research])
    expect(openOf(closed, ann)).toEqual([ours, research, interviews])
    // closed before, and opened by a file in it
    expect(openOf(leaveRow(toggleRow(nothing, null, research, false), ann), null)).toEqual([ours, research, interviews])
    expect(openOf(leaveRow(nothing, { key: empty, above: [ours] }), null)).toEqual([ours, empty])
    // a file has no rows
    expect(left.toggled.map(([key]) => key)).toEqual([ours, research, interviews])
  })
  test('what the browser kept is read again, each row once and the last 400', () => {
    let state = toggleRow(toggleRow(nothing, ann, research, false), ann, empty, true)
    expect(togglesOf(JSON.stringify(state))).toEqual(state)
    for (let i = 0; i < 500; i++) state = toggleRow(state, null, folderKey(OURS, String(i % 450)), true)
    expect(state.toggled).toHaveLength(400)
    expect(new Set(state.toggled.map(([key]) => key)).size).toBe(400)
    expect(state.toggled.at(-1)).toEqual([folderKey(OURS, '49'), true])
    for (const broken of ['', 'no', '[]', '{"toggled":3,"here":4}', '{"toggled":[1,["a"],["a","b"]],"here":{"of":1}}']) expect(togglesOf(broken)).toEqual(nothing)
    expect(togglesOf('{"here":{"of":"a","closed":["b",3]}}')).toEqual({ toggled: [], here: { of: 'a', closed: ['b'] } })
  })
})
