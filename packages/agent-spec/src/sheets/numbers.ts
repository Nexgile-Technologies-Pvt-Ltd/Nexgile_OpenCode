/**
 * The amounts of a column as exact decimals, however the source writes them: `1200.5`, `1.200,50 EUR`, `-3 %`. A single `1.234` can be a thousand or one and
 * a bit. The other amounts of the column say which, and where none of them does, nobody guesses.
 */
import { parseExact } from '../expr/number.ts'

export type Amounts =
  | { kind: 'amounts'; cells: Array<string | null>; unit: string | null }
  /** Something in it is no amount. */
  | { kind: 'other' }
  /** The words say what nobody can know. */
  | { kind: 'unclear'; message: string }

const SPACE = String.raw`[\u0020\u00a0\u202f\u2009'’]`
/** 1, 2: a sign and a unit in front of it. 3: digits with points and commas. 4: a unit behind it. */
const AMOUNT = new RegExp(String.raw`^([-+\u2212]?)\s*([\p{Sc}]|[A-Z]{3}(?=[\s\d]))?\s*([-+\u2212]?)(\d(?:[\d.,]|${SPACE}(?=\d{3}(?!\d)))*)\s*([\p{Sc}%‰]|\p{L}[\p{L}/²³]{0,11})?$`, 'u')
const SIGNS: Readonly<Record<string, string>> = { '€': 'EUR', '$': 'USD', '£': 'GBP', '¥': 'JPY' }
const isThousands = (text: string, sign: string): boolean => new RegExp(`^\\d{1,3}(?:\\${sign}\\d{3})+$`).test(text)

interface Read {
  digits: string
  isBelow: boolean
  unit: string | null
}

function readOne(text: string): Read | null {
  const match = AMOUNT.exec(text.trim())
  if (!match) return null
  const [, before, front, behind, digits, last] = match
  if ((before && behind) || (front && last)) return null
  const unit = front ?? last ?? null
  return { digits: digits!.replace(new RegExp(SPACE, 'gu'), ''), isBelow: /[-\u2212]/.test(`${before}${behind}`), unit: unit === null ? null : (SIGNS[unit] ?? unit) }
}

/** Which sign the part behind the whole number begins with. Null: this text alone does not say it. False: it is no amount in either way. */
function pointOf(digits: string): '.' | ',' | null | false {
  const [point, comma] = [digits.includes('.'), digits.includes(',')]
  if (!point && !comma) return null
  if (point && comma) {
    const last = digits.lastIndexOf('.') > digits.lastIndexOf(',') ? '.' : ','
    const [whole, part, ...more] = digits.split(last)
    return more.length === 0 && /^\d*$/.test(part!) && isThousands(whole!, last === '.' ? ',' : '.') ? last : false
  }
  const sign = point ? '.' : ','
  const parts = digits.split(sign)
  if (parts.length > 2) return isThousands(digits, sign) ? (sign === '.' ? ',' : '.') : false
  return parts[1]!.length === 3 && parts[0]!.length <= 3 && parts[0] !== '0' ? null : parts[1] === '' ? false : sign
}

export function amountsOf(cells: ReadonlyArray<string | null>): Amounts {
  // the plain form of a program needs no guess
  if (cells.every((cell) => cell === null || parseExact(cell) !== null)) return { kind: 'amounts', cells: [...cells], unit: null }
  const read = cells.map((cell) => (cell === null || cell.trim() === '' ? null : readOne(cell)))
  if (read.some((one, at) => one === null && cells[at] !== null && cells[at]!.trim() !== '')) return { kind: 'other' }
  const units = new Set(read.flatMap((one) => (one === null ? [] : [one.unit])))
  // "12 EUR" beside "14 USD" is no column of amounts that can be drawn or added
  if (units.size > 1) return { kind: 'other' }
  const signs = read.map((one) => (one === null ? null : pointOf(one.digits)))
  if (signs.includes(false)) return { kind: 'other' }
  const said = new Set(signs.filter((sign) => sign !== null))
  if (said.size > 1) return { kind: 'other' }
  let [point] = said as Set<'.' | ','>
  if (point === undefined) {
    const unclear = read.find((one) => one !== null && /[.,]/.test(one.digits))
    if (unclear && unclear.digits.includes(',')) return { kind: 'unclear', message: `"${unclear.digits}" can be ${unclear.digits.replace(',', '')} or ${unclear.digits.replace(',', '.')}, and nothing in this column says which.` }
    point = '.'
  }
  const written = read.map((one) => {
    if (one === null) return null
    const plain = one.digits.replaceAll(point === '.' ? ',' : '.', '').replace(point!, '.')
    return `${one.isBelow && /[1-9]/.test(plain) ? '-' : ''}${plain}`
  })
  return written.some((one) => one !== null && parseExact(one) === null) ? { kind: 'other' } : { kind: 'amounts', cells: written, unit: [...units][0] ?? null }
}

/** A number of JSON as a decimal. Null: it has more digits than anybody can read, or is none. */
export function textOfNumber(value: number): string | null {
  if (!Number.isFinite(value)) return null
  const text = String(Object.is(value, -0) ? 0 : value)
  const match = /^(-?)(\d)(?:\.(\d+))?e([+-]\d+)$/.exec(text)
  if (!match) return text
  const [, sign, whole, part = '', power] = match
  const by = Number(power)
  const digits = `${whole}${part}`
  if (Math.abs(by) > 30) return null
  return by < 0 ? `${sign}0.${'0'.repeat(-by - 1)}${digits}` : `${sign}${digits.padEnd(by + 1, '0')}`
}
