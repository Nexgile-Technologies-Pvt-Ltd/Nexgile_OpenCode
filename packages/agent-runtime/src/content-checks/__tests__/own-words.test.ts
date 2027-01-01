/** The words of an area in the forms in which people, files, addresses, pages and mail programs write them. */
import { describe, expect, test } from 'bun:test'
import { atOnce, readingOf } from '@nexgile/agent-spec/orders'
import { randomFrom } from '../../testing/random.ts'
import { type OwnRule, findOwn, OwnWork } from '../own-rules.ts'
import { settledTo } from '../settled.ts'

const ruleOf = (...words: string[]): OwnRule => ({ name: 'Words', words, pattern: null, places: { input: 'hide', from_outside: 'hide', to_model: 'hide', to_system: 'hide' } })
const placesIn = (rule: OwnRule, text: string): [number, number][] => atOnce(findOwn([rule], readingOf(text), new OwnWork())).hits.map(({ start, end }) => [start, end])
/** What of the text is found, as it is written there. */
const foundIn = (rule: OwnRule, text: string): string[] => placesIn(rule, text).map(([start, end]) => text.slice(start, end))

const RULE = ruleOf('Blue Heron', 'Müller-Projekt', 'Straße 9', 'Falkenhorst', 'ACME-42', "O'Neil Plan", 'Café Noir', 'C++ (beta)', 'Schloss', 'Mueller & Sons')

describe('a word is found', () => {
  const inText = ([name, written, text = `about ${written}, and more`]: [string, string, string?]): [string, string, string] => [name, written, text]
  test.each(([
    ['with two spaces', 'Blue  Heron'],
    ['over a line end', 'Blue\r\n  Heron'],
    ['over a line end of a quoted mail', 'Blue\n> > Heron'],
    ['over a line end of a page', 'Blue<br/>\nHeron'],
    ['over a line end of a file whose lines have numbers', 'Blue\n    13\tHeron', '    12\tabout Blue\n    13\tHeron, and more'],
    ['over a line end of a file whose lines have numbers and arrows', 'Blue\n    13→Heron', '    12→about Blue\n    13→Heron, and more'],
    ['over a line end of a search', 'Blue\n13:  Heron', '12:  about Blue\n13:  Heron, and more'],
    ['over a line end of a table of lines', 'Blue\r\n 13 | Heron', ' 12 | about Blue\r\n 13 | Heron, and more'],
    ['over a line end of a comparison', 'Blue\n+Heron', '+about Blue\n+Heron, and more'],
    ['over a line end of a comment', 'Blue\n  // Heron', '  // about Blue\n  // Heron, and more'],
    ['over a line end of a comment of a script', 'Blue\n# Heron', '# about Blue\n# Heron, and more'],
    ['over a line end of a long comment', 'Blue\n * Heron', '/**\n * about Blue\n * Heron, and more */'],
    ['over a line end of a comment in a comparison of a file with numbers', 'Müller-\n  13\t+ -- Projekt', '  12\t+ -- about Müller-\n  13\t+ -- Projekt, and more'],
    ['broken at the end of a line of a comment', 'Falken-\n// horst', '// about Falken-\n// horst, and more'],
    ['in the name of a file', 'Blue-Heron', 'Blue-Heron.pdf'],
    ['in the name of a folder', 'blue_heron', '/plans/blue_heron/2026'],
    ['in an address', 'Blue%20Heron', 'https://acme.test/find?q=Blue%20Heron&page=2'],
    ['in an address of a form', 'blue+heron', 'https://acme.test/find?q=blue+heron'],
    ['in an address with an accent', 'M%C3%BCller-Projekt', 'https://acme.test/M%C3%BCller-Projekt/'],
    ['with a tag around one part', 'Blue</b> Heron', '<b>Blue</b> Heron'],
    ['with a tag around each part', 'Blue</b> <i class="x">Heron', '<b>Blue</b> <i class="x">Heron</i>'],
    ['with stars around each part', 'Blue** *Heron', '**Blue** *Heron*'],
    ['with the names that a page has for letters', 'M&uuml;ller-Projekt'],
    ['with the number that a page has for a letter', 'M&#252;ller-Projekt'],
    ['without the dash', 'Müller Projekt'],
    ['with a line end behind the dash', 'Müller-\nProjekt'],
    ['with ue for ü', 'Mueller-Projekt'],
    ['with ü for ue', 'Müller &amp; Sons'],
    ['with ü in two characters', 'Mu\u0308ller-Projekt'],
    ['in capitals, which have no ß', 'STRASSE 9'],
    ['with the capital ß', 'STRAẞE 9'],
    ['with ss, as in Switzerland', 'Strasse 9'],
    ['with ß, as before 1996', 'Schloß'],
    ['broken at the end of a line', 'Falken-\nhorst'],
    ['broken at the end of a line inside of a pair of letters', 'Schlos-\n   s'],
    ['with the apostrophe of a text program', 'O’Neil Plan'],
    ['without the apostrophe', 'ONEIL PLAN'],
    ['with a sign at the end', 'C++ (beta)', 'C++ (beta)2'],
    ['with a dash that is no hyphen', 'ACME–42'],
    ['with an underline for the dash', 'acme_42'],
  ] satisfies [string, string, string?][]).map(inText))('%s', (_, written, text) => {
    expect(foundIn(RULE, text)).toEqual([written])
  })

  test.each<[string, string]>([
    ['with a space that does not break', 'Blue\u00a0Heron'], ['with a soft hyphen, copied from a page', 'Fal\u00adken\u00adhorst'], ['with an invisible space at the end', 'Blue Heron\u200b'],
    ['in full-width letters', 'Ｂｌｕｅ Ｈｅｒｏｎ'], ['with a letter of another script', 'Blue Herоn'], ['with ü in two characters', 'Mu\u0308ller-Projekt'], ['with a stroke that begins a line end elsewhere', 'C:\\new'],
  ])('whoever wrote it into the rule %s', (_, word) => {
    const plain = readingOf(word).read.replace('о', 'o')
    expect(foundIn(ruleOf(word), `about ${word}, and more`)).toHaveLength(1)
    if (!word.includes('\\')) expect(foundIn(ruleOf(word), `about ${plain}, and more`)).toEqual([plain.trim()])
  })

  test('a word of which nobody sees anything is none', () => {
    expect(foundIn(ruleOf('\u200b\u200b', '\u00ad\u00ad'), 'about this, and more')).toEqual([])
  })

  test('of words that begin alike, the longest, and then what stands behind it', () => {
    const rule = ruleOf('Falcon', 'Falcon Two', 'Falcon Two B', 'Falcon-Tower', 'Falcon 2')
    expect(foundIn(rule, 'Falcon Two Falcon Two Bee, falcon-two-b; Falcon Tower Falcon 2. Falcon 20')).toEqual(['Falcon Two', 'Falcon Two', 'falcon-two-b', 'Falcon Tower', 'Falcon 2', 'Falcon'])
  })
})

test.each([
  'Blue Herons', 'BlueHeron', 'the blue, Heron', 'The sky is blue. Heron flies.', 'blue / heron', 'ACME 42 people', 'ACME-421', 'Falkenhorsts', 'Falken horst', 'Falken- horst', 'Cafe Noir', 'Cafés Noir', 'Schloßpark',
  'Blue\n13 Heron', 'Blue\n\n// Heron', 'Blue\n13. Heron', 'Blue // Heron', 'Blue 13\tHeron', 'Blue<Heron', 'Müllerprojekt', 'NEIL PLAN', "O''Neil Plan", 'Straße 90', 'C++ beta',
])('no word is found in "%s"', (text) => expect(foundIn(RULE, text)).toEqual([]))

/** Made-up words and the ways to write them. Each of the ways keeps the word. */
const random = randomFrom(Number(process.env.SEED ?? 1959))
const LETTERS = [...'abcdefghiklmnoprstuvwz', 'ä', 'ö', 'ü', 'ß', 'é', 'ñ', 'ж', 'д', 'λ', 'σ', '7', '4']
const part = () => Array.from({ length: 2 + random.below(5) }, () => random.pick(LETTERS)).join('')
const wordOf = () => Array.from({ length: 1 + random.below(3) }, part).join(random.pick([' ', ' ', '-']))
const WAYS: readonly ((word: string) => string)[] = [
  (word) => word,
  (word) => word.toUpperCase(),
  (word) => word.normalize('NFD'),
  (word) => word.replaceAll('ä', 'ae').replaceAll('ö', 'oe').replaceAll('ü', 'ue').replaceAll('ß', 'ss'),
  (word) => word.replaceAll(' ', random.pick(['\n', '\r\n> ', '\n  13\t', '\n  13→  // ', '\n+ # ', '\n * ', '_', '-', '</b> <b>', '&nbsp;', '** **', '\t'])),
  (word) => word.replace(/-(?=[^\d])/g, random.pick([' ', '-\n', '_', '</b>-<b>', '-\n13:', '-\n-- '])),
  (word) => word.replaceAll('ä', '&auml;').replaceAll('ö', '&ouml;').replaceAll('ü', '&#xFC;').replaceAll('ß', '&szlig;').replaceAll('é', '&eacute;').replaceAll('ñ', '&ntilde;'),
  (word) => word.replace(/(?<=[a-z])(?=[a-z])/, random.pick(['-\n', '-\n  // '])),
  (word) => `/${encodeURIComponent(word)}`,
]

test('2,000 made-up words, each in a way of its own, and beside others', () => {
  for (let n = 0; n < 2_000; n++) {
    const words = Array.from({ length: 1 + random.below(6) }, wordOf)
    const [word] = words as [string]
    const written = random.pick(WAYS)(word)
    const text = `${random.pick(['', 'About ', '(', '„', '關於', 'x '])}${written}${random.pick(['', '.', ' and', ')', '“', '的', '\n', '!'])}`
    const found = placesIn(ruleOf(...words), text)
    const [start, end] = [text.indexOf(written) + (written[0] === '/' ? 1 : 0), text.indexOf(written) + written.length]
    // a longer one of the others may begin there too
    if (!found.some((one) => one[0] === start && one[1] >= end)) expect({ n, words, text, found }).toEqual({ n, words, text, found: [[start, end]] })
  }
})

test('a word that is still being written never shows, not even in part', () => {
  let shown = 0
  let all = 0
  for (let n = 0; n < 400; n++) {
    const words = Array.from({ length: 1 + random.below(4) }, wordOf)
    const rule = ruleOf(...words)
    const text = Array.from({ length: 2 + random.below(5) }, () => (random.below(2) === 0 ? random.pick(WAYS)(random.pick(words)) : part()) + random.pick([' ', ' ', ', ', '. ', '\n', '-'])).join('')
    const whole = placesIn(rule, text)
    for (let cut = 1; cut <= text.length; cut++) {
      const settled = settledTo(text.slice(0, cut), { kinds: new Set(), own: [rule] })!
      const inside = placesIn(rule, text.slice(0, settled))
      const wanted = whole.filter(([start]) => start < settled)
      if (!Bun.deepEquals(inside, wanted)) expect({ n, words, text, cut, settled, inside }).toEqual({ n, words, text, cut, settled, inside: wanted })
      shown += settled
      all += cut
    }
  }
  // what waits is a word or two, not everything
  expect(shown / all).toBeGreaterThan(0.5)
}, 30_000)

test('500 words of 200 characters, in a whole text and in one that is still being written', () => {
  const rule = ruleOf(...Array.from({ length: 500 }, (_, n) => `Müller-Projekt ${n} `.padEnd(199, 'abcd efgh ').trimEnd() + 'x'))
  const text = `About ${rule.words[7]} and ${rule.words[499]!.toUpperCase()}.`
  expect(foundIn(rule, text)).toEqual([rule.words[7]!, rule.words[499]!.toUpperCase()])
  expect(settledTo(text.slice(0, 150), { kinds: new Set(), own: [rule] })).toBe(6)
})

test('a text that was written to take long takes a moment', () => {
  const rule = ruleOf('Blue Heron', 'Müller-Projekt', 'aaaa aaaa aaaa', 'a-a-a-a-a', "O'Neil Plan", 'Straße 9')
  for (const piece of ['Blue ', 'Blue<a', 'Blue<a>', 'Blue****** ', 'Blue______', 'Blue-  \n   ', 'Blue\n>>>>', 'Blue\n13\t', 'Blue\n+ // ', 'Blue\n      ', 'Blue\n1234567', 'a\n1:', 'a-\n1:', 'a-', 'a-\n', 'a-\n>', 'aaaa ', 'Muel', "O'", '&uuml', '%C3', '<', '\u0308', 'a\u0308']) {
    const text = piece.repeat(Math.ceil(100_000 / piece.length))
    const start = performance.now()
    placesIn(rule, text)
    expect({ piece, isQuick: performance.now() - start < 2_000 }).toEqual({ piece, isQuick: true })
  }
})
