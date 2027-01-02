/** What an answer says to somebody who sees only some rows of one table and all rows of another one (#2461). */
import { describe, expect, test } from 'bun:test'
import { askableOf, checkQuestion, type CheckedQuestion } from '@nexgile/agent-spec/asked'
import { THREE_ACROSS, THREE_MAP, THREE_OBJECTS, THREE_TODAY } from '../../../bench/index.ts'
import { halfSeen, looksEmpty, notTheSame, planQuestion, sayRights } from '../index.ts'

const askable = askableOf(THREE_MAP, THREE_OBJECTS, () => true, ['boss'], THREE_ACROSS)
const { tables, overThings } = askable
const checked = (sql: string, map = askable): CheckedQuestion => {
  const found = checkQuestion(sql, map, { today: THREE_TODAY, limit: 200 })
  if (!found.ok) throw new Error(`${sql}: ${found.problems[0]!.message}`)
  return found.question
}
const says = (of: string, partner: string): string => `Where a row of "${of}" has no "${partner}" here, there can be one that the person who asks may not see: they see only some rows of "${partner}".`

describe('what looks as if it were not there', () => {
  const ROWS: Record<string, number> = { account: 900, contact: 4_000, debtor: 1_000, invoice: 8_000, invoice_line: 62_000, client: 700, ticket: 30_000 }
  const told = (sql: string, some: string[], isCounted = false): string[] => {
    const made = planQuestion({ question: checked(sql), tables, rowsOf: (id) => ROWS[id]!, ...(isCounted && { partners: { extraParts: 4 } }) })
    if (!made.ok) throw new Error(made.message)
    return looksEmpty(made.plan, (_, { id }) => some.includes(id), (made.plan.partners ?? []).map((one) => ({ ...one, notCounted: 'rights' })))
  }
  const LINES = 'select count(*) as n from invoice i left join invoice_line l on l.company = i.company and l.no = i.no'
  const WITHOUT = 'select count(*) as n from invoice i where not exists (select 1 from invoice_line l where l.company = i.company and l.no = i.no)'
  test('in one source: a row that stays without its partner, and one that is looked for because it has none', () => {
    expect(told(LINES, ['invoice_line'])).toEqual([says('Invoice', 'Line of an invoice')])
    expect(told(WITHOUT, ['invoice_line'])).toEqual([says('Invoice', 'Line of an invoice')])
  })
  test('says nothing where all rows are seen, where both are seen in part, or where a row without a partner is gone', () => {
    for (const some of [[], ['invoice'], ['invoice', 'invoice_line']]) expect([told(LINES, some), told(WITHOUT, some)]).toEqual([[], []])
    expect(told(LINES.replace('left join', 'join'), ['invoice_line'])).toEqual([])
    expect(told(WITHOUT.replace('not exists', 'exists'), ['invoice_line'])).toEqual([])
  })
  test('over two sources: also where both are seen in part, for nobody knows whether it is the same part', () => {
    const sql = 'select count(*) as n from invoice i where not exists (select 1 from ticket t where t.company = i.company and t.invoice_no = i.no)'
    expect(told(sql, ['ticket'])).toEqual([says('Invoice', 'Ticket')])
    expect(told(sql, ['ticket', 'invoice'])).toEqual([says('Invoice', 'Ticket')])
    expect(told(sql, ['invoice'])).toEqual([])
  })
  test('says it once: not where it is said already that nobody counts who has no partner', () => {
    const sql = 'select c.country, count(*) as n from ticket t left join customer c on c.kunnr = t.client_no group by 1'
    expect(told(sql, ['debtor'])).toEqual([says('Ticket', 'Debtor')])
    expect(told(sql, ['debtor'], true)).toEqual([])
  })
})

describe('numbers that do not count the same rows', () => {
  const { map } = overThings!
  const titles = { number: (id: string) => map.numbers[id]?.title ?? id, object: (id: string) => map.objects[id]?.title ?? id }
  const told = (sql: string, ...some: string[]): string | null => notTheSame(checked(sql), titles, (id) => some.includes(id))
  const SHARE = 'select handling / turnover as share'
  const apart = (every: string, some: string): string => `"${every}" counts all rows, and "${some}" only those that the person who asks may see. So they are not about the same, and what is worked out of both can be wrong. Say this right beside the number.`
  test('of two sources, and beside each other too', () => {
    expect(told(SHARE, 'invoice')).toBe(apart('Handling time', 'Turnover'))
    expect(told(SHARE, 'ticket')).toBe(apart('Turnover', 'Handling time'))
    expect(told('select handling, turnover', 'invoice')).toBe(apart('Handling time', 'Turnover'))
  })
  test('not where both are seen whole, or both in part, or there is one alone', () => {
    expect([told(SHARE), told(SHARE, 'invoice', 'ticket'), told('select turnover', 'invoice'), told('select count(*) as n from invoice', 'invoice')]).toEqual([null, null, null, null])
  })
})

describe('a number that looks into a second table for each of its rows', () => {
  // every debtor of the ERP, and the language that Support knows of them
  const german = { ...THREE_MAP.numbers.turnover!, id: 'german', title: 'Speaks German', object: undefined, thing: 'customer', formula: '100 * count(language == "de") / count()', where: undefined, day: undefined } as unknown as typeof THREE_MAP.numbers[string]
  const wider = askableOf({ ...THREE_MAP, numbers: { ...THREE_MAP.numbers, german } }, THREE_OBJECTS, () => true, ['boss'], THREE_ACROSS)
  const { map } = wider.overThings!
  const titles = { number: (id: string) => map.numbers[id]?.title ?? id, object: (id: string) => map.objects[id]?.title ?? id }
  const question = checked('select german', wider)
  const HALF = '"Speaks German" counts all rows of "Debtor", and the person who asks may see only some rows of "Client". What they may not see counts here as if it were not there, so this number can be wrong. Say this right beside the number.'
  const told = (...some: string[]): string[] => halfSeen(question, titles, (id) => some.includes(id))
  test('says so where all of its own rows are seen and only some of the others', () => expect(told('client')).toEqual([HALF]))
  test('not where all are seen, where its own are seen in part too, and of a number with one table', () => {
    expect([told(), told('debtor'), told('client', 'debtor'), halfSeen(checked('select turnover'), titles, () => true), halfSeen(checked('select count(*) as n from invoice'), titles, () => true)]).toEqual([[], [], [], [], []])
  })
  test('and with everything else that is said about rights, each sentence once', () => {
    const parts = [{ id: 'p0', connection: 'support', title: 'Client', tables: [{ id: 'client', title: 'Client' }], asks: { tables: [] } }]
    const plan = { plan: { parts, last: null } as unknown as Parameters<typeof looksEmpty>[0], seesSome: () => true }
    expect(sayRights(question, map, [plan, plan])).toEqual([HALF])
    expect(sayRights(question, map, [{ ...plan, seesSome: () => false }])).toEqual([])
  })
})
