/**
 * More functions of a spreadsheet for the made-up Google Sheets and the made-up Excel (ACT-1, #2135). Both have them with these names and this order
 * of the arguments.
 *
 * - https://support.google.com/docs/table/25273
 * - https://support.microsoft.com/en-us/office/excel-functions-by-category-5f91f4e9-7b42-46d2-9bd1-63f26a86c0eb
 */
import { dateOf, serialOf } from './sheet-cells.ts'
import { CellError, type Result } from './sheet-formulas.ts'

export interface Kit {
  count: number
  value: (i: number) => Result
  many: (i: number) => Result[][]
  /** The numbers of these arguments, and of all without one. `seen`: only of the rows that a filter shows. */
  numbers: (from?: number, seen?: boolean) => number[]
  every: (from: number, seen?: boolean) => Result[]
  number: (value: Result) => number
  text: (value: Result) => string
  compare: (a: Result, b: Result) => number
  meets: (criterion: Result) => (value: Result) => boolean
}

const sum = (all: readonly number[]) => all.reduce((total, n) => total + n, 0)
const some = (all: readonly number[], least = 1) => {
  if (all.length < least) throw new CellError('#DIV/0!')
  return all
}
const mean = (all: readonly number[]) => sum(some(all)) / all.length
const spread = (all: readonly number[], less: 0 | 1) => {
  const middle = mean(some(all, 1 + less))
  return sum(all.map(n => (n - middle) ** 2)) / (all.length - less)
}
const sorted = (all: readonly number[]) => [...all].sort((a, b) => a - b)
function share(all: readonly number[], part: number): number {
  const line = sorted(all)
  if (line.length === 0 || part < 0 || part > 1) throw new CellError('#VALUE!')
  const at = part * (line.length - 1)
  const [low, high] = [line[Math.floor(at)]!, line[Math.ceil(at)]!]
  return low + (high - low) * (at - Math.floor(at))
}
const nth = (all: readonly number[], k: number) => {
  if (k < 1 || k > all.length) throw new CellError('#VALUE!')
  return all[Math.floor(k) - 1]!
}
const power = (value: number, digits: number, round: (n: number) => number) => {
  const by = 10 ** digits
  // 1.005 * 100 is 100.49999999999999: what a person sees decides
  return (Math.sign(value) * round(Number((Math.abs(value) * by).toPrecision(15)))) / by
}
/** The values of `sums` where every pair of a range and a condition holds. */
function where({ many, meets, value, count }: Kit, sums: readonly Result[], from: number): Result[] {
  const tests = Array.from({ length: Math.floor((count - from) / 2) }, (_x, i) => ({ range: many(from + i * 2).flat(), test: meets(value(from + i * 2 + 1)) }))
  if (tests.length === 0 || tests.some(({ range }) => range.length !== sums.length)) throw new CellError('#VALUE!')
  return sums.filter((_held, i) => tests.every(({ range, test }) => test(range[i] ?? null)))
}
const onlyNumbers = (all: readonly Result[]) => all.filter((held): held is number => typeof held === 'number')
const isFree = (day: number, holidays: ReadonlySet<number>) => [0, 6].includes(dateOf(day).getUTCDay()) || holidays.has(day)
const months = (serial: number, by: number, last: boolean) => {
  const at = dateOf(Math.floor(serial))
  const [year, month] = [at.getUTCFullYear(), at.getUTCMonth() + 1 + Math.trunc(by)]
  const end = dateOf(serialOf(year, month + 1, 0)).getUTCDate()
  return serialOf(year, month, last ? end : Math.min(at.getUTCDate(), end))
}
const worth = (rate: number, all: readonly number[]) => all.reduce((total, n, i) => total + n / (1 + rate) ** (i + 1), 0)

type Do = (kit: Kit) => Result
const SUBTOTALS: Record<number, (all: readonly number[], every: readonly Result[]) => number> = {
  1: mean, 2: all => all.length, 3: (_all, every) => every.filter(held => held !== null && held !== '').length, 4: all => (all.length === 0 ? 0 : Math.max(...all)), 5: all => (all.length === 0 ? 0 : Math.min(...all)),
  6: all => all.reduce((total, n) => total * n, 1), 7: all => Math.sqrt(spread(all, 1)), 8: all => Math.sqrt(spread(all, 0)), 9: sum, 10: all => spread(all, 1), 11: all => spread(all, 0),
}
const FUNCTIONS: Record<string, Do> = {
  SUMIFS: kit => sum(onlyNumbers(where(kit, kit.many(0).flat(), 1))),
  COUNTIFS: kit => where(kit, kit.many(0).flat().map(() => 1), 0).length,
  AVERAGEIFS: kit => mean(onlyNumbers(where(kit, kit.many(0).flat(), 1))),
  AVERAGEIF: ({ many, meets, value, count }) => {
    const [test, sums] = [meets(value(1)), many(count > 2 ? 2 : 0).flat()]
    return mean(onlyNumbers(many(0).flat().map((held, i) => (test(held) ? (sums[i] ?? null) : null))))
  },
  COUNTBLANK: ({ many }) => many(0).flat().filter(held => held === null || held === '').length,
  MEDIAN: ({ numbers }) => share(numbers(), 0.5),
  PRODUCT: ({ numbers }) => numbers().reduce((total, n) => total * n, 1),
  'STDEV.S': ({ numbers }) => Math.sqrt(spread(numbers(), 1)), 'STDEV.P': ({ numbers }) => Math.sqrt(spread(numbers(), 0)), 'VAR.S': ({ numbers }) => spread(numbers(), 1), 'VAR.P': ({ numbers }) => spread(numbers(), 0),
  LARGE: ({ many, value, number }) => nth(sorted(onlyNumbers(many(0).flat())).reverse(), number(value(1))),
  SMALL: ({ many, value, number }) => nth(sorted(onlyNumbers(many(0).flat())), number(value(1))),
  'PERCENTILE.INC': ({ many, value, number }) => share(onlyNumbers(many(0).flat()), number(value(1))),
  SUBTOTAL: ({ value, number, numbers, every }) => {
    const kind = number(value(0))
    const work = SUBTOTALS[kind > 100 ? kind - 100 : kind]
    if (!work) throw new CellError('#VALUE!')
    return work(numbers(1, true), every(1, true))
  },
  SUMPRODUCT: ({ count, many }) => {
    const all = Array.from({ length: count }, (_x, i) => many(i).flat())
    if (all.some(one => one.length !== all[0]!.length)) throw new CellError('#VALUE!')
    return sum(all[0]!.map((_held, i) => all.reduce((total, one) => total * (typeof one[i] === 'number' ? (one[i] as number) : 0), 1)))
  },
  ROUNDUP: ({ value, number }) => power(number(value(0)), number(value(1)), Math.ceil),
  ROUNDDOWN: ({ value, number }) => power(number(value(0)), number(value(1)), Math.floor),
  INT: ({ value, number }) => Math.floor(number(value(0))),
  SQRT: ({ value, number }) => {
    if (number(value(0)) < 0) throw new CellError('#VALUE!')
    return Math.sqrt(number(value(0)))
  },
  MOD: ({ value, number }) => {
    const [a, b] = [number(value(0)), number(value(1))]
    if (b === 0) throw new CellError('#DIV/0!')
    return a - b * Math.floor(a / b)
  },
  INDEX: ({ many, value, number, count }) => {
    const rows = many(0)
    const [row, column] = rows.length === 1 && count === 2 ? [1, number(value(1))] : [number(value(1)) || 1, count > 2 ? number(value(2)) || 1 : 1]
    if (row < 1 || column < 1 || row > rows.length || column > rows[0]!.length) throw new CellError('#REF!')
    return rows[row - 1]![column - 1] ?? null
  },
  MATCH: ({ many, value, number, count, compare }) => {
    const [asked, line, kind] = [value(0), many(1).flat(), count > 2 ? number(value(2)) : 1]
    const found = kind === 0 ? line.findIndex(held => held !== null && !(held instanceof CellError) && compare(held, asked) === 0) : line.findLastIndex(held => held !== null && !(held instanceof CellError) && (kind > 0 ? compare(held, asked) <= 0 : compare(held, asked) >= 0))
    if (found < 0) throw new CellError('#N/A')
    return found + 1
  },
  LEFT: ({ value, text, number, count }) => text(value(0)).slice(0, count > 1 ? number(value(1)) : 1),
  RIGHT: ({ value, text, number, count }) => {
    const [held, size] = [text(value(0)), count > 1 ? number(value(1)) : 1]
    return size <= 0 ? '' : held.slice(-size)
  },
  MID: ({ value, text, number }) => text(value(0)).slice(number(value(1)) - 1, number(value(1)) - 1 + number(value(2))),
  ISBLANK: ({ value }) => value(0) === null,
  EDATE: ({ value, number }) => months(number(value(0)), number(value(1)), false),
  EOMONTH: ({ value, number }) => months(number(value(0)), number(value(1)), true),
  NETWORKDAYS: ({ value, number, many, count }) => {
    const [from, to, free] = [Math.floor(number(value(0))), Math.floor(number(value(1))), new Set(count > 2 ? onlyNumbers(many(2).flat()) : [])]
    let days = 0
    for (let day = Math.min(from, to); day <= Math.max(from, to); day++) if (!isFree(day, free)) days++
    return from <= to ? days : -days
  },
  WORKDAY: ({ value, number, many, count }) => {
    let [day, left] = [Math.floor(number(value(0))), Math.trunc(number(value(1)))]
    const free = new Set(count > 2 ? onlyNumbers(many(2).flat()) : [])
    const step = Math.sign(left)
    while (left !== 0) {
      day += step
      if (!isFree(day, free)) left -= step
    }
    return day
  },
  PMT: ({ value, number, count }) => {
    const [rate, times, now, later = 0, start = 0] = Array.from({ length: Math.min(count, 5) }, (_x, i) => number(value(i))) as [number, number, number, number?, number?]
    if (times === 0) throw new CellError('#VALUE!')
    if (rate === 0) return -(now + later) / times
    const grown = (1 + rate) ** times
    return (-rate * (now * grown + later)) / ((1 + rate * (start ? 1 : 0)) * (grown - 1))
  },
  NPV: ({ value, number, numbers }) => worth(number(value(0)), numbers(1)),
  IRR: ({ numbers }) => {
    const all = numbers(0)
    if (!all.some(n => n > 0) || !all.some(n => n < 0)) throw new CellError('#VALUE!')
    // halving finds it for every row of payments that begins with an expense
    let [low, high] = [-0.999, 10]
    const isUp = worth(low, all) > worth(high, all)
    for (let i = 0; i < 200; i++) {
      const middle = (low + high) / 2
      if (worth(middle, all) > 0 === isUp) low = middle
      else high = middle
    }
    return (low + high) / 2
  },
}
const SAME: Record<string, string> = { STDEV: 'STDEV.S', STDEVP: 'STDEV.P', VAR: 'VAR.S', VARP: 'VAR.P', PERCENTILE: 'PERCENTILE.INC' }
export const functionNamed = (name: string): Do | undefined => (Object.hasOwn(FUNCTIONS, SAME[name] ?? name) ? FUNCTIONS[SAME[name] ?? name] : undefined)
