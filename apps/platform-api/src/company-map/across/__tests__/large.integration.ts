/**
 * One customer out of a great many (#2502): two sources that write his number in two ways, the same with numbers that were put together over the years, and the second look at the other system. What
 * the sources give has to be a few rows, however large they are. `TEST_LARGE_ROWS=5000000` measures it as well, and says how long an answer took (docs/agents/questions-across.md).
 */
import { afterAll, beforeAll, beforeEach, describe, expect, test } from 'bun:test'
import { type AcrossWorld, acrossWorld } from './across-world.ts'

/** More than the planner lets come as a whole without a second thought. */
const ROWS = Number(process.env.TEST_LARGE_ROWS ?? 120_000)
const isMeasured = process.env.TEST_LARGE_ROWS !== undefined
const TEXT = (title: string) => ({ type: 'string', title, description: 'Made up.', agents_may: ['show', 'group', 'join'] })
const CREDIT = { type: 'string', format: 'decimal', currency: 'EUR', title: 'Credit limit', description: 'Made up.', agents_may: ['show', 'add_up'] }
const from = (connection: string) => ({ connection, time_zone: 'Europe/Berlin', rows: [{ who: 'role:sales', all: true }] })
const IN = { crm: { object: 'big-account', key: 'account_no', strip: 'C-', zeros: 'none' }, erp: { object: 'big-debtor', key: 'customer_no', zeros: 'none' } }
const LEADS = { country: 'erp', credit: 'erp' }
const MAP: Record<string, Record<string, unknown>> = {
  'object/big-account': { title: 'Account', table: 'sales.big_accounts', key: ['account_no'], questions: from('crm'), fields: { account_no: TEXT('Number'), merged_into: TEXT('Merged into'), name: TEXT('Name'), country: TEXT('Country') } },
  'object/big-debtor': { title: 'Debtor', table: 'sales.big_debtors', key: ['customer_no'], questions: from('erp'), fields: { customer_no: TEXT('Number'), new_no: TEXT('New number'), country: TEXT('Country'), credit: CREDIT } },
  'thing/buyer': { title: 'Buyer', in: IN, leading: 'crm', leads: LEADS },
  'thing/purchaser': { title: 'Purchaser', in: { crm: { ...IN.crm, moved_to: 'merged_into' }, erp: { ...IN.erp, moved_to: 'new_no' } }, leading: 'crm', leads: LEADS },
}
const account = (n: number): string => `C-${String(n).padStart(7, '0')}`

let a: AcrossWorld
beforeAll(async () => {
  a = await acrossWorld(async ({ crmShop, erpShop }) => {
    // of each thousand, number 51 and number 52 are number 50 by now, and in the ERP number 53 is too
    await Promise.all([crmShop.admin.query(`
      create table sales.big_accounts as select 'C-' || lpad(n::text, 7, '0') as account_no, case when n % 1000 in (51, 52) then 'C-' || lpad((n / 1000 * 1000 + 50)::text, 7, '0') end as merged_into,
        'Customer ' || n as name, case when n % 1000 = 50 then 'FR' else 'DE' end as country from generate_series(1, ${ROWS}) n;
      alter table sales.big_accounts add primary key (account_no); grant select on sales.big_accounts to ${crmShop.reader}`), erpShop.admin.query(`
      create table sales.big_debtors as select lpad(n::text, 10, '0') as customer_no, case when n % 1000 = 53 then lpad((n / 1000 * 1000 + 50)::text, 10, '0') end as new_no, 'DE' as country, (n % 1000)::numeric(20, 2) as credit
        from generate_series(1, ${ROWS}) n;
      alter table sales.big_debtors add primary key (customer_no); grant select on sales.big_debtors to ${erpShop.reader}`)])
  })
  for (const [key, content] of Object.entries(MAP)) { await a.write(key, content); await a.approve(key) }
}, 600_000)
afterAll(async () => { await a?.close() }, 60_000)
beforeEach(async () => { await a.reset() })

/** What each question to a source gave, in the order of the record. */
const rowsIn = ({ question }: Awaited<ReturnType<AcrossWorld['ask']>>) => question.parts.map(({ name, rows, state }) => `${name} ${state} ${rows}`)
const one = (thing: string, n: number, fields = 'name, credit, country') => `select ${fields} from ${thing} where account_no = '${account(n)}'`
const byName = (thing: string, n: number) => `select name, credit, country from ${thing} where name = 'Customer ${n}'`
/** In the middle of the table. */
const SOME = Math.floor(ROWS / 2_000) * 1_000 + 50

describe('one customer by his number', () => {
  test('a few rows of each source make the answer, and the second look says where they differ', async () => {
    const asked = await a.ask(one('buyer', SOME))
    expect([asked.question.message, asked.answer?.rows]).toEqual([null, [[`Customer ${SOME}`, '50', 'DE']]])
    expect(asked.answer!.differs).toEqual([`Country of "Customer ${SOME}": ERP says "DE", and CRM says "FR". ERP counts.`])
    expect(rowsIn(asked)).toEqual(['CRM ok 1', 'ERP ok 1', 'CRM ok 1'])
  }, 120_000)

  test('whose numbers were put together: first who fits, then he and those that are he by now, and nobody else', async () => {
    const asked = await a.ask(one('purchaser', SOME))
    expect([asked.question.message, asked.answer?.rows]).toEqual([null, [[`Customer ${SOME}`, '50', 'DE']]])
    expect(asked.answer!.differs).toEqual([`Country of "Customer ${SOME}": ERP says "DE", and CRM says "FR". ERP counts.`])
    expect(rowsIn(asked).toSorted()).toEqual(['CRM ok 1', 'CRM ok 3', 'CRM ok 3', 'ERP ok 2'])
    // the row with an old number never stands for him
    expect((await a.ask(one('purchaser', SOME + 1))).answer!.rows).toEqual([])
    expect((await a.ask(one('purchaser', SOME + 4))).answer!.rows).toEqual([[`Customer ${SOME + 4}`, '54', 'DE']])
  }, 120_000)

  test('a number that nobody has is no reason to read a table', async () => {
    const asked = await a.ask("select name, credit from purchaser where account_no = 'C-none'")
    expect([asked.question.message, asked.answer?.rows, rowsIn(asked).filter((said) => !said.endsWith(' 0'))]).toEqual([null, [], []])
  }, 120_000)

  test('by his name too, which no number of rows is known for', async () => {
    for (const [thing, asked] of [['buyer', ['CRM ok 1', 'CRM ok 1', 'ERP ok 1']], ['purchaser', ['CRM ok 1', 'CRM ok 3', 'CRM ok 3', 'ERP ok 2']]] as const) {
      const said = await a.ask(byName(thing, SOME))
      expect([thing, said.question.message, said.answer?.rows, rowsIn(said).toSorted()]).toEqual([thing, null, [[`Customer ${SOME}`, '50', 'DE']], [...asked]])
    }
  }, 120_000)

  test.if(!isMeasured)('more fit than keys may go: the question before has an end, and then it is said what is too much', async () => {
    const asked = await a.ask("select count(*) as n from purchaser where name <> 'Nobody' and name like 'C%'")
    expect([asked.question.state, asked.question.reason, rowsIn(asked)]).toEqual(['over_limit', 'too_much', ['CRM ok 60000', 'CRM over_limit 60000']])
  }, 120_000)

  test.if(isMeasured)('takes less than five seconds', async () => {
    for (const [thing, how, of] of [['buyer', 'by number', one], ['purchaser', 'by number', one], ['buyer', 'by name', byName], ['purchaser', 'by name', byName]] as const) {
      const took: number[] = []
      for (let at = 1; at <= 20; at++) {
        const n = Math.floor((ROWS / 21_000) * at) * 1_000 + 50
        // eighty of them read more than one person may in a day
        await a.reset()
        const began = performance.now()
        const { question, answer } = await a.ask(of(thing, n))
        took.push(performance.now() - began)
        expect([question.message, answer?.rows, answer?.differs.length]).toEqual([null, [[`Customer ${n}`, '50', 'DE']], 1])
      }
      took.sort((x, y) => x - y)
      console.log(`${thing} ${how}, ${ROWS.toLocaleString('en-US')} rows on both sides, 20 questions: ${Math.round(took[9]!)} ms in the middle, ${Math.round(took[18]!)} ms for 19 of 20, ${Math.round(took[19]!)} ms at most`)
      expect(took[18]!).toBeLessThan(5_000)
    }
  }, 600_000)
})
