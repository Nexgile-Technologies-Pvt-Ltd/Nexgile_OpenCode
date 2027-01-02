/**
 * A question of one's own, in SOQL. It only reads, in the kinds of records that the area has allowed, and with the rights of the account.
 * https://developer.salesforce.com/docs/atlas.en-us.api_rest.meta/api_rest/resources_query.htm
 */
import { startOf } from '@nexgile/agent-spec/cut'
import { BadInput } from '../../calls/fill.ts'
import type { Json, JsonObject } from '../../json.ts'
import { isText } from '../common.ts'
import type { AppFunction, FunctionParts } from '../index.ts'
import { listOf, moneyOfCompany, NAME, rowsOf } from './records.ts'
import { plain } from './reports.ts'
import { type Column, type Given, MOST_GROUPS, readQuestion } from './soql.ts'

const USUAL_ROWS = 200
const MOST_ROWS = 2_000

/** "Name" and one value or several, as somebody writes them into a form: every value is a text, and the field that it is compared with says what it means. */
function givenIn(input: JsonObject): Given {
  const given = new Map<string, readonly string[]>()
  for (const { name, value, values } of listOf<{ name: string; value?: string; values?: string[] }>(input.values)) {
    if (!/^[A-Za-z]\w*$/.test(name)) throw new BadInput(`"${name}" is no name for a value: it has letters, digits and "_".`)
    if (given.has(name)) throw new BadInput(`"values" has "${name}" twice.`)
    if ((value === undefined) === (values === undefined)) throw new BadInput(`"${name}" has either one "value" or several "values".`)
    given.set(name, values ?? [value!])
  }
  return given
}
/** Sums come "in the org's default currency", whatever the currencies of the records are. */
async function currencyOfSums(parts: Pick<FunctionParts, 'ask'>): Promise<string | null> {
  const one = await moneyOfCompany(parts)
  if (one !== null) return one
  const { value, status } = await parts.ask({ method: 'GET', path: '/query', query: { q: 'SELECT IsoCode FROM CurrencyType WHERE IsCorporate = true' } }, {}, { takes: [400] })
  const [row] = status === 400 ? [] : ((value as { records?: JsonObject[] }).records ?? [])
  return isText(row?.IsoCode) ? row.IsoCode : null
}
const valueAt = (row: JsonObject, at: readonly string[]): Json => at.reduce<Json>((value, step) => (typeof value === 'object' && value !== null && !Array.isArray(value) ? (value[step] ?? null) : null), row)

/** As the cells of a report: an amount with its currency, a time in one zone, and nothing as null. */
function cellOf(row: JsonObject, { type, at, currencyAt }: Column, currency: string | null): string | null {
  const value = valueAt(row, at)
  if (value === null || value === '') return null
  if (typeof value === 'number') return [plain(value), ...(type === 'amount' ? [(currencyAt && valueAt(row, currencyAt)) ?? currency] : [])].filter(isText).join(' ')
  if (type === 'date-time' && typeof value === 'string' && !Number.isNaN(Date.parse(value))) return new Date(Date.parse(value)).toISOString().replace(/\.\d{3}Z$/, 'Z')
  return typeof value === 'object' ? JSON.stringify(value) : String(value)
}

const askInSoql: AppFunction = async (parts) => {
  const { input, ask } = parts
  const kinds = listOf<string>(input.kinds)
  const odd = kinds.find((one) => !NAME.test(one))
  if (odd !== undefined) throw new BadInput(`"${startOf(odd, 80)}" is no kind of record.`)
  const wanted = Math.min(typeof input.rows === 'number' ? input.rows : USUAL_ROWS, MOST_ROWS)
  const { text, kind, columns, isCount, isGrouped, hasLongTexts } = await readQuestion(String(input.question), { kinds, given: givenIn(input), most: wanted }, parts)
  if (encodeURIComponent(text).length > 15_000) throw new BadInput('This question is too long for Salesforce. Ask with fewer or shorter conditions.')
  const shown = columns.map(({ column, title, type }) => ({ column, title, type }))
  if (isCount) {
    const { value } = await ask({ method: 'GET', path: '/query', query: { q: '${input.text}' } }, { text })
    return { kind, columns: shown, rows: [], count: (value as { totalSize: number }).totalSize, isCut: false }
  }
  const most = isGrouped ? Math.min(wanted, MOST_GROUPS) : wanted
  const rows = await rowsOf(parts, text, hasLongTexts ? 200 : MOST_ROWS)
  const amounts = columns.filter((one) => one.type === 'amount' && rows.some((row) => typeof valueAt(row, one.at) === 'number' && !(one.currencyAt && valueAt(row, one.currencyAt))))
  const currency = amounts.length === 0 ? null : await (isGrouped ? currencyOfSums(parts) : moneyOfCompany(parts))
  return {
    kind, columns: shown, count: null, isCut: rows.length > most,
    rows: rows.slice(0, most).map((row) => {
      const url = (row.attributes as JsonObject | undefined)?.url
      return { record: !isGrouped && isText(url) ? url.slice(url.lastIndexOf('/') + 1) : null, cells: columns.map((column) => cellOf(row, column, currency)) }
    }),
  }
}
export const RUN: Readonly<Record<string, AppFunction>> = { 'ask-in-soql': askInSoql }
