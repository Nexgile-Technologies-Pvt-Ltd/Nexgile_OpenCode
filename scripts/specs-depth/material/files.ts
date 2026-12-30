/**
 * Two files of the invoice product are made from others, so that a change of them can be read in Git: `limits.xlsx` from
 * `limits.json`, and `sketch.png` from `sketch.html`. The picture knows which page it was made from.
 */
import { createHash } from 'node:crypto'
import { readFileSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { crc32 } from 'node:zlib'
import * as XLSX from 'xlsx'
import { MATERIAL_DIR } from './places.ts'

const DIR = join(MATERIAL_DIR, 'invoice')
export const SKETCH = { page: join(DIR, 'sketch.html'), picture: join(DIR, 'sketch.png'), width: 1200, height: 820 }
export const LIMITS = { rows: join(DIR, 'limits.json'), workbook: join(DIR, 'limits.xlsx') }
const MADE_FROM = 'made-from'

export type Rows = Array<Array<string | number>>
export const limitRows = (): Record<string, Rows> => JSON.parse(readFileSync(LIMITS.rows, 'utf8')) as Record<string, Rows>

export const pageHash = (): string => createHash('sha256').update(readFileSync(SKETCH.page)).digest('hex')

/** The chunks of a PNG: their type and what is in them. */
function* chunks(png: Uint8Array): Generator<{ type: string; at: number; data: Uint8Array }> {
  const view = new DataView(png.buffer, png.byteOffset, png.byteLength)
  for (let at = 8; at < png.length;) {
    const length = view.getUint32(at)
    yield { type: new TextDecoder('latin1').decode(png.subarray(at + 4, at + 8)), at, data: png.subarray(at + 8, at + 8 + length) }
    at += 12 + length
  }
}

/** The hash of the page that a picture was made from. */
export function madeFrom(png: Uint8Array): string | null {
  for (const { type, data } of chunks(png)) {
    const text = type === 'tEXt' ? new TextDecoder('latin1').decode(data) : ''
    if (text.startsWith(`${MADE_FROM}\0`)) return text.slice(MADE_FROM.length + 1)
  }
  return null
}

function withHash(png: Uint8Array, hash: string): Uint8Array {
  const end = [...chunks(png)].at(-1)!
  const body = Buffer.from(`tEXt${MADE_FROM}\0${hash}`, 'latin1')
  const [length, sum] = [Buffer.alloc(4), Buffer.alloc(4)]
  length.writeUInt32BE(body.length - 4)
  sum.writeUInt32BE(crc32(body))
  return Buffer.concat([png.subarray(0, end.at), length, body, sum, png.subarray(end.at)])
}

export async function makeFiles(): Promise<string[]> {
  const book = XLSX.utils.book_new()
  for (const [name, rows] of Object.entries(limitRows())) XLSX.utils.book_append_sheet(book, XLSX.utils.aoa_to_sheet(rows), name)
  writeFileSync(LIMITS.workbook, XLSX.write(book, { type: 'buffer', bookType: 'xlsx', compression: true }) as Uint8Array)
  const { chromium } = await import('playwright')
  const browser = await chromium.launch()
  try {
    const page = await browser.newPage({ viewport: { width: SKETCH.width, height: SKETCH.height } })
    await page.goto(`file://${SKETCH.page}`)
    writeFileSync(SKETCH.picture, withHash(await page.screenshot(), pageHash()))
  } finally {
    await browser.close()
  }
  return [LIMITS.workbook, SKETCH.picture]
}
