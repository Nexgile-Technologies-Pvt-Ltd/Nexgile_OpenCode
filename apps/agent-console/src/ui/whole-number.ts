/** Whole numbers as people write them into a field: how many days, pages, calls a minute. */

const GROUPED = /^[1-9]\d{0,2}([.,\s'’])\d{3}(?:\1\d{3})*$/
/** Two digits between two signs, as in India: `12,34,567`. */
const IN_LAKHS = /^[1-9]\d?(?:,\d{2})+,\d{3}$/

/**
 * `1500`, `1,500`, `1.500`, `1 500` and `1'500` are one: nobody has half a day or half a page, so the sign stands between the thousands. Null: no whole number, such as
 * `2.5` or `0.500`. An amount, which can have cents, is another matter: `1,500` of it can be read in two ways, and is asked again.
 * Digits of another keyboard are plain ones already when a field hands them on (`installUsualDigits`).
 */
export function wholeNumberOf(typed: string): number | null {
  const text = typed.trim()
  return /^\d{1,15}$/.test(text) || GROUPED.test(text) || IN_LAKHS.test(text) ? Number(text.replace(/\D/g, '')) : null
}
