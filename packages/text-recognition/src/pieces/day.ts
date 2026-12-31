/** The day on a stamp: "14 MAR 2026", "14.03.2026", "2026-03-14", "14. März 26". A day that can be two, such as 03/04/2026, is none. */
const MONTHS: ReadonlyArray<readonly [RegExp, number]> = [
  [/^(?:jan|jän|gen|ene)/, 1], [/^(?:feb|fév|fev)/, 2], [/^(?:mar|mär|mrz|mrt)/, 3], [/^(?:apr|avr|abr)/, 4], [/^(?:may|mai|mag|maj|mei)/, 5], [/^(?:jun|juin|giu)/, 6],
  [/^(?:jul|juil|lug)/, 7], [/^(?:aug|aoû|aou|ago)/, 8], [/^(?:sep|set)/, 9], [/^(?:oct|okt|ott)/, 10], [/^(?:nov)/, 11], [/^(?:dec|dez|déc|dic)/, 12],
]

export function dayIn(text: string): string | null {
  const plain = text.toLowerCase().replace(/[‐-―−]/g, '-')
  const found = new Set<string>()
  const add = (year: string, month: number, day: number) => {
    const full = year.length === 2 ? 2000 + Number(year) : Number(year)
    const date = new Date(Date.UTC(full, month - 1, day))
    if (full >= 1900 && full < 2100 && date.getUTCMonth() === month - 1 && date.getUTCDate() === day) found.add(date.toISOString().slice(0, 10))
  }
  for (const [, year, month, day] of plain.matchAll(/(?<!\d)(\d{4})\s*[-./]\s*(\d{1,2})\s*[-./]\s*(\d{1,2})(?!\d)/g)) add(year!, Number(month), Number(day))
  for (const [, first, sign, second, year] of plain.matchAll(/(?<![\d.])(\d{1,2})\s*([-./])\s*(\d{1,2})\s*[-./]\s*(\d{4}|\d{2})(?!\d)/g)) {
    const [a, b] = [Number(first), Number(second)]
    // with a full stop the day comes first everywhere; with a slash or a dash only when the other way cannot be
    if (sign === '.' || a > 12 || a === b) add(year!, b, a)
    else if (b > 12) add(year!, a, b)
  }
  for (const [, day, name, year] of plain.matchAll(/(?<!\d)(\d{1,2})\s*[.\-/]?\s*(\p{L}{3,10})\.?\s*[-/,]?\s*'?(\d{4}|\d{2})(?!\d)/gu)) add(year!, monthOf(name!), Number(day))
  for (const [, name, day, year] of plain.matchAll(/(\p{L}{3,10})\.?\s*(\d{1,2})\s*,?\s+(\d{4})(?!\d)/gu)) add(year!, monthOf(name!), Number(day))
  return found.size === 1 ? [...found][0]! : null
}
const monthOf = (name: string): number => MONTHS.find(([form]) => form.test(name))?.[1] ?? 0
