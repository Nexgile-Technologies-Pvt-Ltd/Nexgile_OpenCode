/** How a column writes its numbers (OLD-8), so that a rounded one is written as the others are: `1.234,50`, `1,234.50`, `1234.5`. */

export interface NumberFormat {
  /** What stands before the digits behind the point; null for whole numbers. */
  decimal: '.' | ',' | null
  /** What stands between thousands, or nothing. */
  group: string
}

/**
 * The way that fits all values: of two signs the last one stands before the decimals. One sign alone that three digits follow in every
 * value (`1,234`) is between thousands when it is a comma, or comes twice in one of them; a point then stands before three decimals.
 */
export function numberFormatOf(values: Iterable<string>): NumberFormat {
  let decimal: NumberFormat['decimal'] = null
  let group = ''
  let alone: string | null = null
  for (const value of values) {
    const signs = value.trim().replace(/^[-+−]/, '').match(/[.,'\u00a0 ]/g) ?? []
    if (signs.length === 0) continue
    const last = signs.at(-1)!
    if (signs.some((s) => s !== last)) return { decimal: last as '.' | ',', group: signs[0]! }
    if (signs.length > 1 || last === "'" || last === ' ' || last === '\u00a0') group = last
    else if (!/[.,]\d{3}$/.test(value.trim())) decimal = last as '.' | ','
    else alone = last
  }
  if (alone !== null && decimal === null && group === '') return alone === ',' ? { decimal: null, group: ',' } : { decimal: '.', group: '' }
  if (group !== '' && decimal === null && alone !== null && alone !== group) decimal = alone as '.' | ','
  return { decimal, group: group === decimal ? '' : group }
}

/** The nearest multiple of `step`, halves away from zero, with as many decimals as before; a text that is no number stays. */
export function roundNumber(written: string, { decimal, group }: NumberFormat, step: number): string {
  const value = written.trim()
  const sign = /^[-−]/.test(value) ? value[0]! : ''
  const plain = value.replace(/^[-+−]/, '')
  const [whole = '', decimals = ''] = decimal === null ? [plain] : plain.split(decimal)
  const digits = group === '' ? whole : whole.replaceAll(group, '')
  if (!/^\d{1,15}$/.test(digits) || !/^\d*$/.test(decimals)) return written
  const units = BigInt(digits + decimals)
  const one = BigInt(step) * 10n ** BigInt(decimals.length)
  const rounded = String(((units + one / 2n) / one) * BigInt(step))
  const grouped = group !== '' && (whole.includes(group) || rounded.length > digits.length) ? rounded.replace(/\B(?=(\d{3})+$)/g, group) : rounded
  return `${rounded === '0' ? '' : sign}${grouped}${decimals === '' ? '' : `${decimal}${'0'.repeat(decimals.length)}`}`
}
