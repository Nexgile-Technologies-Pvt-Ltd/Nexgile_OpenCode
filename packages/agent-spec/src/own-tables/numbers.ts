/**
 * Numbers as people and programs write them into a table: `1.234,50`, `1,234.50`, `1 234,50 €`, `(1,234.50)`, `1.234,50-`. One value alone does not
 * always say which sign is the point: `1.234` is a thousand in Berlin and a little more than one in London. So a value says what it is sure of, and the
 * column decides about the others.
 */
import { parseExact } from '../expr/number.ts'

export type Point = '.' | ','

export interface WrittenNumber {
  isNegative: boolean
  /** The digits with their signs, without currency, sign and brackets. */
  body: string
  /** `EUR`, `€` or `%` beside it. */
  unit: string | null
  /** The point, when this value alone says it. Null: it has none, or it could be both. */
  point: Point | null
  /** The only sign in it, with three digits behind: it can be the point or stand between thousands. */
  unsure: Point | null
}

const SPACES = '\u0020\u00a0\u202f\u2009'
const SHAPE = new RegExp(
  `^(\\()?([-+\\u2212])?[${SPACES}]*(?:([A-Z]{3}|\\p{Sc})[${SPACES}]*)?(?:([-+\\u2212])[${SPACES}]*)?(\\d[\\d.,'\\u2019${SPACES}]*[\\d.,]|\\d|[.,]\\d+)[${SPACES}]*(?:([A-Z]{3}|\\p{Sc}|%)[${SPACES}]*)?([-\\u2212])?(\\))?$`, 'u')
/** A part number, a postal code: whoever leaves out its first zero has another one. */
export const isCode = (text: string): boolean => /^[-+]?0\d/.test(text) && !/^[-+]?0\d*[.,]\d*$/.test(text)

/** Null: this is no number. */
export function numberIn(text: string): WrittenNumber | null {
  const found = SHAPE.exec(text.trim())
  if (!found) return null
  const [, open, before, left, inner, digits = '', right, after, close] = found
  if ((open === undefined) !== (close === undefined) || (left !== undefined && right !== undefined && right !== '%')) return null
  const minus = [before, inner, after].filter((sign) => sign !== undefined)
  if (minus.length > 1 || (minus.length === 1 && open !== undefined)) return null
  const isNegative = open !== undefined || (minus.length === 1 && minus[0] !== '+')
  const body = digits.replace(/^[.,]/, (point) => `0${point}`).replace(/[.,]$/, '')
  const made = (point: Point | null, unsure: Point | null = null): WrittenNumber => ({ isNegative, body, unit: right ?? left ?? null, point, unsure })
  // thousands are parted by one kind of sign, and three digits stand between two of them
  const [whole, point, isUnsure] = partsOf(body)
  if (!/^\d{1,3}(?:(['\u2019\u0020\u00a0\u202f\u2009.,])\d{3}(?:\1\d{3})*)?$|^\d+$/.test(whole)) return null
  return isUnsure ? made(null, point) : made(point)
}

/** The digits before the point, the point, and whether nobody can know that it is one. */
function partsOf(body: string): [whole: string, point: Point | null, isUnsure: boolean] {
  const signs = [...body.matchAll(/[.,]/g)].map(({ 0: sign, index }) => ({ sign: sign as Point, index }))
  const last = signs.at(-1)
  if (!last) return [body, null, false]
  const [before, behind] = [body.slice(0, last.index), body.slice(last.index + 1)]
  if (!/^\d+$/.test(behind)) return ['', null, false]
  const same = signs.filter(({ sign }) => sign === last.sign).length
  // `1.234.567`: the point stands there only once, so the other sign is the point
  if (same > 1) return signs.length === same && behind.length === 3 ? [body, last.sign === '.' ? ',' : '.', false] : ['', null, false]
  if (signs.length > 1 || /[^\d.,]/.test(before)) return [before, last.sign, false]
  if (behind.length !== 3 || before.length > 3 || /^0+$/.test(before)) return [before, last.sign, false]
  return [before, last.sign, true]
}

/** With this point: `1234.50`. Null: it is not written like that. */
export function exactWith({ body, isNegative }: WrittenNumber, point: Point): string | null {
  const at = body.lastIndexOf(point)
  const [whole, behind] = at < 0 ? [body, ''] : [body.slice(0, at), body.slice(at + 1)]
  if (!/^\d*$/.test(behind) || whole.includes(point)) return null
  const digits = whole.replace(/[^\d]/g, '').replace(/^0+(?=\d)/, '')
  const number = `${digits}${behind === '' ? '' : `.${behind}`}`
  if (parseExact(number) === null) return null
  return `${isNegative && /[1-9]/.test(number) ? '-' : ''}${number}`
}

/** Excel keeps 15 digits and shows no more. `0.30000000000000004` is what a sum of it leaves behind. */
export function asExcelKeeps(exact: string): string {
  if (exact.replace(/\D/g, '').replace(/^0+/, '').length <= 15) return exact
  const [, minus = '', digits = '', power = '0'] = /^(-?)([\d.]+)e([+-]\d+)$/.exec(Number(exact).toExponential(14)) ?? []
  const all = digits.replace('.', '')
  const at = 1 + Number(power)
  const text = at <= 0 ? `0.${'0'.repeat(-at)}${all}` : at >= all.length ? all.padEnd(at, '0') : `${all.slice(0, at)}.${all.slice(at)}`
  return `${minus}${text.includes('.') ? text.replace(/\.?0+$/, '') : text}`
}
