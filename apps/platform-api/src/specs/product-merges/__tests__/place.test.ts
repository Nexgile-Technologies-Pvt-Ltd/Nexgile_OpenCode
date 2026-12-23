/** RPL-8: which features of the products stand in one row before anybody looked. */
import { describe, expect, test } from 'bun:test'
import { placeFeatures, type Placeable, type PlaceRow } from '../place.ts'

const f = (side: Placeable['side'], path: string): Placeable => {
  const parts = path.split('/')
  return { side, title: parts.at(-1)!, above: parts.slice(0, -1) }
}
const open = (...features: Placeable[]): PlaceRow => ({ open: true, features })

describe('placeFeatures', () => {
  test('one row for each name, in the order of the sides', () => {
    expect(placeFeatures([], [f('a', 'Till'), f('a', 'Cart'), f('b', 'cart'), f('b', 'Loans'), f('c', 'LOANS'), f('c', 'Till')])).toEqual([0, 1, 1, 2, 2, 0])
    expect(placeFeatures([], [])).toEqual([])
  })

  test('two features of one product never share a row', () => {
    expect(placeFeatures([], [f('a', 'Till'), f('a', 'Till')])).toEqual([0, 1])
    // the same path twice: the first takes the row
    expect(placeFeatures([], [f('a', 'Till'), f('b', 'Till'), f('b', 'Till')])).toEqual([0, 0, 1])
  })

  test('a name that a side has twice counts only below the same names', () => {
    expect(placeFeatures([], [f('a', 'Cart/Overview'), f('a', 'Till/Overview'), f('b', 'Till/Overview')])).toEqual([0, 1, 1])
    // B has one, but A has two: nobody knows which of them it is
    expect(placeFeatures([], [f('a', 'Cart/Overview'), f('a', 'Till/Overview'), f('b', 'Desk/Overview')])).toEqual([0, 1, 2])
    // a name that both have once is the same feature wherever it stands
    expect(placeFeatures([], [f('a', 'Cart/Coupons'), f('b', 'Desk/Coupons')])).toEqual([0, 0])
  })

  test('a path that fits goes before a name that fits', () => {
    expect(placeFeatures([], [f('a', 'Cart/Coupons'), f('b', 'Desk/Coupons'), f('b', 'Cart/Coupons')])).toEqual([0, 1, 0])
  })

  test('names that say nothing never match', () => {
    expect(placeFeatures([], [f('a', '🛒'), f('b', '🛒'), f('b', '—')])).toEqual([0, 1, 2])
  })

  test('into rows that are there: only an open one, without a feature of that side', () => {
    expect(placeFeatures([open(f('a', 'Till')), open(f('a', 'Cart'))], [f('b', 'Cart')])).toEqual([1])
    expect(placeFeatures([{ open: false, features: [f('a', 'Till')] }], [f('b', 'Till'), f('c', 'Till')])).toEqual([1, 1])
    expect(placeFeatures([open(f('a', 'Till'), f('b', 'Desk'))], [f('b', 'Till')])).toEqual([1])
    // people joined Till and Desk: what is called like either of them belongs there
    expect(placeFeatures([open(f('a', 'Till'), f('b', 'Desk'))], [f('c', 'desk')])).toEqual([0])
  })
})
