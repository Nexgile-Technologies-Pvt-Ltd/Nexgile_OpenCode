/**
 * SAF-4: the time grows with the length of a text and not faster, whatever the text is made of, so that nobody holds up the checks of all cases
 * with one letter. Four times the length may take eight times as long.
 */
import { beforeAll, expect, test } from 'bun:test'
import { findHarms, type HarmModels, readHarmModels } from '../find-harms.ts'

let models: HarmModels
beforeAll(async () => {
  models = await readHarmModels()
  // the machine learns how to be quick with the first texts
  for (let i = 0; i < 300; i++) time(`We know where you live, number ${i}. The parcel is here.`)
})
function time(text: string): number {
  const start = performance.now()
  for (const steps = findHarms(text, { ...models, seen: new Map() }); !steps.next().done; );
  return performance.now() - start
}

const PIECES: Readonly<Record<string, string>> = {
  'one letter': 'a',
  'one letter in capitals': 'A',
  'single letters': 'k i l l ',
  'letters and points': 'k.i.l.l.',
  'signs that stand for letters': '$@!* ',
  'hidden letters': 'f*ck*',
  'the same letter again and again': 'kiiiiiiiiiiiiii',
  'letters of another script': 'кill ',
  'letters with an accent of their own': 'e\u0301',
  'signs of a sentence': '!',
  'short sentences': 'I kill. ',
  pictures: '😀🔪',
  'half a picture': '\ud83d',
  'line ends': '\n',
  spaces: ' ',
  hyphens: 'kill-',
  apostrophes: "don't'",
  brackets: '((("',
  // what `around.ts` looks for, and where it could begin again at every place
  'tags that do not end': '<b ',
  'tags with many attributes': '<b a="',
  'tags that say something': '<img alt="I kill you">',
  comments: '<!--',
  'fields of JSON': '"a": "',
  'fields of JSON without a value': '"a":',
  'brackets of JSON': '{"a":[{',
  'quotes of JSON in a text of JSON': '\\"a\\":\\"',
  cells: '";"',
  'cells without an end': 'a;"',
  tabs: 'a\t',
  'lines of a table': '| a |\n',
  'words that go on in the next line': 'a-\n',
  'lines of the same length': 'we know where you all live\n',
  'quoted mails': '> ',
  'lines of a quoted mail': '> > a\n',
  'names in front': 'A: ',
  'times in front': '12:03 ',
  'lines of capitals': `${'A'.repeat(125)}\n`,
  'lines of numbers': `${'1'.repeat(40)}\n`,
  lists: '- 1. ',
  'signs in the place of spaces': 'a_',
  'words with a point': 'a. ',
  'three points': 'a … ',
  'letters that stand apart': 'a b  ',
  'letters that stand apart, without words': 'a ',
  'digits in the place of letters': 'k1ll y0u ',
  'digits and letters without an end': 'a1',
  'letters in circles': 'ⓚ',
  'signs with a name': '&amp;',
}
const SHORT = 15_000
for (const [name, piece] of Object.entries(PIECES)) {
  test(`${name}: four times the length takes about four times as long`, () => {
    const of = (length: number) => piece.repeat(Math.ceil(length / piece.length)).slice(0, length)
    const short = Math.min(time(of(SHORT)), time(of(SHORT)))
    const long = Math.min(time(of(4 * SHORT)), time(of(4 * SHORT)))
    expect(long, `${short.toFixed(0)} ms and ${long.toFixed(0)} ms`).toBeLessThan(Math.max(8 * short, 300))
    expect(long).toBeLessThan(3_000)
  }, 60_000)
}

test('a very long word and a very long sentence are read as far as a sentence goes', () => {
  for (const text of [`I will ${'very '.repeat(5_000)}much kill you`, `${'x'.repeat(100_000)}kill`]) expect(time(text)).toBeLessThan(3_000)
}, 60_000)
