/** Finding words in all files of a package. */
import { describe, expect, test } from 'bun:test'
import { encode } from '@nexgile/agent-spec/files'
import { findWords, MOST_FOUND } from '../find'

const filesOf = (texts: Record<string, string>) => new Map(Object.entries(texts).map(([path, text]) => [path, encode(text)]))
const places = (texts: Record<string, string>, words: string, sameCase = false) => findWords(filesOf(texts), words, sameCase).places.map(({ file, line, at }) => `${file}:${line}:${at}`)

describe('words in all files', () => {
  test('each place, in the order of the files and lines, more than one in a line too', () => {
    const texts = { 'b.yaml': 'refund: a refund\n\n  Refund\n', 'a.yaml': 'id: x\ntitle: refund', 'c.yaml': 'nothing' }
    expect(places(texts, 'refund')).toEqual(['a.yaml:2:7', 'b.yaml:1:0', 'b.yaml:1:10', 'b.yaml:3:2'])
    expect(places(texts, 'REFUND')).toEqual(places(texts, 'refund'))
    expect(places(texts, 'Refund', true)).toEqual(['b.yaml:3:2'])
    expect(findWords(filesOf(texts), 'refund', false)).toMatchObject({ count: 4, files: 2 })
  })
  test('signs of a pattern are signs, and a found place does not overlap with the next', () => {
    expect(places({ a: '${input.amount} (x|y) a.b axb' }, '${input.')).toEqual(['a:1:0'])
    expect(places({ a: 'a.b axb' }, 'a.b')).toEqual(['a:1:0'])
    expect(places({ a: 'aaaa' }, 'aa')).toEqual(['a:1:0', 'a:1:2'])
    expect(places({ a: 'one\ntwo' }, 'one\ntwo')).toEqual(['a:1:0'])
  })
  test('Arabic, Chinese and emoji, and letters that become two when they are small', () => {
    const texts = { a: 'title: استرداد المبلغ', b: 'title: 退款 🙂 退款', c: 'title: İstanbul ISTANBUL istanbul' }
    expect(places(texts, 'المبلغ')).toEqual(['a:1:15'])
    expect(places(texts, '🙂')).toEqual(['b:1:10'])
    expect(places(texts, '退款')).toEqual(['b:1:7', 'b:1:13'])
    // The places are those of the text as it is, not of a longer one
    expect(places(texts, 'stanbul')).toEqual(['c:1:8', 'c:1:17', 'c:1:26'])
    expect(places(texts, 'İstanbul')).toEqual(['c:1:7'])
  })
  test('the line is shown around the words, without its indent', () => {
    const [short] = findWords(filesOf({ a: '      amount: 1\r\n' }), 'mount', false).places
    expect(short).toMatchObject({ text: 'amount: 1', start: 1, isCut: false })
    const [long] = findWords(filesOf({ a: `  ${'x'.repeat(300)} here ${'y'.repeat(300)}` }), 'here', false).places
    expect(long).toMatchObject({ start: 16, isCut: true, at: 303 })
    expect(long!.text.slice(16, 20)).toBe('here')
    expect(long!.text.length).toBe(16 + 4 + 120)
  })
  test('nothing for no words, for a file that is no text, and for words that are nowhere', () => {
    expect(places({ a: 'x' }, '')).toEqual([])
    expect(findWords(new Map([['a', Uint8Array.of(0xff, 0xfe, 0x41)]]), 'A', false).count).toBe(0)
    expect(findWords(filesOf({ a: 'x' }), 'z', false)).toEqual({ places: [], count: 0, files: 0 })
  })
  test('many places are all counted, and only the first ones are listed', () => {
    const found = findWords(filesOf({ a: 'x\n'.repeat(3_000), b: 'x' }), 'x', false)
    expect([found.places.length, found.count, found.files]).toEqual([MOST_FOUND, 3_001, 2])
    expect(found.places.at(-1)).toMatchObject({ line: MOST_FOUND, at: 0 })
  })
  test('the largest package: 2,000 files with 20 MB', () => {
    const line = 'title: Refund letters of the FINANCE department\n'
    const text = line.repeat(Math.floor((20 * 1024 * 1024) / 2_000 / line.length))
    const files = new Map(Array.from({ length: 2_000 }, (_, n) => [`agents/a${n}.yaml`, encode(text)]))
    const time = (words: string) => { const from = performance.now(); findWords(files, words, false); return performance.now() - from }
    const [first, next, rare] = [time('finance'), time('finance d'), time('zebra')]
    // The first letter reads the files, the next ones only look
    console.info(`20 MB: first ${first.toFixed()} ms, next ${next.toFixed()} ms, rare ${rare.toFixed()} ms`)
    expect(next).toBeLessThan(1_000)
  }, 20_000)
})
