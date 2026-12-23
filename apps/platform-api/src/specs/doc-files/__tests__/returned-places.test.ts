/** Where the comments and changes of a returned Word file are now (SGN-3.3): `returned-places.ts` on its own and with files. */
import { describe, expect, test } from 'bun:test'
import { join } from 'node:path'
import { parseSpecMarkdown, placedTexts, specSchema } from '@nexgile/spec-editor'
import { checkout, RETURNED_FIXTURES, sentFile } from '../../../doc-files/__tests__/returned-files.ts'
import { WordEditor } from '../../../doc-files/__tests__/word-editor.ts'
import { readReturned, type ReturnedFile } from '../../../doc-files/word-returned.ts'
import { alignBlocks, likeness } from '../../../doc-files/align.ts'
import { findWords, Places } from '../returned-places.ts'

const nodeOf = (markdown: string) => specSchema('design').nodeFromJSON(parseSpecMarkdown(markdown, 'design').doc)

/** Where each item is in `markdown`: the place, whether its words are there, and the text of the range. */
function placed(file: ReturnedFile, markdown: string, document = 1) {
  const node = nodeOf(markdown)
  const places = new Places(placedTexts(node), file, document)
  const items = file.items.map((item) => {
    const { place, range, words } = places.place(item, file.blocks)
    return { said: item.text || item.words, on: item.words, place, words, text: range ? node.textBetween(range.from, range.to, '\n', '\n') : null }
  })
  return { items, changed: places.changed, total: places.total }
}

describe('alignBlocks', () => {
  const at = (file: string, live: string) => alignBlocks([...file], [...live]).map((c) => ('same' in c ? c.same : c.between.map((gap) => gap.join('-')).join(' ')))
  test('pairs what is once in both, and its equal neighbours', () => {
    expect(at('abc', 'abc')).toEqual([0, 1, 2])
    expect(at('abc', 'xaybzc')).toEqual([1, 3, 5])
    // x is there three times: the second one stays the second
    expect(at('xaxbx', 'xaxbx')).toEqual([0, 1, 2, 3, 4])
    expect(at('xaxbx', 'xxaxbx')).toEqual([1, 2, 3, 4, 5])
  })
  test('follows blocks that moved, and looks for a changed one beside both its neighbours', () => {
    expect(at('abcdef', 'defabc')).toEqual([3, 4, 5, 0, 1, 2])
    expect(at('abcd', 'cXdaYb')).toEqual([3, 5, 0, 2])
    expect(at('abc', 'cZaY')).toEqual([2, '3-4', 0])
    expect(at('abzcd', 'cdXYabZ')).toEqual([4, 5, '6-7', 0, 1])
    expect(at('abzcd', 'XcdabZ')).toEqual([3, 4, '5-6 0-1', 1, 2])
  })
  test('says between which blocks a missing one was', () => {
    expect(at('abc', 'ac')).toEqual([0, '', 1])
    expect(at('abc', 'aBBc')).toEqual([0, '1-3', 3])
    expect(at('abc', '')).toEqual(['', '', ''])
    expect(at('', 'abc')).toEqual([])
  })
  test('gives no block of the document to two of the file', () => {
    for (const [file, live] of [['xxxx', 'xx'], ['xaxax', 'axa'], ['abab', 'ba'], ['aabbaabb', 'abab']] as const) {
      const same = at(file, live).filter((c) => typeof c === 'number')
      expect(new Set(same).size).toBe(same.length)
    }
  })
  test('is fast with ten thousand blocks', () => {
    const blocks = Array.from({ length: 10_000 }, (_, i) => (i % 3 ? `p${i}` : 'x'))
    const began = performance.now()
    alignBlocks(blocks, blocks.toSpliced(5000, 10))
    expect(performance.now() - began).toBeLessThan(1000)
  })
})

describe('findWords', () => {
  const find = (target: string, source: string, words: string, nth = 0) => {
    let from = -1
    for (let i = 0; i <= nth; i++) from = source.indexOf(words, from + 1)
    const hit = findWords(target, source, from, from + words.length)
    return hit && [hit.from, target.slice(hit.from, hit.to), hit.sure]
  }
  test('knows equal words by the text around them', () => {
    const text = 'a card, then a card, and last a card'
    expect(find(text, text, 'a card', 1)).toEqual([13, 'a card', true])
    expect(find(`Now ${text}`, text, 'a card', 1)).toEqual([17, 'a card', true])
    expect(find('first a card, then a card!', text, 'a card', 2)).toBeNull()
  })
  test('is not sure where the text around them changed', () => {
    const source = 'A session ends after 15 minutes without a click.'
    expect(find('A session ends after 20 minutes or 15 minutes without a click.', source, '15 minutes')).toEqual([35, '15 minutes', false])
    expect(find('Nobody waits 15 minutes without any reason.', source, '15 minutes')).toEqual([13, '15 minutes', false])
    // long words are known alone
    expect(find('It says "A session ends after" now.', source, 'A session ends after')).toEqual([9, 'A session ends after', false])
  })
  test('says nothing when they are gone, or could be anywhere', () => {
    expect(find('nothing here', 'on some words', 'words')).toBeNull()
    expect(find('it is an it', 'zz it yy', 'it')).toBeNull()
    expect(find('zz it was', 'the words before it and after', 'it')).toBeNull()
  })
  test('finds the place of an insertion between the same words', () => {
    const source = 'Orders placed on a Sunday leave on Monday.'
    expect(findWords(`All ${source}`, source, 25, 25)).toEqual({ from: 29, to: 29, sure: true })
    expect(findWords('Something else.', source, 25, 25)).toBeNull()
  })
})

test('likeness counts shared words, also where a language writes none', () => {
  expect(likeness('The card is charged', 'the card IS charged')).toBe(1)
  expect(likeness('The card is charged', 'Nothing of that')).toBe(0)
  expect(likeness('カード番号は保存しません', 'カード番号は保存します')).toBeGreaterThan(0.8)
  expect(likeness('', 'x')).toBe(0)
})

describe('a file', () => {
  test('LibreOffice saved: 18 of 20 comments are on their words, and the two on the contents are at their headings', async () => {
    const file = readReturned(await Bun.file(join(RETURNED_FIXTURES, 'libreoffice.docx')).bytes())
    const { items, changed } = placed(file, await checkout())
    const theirs = file.items.flatMap((item, i) => (item.kind === 'comment' && item.author !== 'Olivia Owner' ? [items[i]!] : []))
    expect(changed).toBe(0)
    expect(theirs).toHaveLength(20)
    const found = theirs.filter((i) => i.place === 'found')
    expect(found).toHaveLength(18)
    for (const item of found) expect(item.text).toBe(item.on)
    expect(theirs.filter((i) => i.place === 'unsure').map((i) => i.text).sort()).toEqual(['Checkout', 'Limits'])
  })

  test('is found again in a document that moved, and changed around the words', async () => {
    const markdown = await checkout()
    const word = new WordEditor(await sentFile({ markdown }))
    word.comment('14 days', 'thirty').comment('1 EUR', 'too small', { nth: 2 }).comment('the tax', 'which').comment('30 seconds', 'long').comment('is late', 'who')
    const [payment, delivery] = [markdown.indexOf('## Payment'), markdown.indexOf('## Delivery')]
    const now = `${markdown.slice(0, payment)}${markdown.slice(delivery)}\n${markdown.slice(payment, delivery)}`.replace('within 30 seconds', 'within about 30 seconds').replace('Who answers questions about a parcel that is late?', 'Who answers?')
    const { items } = placed(readReturned(word.save()), now)
    expect(Object.fromEntries(items.map((i) => [i.said, [i.place, i.words, i.text]]))).toEqual({
      which: ['found', true, 'the tax'],
      thirty: ['found', true, '14 days'],
      'too small': ['found', true, '1 EUR'],
      long: ['found', true, '30 seconds'],
      who: ['unsure', false, 'Do we need a paper invoice? Who answers?'],
    })
  })

  test('a comment on a deleted paragraph is gone, and a change in a changed one is unsure', async () => {
    const markdown = await checkout()
    const word = new WordEditor(await sentFile({ markdown }))
    word.comment('A parcel to an island', 'Which?').replace('three times', 'five times').replace('30 seconds', '10 seconds').insert('on a Sunday', ' or a holiday').addParagraphs('names the limit.', ['New.']).removeParagraph('The payment page')
    const now = markdown
      .replace('> A parcel to an island takes two days more. The page says so before the customer pays.\n\n', '')
      .replace('refused three times, we ask', 'refused three times, we always ask')
      .replace('does not answer within 30 seconds, we tell', 'is slow, we tell')
      .replace('An order above', 'Any order above')
    const { items } = placed(readReturned(word.save()), now)
    expect(Object.fromEntries(items.map((i) => [i.said, [i.place, i.words, i.text]]))).toEqual({
      'Which?': ['gone', false, null],
      'five times': ['unsure', true, 'three times'],
      '10 seconds': ['unsure', false, expect.stringContaining('When the bank is slow')],
      ' or a holiday': ['found', true, ''],
      'New.': ['unsure', true, expect.stringContaining('Any order above')],
      [items.find((i) => i.on.startsWith('The payment page'))!.on]: ['found', true, expect.stringContaining('The payment page shows')],
    })
  })

  test('of another document has nothing there', async () => {
    const file = readReturned(new WordEditor(await sentFile({ markdown: await checkout() })).comment('the tax', 'x').comment('PayPal opens in a window', 'y').save())
    const { items, changed, total } = placed(file, '# Another\n\nAbout something else.')
    expect(items.map((i) => i.place)).toEqual(['gone', 'gone'])
    expect(changed).toBe(total)
  })

  test('without marks is found by its text', async () => {
    const markdown = await checkout()
    const word = new WordEditor(await sentFile({ markdown })).comment('the tax', 'x').rewrite('word/document.xml', (xml) => xml.replace(/<w:bookmark(?:Start|End)[^>]*\/>/g, ''))
    expect(placed(readReturned(word.save()), markdown, 0).items).toEqual([{ said: 'x', on: 'the tax', place: 'found', words: true, text: 'the tax' }])
  })
})
