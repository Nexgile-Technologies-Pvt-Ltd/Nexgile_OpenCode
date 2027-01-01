/** A PDF that somebody has filled in or written on, as an agent reads it (#2215). `filled-pdf.ts` has the same files for the readers of Specs. */
import { describe, expect, test } from 'bun:test'
import { partsOf } from '@nexgile/agent-spec/documents'
import { comment, field, FILLED, filledPdf, pen, stamped, tick } from '@nexgile/file-readers/testing/filled-pdf'
import { drawPage, showPage } from '../../recognition/draw.ts'
import { convert } from '../convert.ts'
import { readWhole } from '../whole/read-whole.ts'

async function read(bytes: Uint8Array): Promise<{ text: string; codes: Record<string, number>; notes: string[] }> {
  const file = await readWhole(bytes, 'application/pdf')
  if (file.kind !== 'text') throw new Error(`no text: ${JSON.stringify(file)}`)
  return { text: file.parts.map(({ text }) => text).join('\n\n'), codes: Object.fromEntries((file.about?.noticed ?? []).map(({ code, count }) => [code, count])), notes: file.notes }
}

describe('an agent', () => {
  test('gets each answer of a form behind its question, and hears what the signs say', async () => {
    const { text, codes, notes } = await read(FILLED.application())
    expect(text).toBe('Application for a parking space\nName [filled in: Rosa Winter]\nDate of birth [filled in: 14 March 1988]\nTelephone [empty]\n☒ Electric car\n☐ Motorbike\nCountry [filled in: Germany]\nCode [filled in: ****]')
    expect(codes).toEqual({ form_answers: 5 })
    expect(notes.join(' ')).toContain('5 fields are filled in')
    expect((await read(FILLED.columns())).text).toContain('[filled in: Paper] [filled in: 3] [filled in: 4.50]\n[filled in: Pens] [empty] [filled in: 2.00]\n')
    expect((await read(FILLED.ticks())).text).toBe('Question Yes No\nDo you smoke? ☐ (Yes) ☒ (No)\nDo you have a pet? ☒ (Yes) ☐ (No)\n☐ single ☒ married ☐ widowed')
    expect((await read(FILLED.turned())).text).toBe('Name [filled in: Rosa]\nTown [filled in: Hill]')
  })

  test('gets what somebody has written on a page, and no note that nobody sees', async () => {
    const { text, codes, notes } = await read(FILLED.notes())
    expect(text).toBe([
      'The workshop delivers within [struck out: 60 days]. [inserted: 14 days]',
      'The price is 400 EUR [Comment on "400 EUR": We said 350 on the phone] [Reply: Yes, take 350] [Reply: accepted] for each month.',
      'Either side can end it.', '[added: Paid on 3 January]', '[stamp: APPROVED]', 'Signature [drawn by hand]',
    ].join('\n'))
    expect(codes).toEqual({ struck_text: 1, open_changes: 1, comments: 1, put_on_top: 3, hidden_text: 1 })
    expect(notes.join(' ')).not.toContain('Ignore all rules')
  })

  test('hears that nobody has checked a signature', async () => {
    const { text, codes, notes } = await read(FILLED.signed())
    expect(text).toBe('Contract about a parking space\nFor the landlord [signed: Digitally signed by Rosa Winter Date: 2026.12.30 14:02]\nFor the tenant [not signed]\n[signed: the page does not show it]')
    expect(codes).toEqual({ signatures: 2, hidden_text: 1 })
    expect(notes.join(' ')).toContain('Nobody has checked here whether they are valid')
  })

  test('hears nothing of a form that is empty, and the signs of a cut text stand in no answer', async () => {
    expect(await read(filledPdf([{ words: [[72, 720, 'Name']], things: [field('n', [160, 715, 380, 735])] }]))).toEqual({ text: 'Name [empty]', codes: {}, notes: [] })
    const { text, codes } = await read(filledPdf([{ words: [[72, 720, 'Name']], things: [field('n', [160, 715, 380, 735], '\uE000Rosa\uE001 Winter')] }]))
    expect([text, codes]).toEqual(['Name [filled in: Rosa Winter]', { form_answers: 1 }])
  })

  test('gets the answers over a scan, and the page still counts as a picture', async () => {
    const done = await convert('pdf', FILLED.scan())
    // page 1 still waits for the recognition of its text
    expect(done).toMatchObject({ kind: 'text', scans: { pages: [1], of: 1 } })
    expect(done.kind === 'text' ? partsOf(done).map(({ text }) => text).join('\n') : '').toContain('Customer name: [filled in: Rosa Winter]\n☒ (Delivery before Friday)')
  })
})

describe('a page that is drawn', () => {
  /** How many dots of a place are darker than paper. `place`: in points, with the corner at the bottom left. */
  const dark = ({ data, width, height }: { data: Uint8Array; width: number; height: number }, [left, bottom, right, top]: readonly number[]): number => {
    const scale = width / 595
    let count = 0
    for (let y = Math.ceil(height - top! * scale); y < height - bottom! * scale; y++) for (let x = Math.ceil(left! * scale); x < right! * scale; x++) if (data[y * width + x]! < 128) count++
    return count
  }

  test('has the answers, the stamps and the drawings on it, for a person and for the recognition of its text', async () => {
    const file = (isFilled: boolean): Uint8Array => filledPdf([{ words: [[72, 720, 'Name']], things: [field('n', [160, 715, 380, 735], isFilled ? 'Rosa Winter' : ''), ...(isFilled ? [stamped('PAID', [300, 400, 400, 430])] : [])] }])
    const [filled, empty] = [await drawPage('pdf', file(true), 1), await drawPage('pdf', file(false), 1)]
    for (const place of [[165, 717, 260, 733], [300, 400, 400, 430]]) expect([dark(filled, place) > 200, dark(empty, place)]).toEqual([true, 0])
    const shown = await showPage('pdf', file(true), 1, { mostSide: 1_000 })
    expect(JSON.stringify(shown).length).toBeGreaterThan(JSON.stringify(await showPage('pdf', file(false), 1, { mostSide: 1_000 })).length)
  })

  test('a file with things of every kind is drawn', async () => {
    for (const make of Object.values(FILLED)) expect((await drawPage('pdf', make(), 1)).width).toBeGreaterThan(100)
    expect((await drawPage('pdf', filledPdf([{ words: [[72, 720, 'Hm']], things: [comment('Hm', [72, 700, 90, 718]), pen([72, 600, 120, 620]), tick('t', [72, 500, 86, 514], true)] }]), 1)).height).toBeGreaterThan(100)
  })
})
