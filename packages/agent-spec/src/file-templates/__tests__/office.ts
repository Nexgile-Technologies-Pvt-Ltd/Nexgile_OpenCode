/** Reads the files that the program wrote, without the code that wrote them, and looks whether a program of an office would open them. */
import { unzipSync, strFromU8 } from 'fflate'
import { readTemplate, type TemplateKind, type Writing } from '../index.ts'
import { elementsNamed, type MappedElement, mapXml, readText } from '../xml-map.ts'
import type { ExprField, ExprType } from '../../expr/index.ts'
import type { Json } from '../../schema/values.ts'
import type { OfficeFile } from '../office-file.ts'

export const WRITING: Writing = { timeZone: 'Europe/Berlin' }
export const GERMAN: Writing = { language: 'de', timeZone: 'Europe/Berlin' }

const plain = (kind: string): ExprType => ({ kind }) as ExprType
export const [text, whole, money, decimal, date, time, yes] = ['text', 'whole', 'money', 'decimal', 'date', 'time', 'boolean'].map(plain) as [ExprType, ExprType, ExprType, ExprType, ExprType, ExprType, ExprType]
export const list = (of: ExprType): ExprType => ({ kind: 'list', of })
/** `note?` can be missing. */
export const fields = (all: Record<string, ExprType>): ExprType => ({
  kind: 'object', fields: Object.fromEntries(Object.entries(all).map(([name, type]): [string, ExprField] => [name.replace('?', ''), { type, ...(name.endsWith('?') && { optional: true as const }) }])),
})

export const partsOf = (bytes: Uint8Array): Record<string, string> => Object.fromEntries(Object.entries(unzipSync(bytes)).map(([name, part]) => [name, strFromU8(part)]))

export function fill(kind: TemplateKind, file: OfficeFile, data: Json, type: ExprType, writing = WRITING): Uint8Array {
  const template = readTemplate(kind, file.bytes())
  if (template.problems.length > 0) throw new Error(template.problems.map(({ where, message }) => `${where}: ${message}`).join('\n'))
  const written = template.fill(data, type, writing)
  if (!written.ok) throw new Error(written.message)
  expectWhole(written.bytes)
  return written.bytes
}
export const problemsOf = (kind: TemplateKind, file: OfficeFile): string[] => readTemplate(kind, file.bytes()).problems.map(({ where, message }) => `${where} | ${message}`)

const textIn = (xml: string, element: MappedElement, name: string): string => elementsNamed(element, name).map((one) => readText(xml, one.inside, one.outside).text).join('')

/** The body of a document as lines: a paragraph is its text, and a row of a table its cells between `|`. */
export function linesOf(bytes: Uint8Array, part = 'word/document.xml'): string[] {
  const xml = partsOf(bytes)[part]!.replaceAll('<w:br/>', '<w:t>⏎</w:t>').replaceAll('<w:tab/>', '<w:t>⇥</w:t>')
  const root = mapXml(xml)!
  const read = (element: MappedElement): string[] => element.children.flatMap((one) => {
    if (one.name === 'w:p') return [textIn(xml, one, 'w:t')]
    if (one.name === 'w:tr') return [one.children.filter(({ name }) => name === 'w:tc').map((cell) => read(cell).join(' / ')).join(' | ')]
    return one.name === 'w:tbl' || one.name === 'w:body' || one.name === 'w:sdt' || one.name === 'w:sdtContent' ? read(one) : []
  })
  return root.name === 'w:document' ? read(root) : elementsNamed(root, 'w:p').map((one) => textIn(xml, one, 'w:t'))
}

/** The cells of a sheet by their names: a text in quotes, a number, `=` and a formula. */
export function cellsOf(bytes: Uint8Array, sheet = 1): Record<string, string> {
  const xml = partsOf(bytes)[`xl/worksheets/sheet${sheet}.xml`]!
  return Object.fromEntries(elementsNamed(mapXml(xml)!, 'c').flatMap((cell): Array<[string, string]> => {
    const open = xml.slice(cell.from, cell.inside)
    const [at, type] = [/\sr="([^"]*)"/.exec(open)![1]!, /\st="([^"]*)"/.exec(open)?.[1]]
    const [formula, value] = [elementsNamed(cell, 'f')[0], elementsNamed(cell, 'v')[0]]
    if (formula) return [[at, `=${readText(xml, formula.inside, formula.outside).text}`]]
    if (type === 'inlineStr') return [[at, JSON.stringify(textIn(xml, cell, 't'))]]
    return value ? [[at, `${type === 'b' ? 'yes/no ' : ''}${xml.slice(value.inside, value.outside)}`]] : []
  }))
}

const ORDERS: Readonly<Record<string, readonly string[]>> = {
  'w:pPr': ['w:pStyle', 'w:keepNext', 'w:keepLines', 'w:pageBreakBefore', 'w:framePr', 'w:widowControl', 'w:numPr', 'w:pBdr', 'w:shd', 'w:tabs', 'w:bidi', 'w:spacing', 'w:ind', 'w:contextualSpacing', 'w:jc', 'w:outlineLvl', 'w:rPr', 'w:sectPr'],
  'w:rPr': ['w:rStyle', 'w:rFonts', 'w:b', 'w:bCs', 'w:i', 'w:iCs', 'w:strike', 'w:color', 'w:sz', 'w:szCs', 'w:highlight', 'w:u', 'w:shd', 'w:vertAlign', 'w:rtl', 'w:lang'],
  'w:tbl': ['w:tblPr', 'w:tblGrid', 'w:tr'], 'w:numbering': ['w:abstractNum', 'w:num', 'w:numIdMacAtCleanup'],
  worksheet: ['sheetPr', 'dimension', 'sheetViews', 'sheetFormatPr', 'cols', 'sheetData', 'autoFilter', 'mergeCells', 'conditionalFormatting', 'dataValidations', 'hyperlinks', 'pageMargins', 'pageSetup', 'headerFooter', 'rowBreaks', 'drawing', 'legacyDrawing', 'tableParts', 'extLst'],
  workbook: ['fileVersion', 'workbookPr', 'bookViews', 'sheets', 'externalReferences', 'definedNames', 'calcPr', 'pivotCaches', 'extLst'],
  'p:presentation': ['p:sldMasterIdLst', 'p:notesMasterIdLst', 'p:handoutMasterIdLst', 'p:sldIdLst', 'p:sldSz', 'p:notesSz', 'p:defaultTextStyle'],
  'a:pPr': ['a:lnSpc', 'a:spcBef', 'a:spcAft', 'a:buClr', 'a:buFont', 'a:buNone', 'a:buAutoNum', 'a:buChar', 'a:tabLst', 'a:defRPr'], 'a:p': ['a:pPr', 'a:r', 'a:br', 'a:fld', 'a:endParaRPr'],
}
/** Elements that stand in any order beside each other. */
const MIXED = new Set(['a:r', 'a:br', 'a:fld'])
const NEEDS_A_PARAGRAPH: Readonly<Record<string, string>> = { 'w:tc': 'w:p', 'w:txbxContent': 'w:p', 'w:hdr': 'w:p', 'w:ftr': 'w:p', 'a:txBody': 'a:p', 'p:txBody': 'a:p' }

/** Throws what Word, Excel or PowerPoint would call broken. The schemas of the standard were asked by hand for the files of these tests. */
export function expectWhole(bytes: Uint8Array): void {
  const parts = partsOf(bytes)
  const say = (part: string, what: string): never => { throw new Error(`${part}: ${what}`) }
  const types = parts['[Content_Types].xml'] ?? say('', 'no types')
  const named = [...types.matchAll(/PartName="\/([^"]*)"/g)].map(([, name]) => name!)
  const extensions = new Set([...types.matchAll(/Extension="([^"]*)"/g)].map(([, name]) => name!.toLowerCase()))
  for (const name of named) if (!(name in parts)) say(name, 'has a type and is not there')
  if (new Set(named).size !== named.length) say('[Content_Types].xml', 'a part has two types')
  for (const [part, xml] of Object.entries(parts)) {
    if (!named.includes(part) && !extensions.has(part.slice(part.lastIndexOf('.') + 1).toLowerCase()) && part !== '[Content_Types].xml') say(part, 'has no type')
    if (!/\.(?:xml|rels|vml)$/.test(part)) continue
    if (/[\u0000-\u0008\u000b\u000c\u000e-\u001f\ufffe\uffff]/.test(xml)) say(part, 'holds a sign that no XML can hold')
    const root = mapXml(xml) ?? say(part, 'is no XML')
    if (part.endsWith('.rels')) {
      const base = part.replace(/_rels\/[^/]*$/, '')
      const ids = [...xml.matchAll(/\sId="([^"]*)"/g)].map(([, id]) => id)
      if (new Set(ids).size !== ids.length) say(part, 'a relation is there twice')
      for (const [tag, target] of xml.matchAll(/<Relationship\b[^>]*\sTarget="([^"]*)"[^>]*>/g)) {
        const name = decodeURI(new URL(target!, `http://x/${base}`).pathname.slice(1))
        if (!tag.includes('External') && !(name in parts)) say(part, `${target} is not there`)
      }
    }
    for (const element of [root, ...root.children.flatMap(function all(one): MappedElement[] { return [one, ...one.children.flatMap(all)] })]) {
      const order = ORDERS[element.name]
      if (order) {
        let last = -1
        for (const { name } of element.children) {
          const at = MIXED.has(name) ? order.indexOf('a:r') : order.indexOf(name)
          if (at < 0) continue
          if (at < last) say(part, `${name} stands too late in ${element.name}`)
          last = at
        }
      }
      const needed = NEEDS_A_PARAGRAPH[element.name]
      if (needed && element.children.at(-1)?.name !== needed) say(part, `${element.name} does not end with a paragraph`)
      if ((element.name === 'w:tbl' || element.name === 'a:tbl') && !element.children.some(({ name }) => name.endsWith(':tr'))) say(part, 'a table has no rows')
      if (element.name === 'w:tr' && !element.children.some(({ name }) => name === 'w:tc')) say(part, 'a row has no cells')
      if (element.name === 'w:t' && element.children.length > 0) say(part, 'an element stands in a text')
    }
    const drawings = [...xml.matchAll(/<(?:wp:docPr|p:cNvPr)\b[^>]*?\sid="(\d+)"/g)].map(([, id]) => id)
    if (new Set(drawings).size !== drawings.length) say(part, 'two drawings have the same number')
    if (part.startsWith('xl/worksheets/sheet')) expectSheet(xml, (what) => say(part, what))
  }
  const lists = Object.values(parts).find((xml) => xml.includes('<w:numbering'))
  const used = [...(parts['word/document.xml'] ?? '').matchAll(/<w:numId w:val="(\d+)"/g)].map(([, id]) => id!)
  for (const id of used) if (id !== '0' && !lists?.includes(`<w:num w:numId="${id}"`)) say('word', `list ${id} is not there`)
  for (const [, id] of (parts['word/document.xml'] ?? '').matchAll(/<w:(?:pStyle|tblStyle) w:val="([^"]*)"/g)) if (!parts['word/styles.xml']!.includes(`w:styleId="${id}"`)) say('word/styles.xml', `style ${id} is not there`)
}

function expectSheet(xml: string, say: (what: string) => never): void {
  let last = 0
  for (const row of elementsNamed(mapXml(xml)!, 'row')) {
    const number = Number(/\sr="(\d+)"/.exec(xml.slice(row.from, row.inside))?.[1])
    if (!(number > last)) say(`row ${number} stands behind row ${last}`)
    last = number
    let column = 0
    for (const cell of row.children) {
      const [, letters = '', at] = /\sr="([A-Z]+)(\d+)"/.exec(xml.slice(cell.from, cell.inside)) ?? []
      const count = [...letters].reduce((sum, letter) => sum * 26 + letter.charCodeAt(0) - 64, 0)
      if (Number(at) !== number || count <= column) say(`cell ${letters}${at} stands in row ${number}, column ${column}`)
      column = count
    }
  }
  const merged = [...xml.matchAll(/<mergeCell ref="[A-Z]+(\d+):[A-Z]+(\d+)"/g)].map(([, from, to]) => [Number(from), Number(to)] as const)
  if (merged.length > 0 && !xml.includes(`<mergeCells count="${merged.length}">`)) say('the merged cells are counted wrongly')
}
