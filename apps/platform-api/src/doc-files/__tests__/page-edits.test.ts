/**
 * SRC-18 (#921): what somebody changed in the text of a published page. The pages are the ones that we write (`storage.ts`),
 * changed as a person changes them in Confluence, and what Confluence's own editor makes of them when it saves.
 */
import { describe, expect, test } from 'bun:test'
import { join } from 'node:path'
import { documentTree, parseSpecMarkdown, type SpecDocumentKind } from '@nexgile/spec-editor'
import { fileWords, translator } from '../../specs/doc-files/words.ts'
import type { PageBanner } from '../content.ts'
import { PAGE_EDIT_LIMITS, pageBlocks, pageEdits, type PageEdits } from '../page-edits.ts'
import { inMakerFolder, runMaker } from '../run-maker.ts'
import { storagePage } from '../storage.ts'

const BANNER: PageBanner = { text: 'Published from Specs, version 7.', notice: null, link: { href: 'https://app.example/o/x', text: 'Open in Specs' } }

const pageOf = (markdown: string, kind: SpecDocumentKind = 'design'): string =>
  storagePage(documentTree(parseSpecMarkdown(markdown, kind).doc), { words: fileWords(translator()), banner: BANNER, pages: new Map(), parts: { comments: [], changes: null, pictures: new Map(), links: {}, videos: new Set(), diagrams: new Map() } }).storage

/** `page` with the first `from` in it as `to`; the text must be there. */
function edited(page: string, ...changes: Array<[from: string, to: string]>): string {
  return changes.reduce((now, [from, to]) => {
    expect(now).toContain(from)
    return now.replace(from, () => to)
  }, page)
}

/** Each change in words: `30 > 45` in its paragraph, `+` and `-` for whole paragraphs. */
const told = ({ blocks, edits, more }: PageEdits) => [
  ...edits.map((e) => (e.kind === 'added' ? `${blocks[e.block] ?? ''} + ${e.as!.level ? `h${e.as!.level} ` : ''}${e.text}` : e.kind === 'removed' ? `- ${blocks[e.block]}` : `${blocks[e.block]}: ${blocks[e.block]!.slice(e.from, e.to)} > ${e.text}`)),
  ...(more > 0 ? [`${more} more`] : []),
]
const between = (page: string, ...changes: Array<[string, string]>) => told(pageEdits(page, edited(page, ...changes)))

const SHOP = pageOf('# Payments\n\nA customer pays within 30 days.\n\nReminders go out by email. The second one names a fee of 5 EUR.\n\n| Country | Days | Fee |\n| --- | --- | --- |\n| Germany | 30 | 5 EUR |\n| France | 30 | 5 EUR |\n| Italy | 60 | 5 EUR |\n\n- by card\n- by invoice\n\nThe end.')

describe('the text of a page', () => {
  test('each paragraph, line of a list and cell is a block, in the order that people read them', () => {
    expect(pageBlocks(SHOP).map((b) => b.text)).toEqual([
      'Published from Specs, version 7. Open in Specs', 'Payments', 'A customer pays within 30 days.', 'Reminders go out by email. The second one names a fee of 5 EUR.',
      'Country', 'Days', 'Fee', 'Germany', '30', '5 EUR', 'France', '30', '5 EUR', 'Italy', '60', '5 EUR', 'by card', 'by invoice', 'The end.',
    ])
    expect(pageBlocks('<h2>A</h2><p>b</p><ul><li><p>c</p></li></ul><blockquote><p>d</p></blockquote><table><tbody><tr><td>e</td></tr></tbody></table>').map((b) => [b.text, b.top, b.level])).toEqual([['A', true, 2], ['b', true, 0], ['c', false, 0], ['d', false, 0], ['e', false, 0]])
  })

  test('macros, pictures, comments in the margin and what nobody sees are no text', () => {
    const page =
      '<p>A<ac:inline-comment-marker ac:ref="1"> marked</ac:inline-comment-marker> word\u200B&nbsp;here<ac:image ac:alt="A cat"><ri:attachment ri:filename="cat.png"/></ac:image><br/>next</p><p />' +
      '<ac:structured-macro ac:name="toc"/><ac:structured-macro ac:name="recently-updated"/><ac:structured-macro ac:name="code"><ac:plain-text-body><![CDATA[let a = 1\n  < 2]]></ac:plain-text-body></ac:structured-macro>'
    expect(pageBlocks(page).map((b) => b.text)).toEqual(['A marked word here next', 'let a = 1 < 2'])
  })

  test('a page that is no storage format, or has nothing in it', () => {
    for (const page of ['', '   ', '<', '</p></p>', '<p>', '\0', '<ac:structured-macro']) expect(pageBlocks(page).length).toBeLessThanOrEqual(1)
    expect(pageEdits('', '')).toEqual({ blocks: [], edits: [], more: 0 })
    expect(told(pageEdits('', '<p>New</p>'))).toEqual([' + New'])
    expect(told(pageEdits('<p>Old</p>', ''))).toEqual(['- Old'])
  })
})

describe('a change of the text', () => {
  test('a changed number is one change, at its paragraph', () => {
    expect(between(SHOP, ['within 30 days', 'within 45 days'])).toEqual(['A customer pays within 30 days.: 30 > 45'])
  })

  test('a changed cell is one change, also among cells that say the same', () => {
    expect(between(SHOP, ['<p>France</p></td><td><p>30</p>', '<p>France</p></td><td><p>45</p>'])).toEqual(['30: 30 > 45'])
    const { edits, blocks } = pageEdits(SHOP, edited(SHOP, ['<p>France</p></td><td><p>30</p>', '<p>France</p></td><td><p>45</p>']))
    expect(blocks[edits[0]!.block - 1]).toBe('France')
    // the fee of the last row
    const last = pageEdits(SHOP, edited(SHOP, ['<p>60</p></td><td><p>5 EUR</p>', '<p>60</p></td><td><p>7 EUR</p>']))
    expect(told(last)).toEqual(['5 EUR: 5 > 7'])
    expect(last.blocks[last.edits[0]!.block - 1]).toBe('60')
  })

  test('words that were added and taken out, with their spaces', () => {
    expect(between(SHOP, ['within 30 days', 'within at most 30 days'])).toEqual(['A customer pays within 30 days.:  >  at most'])
    expect(between(SHOP, ['A customer pays', 'Today a customer pays'])).toEqual(['A customer pays within 30 days.: A > Today a'])
    expect(between(SHOP, ['pays within 30', 'pays 30'])).toEqual(['A customer pays within 30 days.:  within > '])
    expect(between(SHOP, ['A customer pays within 30 days.', 'Note: A customer pays within 30 days.'])).toEqual(['A customer pays within 30 days.:  > Note: '])
    expect(between(SHOP, ['A customer pays within', 'customer pays within'])).toEqual(['A customer pays within 30 days.: A  > '])
  })

  test('two changes in a paragraph are two, and one when a word lies between them', () => {
    expect(between(SHOP, ['go out by email', 'go out by letter'], ['of 5 EUR', 'of 9 EUR'])).toEqual([
      'Reminders go out by email. The second one names a fee of 5 EUR.: email. > letter.', 'Reminders go out by email. The second one names a fee of 5 EUR.: 5 > 9',
    ])
    expect(between(SHOP, ['pays within 30 days', 'paid within 45 days'])).toEqual(['A customer pays within 30 days.: pays within 30 > paid within 45'])
  })

  test('many changes in a paragraph are one', () => {
    const words = Array.from({ length: 60 }, (_, i) => `w${i}`)
    const now = words.map((w, i) => (i % 6 === 3 ? `n${i}` : w))
    expect(pageEdits(`<p>${words.join(' ')}</p>`, `<p>${now.join(' ')}</p>`).edits).toHaveLength(1)
    const few = words.map((w, i) => (i % 12 === 3 ? `n${i}` : w))
    expect(pageEdits(`<p>${words.join(' ')}</p>`, `<p>${few.join(' ')}</p>`).edits).toHaveLength(5)
  })

  test('a paragraph that was written anew, taken out, or added', () => {
    expect(between(SHOP, ['A customer pays within 30 days.', 'Nobody has to do anything here'])).toEqual(['A customer pays within 30 days.: A customer pays within 30 days. > Nobody has to do anything here'])
    expect(between(SHOP, ['<p>A customer pays within 30 days.</p>', ''])).toEqual(['- A customer pays within 30 days.'])
    expect(between(SHOP, ['<p>A customer pays within 30 days.</p>', '<p>A customer pays within 30 days.</p><h2>Cash</h2><p>Nobody pays cash.</p>'])).toEqual(['A customer pays within 30 days. + h2 Cash', 'A customer pays within 30 days. + Nobody pays cash.'])
    expect(between(SHOP, ['<li><p>by card</p></li>', '<li><p>by card</p></li><li><p>by cheque</p></li>'])).toEqual(['by card + by cheque'])
    // before everything else
    expect(told(pageEdits('<p>One</p>', '<p>Zero</p><p>One</p>'))).toEqual([' + Zero'])
  })

  test('one that shares only a word or two with the old one is another paragraph, told as one change', () => {
    const page = '<p>First.</p><p>A refund is paid within 5 days, to the same card.</p><p>Last.</p>'
    expect(between(page, ['<p>A refund is paid within 5 days, to the same card.</p>', '<p>Nobody pays for the parcel.</p><p>Not in July.</p>'])).toEqual([
      'A refund is paid within 5 days, to the same card.: A refund is paid within 5 days, to the same card. > Nobody pays for the parcel.',
      'A refund is paid within 5 days, to the same card. + Not in July.',
    ])
    // paragraphs in the place of a table are new ones, and not what its cells say now
    expect(between('<p>First.</p><p>Second.</p><table><tbody><tr><td>Austria</td><td>14</td></tr></tbody></table><p>Last.</p>', ['<p>Second.</p>', '<p>Changed!</p>'], ['<table><tbody><tr><td>Austria</td><td>14</td></tr></tbody></table>', '<p>Everywhere two weeks</p><p>Or three</p>'])).toEqual([
      'Second.: Second. > Changed!', '- Austria', '- 14', '14 + Everywhere two weeks', '14 + Or three',
    ])
    // cut short, most of what is left was there before
    expect(between(page, ['A refund is paid within 5 days, to the same card.', 'A refund is paid.'])).toEqual(['A refund is paid within 5 days, to the same card.: paid within 5 days, to the same card. > paid.'])
  })

  test('a changed paragraph beside new ones and beside ones that are gone', () => {
    expect(between(SHOP, ['<p>A customer pays within 30 days.</p>', '<p>First of all.</p><p>A customer pays within 45 days.</p>'])).toEqual(['Payments + First of all.', 'A customer pays within 30 days.: 30 > 45'])
    expect(between(SHOP, ['<p>A customer pays within 30 days.</p><p>Reminders go out by email. The second one names a fee of 5 EUR.</p>', '<p>Reminders go out by email. The second one names a fee of 9 EUR.</p>'])).toEqual([
      '- A customer pays within 30 days.', 'Reminders go out by email. The second one names a fee of 5 EUR.: 5 > 9',
    ])
  })

  test('scripts without spaces, and signs of two halves', () => {
    expect(told(pageEdits('<p>支払いは30日以内です。</p>', '<p>支払いは45日以内です。</p>'))).toEqual(['支払いは30日以内です。: 30 > 45'])
    expect(told(pageEdits('<p>จ่ายภายใน 30 วัน</p>', '<p>จ่ายภายใน 45 วัน</p>'))).toEqual(['จ่ายภายใน 30 วัน: 30 > 45'])
    expect(told(pageEdits('<p>Pay 👍 now</p>', '<p>Pay 👎🏽 now</p>'))).toEqual(['Pay 👍 now: 👍 > 👎🏽'])
    expect(told(pageEdits('<p>הלקוח משלם תוך 30 ימים</p>', '<p>הלקוח משלם תוך 45 ימים</p>'))).toEqual(['הלקוח משלם תוך 30 ימים: 30 > 45'])
  })
})

describe('what is no change of the text', () => {
  const same = (...changes: Array<[string, string]>) => expect(between(SHOP, ...changes)).toEqual([])

  test('another look, another macro around it, a picture, other white space', () => {
    same(['within 30 days', 'within <strong>30</strong> <u>da</u>ys'])
    same(['<p>A customer pays within 30 days.</p>', '<ac:structured-macro ac:name="warning"><ac:rich-text-body><p>A customer pays within 30 days.</p></ac:rich-text-body></ac:structured-macro>'])
    same(['<p>A customer pays within 30 days.</p>', '<h2>A customer pays  within\n30&nbsp;days.</h2><p> </p><p><ac:image><ri:attachment ri:filename="x.png"/></ac:image></p>'])
    same(['<h1>Payments</h1>', '<ac:structured-macro ac:name="toc"/><h1>Payments</h1><hr/>'])
    same(['<table>', '<table data-layout="wide"><colgroup><col style="width: 40.0px;"/></colgroup>'])
    same(['<ul>', '<ol>'], ['</ul>', '</ol>'])
  })

  test('a paragraph that was moved, split in two, or joined with the next', () => {
    same(['<p>A customer pays within 30 days.</p>', ''], ['<p>The end.</p>', '<p>The end.</p><p>A customer pays within 30 days.</p>'])
    same(['by email. The second', 'by email.</p><p>The second'])
    same(['30 days.</p><p>Reminders', '30 days. Reminders'])
    // a row that moved
    const row = '<tr><td><p>Italy</p></td><td><p>60</p></td><td><p>5 EUR</p></td></tr>'
    const first = '<tr><td><p>Germany</p></td><td><p>30</p></td><td><p>5 EUR</p></td></tr>'
    same([row, ''], [first, `${row}${first}`])
  })

  test('only what changed in a paragraph that was moved, split or joined as well', () => {
    expect(between(SHOP, ['<p>A customer pays within 30 days.</p>', ''], ['<p>The end.</p>', '<p>The end.</p><p>A customer pays within 45 days.</p>'])).toEqual(['A customer pays within 30 days.: 30 > 45'])
    expect(between(SHOP, ['by email. The second one names a fee of 5', 'by letter.</p><p>The second one names a fee of 9'])).toEqual([
      'Reminders go out by email. The second one names a fee of 5 EUR.: email. > letter.', 'Reminders go out by email. The second one names a fee of 5 EUR.: 5 > 9',
    ])
    expect(between(SHOP, ['30 days.</p><p>Reminders go out', '45 days. Reminders go'])).toEqual(['A customer pays within 30 days.: 30 > 45', 'Reminders go out by email. The second one names a fee of 5 EUR.:  out > '])
  })
})

describe('many changes', () => {
  test('are told up to a number, and the rest is counted', () => {
    const page = (word: string) => Array.from({ length: 300 }, (_, i) => `<p>Paragraph ${i} says ${word}.</p>`).join('')
    const all = pageEdits(page('this'), page('that'))
    expect([all.edits.length, all.more]).toEqual([PAGE_EDIT_LIMITS.edits, 300 - PAGE_EDIT_LIMITS.edits])
    expect(told(pageEdits('<p>a</p>', `<p>a</p><p>${'x'.repeat(PAGE_EDIT_LIMITS.textChars + 1)}</p>`))).toEqual(['1 more'])
  })

  test('a text that has nothing in common with the page any more is counted, and takes no time', () => {
    const other = (word: string, n: number) => Array.from({ length: n }, (_, i) => `<p>${Array.from({ length: 30 }, (_, k) => `${word}${i}x${k}`).join(' ')}</p>`).join('')
    const start = performance.now()
    expect(pageEdits(other('a', 1000), other('b', 900))).toMatchObject({ edits: [], more: 1000 })
    expect(performance.now() - start).toBeLessThan(5000)
  })

  test('what is told, put into the published text, is the text that is there now', () => {
    // a small generator of its own, so that a failure comes again
    let seed = 7
    const random = (n: number) => (seed = (seed * 1103515245 + 12345) % 2147483648) % n
    const word = () => ['pay', 'card', 'day', 'fee', 'mail', '30', '45', 'EUR', 'the', 'a'][random(10)]!
    const paragraph = () => Array.from({ length: 1 + random(12) }, word).join(' ')
    for (let round = 0; round < 400; round++) {
      const before = Array.from({ length: 1 + random(8) }, paragraph)
      const after = before.flatMap((p): string[] => {
        const words = p.split(' ')
        switch (random(8)) {
          case 0:
            return []
          case 1:
            return [p, paragraph()]
          case 2:
            return [words.toSpliced(random(words.length), random(3), word()).join(' ')]
          case 3:
            return words.length > 1 ? [words.slice(0, 1).join(' '), words.slice(1).join(' ')] : [p]
          default:
            return [p]
        }
      })
      const html = (list: string[]) => list.map((p) => `<p>${p}</p>`).join('')
      const { blocks, edits, more } = pageEdits(html(before), html(after))
      expect([blocks, more]).toEqual([before, 0])
      const out = blocks.flatMap((text, block) => {
        const mine = edits.filter((e) => e.block === block)
        const inside = mine.filter((e) => e.kind !== 'added').sort((x, y) => y.from - x.from)
        // no two changes are at the same characters
        inside.reduce((end, e) => (expect(e.to).toBeLessThanOrEqual(end), e.from), text.length)
        return [inside.reduce((now, e) => now.slice(0, e.from) + e.text + now.slice(e.to), text), ...mine.filter((e) => e.kind === 'added').map((e) => e.text)]
      })
      const words = (list: readonly string[]) => [...edits.filter((e) => e.block === -1).map((e) => e.text), ...list].join(' ').split(' ').filter(Boolean).sort()
      expect(words(out)).toEqual(after.join(' ').split(' ').filter(Boolean).sort())
    }
  })
})

test('the file maker compares two pages of its folder', async () => {
  await inMakerFolder(async (folder) => {
    await Bun.write(join(folder, 'published'), SHOP)
    await Bun.write(join(folder, 'now'), edited(SHOP, ['within 30 days', 'within 45 days']))
    expect(await runMaker<true>(folder, 'edits')).toEqual({ ok: true })
    expect(told((await Bun.file(join(folder, 'out')).json()) as PageEdits)).toEqual(['A customer pays within 30 days.: 30 > 45'])
  })
})
