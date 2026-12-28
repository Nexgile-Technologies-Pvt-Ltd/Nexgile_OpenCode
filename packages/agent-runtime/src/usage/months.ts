/** Months of the calendar, such as `2026-12`. */
export const MONTH = /^(?:19|20|21)\d\d-(?:0[1-9]|1[0-2])$/

/** `monthsAfter('2026-12', 1)` is `2027-01`. */
export function monthsAfter(month: string, months: number): string {
  const [year, number] = month.split('-').map(Number) as [number, number]
  return new Date(Date.UTC(year, number - 1 + months, 1)).toISOString().slice(0, 7)
}

export const monthOf = (day: string): string => day.slice(0, 7)
export const firstDayOf = (month: string): string => `${month}-01`
