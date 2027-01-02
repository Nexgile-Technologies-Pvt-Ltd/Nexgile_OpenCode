/** The properties that a file of Word, Excel or PowerPoint can have beside those that every file has (ECMA-376, part 2, 7.3). Those programs keep them, also when somebody changes the file. */
import type { OfficeFile } from '../file-templates/office-file.ts'
import { attributeIn, escapeXml, mapXml } from '../file-templates/xml-map.ts'

const KIND = 'custom-properties'
const EMPTY =
  '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>\n<Properties xmlns="http://schemas.openxmlformats.org/officeDocument/2006/custom-properties" xmlns:vt="http://schemas.openxmlformats.org/officeDocument/2006/docPropsVTypes"></Properties>'
/** The format names it for every property that a program makes. */
const SET = '{D5CDD505-2E9C-101B-9397-08002B2CF9AE}'
const TYPES_OF_VALUES = 'http://schemas.openxmlformats.org/officeDocument/2006/docPropsVTypes'

const partOf = (file: OfficeFile): string | null => file.relationsOf('').find(({ kind, isOutside }) => kind === KIND && !isOutside)?.target ?? null

/** Sets these, and takes away those with null. Every other one stays as it is. */
export function setProperties(file: OfficeFile, values: Readonly<Record<string, string | null>>): void {
  const part = partOf(file)
  const isNew = part === null || mapXml(file.text(part)) === null
  let xml = isNew ? EMPTY : file.text(part!)
  const wanted = Object.entries(values).filter((one): one is [string, string] => one[1] !== null)
  // from the end, so that the places before it stay right
  const numbers = [1]
  for (const one of [...mapXml(xml)!.children].reverse()) {
    if (Object.hasOwn(values, attributeIn(xml, one, 'name') ?? '')) xml = xml.slice(0, one.from) + xml.slice(one.to)
    else numbers.push(Number(attributeIn(xml, one, 'pid')) || 1)
  }
  if (isNew && wanted.length === 0) return
  const next = Math.max(...numbers) + 1
  const added = wanted.map(([name, value], nth) => `<property fmtid="${SET}" pid="${next + nth}" name="${escapeXml(name)}"><vt:lpwstr xmlns:vt="${TYPES_OF_VALUES}">${escapeXml(value)}</vt:lpwstr></property>`).join('')
  // a list without an entry can be one tag, and can have a prefix. An entry needs the same one
  const root = mapXml(xml)!
  const prefix = root.name.includes(':') ? `${root.name.slice(0, root.name.indexOf(':'))}:` : ''
  const own = prefix === '' ? added : added.replaceAll('<property ', `<${prefix}property `).replaceAll('</property>', `</${prefix}property>`)
  const isOneTag = xml.slice(root.to - 2, root.to) === '/>'
  const whole = isOneTag ? `${xml.slice(0, root.to - 2)}>${own}</${root.name}>` : xml.slice(0, root.outside) + own + xml.slice(root.outside)
  if (part === null) file.add('docProps/custom.xml', whole, { type: `${KIND}+xml`, kind: KIND, of: '' })
  else file.write(part, whole)
}
