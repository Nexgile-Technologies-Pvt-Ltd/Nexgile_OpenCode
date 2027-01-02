/**
 * ACR-3 (#2458): one question over two sources, where the one with the partners is another kind of database each time, beside an ERP in a real PostgreSQL. Each kind has its own rules for capitals,
 * empty texts, times, large numbers and the order of texts, and the same question has to give the same answer: warehouses.integration.ts (made-up ones) and sqlserver.container.ts.
 */
import { afterAll, beforeAll, describe, expect, test } from 'bun:test'
import type { DataSystem } from '@nexgile/platform-client'
import { type AnyShop, bodyOf } from '../../../data-connections/__tests__/systems-tests.ts'
import { sourcesEnv } from '../../sources/env.ts'
import { takeInWhatIsNew } from '../../sources/jobs.ts'
import { type AcrossWorld, acrossWorld } from './across-world.ts'

/** What stands in a source as people write it: capitals, an apostrophe, letters of other languages, SQL, nothing and an empty text. */
const SQL = "'; DROP TABLE partners; --"
const REGIONS = ['North', 'north', "O'Brien /* x */", SQL, 'Ελλάδα', '', null, 'a\\b "c"'] as const
const PARTNERS = 40
const LARGE = 123_456_789_012_345_678_901_234_567_890_123n
interface Partner { no: string; region: string | null; since: string | null; changed: string }
const partners: Partner[] = Array.from({ length: PARTNERS }, (_, at) => ({
  no: `P-${String(at + 1).padStart(3, '0')}`, region: REGIONS[at % REGIONS.length]!, since: at === 0 ? '1900-01-01' : at === 1 ? '9999-12-31' : at % 9 === 5 ? null : `2026-${String(1 + (at % 12)).padStart(2, '0')}-15`,
  // a quarter of an hour before and after midnight in Berlin
  changed: at % 2 ? '2026-06-30 22:15:00' : '2026-06-30 21:45:00',
}))
interface Deal { no: number; partner: string | null; cents: bigint | null }
/** Of some partners none, of one a very large one, and two that belong to nobody. */
const deals: Deal[] = [
  ...partners.flatMap(({ no }, at) => (at % 5 === 4 ? [] : Array.from({ length: 1 + (at % 3) }, (_, n) => ({ partner: no, cents: at === 2 && n === 0 ? LARGE : n === 1 ? null : n === 2 ? 0n : BigInt(at % 4 === 3 ? -1_050 * at : 199 * at + 1) })))),
  { partner: null, cents: 700n }, { partner: 'P-999', cents: 900n },
].map((one, at) => ({ no: at + 1, ...one }))
/** Keys with the same letters, once in capitals: what links two sources is a key, and there each letter counts, also where the source itself adds up. */
const CLIENTS = [['C-a1', 'small'], ['C-A1', 'large'], ['c-a1', 'other'], ['C-b2', 'small']] as const
const visits = CLIENTS.flatMap(([client], at) => Array.from({ length: 2 + at }, (_, n) => ({ client, hours: 1 + at * 10 + n }))).map((one, at) => ({ no: at + 1, ...one }))
const euros = (cents: bigint): string => `${cents < 0n ? '-' : ''}${(cents < 0n ? -cents : cents) / 100n}.${String((cents < 0n ? -cents : cents) % 100n).padStart(2, '0')}`
const totalOf = (of: readonly Deal[]): string | null => { const known = of.flatMap(({ cents }) => (cents === null ? [] : [cents])); return known.length === 0 ? null : euros(known.reduce((sum, one) => sum + one, 0n)) }
const dealsOf = (fits: (partner: Partner) => boolean): Deal[] => deals.filter(({ partner }) => { const one = partners.find(({ no }) => no === partner); return one !== undefined && fits(one) })
/** An amount, however many zeros stand behind it. */
const plain = (value: string | null): string | null => (value === null ? null : value.includes('.') ? value.replace(/0+$/, '').replace(/\.$/, '') : value)

const TEXT = (title: string) => ({ type: 'string', title, description: 'Made up.', agents_may: ['show', 'group', 'join'] })

export function acrossTests(title: DataSystem, open: () => Promise<{ shop: AnyShop; close(): Promise<void> }>): void {
  describe(`one question over ${title} and PostgreSQL`, () => {
    /** Whether `North` and `north` are one region is a matter of the source (docs/agents/questions-across.md): in a SQL Server they are, as its people know it. */
    const spelled = (region: string | null): string | null => (region === '' ? null : title === 'sqlserver' ? region?.toUpperCase() : region) ?? null
    const up = (name: string) => (title === 'snowflake' ? name.toUpperCase() : name)
    let a: AcrossWorld
    let end: () => Promise<void>
    const rowsOf = async (question: string): Promise<Array<Array<string | null>>> => {
      const { question: { message, state }, answer } = await a.ask(question)
      expect([question, state, message]).toEqual([question, 'ok', null])
      return answer!.rows.map((row) => [...row])
    }

    beforeAll(async () => {
      const [world, { shop, close }] = await Promise.all([acrossWorld(async ({ erpShop }) => {
        // names that SQL knows itself, with a space and with capitals
        await erpShop.admin.query(`create table sales."Order by Kunden" ("Primary" int primary key, "select" text, "Total Amount" numeric(38, 2)); grant select on sales."Order by Kunden" to ${erpShop.reader}`)
        await erpShop.admin.query(`create table sales.clients (no text primary key, kind text); grant select on sales.clients to ${erpShop.reader}`)
        for (const [no, kind] of CLIENTS) await erpShop.admin.query('insert into sales.clients values ($1, $2)', [no, kind])
        for (const { no, partner, cents } of deals) await erpShop.admin.query('insert into sales."Order by Kunden" values ($1, $2, $3)', [no, partner, cents === null ? null : euros(cents)])
      }), open()])
      a = world
      end = async () => { await a.close(); await shop.close(); await close() }
      const textOf = (value: string | null) => (value === null ? 'null' : title === 'sqlserver' ? `N'${value.replaceAll("'", "''")}'` : title === 'redshift' || title === 'snowflake' ? `'${value.replaceAll('\\', '\\\\').replaceAll("'", "''")}'` : `'${value.replaceAll('\\', '\\\\').replaceAll("'", "\\'")}'`)
      await shop.makeSchema(up('sales'))
      const { text, moment } = shop.types as typeof shop.types & Record<'moment', string>
      const columns = { no: text, region: text, since: 'date', changed_at: moment }
      await shop.run(`create table ${shop.t(up('sales.partners'))} (${Object.entries(columns).map(([name, type]) => `${shop.q(up(name))} ${type}`).join(', ')})`)
      await shop.run(`insert into ${shop.t(up('sales.partners'))} values ${partners.map(({ no, region, since, changed }) => `(${textOf(no)}, ${textOf(region)}, ${since === null ? 'null' : `cast('${since}' as date)`}, cast('${changed}' as ${moment}))`).join(', ')}`)
      await shop.grant(up('sales.partners'))
      await shop.run(`create table ${shop.t(up('sales.visits'))} (${Object.entries({ no: shop.types.int, client: text, hours: shop.types.int }).map(([name, type]) => `${shop.q(up(name))} ${type}`).join(', ')})`)
      await shop.run(`insert into ${shop.t(up('sales.visits'))} values ${visits.map(({ no, client, hours }) => `(${no}, ${textOf(client)}, ${hours})`).join(', ')}`)
      await shop.grant(up('sales.visits'))
      await a.x.connected(bodyOf(shop.connections.warehouse!, 'Old'), { seen: { schemas: [up('sales')], tables: [] } })
      await takeInWhatIsNew(sourcesEnv(a.deps))
      const questions = { time_zone: 'Europe/Berlin', rows: [{ who: 'role:sales', all: true }] }
      await a.write('object/partner', { title: 'Partner', table: 'sales.partners', key: ['no'], questions: { connection: 'old', ...questions }, fields: {
        no: TEXT('Number'), region: TEXT('Region'), since: { type: 'string', format: 'date', title: 'Since', description: 'Made up.', agents_may: ['show', 'group'] },
        changed: { type: 'string', format: 'date-time', column: 'changed_at', title: 'Changed', description: 'Made up.', agents_may: ['show', 'group'] },
      } })
      await a.write('object/deal', { title: 'Deal', table: 'sales.Order by Kunden', key: ['no'], questions: { connection: 'erp', ...questions }, fields: {
        no: { type: 'integer', column: 'Primary', title: 'Number', description: 'Made up.', agents_may: ['show'] }, partner_no: { ...TEXT('Partner'), column: 'select' },
        amount: { type: 'string', format: 'decimal', currency: 'EUR', column: 'Total Amount', title: 'Amount', description: 'Made up.', agents_may: ['show', 'add_up'] },
      } })
      await a.write('object/visit', { title: 'Visit', table: 'sales.visits', key: ['no'], questions: { connection: 'old', ...questions }, fields: {
        no: { type: 'integer', title: 'Number', description: 'Made up.', agents_may: ['show'] }, client_no: { ...TEXT('Client'), column: 'client' }, hours: { type: 'integer', title: 'Hours', description: 'Made up.', agents_may: ['show', 'add_up'] },
      } })
      await a.write('object/client', { title: 'Client', table: 'sales.clients', key: ['no'], questions: { connection: 'erp', ...questions }, fields: { no: TEXT('Number'), kind: TEXT('Kind') } })
      for (const id of ['object/partner', 'object/deal', 'object/visit', 'object/client']) await a.approve(id)
      await a.write('link/visit-client', { title: 'was at', from: { object: 'visit', fields: ['client_no'] }, to: { object: 'client', fields: ['no'] }, many: 'from' })
      await a.approve('link/visit-client')
      await a.write('link/deal-partner', { title: 'is with', from: { object: 'deal', fields: ['partner_no'] }, to: { object: 'partner', fields: ['no'] }, many: 'from' })
      await a.approve('link/deal-partner')
    }, 180_000)
    afterAll(() => end?.(), 60_000)

    test('the deals of each region: with amounts of 33 digits, none, zero and below it, and a region that is typed in capitals too in one line, which the answer says', async () => {
      const byRegion = 'select p.region, sum(d.amount) as total, count(*) as n from deal d join partner p on p.no = d.partner_no group by p.region'
      const rows = await rowsOf(byRegion)
      // an empty text says no more than none at all, in every kind of database: there is one line for both
      const one = (region: string | null): string | null => (region?.toLowerCase() === 'north' ? spelled('North') : spelled(region))
      const should = [...new Set(REGIONS.map(one))].map((region) => { const of = dealsOf((partner) => one(partner.region) === region); return [region, plain(totalOf(of)), String(of.length)] })
      const sorted = (all: ReadonlyArray<ReadonlyArray<string | null>>) => all.map((row) => JSON.stringify(row)).sort()
      expect(sorted(rows.map(([region, total, n]) => [spelled(region!), plain(total!), n!]))).toEqual(sorted(should))
      expect(rows.some(([, total]) => total!.length > 30)).toBe(true)
      // in a SQL Server they are one already, and nobody hears of it
      if (title !== 'sqlserver') expect((await a.ask(byRegion)).answer!.notes).toContain('"Region" of "Partner" has the same in several ways of writing, such as "North" and "north", and each of them is in one line with the others here.')
    }, 60_000)

    test('a region is a value, whatever stands in it, and a text that holds SQL stays one', async () => {
      for (const region of ["O'Brien /* x */", SQL, 'Ελλάδα', 'a\\b "c"']) {
        const [[total, n]] = await rowsOf(`select sum(d.amount), count(*) from deal d join partner p on p.no = d.partner_no where p.region = '${region.replaceAll("'", "''")}'`) as [[string, string]]
        const of = dealsOf((one) => one.region === region)
        expect([region, plain(total), n]).toEqual([region, plain(totalOf(of)), String(of.length)])
      }
    }, 60_000)

    test('days of 1900 and of 9999, no day, and a day by the clock of the source', async () => {
      const count = async (where: string) => (await rowsOf(`select count(*) from deal d join partner p on p.no = d.partner_no where ${where}`))[0]![0]
      const known = (fits: (partner: Partner) => boolean) => String(dealsOf(fits).length)
      expect(await count("p.since < '1950-01-01'")).toBe(known(({ since }) => since !== null && since < '1950-01-01'))
      expect(await count("p.since > '2999-01-01'")).toBe(known(({ since }) => since !== null && since > '2999-01-01'))
      expect(await count('p.since is null')).toBe(known(({ since }) => since === null))
      // 21:45 in UTC is still the last day of June in Berlin, and 22:15 is July
      expect(await rowsOf("select date_trunc('month', p.changed) as m, count(*) from deal d join partner p on p.no = d.partner_no group by 1 order by 1")).toEqual([['2026-06', known(({ changed }) => changed.includes('21:45'))], ['2026-07', known(({ changed }) => changed.includes('22:15'))]])
    }, 60_000)

    test('who has a deal, and who has none, in the order of their names', async () => {
      const has = (no: string) => deals.some(({ partner }) => partner === no)
      for (const [not, should] of [['', has], ['not ', (no: string) => !has(no)]] as const) {
        expect(await rowsOf(`select p.no from partner p where ${not}exists (select 1 from deal d where d.partner_no = p.no) order by p.no`)).toEqual(partners.filter(({ no }) => should(no)).map(({ no }) => [no]))
      }
      // by their signs, with capitals or without them
      const byRegion = (await rowsOf('select p.region, count(*) from deal d join partner p on p.no = d.partner_no where p.region is not null group by p.region order by p.region')).map(([region]) => region!)
      expect(byRegion.length).toBeGreaterThan(4)
      expect(byRegion).toEqual([...byRegion].sort((one, two) => (spelled(one)! < spelled(two)! ? -1 : 1)))
    }, 60_000)

    test('two keys that differ by a capital alone are two clients', async () => {
      const hoursOf = (kind: string) => visits.filter(({ client }) => CLIENTS.some(([no, of]) => no === client && of === kind))
      const should = ['large', 'other', 'small'].map((kind) => [kind, String(hoursOf(kind).reduce((sum, { hours }) => sum + hours, 0)), String(hoursOf(kind).length)])
      expect(await rowsOf('select c.kind, sum(v.hours) as hours, count(*) as n from visit v join client c on c.no = v.client_no group by c.kind order by c.kind')).toEqual(should)
      expect(await rowsOf("select sum(v.hours) from visit v join client c on c.no = v.client_no where c.kind = 'large'")).toEqual([[should[0]![1]!]])
      expect(await rowsOf('select c.no, c.kind from client c where exists (select 1 from visit v where v.client_no = c.no and v.hours > 30) order by c.no')).toEqual([['C-b2', 'small']])
    }, 60_000)

    test('ten times the same question: ten times the same answer', async () => {
      const question = "select p.region, sum(d.amount) as total from deal d join partner p on p.no = d.partner_no where p.region in ('North', 'Ελλάδα') group by p.region order by p.region"
      const answers = new Set<string>()
      for (let time = 0; time < 10; time += 1) answers.add(JSON.stringify(await rowsOf(question)))
      expect(answers.size).toBe(1)
    }, 90_000)
  })
}
