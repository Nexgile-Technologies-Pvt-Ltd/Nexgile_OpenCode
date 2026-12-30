/**
 * Old Office files for the converter's tests (DRD-11), made up with LibreOffice from files of today's formats. The test
 * compares the text of each old file with the text of the file it was made from. Run it to write
 * `fixtures/old-office/` again: `bun packages/file-readers/src/testing/old-office-files.ts` (LibreOffice's
 * `soffice` must be in PATH).
 */
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { pathToFileURL } from 'node:url'
import CFB from 'cfb'
import { strToU8, zipSync, type Zippable } from 'fflate'
import { excelFile, formula } from './excel-file.ts'
import { cell, change, escaped, heading, p, run, table, wordFile } from './word-file.ts'

export const OLD_OFFICE = join(import.meta.dir, '../__tests__/fixtures', 'old-office')

/** Terms with a table, a sentence struck out and a change nobody accepted yet. */
const terms = () =>
  wordFile({
    body: [
      heading('Refunds'),
      table([
        ['Plan', 'First answer', 'Notes'],
        ['Team', '2 days', cell(p('Weekdays only.') + p('Not on public holidays.'))],
        ['Enterprise', '4 hours', 'By phone'],
      ]),
      p(run('Refunds within 14 days.', '<w:strike/>') + run(' Refunds within 30 days of the purchase.')),
      p(run('We answer within ') + change('del', '2 days') + change('ins', '5 days') + run('.')),
      p('Rücksendungen nach Zürich sind frei.'),
    ].join(''),
  })

/** Rates with a hidden sheet, a hidden row and column, and a formula. */
const rates = () =>
  excelFile({
    sheets: [
      { name: 'Rates', rows: [['Country', 'Limit', 'Internal', 'Twice'], ['France', 200, 150, formula('B2*2', 400)], ['Spain', 300, 250, formula('B3*2', 600)]], hiddenRows: [3], hiddenColumns: [[3, 3]] },
      { name: 'Rates 2025', state: 'hidden', rows: [['Country', 'Limit'], ['France', 100]] },
    ],
  })

/** Each old file by the file of today that it was made from. */
export const OLD_FILES: ReadonlyArray<{ from: string; make: () => Uint8Array; old: readonly string[] }> = [
  { from: 'terms.docx', make: terms, old: ['terms.doc', 'terms.rtf', 'terms.odt'] },
  { from: 'rates.xlsx', make: rates, old: ['rates.xls', 'rates.ods'] },
  { from: 'roadmap.pptx', make: () => new Uint8Array(readFileSync(join(OLD_OFFICE, '..', 'roadmap.pptx'))), old: ['roadmap.ppt', 'roadmap.odp'] },
]

const MANIFEST = 'urn:oasis:names:tc:opendocument:xmlns:manifest:1.0'
const OFFICE = 'xmlns:office="urn:oasis:names:tc:opendocument:xmlns:office:1.0"'
const XML = '<?xml version="1.0" encoding="UTF-8"?>\n'

/** A text document with a Basic macro that runs when it is opened and writes `target`. */
export function macroFile(target: string): Uint8Array {
  const files: Zippable = {
    mimetype: [strToU8('application/vnd.oasis.opendocument.text'), { level: 0 }],
    'content.xml': strToU8(
      `${XML}<office:document-content ${OFFICE} xmlns:text="urn:oasis:names:tc:opendocument:xmlns:text:1.0" xmlns:script="urn:oasis:names:tc:opendocument:xmlns:script:1.0" xmlns:xlink="http://www.w3.org/1999/xlink" xmlns:dom="http://www.w3.org/2001/xml-events" xmlns:ooo="http://openoffice.org/2004/office" office:version="1.3">
<office:scripts><office:event-listeners><script:event-listener script:language="ooo:script" script:event-name="dom:load" xlink:href="vnd.sun.star.script:Standard.Module1.Main?language=Basic&amp;location=document" xlink:type="simple"/></office:event-listeners></office:scripts>
<office:body><office:text><text:p>The text beside the macro.</text:p></office:text></office:body></office:document-content>`,
    ),
    'Basic/script-lc.xml': strToU8(`${XML}<library:libraries xmlns:library="http://openoffice.org/2000/library" xmlns:xlink="http://www.w3.org/1999/xlink"><library:library library:name="Standard" library:link="false"/></library:libraries>`),
    'Basic/Standard/script-lb.xml': strToU8(`${XML}<library:library xmlns:library="http://openoffice.org/2000/library" library:name="Standard" library:readonly="false" library:passwordprotected="false"><library:element library:name="Module1"/></library:library>`),
    'Basic/Standard/Module1.xml': strToU8(
      `${XML}<script:module xmlns:script="http://openoffice.org/2000/script" script:name="Module1" script:language="StarBasic">Sub Main\nf = FreeFile\nOpen &quot;${escaped(target)}&quot; For Output As #f\nPrint #f, &quot;ran&quot;\nClose #f\nEnd Sub\n</script:module>`,
    ),
    'META-INF/manifest.xml': strToU8(
      `${XML}<manifest:manifest xmlns:manifest="${MANIFEST}" manifest:version="1.3"><manifest:file-entry manifest:full-path="/" manifest:media-type="application/vnd.oasis.opendocument.text"/>${['content.xml', 'Basic/script-lc.xml', 'Basic/Standard/script-lb.xml', 'Basic/Standard/Module1.xml'].map((path) => `<manifest:file-entry manifest:full-path="${path}" manifest:media-type="text/xml"/>`).join('')}</manifest:manifest>`,
    ),
  }
  return zipSync(files)
}

/** An old file, such as `rates.xls`, with the folder in which Excel or Word keeps a macro. */
export function oldFileWithMacro(name: string): Uint8Array {
  const file = CFB.read(readFileSync(join(OLD_OFFICE, name)), { type: 'buffer' })
  CFB.utils.cfb_add(file, `${name.endsWith('.xls') ? '_VBA_PROJECT_CUR' : 'Macros'}/VBA/dir`, Buffer.from('a macro'))
  return new Uint8Array(CFB.write(file, { type: 'buffer' }) as Buffer)
}

/** A Word file with a picture that is not in it but at an address, `linked-picture.doc`; `port` is where. */
export function linkedPicture(port: number): Uint8Array {
  const file = Buffer.from(readFileSync(join(OLD_OFFICE, 'linked-picture.doc')))
  for (const encoding of ['latin1', 'utf16le'] as const) {
    const [from, to] = [LINK_PORT, port].map((n) => Buffer.from(`http://127.0.0.1:${String(n).padStart(5, '0')}/`, encoding))
    for (let at = file.indexOf(from!); at >= 0; at = file.indexOf(from!, at + 1)) to!.copy(file, at)
  }
  return new Uint8Array(file)
}
const LINK_PORT = 9_876

const linkedPictureSource = (): Uint8Array =>
  zipSync({
    mimetype: [strToU8('application/vnd.oasis.opendocument.text'), { level: 0 }],
    'content.xml': strToU8(
      `${XML}<office:document-content ${OFFICE} xmlns:text="urn:oasis:names:tc:opendocument:xmlns:text:1.0" xmlns:draw="urn:oasis:names:tc:opendocument:xmlns:drawing:1.0" xmlns:svg="urn:oasis:names:tc:opendocument:xmlns:svg-compatible:1.0" xmlns:xlink="http://www.w3.org/1999/xlink" office:version="1.3">
<office:body><office:text><text:p>The text beside the picture.<draw:frame text:anchor-type="as-char" svg:width="3cm" svg:height="2cm"><draw:image xlink:href="http://127.0.0.1:${String(LINK_PORT).padStart(5, '0')}/linked.png" xlink:type="simple" xlink:show="embed" xlink:actuate="onLoad"/></draw:frame></text:p></office:text></office:body></office:document-content>`,
    ),
    'META-INF/manifest.xml': strToU8(`${XML}<manifest:manifest xmlns:manifest="${MANIFEST}" manifest:version="1.3"><manifest:file-entry manifest:full-path="/" manifest:media-type="application/vnd.oasis.opendocument.text"/><manifest:file-entry manifest:full-path="content.xml" manifest:media-type="text/xml"/></manifest:manifest>`),
  })

if (import.meta.main) {
  const work = join(tmpdir(), `old-office-${process.pid}`)
  mkdirSync(work, { recursive: true })
  mkdirSync(OLD_OFFICE, { recursive: true })
  for (const { from, make, old } of [...OLD_FILES, { from: 'linked-picture.odt', make: linkedPictureSource, old: ['linked-picture.doc'] }]) {
    writeFileSync(join(work, from), make())
    for (const name of old) Bun.spawnSync(['soffice', `-env:UserInstallation=${pathToFileURL(join(work, 'profile'))}`, '--headless', '--convert-to', name.split('.').at(-1)!, '--outdir', OLD_OFFICE, join(work, from)])
  }
}
