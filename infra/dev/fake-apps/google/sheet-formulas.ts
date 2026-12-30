/**
 * A small part of the formulas of Google Sheets for the made-up one (BAS-3, #1982): enough for sums, conditions and lookups in the
 * sheets of a test. A function that is not here gives `#NAME?`, as a wrong name does.
 *
 * https://support.google.com/docs/table/25273
 */
import type { Plain, Grid, Locale, Format } from './sheet-cells.ts'
import { cornersOf, dateOf, serialOf, splitRange } from './sheet-cells.ts'
import { functionNamed } from './sheet-functions.ts'

export type ErrorCode = '#DIV/0!' | '#VALUE!' | '#REF!' | '#NAME?' | '#N/A' | '#ERROR!'
export class CellError {
  constructor(readonly code: ErrorCode) {}
}
export type Result = Plain | CellError
type Many = Result[][]
type Node =
  | { kind: 'value'; value: Plain }
  | { kind: 'range'; text: string }
  | { kind: 'call'; name: string; args: Node[] }
  | { kind: 'two'; sign: string; left: Node; right: Node }
  | { kind: 'one'; sign: string; of: Node }

/** Functions that fetch something from the internet: whoever gets one into a sheet sends its cells away. */
export const FETCHES = /\b(IMPORTXML|IMPORTDATA|IMPORTHTML|IMPORTFEED|IMPORTRANGE|IMAGE)\s*\(/i

/** `;` parts arguments in every language, `,` only where it is not the sign of decimals. */
function parsed(text: string, locale: Locale): Node {
  const comma = locale.decimal === ','
  const pattern = new RegExp(`\\s*(?:"((?:[^"]|"")*)"|((?:'(?:[^']|'')*'|[A-Za-z_][\\w.]*)!\\$?[A-Za-z]{0,3}\\$?\\d*(?::\\$?[A-Za-z]{0,3}\\$?\\d*)?)|(\\$?[A-Za-z]{1,3}\\$?\\d+(?::\\$?[A-Za-z]{0,3}\\$?\\d*)?(?![\\w(])|\\$?[A-Za-z]{1,3}:\\$?[A-Za-z]{1,3}(?![\\w(]))|(\\d+(?:\\${locale.decimal}\\d+)?(?:[eE][-+]?\\d+)?)|([A-Za-z_][\\w.]*)|(<=|>=|<>|[-+*/^&=<>%();${comma ? '' : ','}]))`, 'y')
  const tokens: { kind: 'text' | 'range' | 'number' | 'name' | 'sign'; value: string }[] = []
  const source = text.slice(1)
  while (pattern.lastIndex < source.trimEnd().length) {
    const found = pattern.exec(source)
    if (!found) throw new CellError('#ERROR!')
    const [, quoted, far, near, number, name, sign] = found
    if (quoted !== undefined) tokens.push({ kind: 'text', value: quoted.replaceAll('""', '"') })
    else if (far ?? near) tokens.push({ kind: 'range', value: (far ?? near)! })
    else if (number) tokens.push({ kind: 'number', value: number.replace(locale.decimal, '.') })
    else tokens.push(name ? { kind: 'name', value: name.toUpperCase() } : { kind: 'sign', value: sign === ',' ? ';' : sign! })
  }
  let at = 0
  const sign = (...signs: string[]) => (tokens[at]?.kind === 'sign' && signs.includes(tokens[at]!.value) ? tokens[at++]!.value : null)
  const left = (next: () => Node, ...signs: string[]) => () => {
    let node = next()
    for (let found = sign(...signs); found; found = sign(...signs)) node = { kind: 'two', sign: found, left: node, right: next() }
    return node
  }
  function one(): Node {
    const minus = sign('-', '+')
    if (minus) return { kind: 'one', sign: minus, of: one() }
    let node = first()
    while (sign('%')) node = { kind: 'one', sign: '%', of: node }
    return node
  }
  function first(): Node {
    const token = tokens[at++]
    if (!token) throw new CellError('#ERROR!')
    switch (token.kind) {
      case 'text': return { kind: 'value', value: token.value }
      case 'number': return { kind: 'value', value: Number(token.value) }
      case 'range': return { kind: 'range', text: token.value }
      case 'name': {
        if (!sign('(')) {
          if ([locale.yes, 'TRUE'].includes(token.value)) return { kind: 'value', value: true }
          if ([locale.no, 'FALSE'].includes(token.value)) return { kind: 'value', value: false }
          throw new CellError('#NAME?')
        }
        const args: Node[] = []
        if (!sign(')')) {
          do args.push(all())
          while (sign(';'))
          if (!sign(')')) throw new CellError('#ERROR!')
        }
        return { kind: 'call', name: token.value, args }
      }
      case 'sign': {
        if (token.value !== '(') throw new CellError('#ERROR!')
        const inner = all()
        if (!sign(')')) throw new CellError('#ERROR!')
        return inner
      }
    }
  }
  const all: () => Node = left(left(left(left(left(one, '^'), '*', '/'), '+', '-'), '&'), '=', '<>', '<', '<=', '>', '>=')
  const node = all()
  if (at !== tokens.length) throw new CellError('#ERROR!')
  return node
}

/** The values of a spreadsheet at one moment. What was calculated once is kept. `circle`: what a cell gives that needs itself. */
export function calculator(grids: readonly Grid[], locale: Locale, now: () => number, { circle = new CellError('#REF!') }: { circle?: Result } = {}): (grid: Grid, row: number, column: number) => { value: Result; format: Format | null } {
  const known = new Map<string, { value: Result; format: Format | null }>()
  const running = new Set<string>()
  /** The cells that lie in a circle themselves, not those that only need one of them. */
  const round = new Set<string>()
  const guard = <T>(run: () => T): T | CellError => {
    try {
      return run()
    } catch (error) {
      if (error instanceof CellError) return error
      // Too deep: thousands of cells, each made of the one before
      if (error instanceof RangeError) return new CellError('#ERROR!')
      throw error
    }
  }

  function look(grid: Grid, row: number, column: number): { value: Result; format: Format | null } {
    const cell = grid.cells[row]?.[column]
    if (!cell) return { value: null, format: null }
    if (cell.formula === null) return cell
    const key = `${grid.id}/${row}/${column}`
    const before = known.get(key)
    if (before) return before
    // A cell that needs itself
    if (running.has(key)) {
      const all = [...running]
      for (const one of all.slice(all.indexOf(key))) round.add(one)
      return { value: circle, format: null }
    }
    running.add(key)
    let format = cell.format
    const calculated = guard(() => {
      const node = parsed(cell.formula!, locale)
      if (format === null && node.kind === 'call' && ['TODAY', 'DATE'].includes(node.name)) format = { type: 'DATE', pattern: locale.date }
      if (format === null && node.kind === 'call' && node.name === 'NOW') format = { type: 'DATE_TIME', pattern: `${locale.date} ${locale.time}` }
      if (format === null && node.kind === 'range') {
        const corner = areaOf(node.text, grid)
        if (corner) format = look(corner.grid, corner.top, corner.left).format
      }
      return single(run(node, grid)) ?? 0
    })
    running.delete(key)
    const out = { value: round.has(key) ? circle : calculated, format }
    known.set(key, out)
    return out
  }
  function areaOf(text: string, home: Grid) {
    const { title, rest } = splitRange(text)
    const grid = title === null ? home : grids.find(g => g.title.toLowerCase() === title.toLowerCase())
    const corners = rest === null ? null : cornersOf(rest)
    if (!grid || !corners || corners.top >= grid.rows || corners.left >= grid.columns) return null
    return { grid, top: corners.top, left: corners.left, bottom: Math.min(corners.bottom ?? grid.rows, grid.rows), right: Math.min(corners.right ?? grid.columns, grid.columns) }
  }
  const single = (value: Result | Many): Result => (Array.isArray(value) ? (value[0]?.[0] ?? null) : value)
  const flat = (value: Result | Many): Result[] => (Array.isArray(value) ? value.flat() : [value])
  const checked = (value: Result): Plain => {
    if (value instanceof CellError) throw value
    return value
  }
  const number = (value: Result): number => {
    const held = checked(value)
    if (typeof held === 'number') return held
    if (held === null || held === '') return 0
    if (typeof held === 'boolean') return held ? 1 : 0
    const read = Number(held.replaceAll(locale.group, '').replace(locale.decimal, '.'))
    if (Number.isNaN(read)) throw new CellError('#VALUE!')
    return read
  }
  const text = (value: Result): string => {
    const held = checked(value)
    return held === null ? '' : typeof held === 'boolean' ? (held ? locale.yes : locale.no) : typeof held === 'number' ? String(Number(held.toPrecision(12))).replace('.', locale.decimal) : held
  }
  const truth = (value: Result): boolean => {
    const held = checked(value)
    if (typeof held === 'string') throw new CellError('#VALUE!')
    return held !== null && held !== 0 && held !== false
  }
  function compare(a: Result, b: Result): number {
    const [x, y] = [checked(a), checked(b)]
    if (typeof x === 'string' || typeof y === 'string') {
      if (typeof x !== typeof y && x !== null && y !== null) return typeof x === 'string' ? 1 : -1
      return String(x ?? '').toLowerCase().localeCompare(String(y ?? '').toLowerCase())
    }
    return Number(x ?? 0) - Number(y ?? 0)
  }
  /** `">5"`, `"open"`. */
  function meets(criterion: Result): (value: Result) => boolean {
    const [, sign = '=', rest = ''] = typeof criterion === 'string' ? (/^(<=|>=|<>|<|>|=)?(.*)$/s.exec(criterion) ?? []) : ['', '=', '']
    const asked = typeof criterion === 'string' ? (rest !== '' && !Number.isNaN(Number(rest)) ? Number(rest) : rest) : criterion
    return value => {
      if (value instanceof CellError || (value === null && sign !== '<>')) return false
      if (typeof asked === 'number' && typeof value !== 'number') return sign === '<>'
      const diff = compare(value, asked)
      return { '=': diff === 0, '<>': diff !== 0, '<': diff < 0, '<=': diff <= 0, '>': diff > 0, '>=': diff >= 0 }[sign]!
    }
  }
  function run(node: Node, home: Grid): Result | Many {
    switch (node.kind) {
      case 'value': return node.value
      case 'range': {
        const area = areaOf(node.text, home)
        if (!area) throw new CellError('#REF!')
        const rows: Many = []
        for (let row = area.top; row < Math.min(area.bottom, Math.max(area.grid.cells.length, area.top + 1)); row++) rows.push(Array.from({ length: area.right - area.left }, (_, i) => look(area.grid, row, area.left + i).value))
        return rows
      }
      case 'one': {
        const value = number(single(run(node.of, home)))
        return node.sign === '-' ? -value : node.sign === '%' ? value / 100 : value
      }
      case 'two': {
        const [a, b] = [single(run(node.left, home)), single(run(node.right, home))]
        switch (node.sign) {
          case '&': return text(a) + text(b)
          case '+': return number(a) + number(b)
          case '-': return number(a) - number(b)
          case '*': return number(a) * number(b)
          case '^': return number(a) ** number(b)
          case '/':
            if (number(b) === 0) throw new CellError('#DIV/0!')
            return number(a) / number(b)
          default: return meetsSign(node.sign, compare(a, b))
        }
      }
      case 'call': return call(node.name, node.args, home)
    }
  }
  const meetsSign = (sign: string, diff: number): boolean => ({ '=': diff === 0, '<>': diff !== 0, '<': diff < 0, '<=': diff <= 0, '>': diff > 0, '>=': diff >= 0 })[sign]!
  function call(name: string, args: Node[], home: Grid): Result | Many {
    const value = (i: number): Result => (args[i] ? single(run(args[i], home)) : null)
    const many = (i: number): Many => {
      const found = run(args[i] ?? { kind: 'value', value: null }, home)
      return Array.isArray(found) ? found : [[found]]
    }
    const every = () => args.flatMap(arg => flat(run(arg, home)))
    const numbers = () => every().map(checked).filter((held): held is number => typeof held === 'number')
    switch (name) {
      case 'SUM': return numbers().reduce((sum, n) => sum + n, 0)
      case 'AVERAGE': {
        const all = numbers()
        if (all.length === 0) throw new CellError('#DIV/0!')
        return all.reduce((sum, n) => sum + n, 0) / all.length
      }
      case 'MIN': return numbers().reduce((least, n) => Math.min(least, n), Infinity) % Infinity || 0
      case 'MAX': return numbers().reduce((most, n) => Math.max(most, n), -Infinity) % Infinity || 0
      case 'COUNT': return every().filter(held => typeof held === 'number').length
      case 'COUNTA': return every().filter(held => held !== null && held !== '').length
      case 'COUNTIF': return flat(many(0)).filter(meets(value(1))).length
      case 'SUMIF': {
        const [test, from, sums] = [meets(value(1)), flat(many(0)), flat(many(args[2] ? 2 : 0))]
        return from.reduce<number>((sum, held, i) => (test(held) && typeof sums[i] === 'number' ? sum + (sums[i] as number) : sum), 0)
      }
      case 'IF': return truth(value(0)) ? value(1) : args[2] ? value(2) : false
      case 'IFERROR': {
        const found = guard(() => value(0))
        return found instanceof CellError ? value(1) : found
      }
      case 'AND': return every().every(truth)
      case 'OR': return every().some(truth)
      case 'NOT': return !truth(value(0))
      case 'ROUND': {
        const power = 10 ** number(value(1))
        return Math.round((number(value(0)) + Number.EPSILON) * power) / power
      }
      case 'ABS': return Math.abs(number(value(0)))
      case 'LEN': return text(value(0)).length
      case 'UPPER': return text(value(0)).toUpperCase()
      case 'LOWER': return text(value(0)).toLowerCase()
      case 'TRIM': return text(value(0)).trim().replace(/\s+/g, ' ')
      case 'CONCATENATE': return every().map(text).join('')
      case 'TODAY': return Math.floor(now())
      case 'NOW': return now()
      case 'DATE': return serialOf(number(value(0)), number(value(1)), number(value(2)))
      case 'YEAR': return dateOf(number(value(0))).getUTCFullYear()
      case 'MONTH': return dateOf(number(value(0))).getUTCMonth() + 1
      case 'DAY': return dateOf(number(value(0))).getUTCDate()
      case 'HYPERLINK': return args[1] ? value(1) : value(0)
      case 'VLOOKUP': {
        const [asked, rows, column] = [value(0), many(1), number(value(2))]
        const found = rows.find(row => !(row[0] instanceof CellError) && row[0] !== null && compare(row[0]!, asked) === 0)
        if (!found) throw new CellError('#N/A')
        if (column < 1 || column > found.length) throw new CellError('#REF!')
        return found[column - 1] ?? null
      }
      // Nothing is fetched here
      case 'IMPORTXML': case 'IMPORTDATA': case 'IMPORTHTML': case 'IMPORTFEED': case 'IMPORTRANGE': throw new CellError('#REF!')
      case 'IMAGE': return null
      default: {
        const work = functionNamed(name)
        if (!work) throw new CellError('#NAME?')
        /** The values of the arguments from this one on. A filter hides rows from `SUBTOTAL`. */
        const from = (first: number, seen = false): Result[] => args.slice(first).flatMap(arg => {
          const area = seen && arg.kind === 'range' ? areaOf(arg.text, home) : null
          return flat(area?.grid.filtered ? (run(arg, home) as Many).filter((_row, i) => !area.grid.filtered!.has(area.top + i)) : run(arg, home))
        })
        return work({ count: args.length, value, many, every: from, numbers: (first = 0, seen) => from(first, seen).map(checked).filter((held): held is number => typeof held === 'number'), number, text, compare, meets })
      }
    }
  }
  return look
}
