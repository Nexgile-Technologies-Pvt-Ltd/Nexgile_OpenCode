import { describe, expect, test } from 'bun:test'
import { endOf, shortText, startOf, startOfMaybe } from '../index.ts'

const TEXT = 'Danke 👍 für 𠮷野家 und 👩‍💻!'

describe('a text that is too long for its place', () => {
  test('is cut at every place without half of a sign, and never longer than it may be', () => {
    for (let most = 0; most <= TEXT.length + 1; most++) {
      const [start, end, short] = [startOf(TEXT, most), endOf(TEXT, most), shortText(TEXT, most)]
      expect({ most, whole: [start, end, short].every((one) => one.isWellFormed()) }).toEqual({ most, whole: true })
      expect(TEXT.startsWith(start) && TEXT.endsWith(end)).toBeTrue()
      // one place is missing at most, and only where a sign would have been cut
      expect(Math.min(most, TEXT.length) - start.length).toBeLessThanOrEqual(TEXT.slice(0, most).isWellFormed() ? 0 : 1)
      expect(Math.min(most, TEXT.length) - end.length).toBeLessThanOrEqual(TEXT.slice(Math.max(0, TEXT.length - most)).isWellFormed() ? 0 : 1)
      if (most > 0) expect(short.length).toBeLessThanOrEqual(most)
    }
  })

  test('stays as it is when it has room, and when there is none', () => {
    expect([startOf('👍', 2), endOf('👍', 2), shortText('👍', 2), startOf('', 5), endOf('', 5)]).toEqual(['👍', '👍', '👍', '', ''])
    expect([startOfMaybe(null, 5), startOfMaybe(undefined, 5), startOfMaybe('Gut 👍', 5)]).toEqual([null, undefined, 'Gut '])
    // what a system left out stops here, as it does with `slice`, and is not written down as "undefined"
    for (const missing of [null, undefined, 5, {}] as unknown as string[]) expect(() => startOf(missing, 5)).toThrow(TypeError)
  })

  test('loses its last sign and not the word before it', () => {
    expect([startOf('Gut 👍', 5), startOf('Gut 👍!', 6), endOf('👍 gut', 5), shortText('Gut 👍 gemacht', 6)]).toEqual(['Gut ', 'Gut 👍', ' gut', 'Gut …'])
  })

  test('that came with half of a sign already is not made worse, and not changed either', () => {
    expect(startOf('a\ud83d b', 2)).toBe('a\ud83d')
    expect(endOf('b \udc4da', 2)).toBe('\udc4da')
  })

  test('has whole places: a number with a fraction cuts at the one before', () => expect([startOf('abcdef', 2.9), endOf('abcdef', 2.9)]).toEqual(['ab', 'ef']))
})
