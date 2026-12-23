/** The tax of an amount, rounded to the nearest cent. */
export function taxOf(cents: number, rate: number): number {
  return Math.round(cents * rate)
}

/** The total of an order: its lines, less the discount, with the tax. */
export function totalOf(lines: number[], discount: number, rate: number): number {
  const net = lines.reduce((sum, cents) => sum + cents, 0)
  const after = net - Math.round(net * discount)
  return after + taxOf(after, rate)
}
