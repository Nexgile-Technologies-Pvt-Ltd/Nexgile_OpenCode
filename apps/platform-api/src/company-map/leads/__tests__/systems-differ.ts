/**
 * ONE-5 (#2445): an old system that is another kind of database each time, beside an ERP in a real PostgreSQL. Each kind has its own rules for capitals, empty texts, times and large numbers, and the
 * same question has to give the same answer, the same sentences and the same numbers: warehouses.integration.ts (made-up ones) and sqlserver.container.ts.
 */
import { afterAll, beforeAll, describe, expect, test } from 'bun:test'
import type { DataSystem } from '@nexgile/platform-client'
import { type AcrossWorld, acrossWorld } from '../../across/__tests__/across-world.ts'
import { type AnyShop, bodyOf } from '../../../data-connections/__tests__/systems-tests.ts'
import { sourcesEnv } from '../../sources/env.ts'
import { takeInWhatIsNew } from '../../sources/jobs.ts'
import { watchEnv } from '../../watch/env.ts'
import { lookAfterRead } from '../../watch/jobs.ts'
import { countFields } from '../count.ts'

const PARTNERS = 30
const numbers = Array.from({ length: PARTNERS }, (_, at) => at + 1)
const LARGE = '12345678901234567890'
/** What stands in both, as people write it: an apostrophe, letters of other languages, SQL. */
const nameOf = (n: number) => (n === 10 ? "'; DROP TABLE partners; --" : n === 11 ? '顧客 /* x */' : n % 2 ? `O'Brien & Söhne ${n}` : `Ελένη ${n} "GmbH"`)
/** Number, name, country, credit, when it was changed. The first three have another name, and the next three the same one in another spelling. Of two the country is empty. */
const inOld = (n: number) => [String(n).padStart(6, '0'), n <= 3 ? `Other ${n}` : n <= 6 ? nameOf(n).toUpperCase().replace(' ', '  ') : nameOf(n), n <= 2 ? 'AT' : n === 7 ? '' : 'DE', n === 1 ? `${LARGE}.98` : `${n}.50`, n <= 2 ? '2026-06-02 08:00:00' : '2026-05-01 08:00:00']
const inErp = (n: number) => [String(n), nameOf(n), n === 8 ? '' : 'DE', n === 1 ? `${LARGE}.99` : `${n}.5`, '2026-06-01 08:00:00']

const TEXT = (title: string) => ({ type: 'string', title, description: 'Made up.', agents_may: ['show', 'group', 'join'] })
const FIELDS = { no: TEXT('Number'), name: TEXT('Name'), country: TEXT('Country'), credit: { type: 'string', format: 'decimal', currency: 'EUR', title: 'Credit limit', description: 'Made up.', agents_may: ['show', 'add_up'] } }

export function differTests(title: DataSystem, open: () => Promise<{ shop: AnyShop; close(): Promise<void> }>): void {
  describe(`${title} and PostgreSQL say different things`, () => {
    const up = (name: string) => (title === 'snowflake' ? name.toUpperCase() : name)
    let a: AcrossWorld
    let end: () => Promise<void>

    beforeAll(async () => {
      const [world, { shop, close }] = await Promise.all([acrossWorld(async ({ erpShop }) => {
        await erpShop.admin.query(`create table sales.partners (no text, name text, country text, credit numeric(38, 2), changed_at timestamptz); grant select on sales.partners to ${erpShop.reader}`)
        for (const row of numbers.map(inErp)) await erpShop.admin.query('insert into sales.partners values ($1, $2, $3, $4, $5)', row)
      }), open()])
      a = world
      end = async () => { await a.close(); await shop.close(); await close() }
      const textOf = (value: string) => (title === 'sqlserver' ? `N'${value.replaceAll("'", "''")}'` : title === 'bigquery' || title === 'databricks' ? `'${value.replaceAll('\\', '\\\\').replaceAll("'", "\\'")}'` : `'${value.replaceAll("'", "''")}'`)
      await shop.makeSchema(up('sales'))
      const { text, amount, moment } = shop.types as typeof shop.types & Record<'moment', string>
      const columns = { no: text, name: text, country: text, credit: amount, updated_at: moment }
      await shop.run(`create table ${shop.t(up('sales.partners'))} (${Object.entries(columns).map(([name, type]) => `${shop.q(up(name))} ${type}`).join(', ')})`)
      const values = numbers.map(inOld).map(([no, name, country, credit, at]) => `(${[no!, name!, country!].map(textOf).join(', ')}, cast('${credit}' as ${amount}), cast('${at}' as ${moment}))`)
      await shop.run(`insert into ${shop.t(up('sales.partners'))} values ${values.join(', ')}`)
      await shop.grant(up('sales.partners'))
      const old = await a.x.connected(bodyOf(shop.connections.warehouse!, 'Old'), { seen: { schemas: [up('sales')], tables: [] } })
      await takeInWhatIsNew(sourcesEnv(a.deps))
      for (const [id, connection] of [['old-partner', 'old'], ['erp-partner', 'erp']] as const) {
        await a.write(`object/${id}`, { title: id, table: 'sales.partners', key: ['no'], questions: { connection, time_zone: 'UTC', rows: [{ who: 'role:sales', all: true }] }, fields: FIELDS })
        await a.approve(`object/${id}`)
      }
      const key = { key: 'no', zeros: 'none' }
      await a.write('thing/partner', { title: 'Partner', in: { old: { object: 'old-partner', ...key }, erp: { object: 'erp-partner', ...key } }, leading: 'old', leads: { name: 'old', country: 'erp' }, owner: `person:${a.owner.userId}` })
      await a.approve('thing/partner')
      for (const { id } of [old, a.erp]) await lookAfterRead(watchEnv(a.deps), a.x.A, id)
    }, 180_000)
    afterAll(() => end?.(), 60_000)

    test('a question about one: both values are named, whichever counts, and an empty text is no value', async () => {
      const ask = async (n: number) => {
        const { question, answer } = await a.ask(`select name, country, credit from partner where no = '${String(n).padStart(6, '0')}'`)
        expect(question.message).toBe(null)
        return [answer!.rows, answer!.differs]
      }
      const [{ decides }] = (await a.sql`select display_name as decides from users where id = ${a.owner.userId}`) as unknown as [{ decides: string }]
      const undecided = `This answer has the one of Old. Nobody has decided which of them counts. ${decides} can.`
      expect(await ask(1)).toEqual([[['Other 1', 'DE', `${LARGE}.98`]], [
        `Name: Old says "Other 1", and ERP says "O'Brien & Söhne 1". Old counts.`,
        'Country of "Other 1": ERP says "DE", and Old says "AT". ERP counts.',
        `Credit limit of "Other 1": Old says "${LARGE}.98 EUR", and ERP says "${LARGE}.99 EUR". ${undecided}`,
      ]])
      // another spelling is no other name, and 5.50 is 5.5
      expect((await ask(5))[1]).toEqual([])
      expect((await ask(8))[1]).toEqual([expect.stringMatching(/^Country of .*: ERP, which counts, has none, so this is the one of Old/)])
      expect(await ask(10)).toEqual([[["'; DROP TABLE partners; --", 'DE', expect.stringMatching(/^10\.50?$/)]], []])
    }, 60_000)

    test('the same numbers are counted', async () => {
      await a.sql`update company_map_key_counts set fields_next_at = ${new Date(a.x.w.clock.now)} where entry_id = 'partner'`
      expect(await countFields(watchEnv(a.deps), a.x.A, 'partner', AbortSignal.timeout(50_000))).toBe('counted')
      const [{ fields }] = (await a.sql`select fields from company_map_key_counts where entry_id = 'partner' and kind = 'thing'`) as unknown as [{ fields: { things: number; fields: Array<Record<string, unknown> & { field: string; parts: Record<string, { newest: number; missing: number }> }> } }]
      expect(fields.things).toBe(PARTNERS)
      expect(fields.fields.map(({ field, compared, differ, spelling, parts: { old, erp } }) => [field, compared, differ, spelling, old!.newest, erp!.newest, old!.missing, erp!.missing])).toEqual([
        // of the first two the old system was changed last, and of the third one the ERP
        ['name', PARTNERS, 3, 3, 2, 1, 0, 0],
        ['country', PARTNERS - 2, 2, 0, 2, 0, 1, 1],
        ['credit', PARTNERS, 1, 0, 1, 0, 0, 0],
      ])
    }, 60_000)

    test('a total has the values of one system alone', async () => {
      const { answer } = await a.ask('select country, count(*) as n from partner group by country order by country')
      // of both the empty ones have none: an empty text and NULL are two groups in no kind of database here
      expect(answer!.rows.filter(([country]) => country)).toEqual([['DE', String(PARTNERS - 1)]])
      expect(answer!.differs[0]).toStartWith('Country: the systems say two different things about 2 of 28 records of "Partner". ERP counts.')
    }, 60_000)
  })
}
