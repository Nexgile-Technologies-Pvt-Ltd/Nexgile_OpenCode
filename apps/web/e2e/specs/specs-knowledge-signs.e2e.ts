/**
 * Ticks and crosses in the files of Knowledge (#2215), on the local stack. Word, Excel, PowerPoint and PDF keep them as letters in a font of signs: a tick is "ü"
 * in Wingdings. Whoever reads the text of such a file, or finds it by a search, sees the sign, as in the program that wrote it.
 */
import { expectNoSeriousViolations } from '../support/axe.ts'
import { type CellXml, excelFile } from '../../../../packages/file-readers/src/testing/excel-file.ts'
import { paragraph, powerPointFile, run as slideRun, table as slideTable, title } from '../../../../packages/file-readers/src/testing/powerpoint-file.ts'
import { beside, signsPdf } from '../../../../packages/file-readers/src/testing/signs-pdf.ts'
import { p, run, table, wordFile } from '../../../../packages/file-readers/src/testing/word-file.ts'
import { expectStatus, panel, readText, searchFor } from './support/knowledge-page.ts'
import { createProject, expect, openShown, specsPaths, test } from './support/specs-fixtures.ts'

const WINGDINGS = 'Wingdings'
const inWord = (letter: string) => p(run(letter, `<w:rFonts w:ascii="${WINGDINGS}" w:hAnsi="${WINGDINGS}"/>`))
const inSlide = (letter: string): [string, string] => ['', paragraph(slideRun(letter, '', `<a:latin typeface="${WINGDINGS}"/>`))]
const inCell = (text: string): CellXml => ({ attributes: 's="1" t="inlineStr"', inside: `<is><t>${text}</t></is>` })
const inPdf = (letter: string) => ({ text: letter, font: 'ABCDEF+Wingdings-Regular', says: 'silent' as const })
const STYLES = `<styleSheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main"><fonts count="2"><font><name val="Calibri"/></font><font><name val="${WINGDINGS}"/></font></fonts><fills count="1"><fill/></fills><cellXfs count="2"><xf fontId="0"/><xf fontId="1"/></cellXfs></styleSheet>`

const FILES: Record<string, { bytes: Uint8Array; says: RegExp[] }> = {
  'Packages.docx': { bytes: wordFile({ body: table([['Part', 'Basic', 'Premium'], ['Support at night', inWord('û'), inWord('ü')]]) }), says: [/Support at night\W*✗\W*✓/] },
  'Rights.xlsx': { bytes: excelFile({ sheets: [{ name: 'Rights', rows: [['Role', 'May read', 'May delete'], ['Warehouse clerk', inCell('ü'), inCell('û')]] }], files: { 'xl/styles.xml': STYLES } }), says: [/Warehouse clerk\W*✓\W*✗/] },
  'Offer.pptx': { bytes: powerPointFile({ slides: [{ shapes: [title('Offer'), slideTable([1, 3, 8, 2], [['Part', 'Basic', 'Premium'], ['Spare lamp', inSlide('û'), inSlide('ü')]])] }] }), says: [/Spare lamp\W*✗\W*✓/] },
  'Order form.pdf': {
    bytes: signsPdf([[beside(60, { text: 'Delivery: ' }, inPdf('þ'), { text: ' Express  ' }, inPdf('¨'), { text: ' Standard' }), beside(60, inPdf('§'), { text: ' Ring at the gate' })]]),
    says: [/Delivery: ☑ Express\s+☐ Standard/, /Ring at the gate/],
  },
}

test('a tick in Word, Excel, PowerPoint and PDF is a tick in the text and in what a search finds', async ({ page, browser, specsTeam }) => {
  test.setTimeout(180_000)
  const team = await specsTeam(browser, [])
  const project = await createProject(team, { name: 'Packages of March', key: 'PAK' })
  await openShown(page, team, `${specsPaths.project(team.orgSlug, project.key)}/knowledge`, panel(page))
  await page.locator('[data-knowledge-file-input]').setInputFiles(Object.entries(FILES).map(([name, { bytes }]) => ({ name, mimeType: '', buffer: Buffer.from(bytes) })))
  for (const name of Object.keys(FILES)) await expectStatus(page, name, 'ready', 60_000)

  for (const [name, { says }] of Object.entries(FILES)) {
    await readText(page, name)
    // a PDF shows its pages first
    if (name.endsWith('.pdf')) await page.locator('[data-knowledge-text-toggle]').click()
    const text = page.locator('[data-knowledge-text]')
    for (const one of says) await expect(text).toContainText(one)
    await expect(text).not.toContainText(/[üûþ\ue000-\uf8ff]/)
    await page.screenshot({ path: test.info().outputPath(`${name.replace(/\W+/g, '-')}.png`) })
  }
  await expectNoSeriousViolations(page)

  await openShown(page, team, `${specsPaths.project(team.orgSlug, project.key)}/knowledge`, panel(page))
  for (const [words, sign] of [['Support at night', '✗'], ['Warehouse clerk', '✓'], ['Delivery', '☑ Express']] as const) {
    await searchFor(page, words)
    await expect(panel(page).locator('[data-knowledge-hit]').first()).toContainText(sign)
  }
  await page.screenshot({ path: test.info().outputPath('found.png') })
})
