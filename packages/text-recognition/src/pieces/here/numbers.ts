/** A number as it stands on an axis: "1,200", "1.200", "0,5", "40 %", "-3", "12k". Null: it is none. */
export function numberOf(text: string): number | null {
  const bare = text.replace(/\s/g, '').replace(/[%€$£]|EUR|USD/gi, '').replace(/[–—−]/g, '-').replace(/^[oO]$/, '0')
  const match = /^(-?)(\d{1,3}(?:[.,']\d{3})+|\d+)(?:([.,])(\d+))?([kKM]?)$/.exec(bare)
  if (!match) return null
  const [, minus, whole, , rest, unit] = match
  const value = Number(`${whole!.replace(/[.,']/g, '')}${rest === undefined ? '' : `.${rest}`}`)
  return (minus === '-' ? -1 : 1) * value * (unit === '' ? 1 : unit === 'M' ? 1_000_000 : 1000)
}
