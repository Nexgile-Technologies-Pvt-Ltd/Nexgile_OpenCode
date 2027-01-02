/**
 * Up to when a table goes (#2215), in a question over the company map: an ERP whose sales come over at night, and did not for two nights, beside tables that are up to date. What is missing and how it is
 * said is tested in packages/agent-ontology/src/questions/__tests__/reach.test.ts.
 */
import { afterAll, beforeAll, beforeEach, describe, expect, test } from 'bun:test'
import { noteInWords } from '@nexgile/shared/databases/answer-notes'
import { askAcross } from '../ask.ts'
import { type AcrossWorld, acrossWorld, ENTRIES } from './across-world.ts'

/** 10:00 in Berlin, by whose clock the company counts its days. */
const NOW = '2026-12-30T09:00:00Z'
const HEAD = { description: 'Made up.', source: { kind: 'person', ref: 'Adam' }, owner: 'role:finance-lead', valid: { from: '2026-01-01', until: null } }
const may = (...agents_may: string[]) => ({ description: 'Made up.', agents_may })
const TEXT = { type: 'string', ...may('show', 'group', 'join') }
const SALES = {
  ...HEAD, title: 'Sales', key: ['no'], questions: { connection: 'erp', time_zone: 'Europe/Berlin', rows: [{ who: 'role:sales', all: true }] },
  fields: {
    no: { type: 'integer', ...may('show', 'group') }, customer_no: TEXT, region: TEXT, total: { type: 'string', format: 'decimal', currency: 'EUR', ...may('show', 'add_up') },
    sold_at: { type: 'string', format: 'date-time', title: 'Sold at', ...may('show', 'group') }, sold_on: { type: 'string', format: 'date', title: 'Sold on', ...may('show', 'group') },
  },
}

let a: AcrossWorld
beforeAll(async () => {
  a = await acrossWorld(async ({ erpShop }) => {
    // a sale in each hour. The newest one of the South is of 28 December, 06:20 in Berlin, and the one of the North is older by five hours
    await erpShop.admin.query(`
      ${['nightly', 'fresh'].map((name) => `create table sales.${name} (no int primary key, customer_no text, region text, total numeric(12, 2), sold_at timestamptz, sold_on date);`).join('\n')}
      insert into sales.nightly select n, lpad((1 + n % 400)::text, 10, '0'), case when n < 5 then 'South' else 'North' end, n, timestamptz '2026-12-28 05:20Z' - n * interval '1 hour', (timestamptz '2026-12-28 05:20Z' - n * interval '1 hour')::date from generate_series(0, 1500) n;
      insert into sales.fresh select n, lpad((1 + n % 400)::text, 10, '0'), 'North', n, timestamptz '${NOW}' - n * interval '1 hour', (timestamptz '${NOW}' - n * interval '1 hour')::date from generate_series(0, 1500) n;
      grant select on sales.nightly, sales.fresh to ${erpShop.reader};`)
  }, undefined, { at: NOW, entries: {
    ...ENTRIES,
    'object/nightly': { ...SALES, title: 'Sales', table: 'sales.nightly' }, 'object/fresh': { ...SALES, title: 'Calls', table: 'sales.fresh' },
    // both belong to a customer: a list that belongs to nothing is asked for a line "Total" as well (totals.integration.ts)
    'link/nightly-debtor': { title: 'is for', from: { object: 'nightly', fields: ['customer_no'] }, to: { object: 'debtor', fields: ['customer_no'] }, many: 'from' },
    'link/fresh-debtor': { title: 'is for', from: { object: 'fresh', fields: ['customer_no'] }, to: { object: 'debtor', fields: ['customer_no'] }, many: 'from' },
    'number/sold': { title: 'Sold', object: 'nightly', formula: 'sum(total)', unit: 'EUR', day: 'sold_on' },
  } })
}, 120_000)
afterAll(async () => { await a?.close() }, 60_000)
beforeEach(async () => { await a.reset() })

const words = (note: string): string => noteInWords(note, 'en', (key, values) => `${key} ${JSON.stringify(values)}`)
/** What is said of up to when a table goes, for whoever reads the card. */
const until = (notes: readonly string[] | undefined): string[] => (notes ?? []).map(words).filter((one) => one.startsWith('dataAnswer.says.endsAt') || one.startsWith('dataAnswer.says.noneInAYear'))
const ENDS = 'dataAnswer.says.endsAt {"field":"Sold at","of":"Sales","time":"Dec 28, 2026, 6:20 AM"}'
const ENDS_ON = 'dataAnswer.says.endsAt {"field":"Sold on","of":"Sales","time":"Dec 28, 2026"}'

describe('a table that was not filled for two nights', () => {
  test('has 0 for today, and its answer says up to when it goes, with the time by the clock of the company', async () => {
    const { question, answer } = await a.ask("select count(*) as n from nightly where sold_at >= '2026-12-30'")
    expect(answer?.rows).toEqual([['0']])
    expect(until(answer?.notes)).toEqual([ENDS])
    expect(answer!.notes[0]).toBe('The newest "Sold at" of the rows of "Sales" is 2026-12-28 06:20, so there is none of 2026-12-30, which was asked for. It looks like this when a table is filled at night or once a week, or when its last filling failed. Say up to when the numbers go. Do not say that nothing happened since: that is not known here.')
    // the small questions are in the record of the source, in the name of the person, and no part of what was asked
    expect(question.parts).toHaveLength(1)
    const sent = await a.sent(question.id)
    expect(sent.map(({ name, state, userId }) => ({ name, state, userId }))).toEqual(Array.from({ length: 3 }, () => ({ name: 'ERP', state: 'ok', userId: a.editor.userId })))
    expect(new Set(sent.map(({ part }) => part)).size).toBe(3)
  })
  test('by a field with days alone, by the days of a number, and in the months of a split', async () => {
    expect(until((await a.ask("select sum(total) as sold from nightly where sold_on between '2026-12-29' and '2026-12-30'")).answer?.notes)).toEqual([ENDS_ON])
    expect(until((await a.ask("select sold from nightly where during('this week')")).answer?.notes)).toEqual([ENDS_ON])
    expect(until((await a.ask("select date_trunc('week', sold_on) as week, sum(total) as sold from nightly group by 1 order by 1")).answer?.notes)).toEqual([ENDS_ON])
  })
  test('also where a second source says who the customers are', async () => {
    const { question, answer } = await a.ask("select c.region, sum(n.total) as sold from nightly n join customer c on c.customer_no = n.customer_no where n.sold_at >= '2026-12-27' group by c.region order by 1")
    expect(question.parts.filter(({ isExtra }) => !isExtra).map(({ name }) => name).sort()).toEqual(['CRM', 'ERP'])
    expect(answer!.rows.length).toBe(2)
    expect(until(answer?.notes)).toEqual([ENDS])
  })
  test('says nothing for a time that it has, and a table that is up to date says nothing at all', async () => {
    for (const query of ["select count(*) as n from nightly where sold_at between '2026-12-01' and '2026-12-20'", 'select count(*) as n from nightly', "select count(*) as n from fresh where sold_at >= '2026-12-30'", "select count(*) as n from fresh where sold_on >= '2026-12-29'"]) {
      const { answer } = await a.ask(query)
      expect([query, until(answer!.notes)]).toEqual([query, []])
    }
  })
  test('tells somebody who sees some of the rows about those alone', async () => {
    const sees = (name: string, of: 'own' | 'all') => ({ schema: 'sales', name, sees: of, column: of === 'own' ? 'region' : null, is: of === 'own' ? ('field' as const) : null, field: of === 'own' ? 'region' : null })
    await a.fields(a.editor, { region: ['North'] })
    await a.set(a.erp, { rows: { by: 'column', tables: [sees('nightly', 'own'), ...['fresh', 'debtors', 'invoices'].map((name) => sees(name, 'all'))] } } as never)
    const { answer } = await a.ask("select count(*) as n from nightly where sold_at >= '2026-12-30'")
    expect(until(answer?.notes)).toEqual(['dataAnswer.says.endsAtSeen {"field":"Sold at","of":"Sales","time":"Dec 28, 2026, 1:20 AM"}'])
  })
})

describe('the newest rows', () => {
  const asked = async (question: string, env = a.x.env, signal = new AbortController().signal) => {
    const id = Bun.randomUUIDv7()
    const { answer } = await askAcross(env, { orgId: a.x.A, id, userId: a.editor.userId, workspaceId: null, sessionId: null, title: 'Today', question }, signal)
    return { said: until(answer?.notes), rows: answer?.rows, sent: (await a.sent(id)).length }
  }
  test('are asked once for a table that is up to date, and for one that is not again after a minute', async () => {
    const env = { ...a.x.env }
    const [fresh, nightly] = ["select count(*) as n from fresh where sold_at >= '2026-12-30'", "select count(*) as n from nightly where sold_at >= '2026-12-30'"]
    expect([(await asked(fresh, env)).sent, (await asked(fresh, env)).sent]).toEqual([2, 1])
    expect([await asked(nightly, env), await asked(nightly, env)]).toEqual([{ said: [ENDS], rows: [['0']], sent: 3 }, { said: [ENDS], rows: [['0']], sent: 1 }])
    a.x.w.clock.now += 61_000
    try { expect((await asked(nightly, env)).sent).toBe(3) } finally { a.x.w.clock.now -= 61_000 }
  })
  test('are no matter of a map that is only tried', async () => {
    const [{ at }] = (await a.sql`select version_at as at from company_maps where org_id = ${a.x.A}`) as unknown as [{ at: Date }]
    const { answer } = await a.ask("select count(*) as n from nightly where sold_at >= '2026-12-30'", { mapAt: at.toISOString() })
    expect([answer?.rows, until(answer?.notes)]).toEqual([[['0']], []])
  })
})
