/** Values as cells of Excel, and the formats that they need. */
import { clockAt, parseDay, parseMoment, type ExprType } from '../expr/index.ts'
import { NotWritten, textOfValue, type Writing } from './data.ts'
import type { OfficeFile } from './office-file.ts'
import { attributeIn, childNamed, escapeXml, mapXml } from './xml-map.ts'

/** The digits that Excel keeps of a number. One with more stays a text, so that none is lost. */
const MOST_DIGITS = 15
const MOST_SIGNS_IN_A_CELL = 32_767
/** Built-in formats that every language of Excel shows in its own way. */
const [DAY_FORMAT, MOMENT_FORMAT, TEXT_FORMAT] = [14, 22, 49]
const DAY_MS = 86_400_000

/** What stands in a `<c>`: its attributes without `r`, and its inside. */
export interface CellXml {
  attributes: string
  inside: string
}

/** `_x0041_` is a way of Excel to write a sign, so a text that looks like it has to say that it is none. */
export const inCell = (text: string): string => escapeXml(text.replace(/\r\n?/g, '\n')).replace(/_(?=x[0-9A-Fa-f]{4}_)/g, '_x005F_')

/** The formats of the cells of one workbook. New ones are made of those that are there. */
export class ExcelStyles {
  private readonly file: OfficeFile
  private readonly part: string
  private readonly codes = new Map<number, string>()
  private readonly formats: string[] = []
  private readonly before: number
  private readonly made = new Map<string, number>()

  constructor(file: OfficeFile, workbook: string) {
    this.file = file
    this.part = file.relationsOf(workbook).find(({ kind }) => kind === 'styles')?.target ?? ''
    const xml = file.text(this.part)
    const root = xml === '' ? null : mapXml(xml)
    for (const one of childNamed(root, 'numFmts')?.children ?? []) this.codes.set(Number(attributeIn(xml, one, 'numFmtId')), attributeIn(xml, one, 'formatCode') ?? '')
    for (const one of childNamed(root, 'cellXfs')?.children ?? []) this.formats.push(xml.slice(one.from, one.to))
    this.before = this.formats.length
  }

  private formatOf(style: number): number {
    return Number(/\snumFmtId="(\d+)"/.exec(this.formats[style] ?? '')?.[1] ?? 0)
  }
  isText(style: number): boolean {
    const format = this.formatOf(style)
    return format === TEXT_FORMAT || this.codes.get(format) === '@'
  }
  private saysWhen(style: number): boolean {
    const format = this.formatOf(style)
    if ((format >= 14 && format <= 22) || (format >= 27 && format <= 36) || (format >= 45 && format <= 47) || (format >= 50 && format <= 58)) return true
    // without the texts and the colours in it
    return /[dmyhs]/i.test((this.codes.get(format) ?? '').replace(/"[^"]*"|\\.|\[(?!h+\]|m+\]|s+\])[^\]]*\]|General|_.|\*./gi, ''))
  }

  private like(style: number, name: string, change: (xml: string) => string): number {
    const key = `${style} ${name}`
    let made = this.made.get(key)
    if (made === undefined) {
      made = this.formats.push(change(this.formats[style] ?? '<xf numFmtId="0" fontId="0" fillId="0" borderId="0" xfId="0"/>')) - 1
      this.made.set(key, made)
    }
    return made
  }
  private withFormat(style: number, format: number): number {
    return this.saysWhen(style) || this.formats.length === 0 ? style : this.like(style, `format ${format}`, (xml) => xml.replace(/\s(?:numFmtId|applyNumberFormat)="[^"]*"/g, '').replace(/^<xf/, `<xf numFmtId="${format}" applyNumberFormat="1"`))
  }
  /** Excel shows a second line only in a cell that breaks its lines. */
  private withLines(style: number): number {
    if (this.formats.length === 0 || /\swrapText="(?:1|true)"/.test(this.formats[style] ?? '')) return style
    return this.like(style, 'lines', (xml) => {
      const all = xml.replace(/\sapplyAlignment="[^"]*"/, '').replace(/^<xf/, '<xf applyAlignment="1"')
      if (/<alignment\b/.test(all)) return all.replace(/\swrapText="[^"]*"/, '').replace('<alignment', '<alignment wrapText="1"')
      return all.endsWith('/>') && !all.includes('</xf>') ? `${all.slice(0, -2)}><alignment vertical="top" wrapText="1"/></xf>` : all.replace(/>/, '><alignment vertical="top" wrapText="1"/>')
    })
  }

  text(text: string, style: number, where: string): CellXml {
    if (text.length > MOST_SIGNS_IN_A_CELL) throw new NotWritten(`The text for ${where} has ${text.length.toLocaleString('en-US')} characters, and a cell of Excel holds ${MOST_SIGNS_IN_A_CELL.toLocaleString('en-US')}.`)
    return this.words(`<t xml:space="preserve">${inCell(text)}</t>`, style)
  }
  /** `xml`: the inside of `<is>`. */
  words(xml: string, style: number): CellXml {
    return { attributes: attributes(xml.includes('\n') ? this.withLines(style) : style, 'inlineStr'), inside: `<is>${xml}</is>` }
  }

  value(value: string | number | boolean, type: ExprType, style: number, isFrom1904: boolean, writing: Writing, where: string): CellXml {
    const asText = () => this.text(textOfValue(value, type, writing), style, where)
    if (this.isText(style)) return asText()
    if (typeof value === 'boolean') return { attributes: attributes(style, 'b'), inside: `<v>${value ? 1 : 0}</v>` }
    if (typeof value === 'number') return { attributes: attributes(style), inside: `<v>${value}</v>` }
    if (type.kind === 'decimal' || type.kind === 'money' || type.kind === 'whole') {
      const isNumber = /^-?\d+(?:\.\d+)?$/.test(value) && value.replace(/^-?0*\.?0*|\./g, '').length <= MOST_DIGITS
      return isNumber ? { attributes: attributes(style), inside: `<v>${value}</v>` } : this.text(value, style, where)
    }
    const days = type.kind === 'date' ? daysOf(value) : type.kind === 'time' ? momentOf(value, writing.timeZone) : null
    if (days === null) return asText()
    const count = isFrom1904 ? days - 1_462 : days
    // Excel counts from 1900, and it takes that year for a leap year
    if (count < 61) return asText()
    return { attributes: attributes(this.withFormat(style, type.kind === 'date' ? DAY_FORMAT : MOMENT_FORMAT)), inside: `<v>${count}</v>` }
  }

  save(): void {
    if (this.formats.length === this.before) return
    const xml = this.file.text(this.part)
    this.file.write(this.part, xml.replace(/<cellXfs\b[^>]*>/, `<cellXfs count="${this.formats.length}">`).replace('</cellXfs>', () => `${this.formats.slice(this.before).join('')}</cellXfs>`))
  }
}

const attributes = (style: number, type?: string): string => `${style > 0 ? ` s="${style}"` : ''}${type ? ` t="${type}"` : ''}`

/** The days of the expressions count from 1970, those of Excel from 1900. */
const EXCEL_AT_1970 = 25_569
function daysOf(day: string): number | null {
  const read = parseDay(day)
  return read === null ? null : read + EXCEL_AT_1970
}
/** A cell knows no time zone: it shows what the clock on the wall says. */
function momentOf(text: string, zone: string): number | null {
  const moment = parseMoment(text)
  if (moment === null) return null
  const { day, time } = clockAt(moment, zone)
  return Number((day + EXCEL_AT_1970 + Number(time / 1_000_000n) / DAY_MS).toFixed(8))
}
