/**
 * How long a step waits for the rows of a large Excel file, and how much memory their reader takes (FIL-3). The file is made up: 200,000 rows with
 * eight columns, of which five are wanted, with texts that are there once and texts that are there often, days, amounts and numbers as text.
 *
 *     bun packages/agent-runtime/bench/rows-of-excel.ts [rows]
 *
 * It ends with 1 when it takes more than 20 s or 600 MB. On 2026-12-28, with 4 cores of a cloud machine: see `docs/agents/reshape-data.md`.
 */
import { fileURLToPath } from 'node:url'
import type { RowsRead } from '@nexgile/agent-spec/data-step'
import type { FileTable } from '@nexgile/agent-spec/schema'
import { strToU8, zipSync } from 'fflate'

const [MOST_SECONDS, MOST_MB] = [20, 600]
const count = Number(process.argv[2] ?? 200_000)

const HEADINGS = ['Order', 'Part number', 'Description', 'Pieces', 'Price', 'Needed by', 'Plant', 'Remark']
const PLANTS = ['Kiel', 'Ulm', 'Bonn']
/** The same cells in every run: nothing here is random. */
function workbook(): Uint8Array {
  const strings = new Map<string, number>()
  const text = (ref: string, value: string) => `<c r="${ref}" t="s"><v>${strings.get(value) ?? strings.set(value, strings.size).size - 1}</v></c>`
  const rows = [`<row r="1">${HEADINGS.map((heading, column) => text(`${String.fromCharCode(65 + column)}1`, heading)).join('')}</row>`]
  for (let i = 0; i < count; i++) {
    const r = i + 2
    const cells = [
      text(`A${r}`, `ORD-${i}`), text(`B${r}`, `P-${i % 5000}`), text(`C${r}`, `Hexagon screw M${i % 40} x ${i % 97}, zinc plated`), `<c r="D${r}"><v>${(i % 500) + 1}</v></c>`,
      `<c r="E${r}" s="1"><f>D${r}*0.05</f><v>${((i % 500) + 1) * 0.05}</v></c>`, `<c r="F${r}" s="2"><v>${46_000 + (i % 700)}</v></c>`, text(`G${r}`, PLANTS[i % 3]!), i % 4 === 0 ? text(`H${r}`, `Call before delivery ${i % 1000}`) : '',
    ]
    rows.push(`<row r="${r}">${cells.join('')}</row>`)
  }
  const [main, rel, pkg, type] = ['http://schemas.openxmlformats.org/spreadsheetml/2006/main', 'http://schemas.openxmlformats.org/officeDocument/2006/relationships', 'http://schemas.openxmlformats.org/package/2006', 'application/vnd.openxmlformats-officedocument.spreadsheetml']
  const parts: Record<string, string> = {
    '[Content_Types].xml': `<Types xmlns="${pkg}/content-types"><Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Override PartName="/xl/workbook.xml" ContentType="${type}.sheet.main+xml"/><Override PartName="/xl/worksheets/sheet1.xml" ContentType="${type}.worksheet+xml"/><Override PartName="/xl/sharedStrings.xml" ContentType="${type}.sharedStrings+xml"/><Override PartName="/xl/styles.xml" ContentType="${type}.styles+xml"/></Types>`,
    '_rels/.rels': `<Relationships xmlns="${pkg}/relationships"><Relationship Id="r1" Type="${rel}/officeDocument" Target="xl/workbook.xml"/></Relationships>`,
    'xl/_rels/workbook.xml.rels': `<Relationships xmlns="${pkg}/relationships"><Relationship Id="r1" Type="${rel}/worksheet" Target="worksheets/sheet1.xml"/><Relationship Id="r2" Type="${rel}/sharedStrings" Target="sharedStrings.xml"/><Relationship Id="r3" Type="${rel}/styles" Target="styles.xml"/></Relationships>`,
    'xl/workbook.xml': `<workbook xmlns="${main}" xmlns:r="${rel}"><sheets><sheet name="Orders" sheetId="1" r:id="r1"/></sheets></workbook>`,
    'xl/styles.xml': `<styleSheet xmlns="${main}"><numFmts count="1"><numFmt numFmtId="170" formatCode="dd.mm.yyyy"/></numFmts><cellXfs count="3"><xf numFmtId="0"/><xf numFmtId="4"/><xf numFmtId="170"/></cellXfs></styleSheet>`,
    'xl/worksheets/sheet1.xml': `<worksheet xmlns="${main}"><sheetData>${rows.join('')}</sheetData></worksheet>`,
    'xl/sharedStrings.xml': `<sst xmlns="${main}">${[...strings.keys()].map((one) => `<si><t>${one}</t></si>`).join('')}</sst>`,
  }
  return zipSync(Object.fromEntries(Object.entries(parts).map(([path, xml]) => [path, strToU8(xml)])), { level: 1 })
}

const table: FileTable = {
  sheet: 'Orders',
  columns: { order: { heading: 'Order' }, part: { heading: 'Part number' }, pieces: { heading: 'Pieces', type: 'whole' }, price: { heading: 'Price', type: 'decimal' }, needed: { heading: 'Needed by', type: 'date' } },
}
const file = workbook()
console.log(`${count.toLocaleString('en-US')} rows in a file of ${(file.length / 1024 / 1024).toFixed(1)} MB`)

// the process of the reader itself, as `reader.ts` starts it: only so its memory can be asked for
const child = fileURLToPath(new URL('../src/documents/child.ts', import.meta.url))
const began = performance.now()
const process_ = Bun.spawn([process.execPath, child, 'rows', 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet', JSON.stringify({ table, timeZone: 'Europe/Berlin' })], { stdin: file, stdout: 'pipe', stderr: 'inherit', env: {} })
const read = JSON.parse(await new Response(process_.stdout).text()) as RowsRead
await process_.exited
const [seconds, megabytes] = [(performance.now() - began) / 1000, (process_.resourceUsage()?.maxRSS ?? 0) / 1024 / 1024]
if (!read.ok) throw new Error(read.message)
console.log(`${read.rows.length.toLocaleString('en-US')} rows as data in ${seconds.toFixed(1)} s, ${Math.round(megabytes)} MB at most. The last one: ${JSON.stringify(read.rows.at(-1))}`)
if (read.rows.length !== count || seconds > MOST_SECONDS || megabytes > MOST_MB) process.exit(1)
