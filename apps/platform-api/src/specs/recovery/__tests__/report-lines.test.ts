/** WHL-5: a sentence of the tree as a line of the report (report-lines.ts). */
import { describe, expect, test } from 'bun:test'
import { foldersToName } from '../report.ts'
import { withoutFiles } from '../report-lines.ts'

describe('the files that a sentence names at its end', () => {
  test.each([
    ['The code adds 19 euros even when the parcel is free. (07-delivery.md; services/basket/src/delivery-price.ts)', 'The code adds 19 euros even when the parcel is free.', '07-delivery.md, services/basket/src/delivery-price.ts'],
    ['Nobody says it (12-follow-an-order.md).', 'Nobody says it', '12-follow-an-order.md'],
    ['Zwei Quellen sagen es. (Handbuch Über uns.docx, src/preis.kt)', 'Zwei Quellen sagen es.', 'Handbuch Über uns.docx, src/preis.kt'],
    ['Two\n lines. ( a.md ;b.ts )', 'Two lines.', 'a.md, b.ts'],
  ])('%s', (sentence, text, files) => expect(withoutFiles(sentence)).toEqual({ text, files: files.split(', ') }))

  test.each([
    'The shop takes it back within 14 days (30 in the app).',
    'Only on Mondays (see Order.md for the rest of it, and ask Kim)',
    'It costs 4.95 euros (without tax, 4.16)',
    'config.json says 50 euros',
    '(07-delivery.md)',
    'Open (a.md; ) and more',
    '',
  ])('a remark in brackets stays: %s', (sentence) => expect(withoutFiles(sentence)).toEqual({ text: sentence, files: [] }))

  test('a very long sentence takes no time', () => {
    const from = performance.now()
    for (const s of [`x (${'a.md; '.repeat(20_000)}`, `${'(a '.repeat(20_000)}b.md)`, `x (${'a.'.repeat(20_000)}md)`]) withoutFiles(s)
    expect(performance.now() - from).toBeLessThan(500)
  })
})

test('what was left out names folders, and not the top of the repository (WLK-2)', () => {
  expect(foldersToName(['/', 'scripts/', 'tools/'])).toEqual(['scripts/', 'tools/'])
  expect(foldersToName(['/'])).toEqual([])
})
