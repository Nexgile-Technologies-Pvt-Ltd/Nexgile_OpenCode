/** How the checks speak: whole sentences for the owner of an entry, who has never seen a query. */

export const count = (n: number, one: string, many = `${one}s`): string => `${n.toLocaleString('en-US')} ${n === 1 ? one : many}`
/** `2 of 300 rows` */
export const of = (part: number, whole: number): string => `${part.toLocaleString('en-US')} of ${count(whole, 'row')}`
export const quote = (name: string): string => `"${name}"`
/** `"a", "b" and "c"` */
export function listed(names: readonly string[], word = 'and'): string {
  const all = names.map(quote)
  return all.length < 2 ? (all[0] ?? '') : `${all.slice(0, -1).join(', ')} ${word} ${all.at(-1)}`
}

const LONGEST = 60
/** A value of a row in a sentence: on one line, short, and without the marks that change what a page or a terminal shows. */
export function shownValue(value: string | null): string {
  if (value === null) return 'nothing'
  const plain = value.toWellFormed().replace(/[\p{Cc}\p{Cf}\p{Zl}\p{Zp}]/gu, ' ')
  const letters = [...plain]
  return `"${letters.length <= LONGEST ? plain : `${letters.slice(0, LONGEST - 1).join('')}…`}"`
}

/** `2.0%`, `99%`. Never "100%" when something is missing, and never "0%" when something is there. */
export function percent(part: number, whole: number): string {
  if (whole === 0) return '0%'
  const share = (100 * part) / whole
  if (share === 0 || share === 100) return `${share}%`
  const rounded = Math.round(share)
  return rounded === 0 ? 'less than 1%' : rounded === 100 ? 'more than 99%' : `${rounded}%`
}
