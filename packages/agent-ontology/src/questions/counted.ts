/**
 * How many of some fixed numbers are not above the number of a row: the public holidays of forty years up to its day, for the working days of a company. As one condition for each they are 400 in one
 * row, and the check of the statements takes that for an attack. Some systems have a function for it. For the others the numbers stand in a few texts of digits: one text has the first number of each
 * quarter of a year, the next one the second, and so on. A row looks at its own quarter only, and at two or three of its numbers.
 */

/** Reads the whole number that stands in a text of digits, from this place on, counted from 1. */
export type DigitsIn = (text: string, from: string, length: number) => string

/** So many numbers stand in one place on average, whatever they count: days or minutes. */
const IN_ONE = 3

/** `number`: what the row has. `sorted`: whole numbers, the smallest first, and each of them once. */
export function countedInTexts(number: string, sorted: readonly number[], digitsIn: DigitsIn): string {
  const [first, last] = [sorted[0]!, sorted.at(-1)!]
  const size = Math.ceil((last - first + 1) / Math.max(1, Math.ceil(sorted.length / IN_ONE)))
  const places = Array.from({ length: Math.floor((last - first) / size) + 1 }, (): number[] => [])
  for (const one of sorted) places[Math.floor((one - first) / size)]!.push(one - first)
  const most = Math.max(...places.map((place) => place.length))
  const place = `floor((${number} - ${first}) / ${size}.0)`
  const read = (each: readonly number[]): string => {
    const length = String(Math.max(...each)).length
    return digitsIn(each.map((one) => String(one).padStart(length, '0')).join(''), `${place} * ${length} + 1`, length)
  }
  let count = 0
  const before = read(places.map((place) => { const own = count; count += place.length; return own }))
  // a number that the place of the row does not have is above all others
  const atLeast = Array.from({ length: most }, (_, at) => read(places.map((place) => place[at] ?? last - first + size)))
  const among = (from: number, to: number): string => {
    if (from === to) return String(from)
    const middle = Math.ceil((from + to) / 2)
    return `(case when ${number} - ${first} >= ${atLeast[middle - 1]!} then ${among(middle, to)} else ${among(from, middle - 1)} end)`
  }
  return `(case when ${number} < ${first} then 0 when ${number} >= ${last} then ${sorted.length} else ${before} + ${among(0, most)} end)`
}
