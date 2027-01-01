/**
 * Small files that name tens of thousands of sheets, slides or pictures. Each of them was looked for among all the others, with two reads of
 * the markup for each: a workbook of 300 KB kept its reader busy for more than a minute.
 */
import { describe, expect, test } from 'bun:test'
import { byId, type Relationship } from '../office-package.ts'
import { convertPptx } from '../pptx.ts'
import { readTableSheets } from '../table-file.ts'
import { harmfulWorkbook, harmfulZip, TITLES } from '../testing/harmful-zip.ts'

const MANY = 30_000
/** With the search among all others each takes a minute or more. */
const LIMIT = 30_000
const KIND = 'http://schemas.openxmlformats.org/officeDocument/2006/relationships'
const MAIN = 'http://schemas.openxmlformats.org/presentationml/2006/main'
const relations = (inside: string) => `<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">${inside}</Relationships>`
const each = <T>(make: (i: number) => T) => Array.from({ length: MANY }, (_, i) => make(i))

describe('a small file that names very many parts', () => {
  test('a workbook is refused at once', () => {
    const file = harmfulWorkbook({ before: TITLES }, { sheets: MANY })
    expect(file.length).toBeLessThan(400_000)
    expect(() => readTableSheets(file, { cells: 1_000_000, csvRows: 100_000, partBytes: 64 * 1024 * 1024 })).toThrow('too_large')
  }, LIMIT)

  test('a presentation is read', () => {
    const file = harmfulZip([
      { name: '_rels/.rels', before: relations(`<Relationship Id="a" Type="${KIND}/officeDocument" Target="ppt/presentation.xml"/>`) },
      { name: 'ppt/presentation.xml', before: `<p:presentation xmlns:p="${MAIN}" xmlns:r="${KIND}"><p:sldIdLst>${each((i) => `<p:sldId id="${i + 256}" r:id="r${i}"/>`).join('')}</p:sldIdLst></p:presentation>` },
      { name: 'ppt/_rels/presentation.xml.rels', before: relations(each((i) => `<Relationship Id="r${i}" Type="${KIND}/slide" Target="slides/slide1.xml"/>`).join('')) },
      { name: 'ppt/slides/slide1.xml', before: `<p:sld xmlns:p="${MAIN}"><p:cSld><p:spTree/></p:cSld></p:sld>` },
    ])
    expect(convertPptx(file).markdown.trimEnd()).toEndWith(`## Slide ${MANY}`)
  }, LIMIT)

  test('of two relationships with one id the first counts', () => {
    const one = (id: string, target: string): Relationship => ({ id, kind: 'image', target, external: false })
    const named = byId([one('r1', 'a.png'), one('r2', 'b.png'), one('r1', 'c.png')])
    expect([named.size, named.get('r1')?.target, named.get('r2')?.target, named.get('r3')]).toEqual([2, 'a.png', 'b.png', undefined])
  })
})
