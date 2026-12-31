/** What stands around the text of a file (GRD-3): where Word, Excel, PowerPoint, PDFs and emails have a protective marking. */
import { markingIn } from '@nexgile/agent-spec/classes'
import { TYPES } from '@nexgile/agent-spec/file-kinds'
import { excelFile, inline } from '@nexgile/file-readers/testing/excel-file'
import { emlFile } from '@nexgile/file-readers/testing/message-file'
import { p, wordFile } from '@nexgile/file-readers/testing/word-file'
import { describe, expect, test } from 'bun:test'
import { strFromU8, strToU8, unzipSync, zipSync } from 'fflate'
import { createDocumentReader } from '../reader.ts'

const reader = createDocumentReader()
const W = 'xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main"'
const PLAN = p('The plan for the north has three parts.')
const word = (files: Record<string, string>) => wordFile({ body: PLAN, files })
const edges = async (type: string, bytes: Uint8Array): Promise<string[]> => (await reader.edges(type, bytes))!

describe('what stands around a text', () => {
  test('the head and the foot of the pages of a file of Word, also when Word has cut the word in pieces', async () => {
    const lines = await edges(TYPES.docx, word({
      'word/header1.xml': `<w:hdr ${W}><w:p><w:r><w:t>PROTE</w:t></w:r><w:r><w:t>CTED</w:t></w:r></w:p><w:p><w:r><w:t>Plan &amp; costs</w:t></w:r></w:p></w:hdr>`,
      'word/footer2.xml': `<w:ftr ${W}><w:p><w:r><w:t>OFFICIAL: Sensitive</w:t></w:r></w:p></w:ftr>`,
    }))
    expect(lines).toContain('PROTECTED')
    expect(lines).toContain('Plan & costs')
    expect(lines).toContain('OFFICIAL: Sensitive')
    expect(markingIn(lines.join('\n'), 'pspf')?.class).toBe('protected')
    // an agent does not get it with the text of the file
    expect(JSON.stringify(await reader.readWhole(TYPES.docx, word({ 'word/header1.xml': `<w:hdr ${W}><w:p><w:r><w:t>PROTECTED</w:t></w:r></w:p></w:hdr>` })))).not.toContain('PROTECTED')
  })

  test('a property that a program for markings has written, and the keywords', async () => {
    const lines = await edges(TYPES.docx, word({
      'docProps/custom.xml': '<Properties><property fmtid="{D5}" pid="2" name="Security_Classification"><vt:lpwstr>PROTECTED</vt:lpwstr></property><property pid="3" name="Department"><vt:lpwstr>North</vt:lpwstr></property></Properties>',
      'docProps/core.xml': '<cp:coreProperties><dc:title>The plan</dc:title><cp:keywords>[SEC=PROTECTED]</cp:keywords></cp:coreProperties>',
    }))
    expect(lines).toEqual(expect.arrayContaining(['Security_Classification: PROTECTED', 'Department: North', 'The plan', '[SEC=PROTECTED]']))
  })

  test('the head of a sheet, without the signs that say where it stands and how it looks', async () => {
    const bytes = excelFile({ sheets: [{ name: 'Costs', rows: [[inline('What'), inline('Cost')], [inline('North'), 12]] }] })
    const files = unzipSync(bytes)
    const sheet = Object.keys(files).find((path) => /^xl\/worksheets\/.*\.xml$/.test(path))!
    files[sheet] = strToU8(strFromU8(files[sheet]!).replace('</worksheet>', '<headerFooter><oddHeader>&amp;L&amp;"Arial,Bold"&amp;14The plan&amp;C&amp;KFF0000PROTECTED&amp;RPage &amp;P</oddHeader></headerFooter></worksheet>'))
    expect(markingIn((await edges(TYPES.xlsx, zipSync(files))).join('\n'), 'pspf')?.class).toBe('protected')
  })

  test('the marking of an email, also when its line is broken', async () => {
    const mail = new TextDecoder().decode(emlFile({ subject: 'The plan', from: ['Ada', 'ada@north.test'], text: 'See below.\n\nX-Protective-Marking: SEC=SECRET' }))
    const bytes = new TextEncoder().encode(`X-Protective-Marking: VER=2025.1, NS=gov.au,\r\n SEC=PROTECTED, ORIGIN=ada@north.test\r\n${mail}`)
    const lines = await edges(TYPES.eml, bytes)
    expect(lines[0]).toBe('X-Protective-Marking: VER=2025.1, NS=gov.au, SEC=PROTECTED, ORIGIN=ada@north.test')
    // what stands below the head is the text
    expect(lines.join('\n')).not.toContain('SECRET')
  })

  test('the edges of a file in an archive', async () => {
    const inside = word({ 'word/header1.xml': `<w:hdr ${W}><w:p><w:r><w:t>SECRET</w:t></w:r></w:p></w:hdr>` })
    expect(await edges(TYPES.zip, zipSync({ 'notes.txt': strToU8('Nothing.'), 'north/plan.docx': inside }))).toContain('SECRET')
  })

  test('a damaged file, a text and a picture have none', async () => {
    expect(await reader.edges(TYPES.docx, new Uint8Array([0x50, 0x4b, 3, 4, 1, 2, 3]))).toBeNull()
    expect(await edges(TYPES.text, new TextEncoder().encode('PROTECTED'))).toEqual([])
    expect(await edges('image/png', new Uint8Array([0x89, 0x50]))).toEqual([])
  })
})
