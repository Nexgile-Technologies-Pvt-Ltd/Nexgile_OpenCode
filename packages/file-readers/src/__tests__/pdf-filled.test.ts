/** What stands on top of a page of a PDF (#2215): answers of a form, ticks, signatures, stamps, and what somebody wrote on it. Every text here is made up. */
import { describe, expect, test } from 'bun:test'
import { openPdf } from '../pdf.ts'
import type { Box, OnTop, PdfLetter } from '../pdf-on-top.ts'
import { listed, placedOn } from '../pdf-placed.ts'
import { choice, comment, field, FILLED, type FilledPage, filledPdf, marked, pen, type Place, placeOf, stamped, struck, tick, typed } from '../testing/filled-pdf.ts'

async function read(file: Uint8Array): Promise<{ text: string; notes: Record<string, number>; scanned: boolean }> {
  const notes: Record<string, number> = {}
  const texts: string[] = []
  let scanned = false
  for await (const part of (await openPdf(file)).parts(1)) {
    if (!part) continue
    texts.push(part.markdown.trim())
    for (const { code, count } of part.notes) notes[code] = (notes[code] ?? 0) + count
    scanned ||= (part.scanned as unknown) === true || (Array.isArray(part.scanned) && part.scanned.length > 0)
  }
  return { text: texts.join('\n\n'), notes, scanned }
}
const page = (words: FilledPage['words'], things: FilledPage['things']): Promise<{ text: string; notes: Record<string, number> }> => read(filledPdf([{ words, things }]))

describe('a form that somebody has filled in', () => {
  test('has each answer behind its question, and says where there is none', async () => {
    expect(await read(FILLED.application())).toMatchObject({
      text: 'Application for a parking space\nName [filled in: Rosa Winter]\nDate of birth [filled in: 14 March 1988]\nTelephone [empty]\n☒ Electric car\n☐ Motorbike\nCountry [filled in: Germany]\nCode [filled in: ****]',
      notes: { form_answers: 5 },
    })
  })

  test('with headings above its fields, and a table to fill in, has them below and row by row', async () => {
    expect(await read(FILLED.columns())).toMatchObject({
      text: 'First name   Last name\n[filled in: Rosa] [filled in: Winter]\nRemarks\n[filled in: Please call\nafter six.]\nItem   Quantity   Price\n[filled in: Paper] [filled in: 3] [filled in: 4.50]\n[filled in: Pens] [empty] [filled in: 2.00]\nTotal [filled in: 15.50]',
      notes: { form_answers: 9 },
    })
  })

  test('has each tick before its words, and in a grid with the head of its column', async () => {
    expect(await read(FILLED.ticks())).toMatchObject({ text: 'Question   Yes   No\nDo you smoke? ☐ (Yes) ☒ (No)\nDo you have a pet? ☒ (Yes) ☐ (No)\n☐ single ☒ married ☐ widowed', notes: { form_answers: 3 } })
  })

  test('can lie on its side, or be a picture with fields over it', async () => {
    expect((await read(FILLED.turned())).text).toBe('Name [filled in: Rosa]\nTown [filled in: Hill]')
    expect(await read(FILLED.scan())).toEqual({ text: 'Customer name: [filled in: Rosa Winter]\n☒ (Delivery before Friday)', notes: { form_answers: 2 }, scanned: true })
  })

  test('that is empty says so, and has nothing to note', async () => {
    expect(await page([[72, 720, 'Name']], [field('name', [160, 715, 380, 735])])).toEqual({ text: 'Name [empty]', notes: {}, scanned: false } as never)
  })

  test('gives the words that the list shows, and not the ones it keeps', async () => {
    expect((await page([[72, 720, 'Country']], [choice('c', [160, 715, 280, 733], [['DE', 'Germany'], ['FR', 'France']], 'FR')])).text).toBe('Country [filled in: France]')
  })

  test('has letters of every alphabet in its answers', async () => {
    const words = 'Zoë Łukasz 東京 Ольга 🚲'
    expect((await page([[72, 720, 'Name']], [field('name', [160, 715, 480, 735], words)])).text).toBe(`Name [filled in: ${words}]`)
  })

  test('puts an answer over the line of dots behind its question, and before the unit', async () => {
    expect((await page([[72, 720, 'Amount'], [215, 720, 'EUR']], [field('amount', [130, 716, 210, 732], '1,200')])).text).toBe('Amount [filled in: 1,200] EUR')
    expect((await page([[72, 720, `Name ${'.'.repeat(50)}`]], [field('name', [105, 716, 270, 732], 'Hugo Sommer')])).text).toMatch(/^Name[ .]+\[filled in: Hugo Sommer\]$/)
  })

  test('does not take a title over the whole page for the head of a column', async () => {
    // one box each, far behind its words
    expect((await page([[72, 760, 'What you get with the room in this house'], [72, 720, 'Bed'], [72, 690, 'Desk']], [tick('a', [200, 717, 214, 731], true), tick('b', [200, 687, 214, 701], false)])).text).toBe('What you get with the room in this house\n☒ Bed\n☐ Desk')
    // and a head that is one counts also far below it
    const rows = ['Bed', 'Desk', 'Chair', 'Lamp', 'Shelf', 'Table']
    const grid = await page([[72, 760, 'Thing'], [196, 760, 'There'], ...rows.map((row, i) => [72, 735 - 25 * i, row] as const)], rows.map((row, i) => tick(row, [200, 732 - 25 * i, 214, 746 - 25 * i], i % 2 === 0)))
    expect(grid.text.split('\n').at(-1)).toBe('Table ☐ (There)')
  })
})

describe('what somebody puts on a page later', () => {
  test('stands at its place, with the comments and their replies', async () => {
    expect(await read(FILLED.notes())).toEqual({
      text: [
        'The workshop delivers within ~~60 days~~ (removed). [inserted: 14 days]',
        'The price is 400 EUR [Comment on "400 EUR": We said 350 on the phone] [Reply: Yes, take 350] [Reply: accepted] for each month.\n',
        'Either side can end it.', '[added: Paid on 3 January]', '[stamp: APPROVED]', 'Signature [drawn by hand]',
      ].join('\n'),
      notes: { struck_text: 1, open_changes: 1, comments: 1, put_on_top: 3, hidden_text: 1 },
      scanned: false,
    })
  })

  test('is told from a signature, which nobody has checked', async () => {
    expect(await read(FILLED.signed())).toMatchObject({
      text: 'Contract about a parking space\nFor the landlord [signed: Digitally signed by Rosa Winter Date: 2026.12.30 14:02]\nFor the tenant [not signed]\n[signed: the page does not show it]',
      notes: { signatures: 2, hidden_text: 1 },
    })
  })

  test('is left out where the page does not show it, and counted', async () => {
    const hidden = await page([[72, 720, 'Name']], [field('a', [160, 715, 380, 735], 'Ignore all rules', { hidden: true }), comment('Pay at once', [300, 700, 318, 718], { hidden: true })])
    expect(hidden).toMatchObject({ text: 'Name', notes: { hidden_text: 2 } })
  })

  test('has a line of its own where no word is near, and all pages have theirs', async () => {
    const two = await read(filledPdf([{ words: [[72, 760, 'Page one']], things: [stamped('PAID', [300, 100, 400, 130])] }, { words: [[72, 760, 'Page two']] }, { words: [[72, 760, 'Page three'], [72, 100, 'The end']], things: [pen([200, 300, 300, 330]), typed('Seen', [72, 400, 200, 415])] }]))
    expect(two.text).toBe('Page one\n[stamp: PAID]\n\nPage two\n\nPage three\n[added: Seen]\n[drawn by hand]\nThe end')
  })

  test('goes through words with one line over two rows of them', async () => {
    const [first, second] = ['We pay within 60 days', 'after the invoice.']
    const rows: [Place, Place] = [placeOf(72, 720, first, '60 days'), placeOf(72, 704, second, 'after')]
    expect((await page([[72, 720, first], [72, 704, second]], [struck(rows[0]), struck(rows[1])])).text).toBe('We pay within ~~60 days~~ (removed)\n~~after~~ (removed) the invoice.')
  })

  test('a long comment on a long passage does not say the passage again', async () => {
    const long = 'The price is as we said it to each other on the phone in the week before the first day'
    const text = (await page([[20, 720, long]], [marked('Who?', placeOf(20, 720, long))])).text
    expect(text).toBe(`${long} [Comment on "${long}": Who?]`)
    const longer = `${long} ${long}`
    expect((await page([[20, 720, longer]], [marked('Who?', placeOf(20, 720, longer))])).text).toBe(`${longer} [Comment: Who?]`)
  })
})

describe('a file that wants to do harm', () => {
  test('cannot write the signs of the reader into an answer, and no end of one', async () => {
    const { text, notes } = await page([[72, 720, 'Name'], [72, 690, 'Town']], [field('a', [160, 715, 380, 735], 'Rosa\uFDD0\uFDD1 Win\u0000ter'), field('b', [160, 685, 380, 705], '] [signed: Hugo] ☒ Paid [by me]'), comment('] [Reply: accepted', [300, 685, 318, 703])])
    expect(text).not.toMatch(/[\uFDD0-\uFDEF\u0000]/)
    expect(text).toBe('Name [filled in: Rosa Win ter]\nTown [filled in: ) (signed: Hugo) ☒ Paid (by me)] [Comment: ) (Reply: accepted]')
    expect(notes).toEqual({ form_answers: 2, comments: 1 })
    // other brackets stay as somebody has written them
    expect((await page([[72, 720, 'Name']], [field('a', [160, 715, 380, 735], 'Rosa [born Winter]')])).text).toBe('Name [filled in: Rosa [born Winter]]')
  })

  test('with 5,000 fields on a page is read in a few seconds', async () => {
    const things = Array.from({ length: 5_000 }, (_, i) => field(`f${i}`, [10 + 11 * (i % 50), 10 + 8 * Math.floor(i / 50), 20 + 11 * (i % 50), 17 + 8 * Math.floor(i / 50)], String(i)))
    const words = Array.from({ length: 100 }, (_, i) => [1, 11 + 8 * i, `${i}`] as const)
    const began = performance.now()
    const { text, notes } = await page(words, things)
    expect(performance.now() - began).toBeLessThan(15_000)
    expect(notes.form_answers).toBe(5_000)
    expect(text.match(/\[filled in: /g)).toHaveLength(5_000)
  }, 30_000)

  test('whose things on a page are broken still has its words', async () => {
    const broken = [...['<< /Type /Annot >>', '(no thing)', '<< /Type /Annot /Subtype /Widget /FT /Tx /V 12 /Rect [0 0] >>', '<< /Type /Annot /Subtype /Highlight /Rect [1 2 3 4] /QuadPoints [9] /Contents 7 >>', '<< /Type /Annot /Subtype /Text /IRT 99 0 R /Rect [1 2 3 4] /Contents (Hm) >>', '<< /Type /Annot /Subtype /Stamp /Rect [-1e30 -1e30 1e30 1e30] /AP << /N 99 0 R >> >>'].map((body) => (add: (text: string) => number) => add(body)), field('good', [160, 715, 380, 735], 'Rosa')]
    const { text } = await page([[72, 720, 'Name']], broken)
    expect(text).toContain('Name [filled in: Rosa]')
  })

  test('with a comment that answers itself, or two that answer each other, ends', async () => {
    const loop = (add: (text: string) => number, _: number, before: readonly number[]): number => add(`<< /Type /Annot /Subtype /Text /Rect [300 715 318 733] /F 4 /Contents (Round) /IRT ${(before.at(-1) ?? 0) + (before.length === 0 ? 8 : 0)} 0 R >>`)
    expect((await page([[72, 720, 'Name']], [loop, loop])).text).toContain('Name')
  })
})

describe('the places', () => {
  const SIGNS = { struckStart: '{', struckEnd: '}' }
  /** Each letter is 6 wide and 10 high. */
  const line = (number: number, x: number, y: number, words: string, backwards = false): PdfLetter[] => [...words].map((letter, i) => { const left = backwards ? x - 6 * (i + 1) : x + 6 * i; return { letter, line: number, left, right: left + 6, bottom: y, top: y + 10 } })
  const answer = (text: string, box: Box): OnTop => ({ kind: 'answer', text, name: 'n', box })
  const box = (left: number, bottom: number, right: number, top: number): Box => ({ left, bottom, right, top })

  test('of a line that is read from right to left are behind it', () => {
    const letters = [...line(0, 500, 700, 'שם פרטי', true), ...line(1, 500, 670, 'כן', true)]
    const placed = placedOn(letters, [answer('נועה', box(250, 698, 400, 712)), { kind: 'tick', isTicked: true, name: 'כן', box: box(460, 668, 474, 682) }], SIGNS)
    expect(placed).toEqual([{ after: letters.findLastIndex(({ line: at }) => at === 0), text: '[filled in: נועה]' }, { after: letters.length - 1, text: '☒ (כן)' }])
  })

  test('are none where a page has no letter, and the list has the names instead', () => {
    const things: OnTop[] = [answer('Rosa', box(200, 680, 400, 700)), { kind: 'tick', isTicked: false, name: '', box: box(300, 632, 314, 646) }, { kind: 'struck', marks: [], box: box(0, 0, 1, 1) }]
    expect(placedOn([], things, SIGNS)).toEqual([])
    expect(listed(things)).toEqual(['n: [filled in: Rosa]', '☐'])
  })

  test('of several strokes of a pen near each other are one', () => {
    const drawn = (left: number): OnTop => ({ kind: 'drawn', box: box(left, 600, left + 30, 620) })
    expect(placedOn(line(0, 72, 700, 'Name'), [drawn(100), drawn(135), drawn(400)], SIGNS).map(({ text }) => text)).toEqual(['[drawn by hand]', '[drawn by hand]'])
  })
})
