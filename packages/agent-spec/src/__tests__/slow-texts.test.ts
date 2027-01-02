import { expect, setDefaultTimeout, test } from 'bun:test'
import { aboutTokens } from '../always-read/tokens.ts'
import { blocksOf, inlineOf, readOut, soFar, wordsOf } from '../answer-text/index.ts'
import { factsIn } from '../claims/facts.ts'
import { givenSources, titleLine } from '../claims/given.ts'
import { claimsOf } from '../claims/hold.ts'
import { saidInWords } from '../claims/said-in-words.ts'
import { sentencesOf } from '../claims/sentences.ts'
import { Footnotes } from '../file-templates/footnotes.ts'
import { asMeant } from '../file-templates/as-meant.ts'
import { markdownOfHtml } from '../file-templates/html-words.ts'
import { asPlainMarkdown } from '../file-templates/markdown.ts'
import { nameOf } from '../graph/index.ts'
import { slowOn } from '../testing/index.ts'
import { meantMarkdown, meantTree, treeOf } from '../text-tree/index.ts'

setDefaultTimeout(120_000)

test('what an agent answers, and what it was given, is read in a time that grows with its length', () => {
  expect(slowOn({ aboutTokens, asPlainMarkdown, blocksOf, claimsOf, factsIn, givenSources, inlineOf, nameOf, readOut, saidInWords, sentencesOf, titleLine, wordsOf })).toEqual([])
})

const MORE = ['• ', '•', '[^1]', '[^1]: a\n', '$a ', '<b>', '<li>', '<table><tr><td>', '---\n', ['---\n', 'a: b\n'], ['```markdown\n', '```\n'], ['<table>', '<tr>'], ['<a href="', 'x']] as const
const IN_ANSWERS = ['[a][b]', ['[a]: https://a.test\n', '[x][a]'], '[a [b](c) ', '[![a](b)', '(a', '\\(', '$$', '$\\a ', 'a^{', 'a~b', 'a*b*', '*a **b ', '***a ', '<a href=x>', '<b>a</b>', '<!-- ', '> > ', '> [!NOTE]\n', '- [ ] ', '&amp;', '&#', '| a | b |\n', '<https://', 'a__b'] as const
test('a text that somebody wrote freely is made ready in such a time too', () => {
  expect(slowOn({ asMeant, markdownOfHtml, notes: (text) => new Footnotes(text).all }, MORE)).toEqual([])
})
test('and so is an answer while it is written', () => {
  expect(slowOn({ blocksOf, inlineOf, soFar, wordsOf }, [...MORE, ...IN_ANSWERS])).toEqual([])
})
test('and a text on its way into another system', () => {
  expect(slowOn({ meantTree: (text) => meantTree(text), meantMarkdown: (text) => meantMarkdown(text, {}, { joinsLines: true }) }, [...MORE, ...IN_ANSWERS])).toEqual([])
})

test.each(['> ', '>', '- ', '* ', '<ul><li>', '<blockquote>', '- > '])('a model that hangs and writes only %p gets an answer out all the same', (sign) => {
  const text = `Before\n\n${sign.repeat(20_000)}after`
  expect(wordsOf(text)).toContain('after')
  const written = meantMarkdown(text)
  expect(written).toContain('after')
  expect(JSON.stringify(treeOf(written))).toBe(JSON.stringify(meantTree(text)))
})

test('a reader that looks at each sign of a run again is found, and so is one that tries every way to divide a text', () => {
  expect(slowOn({ ends: (text) => text.replace(/\.+$/, '') })[0]).toStartWith('ends: ')
  expect(slowOn({ divided: (text) => /^#[ \t]+(.*?)[ \t]*#*[ \t]*$/.test(text) })[0]).toStartWith('divided: ')
  const waits = (ms: number): void => { for (const until = performance.now() + ms; performance.now() < until;); }
  expect(slowOn({ always: () => waits(150) })[0]).toStartWith('always: ')
  expect(slowOn({ cubed: (text) => waits((text.length / 250) ** 3 * 3) })[0]).toMatch(/^cubed: 2\d ms for "" and 500 signs/)
  expect(slowOn({ refuses: () => { throw new Error('no') }, ends: (text) => text.replace(/(?<!\.)\.+$/, '') })).toEqual([])
})

test('a busy machine makes nobody slow: what takes a little longer there, and grows with its length, is not reported', () => {
  let asked = 0
  const busy = (text: string): void => { if (asked++ < 300) for (const until = performance.now() + Math.min(text.length, 1_000) / 40; performance.now() < until;); }
  expect(slowOn({ busy })).toEqual([])
  expect(asked).toBeGreaterThan(300)
})

test('a run is read as before: its whole length counts, and what stands behind it', () => {
  expect(titleLine('== Rates == ')).toBe('=== Rates ===')
  expect(givenSources('=== Rates ===\n## Berlin ##\nFrom 1 May: 14 euros.\n## #\nx').map(({ title, parts }) => [title, ...parts.map(({ place, text }) => [place, text])])).toEqual([
    ['Rates', ['Berlin', '## Berlin ##\nFrom 1 May: 14 euros.'], ['#', '## #\nx']],
  ])
  const said = 'Is it? Yes... It is "done." Then: no'
  expect(sentencesOf(said).map(({ start, end }) => said.slice(start, end))).toEqual(['Is it?', 'Yes...', 'It is "done."', 'Then: no'])
  // as Markdown says: a run of two signs does not begin what one sign ends
  expect(['``a` and b', '`a` and \\``b`', '``a`b`` and ```c'].map((text) => wordsOf(text))).toEqual(['``a` and b', 'a and `b', 'a`b and ```c'])
})
