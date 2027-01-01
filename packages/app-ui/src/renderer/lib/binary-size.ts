/** The size of a file in the units in which a limit is set: 1 GB is 1,024 MB. One decimal below ten: "9.2 GB", "612 MB". */
export function binarySize(bytes: number, locale?: string): string {
  const units = ['B', 'KB', 'MB', 'GB']
  let value = Math.max(0, bytes)
  let unit = 0
  while (value >= 1024 && unit < units.length - 1) {
    value /= 1024
    unit += 1
  }
  const isWhole = Number.isInteger(value)
  return `${new Intl.NumberFormat(locale, { maximumFractionDigits: unit > 0 && value < 10 && !isWhole ? 1 : 0 }).format(value)} ${units[unit]}`
}

/** How much of a file has arrived, in the unit of the whole: "612 of 1,024 MB". */
export function binaryShare(done: number, total: number, locale?: string): { done: string; total: string } {
  const [size, unit] = total >= 1024 ** 2 ? [1024 ** 2, 'MB'] : total >= 1024 ? [1024, 'KB'] : [1, 'B']
  const words = new Intl.NumberFormat(locale, { maximumFractionDigits: 0 })
  return { done: words.format(Math.floor(done / size)), total: `${words.format(Math.ceil(total / size))} ${unit}` }
}
