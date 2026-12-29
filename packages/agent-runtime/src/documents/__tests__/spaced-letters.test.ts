/** Lines of a PDF whose letters stand apart: the words are read, and neither single letters nor one long word. Rows of a table stay what they are. */
import { describe, expect, test } from 'bun:test'
import { drawnPdf, type DrawnSign } from '../../testing/made-up-documents.ts'
import { randomFrom } from '../../testing/random.ts'
import { convertPdf } from '../pdf.ts'

const read = async (...lines: DrawnSign[][]): Promise<string> => {
  const file = await convertPdf(drawnPdf(lines))
  return file.kind === 'text' ? file.blocks.map(({ text }) => text).join('\n') : file.why
}
/** `apart`: the room behind each letter, in points; the letters are 12 high. As in a font, an "i" is narrow and an "m" wide. */
const widthOf = (letter: string): number => (letter === ' ' ? 300 : /[iljtfr.,:;'-]/.test(letter) ? 300 : /[mwMW]/.test(letter) ? 850 : 600)
function drawn(text: string, apart: number, { from = 40, hasSpaces = true } = {}): DrawnSign[] {
  let at = from
  return [...text].flatMap((letter) => {
    const sign = { text: letter, at: Math.round(at * 100) / 100, width: widthOf(letter) }
    at += (sign.width * 12) / 1000 + apart
    return letter === ' ' && !hasSpaces ? [] : [sign]
  })
}

describe('letters that stand apart', () => {
  for (const hasSpaces of [true, false]) {
    test.each([0, 1, 1.5, 2, 3, 4, 5])(`with %d points between them are read as words${hasSpaces ? '' : ', also where the file draws no spaces'}`, async (apart) => {
      for (const line of ['INVOICE NO 4711', 'The new account is DE89 3704', 'born on 4 May 1980', 'I am a will', 'Karl-Heinz Vogt, tel. 0664 12']) {
        expect([line, await read(drawn(line, apart, { hasSpaces }))]).toEqual([line, line])
      }
    })
  }

  test('in a page beside other lines: only their own line changes, and a line of digits is read like the letters of the page', async () => {
    const page = [drawn('Social security number', 3), drawn('565-89-0291', 3), drawn('Thank you for the order', 0), drawn('a b c d e', 0)]
    expect(await read(...page)).toBe('Social security number\n565-89-0291\nThank you for the order\na b c d e')
  })

  test('beside words as usual in one line', async () => {
    expect(await read([...drawn('INVOICE', 4), ...drawn('Number 12', 0, { from: 200 })])).toBe('INVOICE Number 12')
  })

  test('made-up lines', async () => {
    const { below } = randomFrom(3)
    const letters = 'abcdeghiklmnorstuvwzABDEKLMRST0123456789'
    for (let page = 0; page < 3; page++) {
      const lines = Array.from({ length: 30 }, () => {
        const line = Array.from({ length: 2 + below(3) }, () => Array.from({ length: 3 + below(6) }, () => letters[below(letters.length)]!).join('')).join(' ')
        return { line, drawn: drawn(line, 1 + below(41) / 10, { hasSpaces: below(2) === 0 }) }
      })
      expect(await read(...lines.map((one) => one.drawn))).toBe(lines.map(({ line }) => line).join('\n'))
    }
  })
})

describe('what stays as it is', () => {
  test('cells with one sign each', async () => {
    const cells = (texts: string[], step: number) => texts.flatMap((text, at) => drawn(text, 0, { from: 40 + at * step }))
    const months = await read(cells([...'JFMAMJJASOND'], 20), cells([...'312450761283'], 20))
    expect(months.replaceAll('\n', ' ')).toBe('J F M A M J J A S O N D 3 1 2 4 5 0 7 6 1 2 8 3')
    // figures close to each other, and no letter of the page stands like that
    expect(await read(drawn('Points of each round', 0), cells([...'35214'], 11))).toBe('Points of each round\n3 5 2 1 4')
  })

  test('single letters with a space that the file has', async () => {
    expect(await read(drawn('A B C D E F', 0))).toBe('A B C D E F')
    expect(await read(drawn('x = a + b * c', 0))).toBe('x = a + b * c')
  })

  test('a line that is drawn upwards', async () => {
    const file = await convertPdf(drawnPdf([drawn('INVOICE NO', 3)], { turned: true }))
    expect(file.kind).toBe('text')
  })
})
