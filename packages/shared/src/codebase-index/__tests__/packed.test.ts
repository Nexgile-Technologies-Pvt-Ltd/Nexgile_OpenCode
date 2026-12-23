/** What is packed in a file (DBR-9): the sizes that a file says are not believed, and the limits hold for what comes out. */
import { describe, expect, it } from 'bun:test'
import { gzipSync, strToU8, zipSync } from 'fflate'
import { gunzipText, partsOf } from '../readers/packed.ts'
import { workbookText } from '../readers/workbook.ts'
import { DECISION_WORKBOOK } from './made-up-rules.ts'

const MB = 1024 * 1024
/** A package whose parts say that they have `size` bytes once they are unpacked. */
function saying(size: number, bytes: Uint8Array): Uint8Array {
  const out = bytes.slice()
  const view = new DataView(out.buffer)
  for (let at = 0; at + 28 < out.length; at++) {
    if (view.getUint32(at, true) === 0x02014b50) view.setUint32(at + 24, size, true)
    if (view.getUint32(at, true) === 0x04034b50) view.setUint32(at + 22, size, true)
  }
  return out
}
const quick = <T>(what: () => T): T => {
  const start = performance.now()
  const result = what()
  expect(performance.now() - start).toBeLessThan(5_000)
  return result
}

describe('what is packed in a file', () => {
  it('gives the parts that are asked for, packed or not, in the order of the package', () => {
    const bytes = zipSync({ 'a.txt': strToU8('ä🙂'), 'b/c.txt': [strToU8('stored'), { level: 0 }], 'empty.txt': new Uint8Array(), 'other.bin': new Uint8Array(9) })
    expect([...partsOf(bytes, name => name.endsWith('.txt'))]).toEqual([['a.txt', 'ä🙂'], ['b/c.txt', 'stored'], ['empty.txt', '']])
    // with bytes before it in the same memory, and with a comment at the end
    const comment = new Uint8Array([...bytes.slice(0, -2), 3, 0, 97, 98, 99])
    expect(partsOf(new Uint8Array([1, 2, 3, ...comment]).subarray(3), () => true).get('a.txt')).toBe('ä🙂')
  })

  it('a part that is larger than it may be is left out, whatever it says about itself', () => {
    const large = zipSync({ 'large.xml': new Uint8Array(40 * MB), 'small.xml': strToU8('small') })
    for (const bytes of [large, saying(5, large), saying(0, large)]) expect([...quick(() => partsOf(bytes, () => true)).keys()]).toEqual(['small.xml'])
    // all parts together have a limit as well
    const many = saying(7, zipSync(Object.fromEntries(Array.from({ length: 4 }, (_, i) => [`${i}.xml`, new Uint8Array(30 * MB)]))))
    expect(quick(() => partsOf(many, () => true)).size).toBe(2)
  }, 60_000)

  it('a value that was packed with gzip: its text, or nothing when it is too long', () => {
    expect(gunzipText(gzipSync(strToU8('one "ä"')), 100)).toBe('one "ä"')
    const huge = gzipSync(new Uint8Array(40 * MB))
    // the last four bytes say how long it is
    huge.set([1, 0, 0, 0], huge.length - 4)
    expect(quick(() => gunzipText(huge, MB))).toBeNull()
    expect(() => gunzipText(strToU8('no gzip'), 100)).toThrow()
  }, 60_000)

  it('what is no package, or a damaged one, is an error and nothing else', () => {
    const bytes = zipSync({ 'a.txt': strToU8('text '.repeat(500)) })
    for (const bad of [new Uint8Array(), strToU8('no package at all, only text'), bytes.slice(0, -30), bytes.slice(0, 40)]) expect(() => partsOf(bad, () => true)).toThrow()
    const cut = bytes.slice()
    new DataView(cut.buffer).setUint32(cut.length - 22 - 51 + 20, 9_999_999, true)
    expect(() => partsOf(cut, () => true)).toThrow()
  })

  it('a workbook of Excel whose parts lie about their size costs no more either', () => {
    const lying = saying(9, zipSync({ 'xl/workbook.xml': new Uint8Array(40 * MB), 'xl/sharedStrings.xml': new Uint8Array(40 * MB), 'xl/worksheets/sheet1.xml': new Uint8Array(40 * MB) }))
    expect(lying.length).toBeLessThan(MB)
    expect(quick(() => workbookText(lying))).toBeNull()
    expect(workbookText(DECISION_WORKBOOK())).toContain('Returns')
  }, 60_000)
})
