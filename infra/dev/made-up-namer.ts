/**
 * The model of the local stack that is asked for the new name of a column or a table that is gone in a source of the company map (CMP-8,
 * `apps/platform-api/src/company-map/watch/new-names.ts`). It knows a few words that mean the same, and two names that share a word. Of everything else it
 * says nothing, as a careful model does. Development and test only.
 */
import { messageText, type FakeResponder } from '../../apps/electron/e2e/support/fake-llm-server.ts'

export const NAMER_FAKE_MODEL = 'nexgile-fake-repair'

const SAME: readonly (readonly string[])[] = [
  ['land', 'land1', 'country', 'pays'], ['name', 'name1', 'company', 'firm', 'firma'], ['ort', 'ort01', 'city', 'town', 'stadt'], ['plz', 'pstlz', 'zip', 'postcode'], ['kunde', 'customer', 'client', 'kunnr'],
  ['rechnung', 'invoice', 'bill', 'bills', 'invoices'], ['betrag', 'amount', 'total', 'netwr'], ['datum', 'date', 'day', 'booked'],
]
const wordsIn = (name: string): string[] => name.split('.').at(-1)!.replace(/([a-z])([A-Z])/g, '$1 $2').toLowerCase().split(/[^\p{L}\p{N}]+/u).filter((word) => word !== '' && word !== 'old' && word !== 'new')
const meansTheSame = (one: string, other: string): boolean => wordsIn(one).some((a) => wordsIn(other).some((b) => SAME.some((words) => words.includes(a) && words.includes(b))))

interface Asked {
  columns: Array<{ gone: Array<{ id: string; column: string }>; there: Array<{ column: string }> }>
  tables: Array<{ id: string; table: string; there: Array<{ table: string }> }>
}
/** Null: that is another question. */
export function madeUpNames(message: string): string | null {
  let asked: Partial<Asked>
  try {
    asked = JSON.parse(message) as Partial<Asked>
  } catch {
    return null
  }
  if (!Array.isArray(asked?.columns) || !Array.isArray(asked.tables)) return null
  const fit = (id: string, gone: string, there: readonly string[]) => {
    const same = there.filter((name) => meansTheSame(gone, name))
    return same.length === 1 ? [{ id, is: same[0]!, because: 'language' }] : []
  }
  return JSON.stringify({
    found: [
      ...asked.columns.flatMap(({ gone, there }) => gone.flatMap(({ id, column }) => fit(id, column, there.map((one) => one.column)))),
      ...asked.tables.flatMap(({ id, table, there }) => fit(id, table, there.map((one) => one.table))),
    ],
  })
}

export const playMadeUpNamer: FakeResponder = (body) => {
  if (body?.model !== NAMER_FAKE_MODEL || !Array.isArray(body.messages)) return undefined
  const content = madeUpNames(body.messages.filter((one: { role?: string }) => one?.role === 'user').map(messageText).join('\n\n'))
  return content === null ? undefined : { content, usage: { prompt_tokens: 400, completion_tokens: 30 } }
}
