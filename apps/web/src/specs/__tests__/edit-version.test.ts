/** #1316: two people change the same thing: which version a form sends, so that nobody's words are written over without a sign. */
import { describe, expect, test } from 'bun:test'
import { createElement } from 'react'
import { render } from './fixtures'
import { bothChanged, listWithTheirs, useEditVersion, useEditVersions, withTheirs } from '../edit-version'

interface Step { version: number; name: string; minutes: number; waitsFor: string[] }
const WAS: Step = { version: 1, name: 'Copy', minutes: 10, waitsFor: ['a'] }

/** What an open form was handed by the hook, to be asked once for each time somebody presses Save. */
function versionOf<Row extends { version: number }>(opened: Row, fields?: (row: Row) => object) {
  let of: ReturnType<typeof useEditVersion<Row>>
  render(createElement(() => { of = useEditVersion(opened, fields); return null }))
  return of!
}

describe('two people change the same thing', () => {
  test('both changed the same field: only what this person sends, and only when the other made something else of it', () => {
    expect(bothChanged(WAS, WAS, { name: 'Copy all' })).toBe(false)
    expect(bothChanged(WAS, { ...WAS, version: 2, minutes: 20 }, { name: 'Copy all' })).toBe(false)
    expect(bothChanged(WAS, { ...WAS, version: 2, name: 'Copy it' }, { name: 'Copy all' })).toBe(true)
    expect(bothChanged(WAS, { ...WAS, version: 2, name: 'Copy all' }, { name: 'Copy all' })).toBe(false)
    expect(bothChanged(WAS, { ...WAS, version: 2, waitsFor: [] }, { waitsFor: ['a', 'b'], after: null })).toBe(true)
  })

  test('a list keeps what the other one put in or took out, and what this person did', () => {
    expect(listWithTheirs(['a', 'b'], ['a', 'b'], ['a', 'b'])).toEqual(['a', 'b'])
    expect(listWithTheirs(['a', 'b'], ['a'], ['a', 'b', 'c'])).toEqual(['a', 'c']) // they took b, this person put in c
    expect(listWithTheirs(['a', 'b'], ['a', 'b', 'd'], ['b'])).toEqual(['b', 'd']) // this person took a, they put in d
    expect(listWithTheirs(['a', 'b'], ['b', 'c'], ['a', 'c'])).toEqual(['c']) // each took one, both put in c
    expect(listWithTheirs(['a'], [], ['a', 'b'])).toEqual(['b']) // they took all of it
    expect(listWithTheirs([], ['a'], ['b'])).toEqual(['a', 'b']) // both began it
  })

  test('the form sends the version it was opened with, once, when both changed the same field; else the newest one', () => {
    const other = { ...WAS, version: 2, name: 'Copy it' }
    const same = versionOf(WAS)
    expect(same(WAS, WAS, { name: 'Copy all' })).toBe(1)
    expect(same(WAS, other, { name: 'Copy all' })).toBe(1) // the server refuses it, and the page says so
    expect(same(WAS, other, { name: 'Copy all' })).toBe(2) // the person has read that, and saves again
    expect(same(WAS, { ...other, version: 3, name: 'Copy both' }, { name: 'Copy all' })).toBe(1) // changed once more since
    expect(versionOf(WAS)(WAS, other, { minutes: 20 })).toBe(2) // another field: both stay
  })

  test('a row with other names for the fields of the form is compared as the form sends it', () => {
    const row = (version: number, owner: string) => ({ version, owner: { userId: owner, name: 'x' } })
    const of = versionOf(row(1, 'a'), (r) => ({ ownerId: r.owner.userId }))
    expect(of(row(1, 'a'), row(2, 'b'), { ownerId: 'c' })).toBe(1)
    expect(versionOf(row(1, 'a'))(row(1, 'a'), row(2, 'b'), { ownerId: 'c' })).toBe(2)
  })

  test('a form about several rows: each goes with its own version', () => {
    const row = (id: string, version: number, pick: string | null) => ({ id, version, pick })
    let of: ReturnType<typeof useEditVersions<ReturnType<typeof row>>>
    render(createElement(() => { of = useEditVersions([row('a', 1, null), row('b', 4, null)], (r) => ({ pick: r.pick })); return null }))
    const sent = (rows: Array<ReturnType<typeof row>>) => rows.map((r) => of(r, { pick: 'drop' }))
    expect(sent([row('a', 1, null), row('b', 5, null)])).toEqual([1, 5]) // somebody typed a number at the second one: no choice
    expect(sent([row('a', 2, 'new'), row('b', 5, null)])).toEqual([1, 5]) // the server refuses it, and the page says so
    expect(sent([row('a', 2, 'new'), row('b', 5, null)])).toEqual([2, 5]) // the person has read that, and saves again
    expect(sent([row('a', 3, 'drop'), row('b', 6, 'new')])).toEqual([3, 4])
    expect(of!(row('c', 7, 'new'), { pick: 'drop' })).toBe(7)
  })

  test('a form that sends every field takes what somebody else changed in the ones that this person left alone', () => {
    const { version: _was, ...was } = WAS
    expect(withTheirs(was, { ...was, minutes: 20, waitsFor: [] }, { ...was, name: 'Copy all' })).toEqual({ name: 'Copy all', minutes: 20, waitsFor: [] })
    expect(withTheirs(was, { ...was, name: 'Copy it' }, { ...was, name: 'Copy all' })).toEqual({ ...was, name: 'Copy all' })
  })
})
