/** A workbook for somebody to work in (ACT-1): an empty one, and one that begins as a template of Excel. */
import { excelFile } from './blank.ts'
import { OfficeFile } from './office-file.ts'

/** `sheets`: names that Excel takes, at least one. */
export const emptyWorkbook = (sheets: readonly string[]): Uint8Array => excelFile(sheets.map((name) => ({ name, rows: '' }))).bytes()

const TYPES = '[Content_Types].xml'
/** https://learn.microsoft.com/en-us/openspecs/office_standards/ms-offmacro2 has those with macros, which say "macroEnabled". */
const [AS_TEMPLATE, AS_WORKBOOK] = ['spreadsheetml.template.main+xml', 'spreadsheetml.sheet.main+xml']
/**
 * What Excel makes of a template (.xltx) when somebody opens it: the same file, which says that it is a workbook. Null: this is no workbook without
 * macros, or it is locked with a password.
 */
export function workbookFrom(template: Uint8Array): Uint8Array | null {
  const file = OfficeFile.open(template)
  if (!file) return null
  const types = file.text(TYPES)
  if (types.includes(AS_WORKBOOK)) return template
  if (!types.includes(AS_TEMPLATE)) return null
  file.write(TYPES, types.replaceAll(AS_TEMPLATE, AS_WORKBOOK))
  return file.bytes()
}
