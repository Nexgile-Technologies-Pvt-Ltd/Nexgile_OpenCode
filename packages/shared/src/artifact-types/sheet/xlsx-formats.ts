/** The number format of an Excel cell as one of the sheet artifact's formats. */
import { currencyOfFormatCode } from '../../utils/currency.ts'
import type { SheetFormat } from './sheet.ts'

const BUILTIN_DATE_FORMATS = new Set([14, 15, 16, 17, 18, 19, 20, 21, 22, 45, 46, 47])

/** A number format as one of the sheet's formats. */
export function sheetFormatOf(numFmtId: number, formatCode: string | undefined): SheetFormat {
  if (numFmtId === 49 || formatCode === '@') return 'text'
  if (numFmtId === 9 || numFmtId === 10) return 'percent'
  if (BUILTIN_DATE_FORMATS.has(numFmtId)) return 'date'
  if (numFmtId >= 5 && numFmtId <= 8) return 'currency'
  if (numFmtId >= 1 && numFmtId <= 4) return 'number'
  if (numFmtId >= 37 && numFmtId <= 44) return 'number'
  if (!formatCode) return 'general'
  // Literal text and bracketed parts ([Red], [$-409]) say nothing about the kind of number.
  const code = formatCode.replace(/"[^"]*"|\\./g, '').replace(/\[[^\]]*\]/g, '')
  if (/%/.test(code)) return 'percent'
  if (currencyOfFormatCode(formatCode)) return 'currency'
  if (/[dy]|m{3,}|h:|:s/i.test(code) && !/0/.test(code)) return 'date'
  if (/[0#]/.test(code)) return 'number'
  return 'general'
}
