/** A size as people read it. */
import { expect, test } from 'bun:test'
import { sizeOf } from '../FormField.tsx'

test('a size has the unit that fits, and the comma of the language', () => {
  const sizes = [0, 999, 1000, 51_200, 1_000_000, 8_000_042, 52_428_800, 1_234_000_000]
  expect(sizes.map((bytes) => sizeOf('en', bytes))).toEqual(['0 B', '999 B', '1 kB', '51 kB', '1.0 MB', '8.0 MB', '52.4 MB', '1234.0 MB'])
  expect(sizes.slice(4).map((bytes) => sizeOf('de', bytes))).toEqual(['1,0 MB', '8,0 MB', '52,4 MB', '1234,0 MB'])
})
