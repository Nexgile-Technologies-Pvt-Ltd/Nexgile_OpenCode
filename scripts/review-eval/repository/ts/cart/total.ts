export interface Line {
  sku: string
  /** Cents. */
  price: number
  count: number
}

export interface Voucher {
  code: string
  /** Cents. */
  amount: number
}

/** What the customer pays, in cents. Never less than nothing. */
export function total(lines: readonly Line[], voucher?: Voucher): number {
  const sum = lines.reduce((all, line) => all + line.price * line.count, 0)
  const off = voucher ? voucher.amount : 0
  return Math.max(0, sum - off)
}

/** The average price of one piece, in cents, or null for an empty basket. */
export function averagePrice(lines: readonly Line[]): number | null {
  const pieces = lines.reduce((all, line) => all + line.count, 0)
  if (pieces === 0) return null
  return Math.round(total(lines) / pieces)
}

/** Lines of the same article become one. The basket that comes in is not changed. */
export function merged(lines: readonly Line[]): Line[] {
  const bySku = new Map<string, Line>()
  for (const line of lines) {
    const known = bySku.get(line.sku)
    if (known) known.count += line.count
    else bySku.set(line.sku, { ...line })
  }
  return [...bySku.values()]
}
