/** The begin of a long text that stays in its system (STP-7): it ends at a line, and no letter is cut through. */
import { describe, expect, test } from 'bun:test'
import { beginOf, type LinkedBytes } from '../index.ts'

const MB = 1024 ** 2
/** Of `size` bytes, of which only the first ones are asked for. */
const farAway = (first: Uint8Array, size: number): LinkedBytes => ({ size, isAway: true, read: async (from, to) => first.subarray(from, to), settled: async () => {} })
const WIDE = [['little', 'utf-16le', [0xff, 0xfe]], ['big', 'utf-16be', [0xfe, 0xff]]] as const
/** As a program writes a text in two bytes for each letter, with the mark in front. */
function wide(text: string, mark: readonly number[], isBig: boolean): Uint8Array {
  const bytes = Buffer.from(text, 'utf16le')
  return new Uint8Array(Buffer.concat([Buffer.from(mark), isBig ? bytes.swap16() : bytes]))
}

describe('the begin of a long text', () => {
  test('a text that is short enough comes whole, and nobody says anything about it', async () => {
    const text = new TextEncoder().encode('row;value\n1;2')
    expect(await beginOf(farAway(text, text.length), 2 * MB)).toEqual({ bytes: text, note: null })
  })

  test('ends behind the last line that is there', async () => {
    const lines = new TextEncoder().encode('Maß;größer\n'.repeat(300_000))
    const { bytes, note } = await beginOf(farAway(lines, 3 * 1024 * MB), 2 * MB)
    expect(bytes.length).toBeLessThanOrEqual(2 * MB)
    expect(bytes.length % new TextEncoder().encode('Maß;größer\n').length).toBe(0)
    expect(note).toBe('The file has 3.0 GB, and stays where it is. Only what stands in its first 2 MB is here.')
  })

  test.each(WIDE)('cuts no letter through in a text of two bytes for each (%s end first)', async (_, encoding, mark) => {
    // the second letter has the byte of a line end as one of its two
    const text = 'Größe;ਅ\r\n'.repeat(200_000)
    const { bytes } = await beginOf(farAway(wide(text, mark, encoding === 'utf-16be'), 3 * 1024 * MB), 2 * MB)
    expect(bytes.length % 2).toBe(0)
    const read = new TextDecoder(encoding, { fatal: true }).decode(bytes)
    expect(text.startsWith(read)).toBe(true)
    expect(read).toEndWith('\n')
  })

  test('a line that never ends is cut where the most is', async () => {
    const { bytes } = await beginOf(farAway(new Uint8Array(2 * MB).fill(97), 3 * 1024 * MB), 2 * MB)
    expect(bytes.length).toBe(2 * MB)
  })
})
