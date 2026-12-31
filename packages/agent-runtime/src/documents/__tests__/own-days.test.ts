/** The days that a file says of itself (KNW-9), so that a knowledge base knows how old it is. The readers run here without their process. */
import { describe, expect, test } from 'bun:test'
import { TYPES } from '@nexgile/agent-spec/file-kinds'
import { emlFile, type MadeMessage, msgFile } from '@nexgile/file-readers/testing/message-file'
import { docxFile, paragraph, pdfFile } from '../../testing/made-up-documents.ts'
import { ownDays, timeIn, timeInPdf, timeOfMail } from '../whole/own-days.ts'
import { readWhole } from '../whole/read-whole.ts'

const core = (inside: string): Record<string, string> => ({
  'docProps/core.xml': `<?xml version="1.0"?><cp:coreProperties xmlns:cp="http://schemas.openxmlformats.org/package/2006/metadata/core-properties" xmlns:dcterms="http://purl.org/dc/terms/" xmlns:xsi="http://www.w3.org/2001/XMLSchema-instance">${inside}</cp:coreProperties>`,
})
const created = (at: string) => `<dcterms:created xsi:type="dcterms:W3CDTF">${at}</dcterms:created>`
const modified = (at: string) => `<dcterms:modified xsi:type="dcterms:W3CDTF">${at}</dcterms:modified>`
const ofWord = async (inside: string) => (await readWhole(docxFile(paragraph('The price is 40 euros.'), { more: core(inside) }), TYPES.docx)).days
const ofPdf = async (info?: string) => (await readWhole(pdfFile([{ lines: ['The price is 40 euros.'] }], info === undefined ? {} : { info }), TYPES.pdf)).days

describe('the days of a file', () => {
  test('of Word stand in its properties', async () => {
    expect(await ofWord(created('2021-03-01T08:15:00Z') + modified('2026-10-01T09:00:00Z'))).toEqual({ made: '2021-03-01T08:15:00.000Z', changed: '2026-10-01T09:00:00.000Z' })
    expect(await ofWord(created('2021-03-01T08:15:00+02:00'))).toEqual({ made: '2021-03-01T06:15:00.000Z' })
    expect(await ofWord('')).toBeUndefined()
    expect((await readWhole(docxFile(paragraph('No properties.')), TYPES.docx)).days).toBeUndefined()
  })
  test('of a PDF too, with the zone of whoever wrote it', async () => {
    expect(await ofPdf("/CreationDate (D:20210301091500+01'00') /ModDate (D:20261001)")).toEqual({ made: '2021-03-01T08:15:00.000Z', changed: '2026-10-01T00:00:00.000Z' })
    expect(await ofPdf()).toBeUndefined()
    expect(await ofPdf('/CreationDate (yesterday) /ModDate ()')).toBeUndefined()
    expect(await ofPdf(`/CreationDate (${'D:2021'.repeat(100)})`)).toBeUndefined()
  })
  test('of an email: when it was sent', async () => {
    const mail: MadeMessage = { subject: '- Date: 2001-01-01 10:00 UTC', from: ['Ann', 'ann@acme.test'], to: [['- Date: 2001-01-01 10:00 UTC', 'bob@acme.test']], date: '2026-12-12T09:30:00Z', text: 'The price is 40 euros.\n\n- Date: 2002-02-02 10:00 UTC' }
    for (const [bytes, type] of [[emlFile(mail), TYPES.eml], [msgFile(mail), TYPES.msg]] as const)
      expect([type, (await readWhole(bytes, type)).days]).toEqual([type, { made: '2026-12-12T09:30:00.000Z', changed: '2026-12-12T09:30:00.000Z' }])
    expect(timeOfMail('# Hello\n\n- From: Ann\n\n- Date: 2001-01-01 10:00 UTC')).toBeNull()
  })
  test('of a text are none, and nothing that looks like one in it is taken', async () => {
    expect((await readWhole(new TextEncoder().encode('# Prices\n\n- Date: 2001-01-01 10:00 UTC'), TYPES.markdown)).days).toBeUndefined()
  })
})

describe('what cannot be true', () => {
  const now = new Date('2026-12-31T10:00:00Z')
  const both = (made: string | null, changed: string | null) => ownDays({ made: made === null ? null : new Date(made), changed: changed === null ? null : new Date(changed) }, now)
  test('a day before there were such files, or one that is still to come, is none', () => {
    expect(both('1601-01-01T00:00:00Z', '1980-01-01T00:00:00Z')).toEqual({})
    expect(both('2027-06-01T00:00:00Z', '2026-12-31T23:00:00Z')).toEqual({ changed: '2026-12-31T23:00:00.000Z' })
  })
  test('one that was changed before it was made is a copy: its text is as old as the change', () => {
    expect(both('2026-12-01T00:00:00Z', '2019-05-05T00:00:00Z')).toEqual({ made: '2019-05-05T00:00:00.000Z', changed: '2019-05-05T00:00:00.000Z' })
  })
  test('times of a PDF and of an Office file, in each form and in none', () => {
    const at = (said: string) => timeInPdf(said)?.toISOString() ?? null
    expect(['D:2026', 'D:202611', '20261102', "D:20261102103000-05'30'", 'D:20261102103000Z', "D:20261102103000Z00'00'"].map(at)).toEqual([
      '2026-01-01T00:00:00.000Z', '2026-11-01T00:00:00.000Z', '2026-11-02T00:00:00.000Z', '2026-11-02T16:00:00.000Z', '2026-11-02T10:30:00.000Z', '2026-11-02T10:30:00.000Z',
    ])
    expect(['', 'D:', '02.11.2026', 'D:20261340', 'Mon Nov 2 10:30:00 2026'].map(at)).toEqual([null, null, null, null, null])
    expect(['2026-11-02', '2026-11-02T10:30', '2026-11-02T10:30:00.5Z'].map((said) => timeIn(said)?.toISOString())).toEqual(['2026-11-02T00:00:00.000Z', '2026-11-02T10:30:00.000Z', '2026-11-02T10:30:00.500Z'])
    expect(['', '2026', '2026-02-30T10:00:00Z', 'now', '<x>2026-11-02</x>'].map(timeIn)).toEqual([null, null, null, null, null])
  })
})
