/** A long text becomes several messages, and nobody has to guess a word that was torn apart (ACT-11, #2145). */
import { describe, expect, it } from 'bun:test'
import { piecesOf } from '../cut.ts'

const cut = (text: string, most: number, mayEnd?: (from: number, at: number) => boolean): string[] => piecesOf(text, most, mayEnd).map(({ from, to }) => text.slice(from, to))
const letters = (text: string): string => text.replaceAll(/\s+/g, '')

describe('where a long text is cut', () => {
  it('stays one when it fits, to the last sign', () => {
    expect(cut('x'.repeat(40), 40)).toEqual(['x'.repeat(40)])
    expect(cut('  Hello  \n', 5)).toEqual(['Hello'])
    expect(cut(' \n ', 10)).toEqual([])
  })
  it('between two paragraphs, else behind a line, a sentence and a word, and never in the middle of a word', () => {
    expect(cut('One two. Three four.\n\nFive six.', 25)).toEqual(['One two. Three four.', 'Five six.'])
    expect(cut('One two. Three four.\nFive six seven.', 25)).toEqual(['One two. Three four.', 'Five six seven.'])
    expect(cut('One two three. Four five six seven.', 25)).toEqual(['One two three.', 'Four five six seven.'])
    expect(cut('one two three four five six', 15)).toEqual(['one two three', 'four five six'])
    expect(cut('one two three', 13)).toEqual(['one two three'])
  })
  it('takes a smaller stop when the better one would leave half of the room empty', () => {
    expect(cut(`Hi.\n\n${'word '.repeat(9)}end.`, 40)).toEqual([`Hi.\n\n${'word '.repeat(7).trim()}`, 'word word end.'])
  })
  it('does not take a short word with a point, or a number with one, for the end of a sentence', () => {
    expect(cut('Everybody is here now. Please call Dr. Example at noon.', 40)).toEqual(['Everybody is here now.', 'Please call Dr. Example at noon.'])
    expect(cut('Das Paket ist schon da. Es kam am 4. Mai an, sagt der Fahrer.', 40)).toEqual(['Das Paket ist schon da.', 'Es kam am 4. Mai an, sagt der Fahrer.'])
    // where a sentence really ends with one, it is still a better place than between two words
    expect(cut('That was the idea of Kim. Nobody knows who else was there', 34)).toEqual(['That was the idea of Kim.', 'Nobody knows who else was there'])
  })
  it('knows sentences that have no space behind them: a text with 5,000 signs in Chinese', () => {
    const text = '包裹今天早上已经送到仓库了。请联系客户，确认新的地址！谁可以帮忙？'.repeat(160).slice(0, 5_000)
    const pieces = cut(text, 4_096)
    expect(pieces.map((one) => one.length <= 4_096)).toEqual([true, true])
    expect(pieces[0]!.at(-1)).toMatch(/[。！？]/)
    expect(pieces.join('')).toBe(text)
  })
  it('keeps an emoji and a letter with its accent whole, also in one endless word', () => {
    const family = '👨‍👩‍👧‍👦'
    for (const sign of [family, '🇩🇪', 'é', '👍🏽', '𝒳']) for (const most of [20, 21, 22, 23, 24, 25]) {
      const pieces = cut(sign.repeat(30), most)
      expect(pieces.join('')).toBe(sign.repeat(30))
      expect(pieces.filter((one) => one.length > most || one.length % sign.length !== 0)).toEqual([])
    }
  })
  it('does not hang on a sign that is longer than a message', () => {
    const endless = `a${'\u0301'.repeat(300)}`
    expect(cut(endless, 50).join('')).toBe(endless)
  })
  it('does not tear apart what belongs together, while there is another place', () => {
    const text = 'Take **this one and that one** with you, please.'
    const isOutside = (_: number, at: number) => at <= text.indexOf('**') || at >= text.lastIndexOf('**') + 2
    expect(cut(text, 28, isOutside)).toEqual(['Take', '**this one and that one**', 'with you, please.'])
    expect(cut(text, 12, isOutside).every((one) => one.length <= 12)).toBe(true)
  })
  it('loses no letter, whatever the text and the length are', () => {
    const words = ['Hello', 'Dr.', '4.', 'ß', '👍🏽', 'https://example.test/a?b=c', '这是。', '\n', '\n\n', '-', 'end.', '\t', 'a'.repeat(70)]
    let seed = 7
    const next = (most: number): number => (seed = (seed * 48_271) % 2_147_483_647) % most
    for (let round = 0; round < 500; round++) {
      const text = Array.from({ length: next(60) }, () => words[next(words.length)]).join(next(2) === 0 ? ' ' : '')
      const most = 20 + next(80)
      const pieces = cut(text, most)
      expect(letters(pieces.join(''))).toBe(letters(text))
      expect(pieces.filter((one) => one.length === 0 || one.length > most || one !== one.trim())).toEqual([])
    }
  })
})
