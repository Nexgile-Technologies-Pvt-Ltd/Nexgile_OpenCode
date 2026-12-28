/** Reads the tables of a workbook that `excel.ts` wrote, so that a test compares what is in the file with what was to be in it. */
import { strFromU8, unzipSync } from 'fflate'

const SIGNS: Readonly<Record<string, string>> = { '&amp;': '&', '&lt;': '<', '&gt;': '>', '&quot;': '"' }
const text = (xml: string): string =>
  xml
    .replace(/&(?:amp|lt|gt|quot);/g, (e) => SIGNS[e]!)
    // as Excel reads them: _x0041_ is the sign with that number
    .replace(/_x([0-9a-f]{4})_/gi, (_, code: string) => String.fromCharCode(Number.parseInt(code, 16)))

export type ReadRow = Record<string, string | number>

/** By the name of the sheet: its rows, each with its cells by their column. */
export function readExcel(bytes: Uint8Array): Map<string, ReadRow[]> {
  const files = unzipSync(bytes)
  const names = [...strFromU8(files['xl/workbook.xml']!).matchAll(/<sheet name="([^"]*)"/g)].map((m) => text(m[1]!))
  return new Map(
    names.map((name, i) => [
      name,
      [...strFromU8(files[`xl/worksheets/sheet${i + 1}.xml`]!).matchAll(/<row r="\d+">(.*?)<\/row>/gs)].map((row) =>
        Object.fromEntries(
          [...row[1]!.matchAll(/<c r="([A-Z]+)\d+" s="\d+"(?: t="(\w+)")?>(?:<is><t xml:space="preserve">(.*?)<\/t><\/is>|<v>(.*?)<\/v>)<\/c>/gs)].map((c) => [c[1]!, c[2] === 'inlineStr' ? text(c[3]!) : Number(c[4])]),
        ),
      ),
    ]),
  )
}
