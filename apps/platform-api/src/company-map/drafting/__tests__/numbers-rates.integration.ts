/**
 * #2215: an accounting system that writes the exchange rate into the row of each invoice, as SAP does: what one unit is worth in euros, and 0 for an invoice in euros. Its view says itself that 0
 * means 1. The draft looks in the rows which way round the rate is, asks a person, and proposes the turnover of the view as one sum in euros.
 */
import { afterAll, beforeAll, beforeEach, expect, test } from 'bun:test'
import type { CompanyMapDraftNumber, CompanyMapDraftRun } from '@nexgile/platform-client'
import { type DraftWorld, draftWorld, type Shop, table } from './draft-world.ts'
import { LAST, monthBefore } from './numbers-world.ts'

const MONTHS = 12
const on = (at: number): string => new Date(Date.parse(monthBefore(at % MONTHS)) + (at % 27) * 86_400_000).toISOString().slice(0, 10)
/** Rates in hundred-thousandths of a euro. */
const COINS = [['EUR', 0], ['USD', 85_500], ['JPY', 610], ['EUR', 0], ['GBP', 115_200]] as const
const invoices = Array.from({ length: 1_200 }, (_, at) => { const [coin, rate] = COINS[at % 5]!; return { at, coin, rate, cents: 100_000 + ((at * 7_919) % 900_000), day: on(at), isVoid: at % 11 === 0 } })
const euros = (rows: typeof invoices): string => {
  const over = rows.reduce((sum, { cents, rate }) => sum + BigInt(cents) * BigInt(rate === 0 ? 100_000 : rate), 0n)
  const text = ((over + 50_000n) / 100_000n).toString()
  return `${text.slice(0, -2)}.${text.slice(-2)}`.replace(/\.?0+$/, '')
}
const inLast = invoices.filter(({ day, isVoid }) => !isVoid && day >= LAST.from && day <= LAST.to)
const inEuros = ({ cents, rate }: (typeof invoices)[number]): string => ((cents * (rate === 0 ? 100_000 : rate)) / 10_000_000).toFixed(2)

const ERP = {
  tables: ['bkpf', 'v_turnover', 'v_wrong'],
  async fill(shop: Shop) {
    await table(shop, 'bkpf', { belnr: 'integer primary key', budat: 'date not null', waers: 'varchar(5) not null', kursf: 'numeric(9, 5)', wrbtr: 'numeric(15, 2)', dmbtr: 'numeric(15, 2)', stblg: 'text not null' },
      invoices.map((one) => ({ belnr: 1_000_000 + one.at, budat: one.day, waers: one.coin, kursf: (one.rate / 100_000).toFixed(5), wrbtr: (one.cents / 100).toFixed(2), dmbtr: inEuros(one), stblg: one.isVoid ? 'X' : 'N' })))
    const view = async (name: string, query: string) => { await shop.admin.query(`create view sales."${name}" as ${query}; grant select on sales."${name}" to ${shop.reader}`) }
    await view('v_turnover', `select date_trunc('month', budat)::date as month, round(sum(wrbtr * coalesce(nullif(kursf, 0), 1)), 2) as turnover from sales.bkpf where stblg = 'N' group by 1`)
    // somebody has added up dollars and yen
    await view('v_wrong', `select date_trunc('month', budat)::date as month, sum(wrbtr) as billed_in_all from sales.bkpf where stblg = 'N' group by 1`)
  },
}
let w: DraftWorld
beforeAll(async () => { w = await draftWorld({ instead: { erp: ERP, crm: { tables: ['nothing'], fill: async (shop) => { await table(shop, 'nothing', { id: 'text primary key' }, []) } } } }) }, 110_000)
afterAll(async () => { await w?.close() }, 60_000)
beforeEach(() => w.empty())
const byTitle = ({ numbers }: CompanyMapDraftRun, title: string): CompanyMapDraftNumber | undefined => numbers.find((one) => one.title === title)

test('a turnover with the rate of each row is proposed as one sum in euros, and gives what the view gives', async () => {
  const { id } = await w.start({ model: null })
  await w.work(id)
  const run = await w.get(id)
  const turnover = byTitle(run, 'Turnover')
  expect(turnover).toMatchObject({ state: 'proposed', formula: 'sum(wrbtr * kursf)', unit: 'EUR', where: 'stblg == "N"', tried: { ...LAST, value: euros(inLast), there: euros(inLast), isSame: true, percent: 0 } })
  // and the sum over several currencies is none
  const wrong = byTitle(run, 'Billed in all')
  expect(wrong?.state).not.toBe('proposed')
}, 110_000)
