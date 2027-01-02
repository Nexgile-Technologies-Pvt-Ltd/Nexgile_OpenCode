/**
 * #2519: views of a system that keeps its days as digits, `20261104`, and 0 where there is none yet. Its view of the turnover takes the month by `REDAT / 100` and rounds each month and branch to
 * cents, so that it is a few cents off when somebody adds it up. The draft reads the month, and proposes the number with the day that it is.
 */
import { afterAll, beforeAll, beforeEach, expect, test } from 'bun:test'
import type { CompanyMapDraftNumber, CompanyMapDraftRun } from '@nexgile/platform-client'
import { type DraftWorld, draftWorld, type Shop, table } from './draft-world.ts'
import { LAST, monthBefore } from './numbers-world.ts'

const MONTHS = 24
const on = (at: number): string => new Date(Date.parse(monthBefore(at % MONTHS)) + (at % 27) * 86_400_000).toISOString().slice(0, 10)
const digits = (day: string): number => Number(day.replaceAll('-', ''))
const BRANCHES = ['HH', 'HB', 'LE', 'ST', 'MU']
/** Amounts in hundred-thousandths of a cent, so that nothing is rounded here. */
const invoices = Array.from({ length: 2_400 }, (_, at) => ({ RENR: 700_000 + at, NL: BRANCHES[(at * 3) % 5]!, day: on(at), NETTO_CT: 100_003 + ((at * 7_919) % 900_000), rate: at % 7 < 3 ? 103_517 : 100_000, STORNO: at % 13 === 0 ? 'J' : 'N', isPaid: at % 3 !== 0 }))
const counts = invoices.filter(({ STORNO }) => STORNO === 'N')
const inLast = counts.filter(({ day }) => day >= LAST.from && day <= LAST.to)
/** With two digits, as the product shows an amount. */
const euros = (rows: typeof invoices): string => { const over = rows.reduce((sum, { NETTO_CT, rate }) => sum + BigInt(NETTO_CT) * BigInt(rate), 0n); const text = ((over + 50_000n) / 100_000n).toString(); return `${text.slice(0, -2)}.${text.slice(-2)}`.replace(/\.?0+$/, '') }
/** What the view gives: each branch rounded by itself. */
const rounded = (): string => (BRANCHES.reduce((sum, branch) => sum + Math.round(Number(euros(inLast.filter(({ NL }) => NL === branch))) * 100), 0) / 100).toFixed(2).replace(/\.?0+$/, '')

const ERP = {
  tables: ['RECH_K', 'V_UMSATZ_MON', 'V_OFFEN'],
  async fill(shop: Shop) {
    await table(shop, 'RECH_K', { RENR: 'integer primary key', NL: 'text', REDAT: 'integer not null', BEZDAT: 'integer not null', NETTO_CT: 'bigint', KURS: 'numeric(9, 5)', WAEHR: 'text', STORNO: 'text' },
      invoices.map(({ day, rate, isPaid, ...one }) => ({ ...one, REDAT: digits(day), BEZDAT: isPaid ? digits(day) + 1 : 0, KURS: (rate / 100_000).toFixed(5), WAEHR: rate === 100_000 ? 'EUR' : 'CHF' })))
    const view = async (name: string, query: string) => { await shop.admin.query(`create view sales."${name}" as ${query}; grant select on sales."${name}" to ${shop.reader}`) }
    await view('V_UMSATZ_MON', `select r."REDAT" / 100 as "MONAT", r."NL", cast(sum(r."NETTO_CT" * r."KURS") / 100 as numeric(18, 2)) as "UMSATZ_EUR" from sales."RECH_K" r where r."STORNO" = 'N' and r."REDAT" >= 20200101 group by r."REDAT" / 100, r."NL"`)
    await view('V_OFFEN', `select count(*) as "OFFENE_RECHNUNGEN" from sales."RECH_K" where "BEZDAT" = 0 and "STORNO" = 'N'`)
  },
}
let w: DraftWorld
beforeAll(async () => { w = await draftWorld({ instead: { erp: ERP, crm: { tables: ['nothing'], fill: async (shop) => { await table(shop, 'nothing', { id: 'text primary key' }, []) } } } }) }, 110_000)
afterAll(async () => { await w?.close() }, 60_000)
beforeEach(() => w.empty())
const byTitle = ({ numbers }: CompanyMapDraftRun, title: string): CompanyMapDraftNumber | undefined => numbers.find((one) => one.title === title)

test('a turnover by the digits of a month is proposed by its day, and a few cents of rounding are no other number', async () => {
  const { id } = await w.start({ model: null })
  await w.work(id)
  const run = await w.get(id)
  const own = euros(inLast)
  expect([own === rounded(), Math.abs(Number(own) - Number(rounded())) < 0.03]).toEqual([false, true])
  expect(byTitle(run, 'Umsatz')).toMatchObject({ state: 'proposed', day: expect.stringMatching(/redat/i), tried: { ...LAST, value: own, there: rounded(), isSame: true, percent: 0 } })
  // 0 says that nobody has paid yet, and the map says it as a day that is missing
  const open = byTitle(run, 'Offene rechnungen')
  expect(open).toMatchObject({ state: 'proposed', formula: 'count()', tried: { value: String(counts.filter(({ isPaid }) => !isPaid).length), isSame: true } })
  expect(open!.where).toMatch(/is_missing\(\w*bezdat\w*\)/i)
}, 110_000)
