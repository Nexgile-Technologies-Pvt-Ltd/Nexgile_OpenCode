import { describe, expect, test } from 'bun:test'
import { changedOnlyIn } from '../differences/still-right.ts'

const lines = (...text: string[]) => text.join('\n')
const BEFORE = lines('const DAY = 24', 'const KEEP = 90', '', 'export function clear() {', '  return KEEP * DAY', '}')
/** The source begins at line 10 of its file; the difference is about line 11. */
const only = (now: string, places = [{ from: 11, to: 11 }]) => changedOnlyIn(BEFORE, now, 10, places)

describe('whether an answer about some lines is about all that a push changed below a source (QAL-2)', () => {
  test('one line changed, and it is the one of the difference', () => {
    expect(only(BEFORE.replace('90', '60'))).toBe(true)
    expect(only(BEFORE.replace('90', '60'), [{ from: 9, to: 12 }])).toBe(true)
    expect(only(BEFORE.replace('90', '60'), [{ from: 14, to: 14 }, { from: 11, to: 11 }])).toBe(true)
  })

  test('another line changed too, before it, after it or beside it', () => {
    expect(only(BEFORE.replace('90', '60').replace('24', '23'))).toBe(false)
    expect(only(BEFORE.replace('90', '60').replace('return KEEP', 'return 2 * KEEP'))).toBe(false)
    expect(only(BEFORE.replace('90', '60').replace('return KEEP', 'return 2 * KEEP'), [{ from: 11, to: 11 }, { from: 14, to: 14 }])).toBe(true)
  })

  test('something was put in or taken out elsewhere, or beside it with nothing in its place', () => {
    expect(only(lines('import { db }', BEFORE.replace('90', '60')))).toBe(false)
    expect(only(BEFORE.replace('90', '60').replace('  return KEEP * DAY\n', ''))).toBe(false)
    expect(only(lines('const KEEP = 60', '', 'export function clear() {', '  return KEEP * DAY', '}'), [{ from: 10, to: 10 }])).toBe(false)
  })

  test('an empty line more or less says nothing', () => {
    expect(only(BEFORE.replace('90', '60').replace('\n\n', '\n'))).toBe(true)
    expect(only(BEFORE.replace('90', '60').replace('\n\n', '\n\n\n'))).toBe(true)
  })

  test('nothing but empty lines changed, or nothing at all: nobody said anything', () => {
    expect(only(BEFORE)).toBe(false)
    expect(only(BEFORE.replace('\n\n', '\n\n\n'))).toBe(false)
  })
})
