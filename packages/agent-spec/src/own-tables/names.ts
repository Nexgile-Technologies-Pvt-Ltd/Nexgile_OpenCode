/** The names of the fields that a table in a file gets: made of its headings, so that a query can name them. */
import { parseQuery } from '../asked/parse.ts'
import { lettersOf } from '../data-step/rows.ts'
import { fieldNameProblem, idProblem } from '../schema/text.ts'
import { PACKAGE_LIMITS } from '../schema/limits.ts'

const LETTERS: Readonly<Record<string, string>> = { ä: 'ae', ö: 'oe', ü: 'ue', ß: 'ss', æ: 'ae', ø: 'oe', å: 'aa', ł: 'l', đ: 'd', ð: 'd', þ: 'th', ı: 'i', œ: 'oe', '%': ' percent ', '€': ' eur ', $: ' usd ', '&': ' and ', '#': ' no ' }
const plain = (text: string, gap: string): string =>
  text.toLowerCase().replace(/[äöüßæøåłđðþıœ%€$&#]/g, (sign) => LETTERS[sign]!).normalize('NFKD').replace(/\p{M}/gu, '').replace(/[^a-z0-9]+/g, gap).replace(new RegExp(`^${gap}+|${gap}+$`, 'g'), '')

/** Whether a query can say this name without quotes: `order` and `date` are words of the language too. */
const canBeAsked = (name: string): boolean => parseQuery(`SELECT ${name}, SUM(${name}) FROM rows WHERE ${name} = 1 GROUP BY ${name} ORDER BY ${name}`).ok

/** `Umsatz (netto)` is `umsatz_netto`, `2025` is `c_2025`, and what has no letters is called as a spreadsheet does: `column_c`. No two are the same. */
export function fieldNames(headings: ReadonlyArray<string | null>): string[] {
  const used = new Set<string>()
  return headings.map((heading, index) => {
    const words = plain(heading ?? '', '_').slice(0, PACKAGE_LIMITS.fieldName - 8).replace(/_+$/, '')
    let name = words === '' ? `column_${lettersOf(index).toLowerCase()}` : /^\d/.test(words) ? `c_${words}` : words
    if (fieldNameProblem(name) !== null || !canBeAsked(name)) name = `${name}_value`
    let own = name
    for (let count = 2; used.has(own); count++) own = `${name}_${count}`
    used.add(own)
    return own
  })
}

/** The id of a table by the name of its file and its sheet: `Targets 2026.xlsx` is `targets-2026`. */
export function tableId(name: string, taken: ReadonlySet<string>): string {
  const words = plain(name.replace(/\.(csv|tsv|txt|xlsx|xlsm|json|jsonl|ndjson)$/i, ''), '-').slice(0, PACKAGE_LIMITS.id - 8).replace(/-+$/, '') || 'table'
  // `2026` and `order` are no names in a query
  const own = idProblem(words) === null && /^[a-z]/.test(words) && parseQuery(`SELECT a FROM ${words.replaceAll('-', '_')}`).ok ? words : `table-${words}`
  let id = own
  for (let count = 2; taken.has(id); count++) id = `${own}-${count}`
  return id
}
