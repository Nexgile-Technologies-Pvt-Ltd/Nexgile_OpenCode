/** USE-3 (#2467): a source that keeps only its last rows. What it does not have any more stands on a page with the numbers of then, and the page, the mail and the message say so. */
import { afterAll, beforeAll, beforeEach, describe, expect, test } from 'bun:test'
import type { DataPage } from '@nexgile/platform-client'
import { euros, INVOICES } from '../../across/__tests__/across-world.ts'
import { BY_MONTH, type KeptWorld, keptWorld, LOOK, MONDAY, THURSDAY, turnoverOf } from './kept-world.ts'

let k: KeptWorld
let page: DataPage
beforeAll(async () => { k = await keptWorld() }, 180_000)
afterAll(() => k?.a.close(), 60_000)
beforeEach(async () => {
  await k.clean()
  page = await k.keep({ question: BY_MONTH, title: 'Turnover by month', look: { ...LOOK, labelColumn: 'month', row: 'last' } })
})

const MONTHS = Array.from({ length: 12 }, (_, at) => `2026-${String(at + 1).padStart(2, '0')}`)
const WHOLE = MONTHS.map((_, at) => turnoverOf(at + 1))
/** The source forgets everything until this day, and has it again afterwards. In March one half of the invoices is of the 5th, and the other one of the 15th. */
async function forgotten<T>(run: () => Promise<T>, until = '2026-03-10'): Promise<T> {
  const query = (text: string, values?: unknown[]) => k.a.erpShop.admin.query(text, values)
  await query('create table sales.before as select * from sales.invoices')
  await query(`update sales.invoices set sent_on = '2026-03-05' where no % 24 = 2`)
  await query('delete from sales.invoices where sent_on < $1::date', [until])
  try {
    return await run()
  } finally {
    await query('truncate sales.invoices; insert into sales.invoices select * from sales.before; drop table sales.before')
  }
}
const HALF = euros(INVOICES.filter(({ no }) => no % 24 === 14).reduce((sum, { cents }) => sum + cents, 0))
const pointsOf = (card: DataPage['kept']) => card?.points?.series[0]?.values
const open = async (body: object = {}) => (await k.open(page.id, k.a.editor, body)).card as NonNullable<DataPage['kept']>
const askedFirst = async (): Promise<number> => Number(((await k.a.sql`select count(*)::int as n from data_questions_across where title like '%since when there are rows%'`) as Array<{ n: number }>)[0]!.n)

describe('a source that forgets', () => {
  test('the months that it does not have whole are those of then, the others are counted now, and the card says so', async () => {
    const card = await forgotten(() => open())
    expect([card.points?.labels, pointsOf(card), card.older]).toEqual([MONTHS, WHOLE, { labels: MONTHS.slice(0, 3), at: THURSDAY }])
    // an answer without a page has what is there today
    expect((await forgotten(() => k.a.ask(BY_MONTH))).answer!.rows.map(([, value]) => value)).toEqual([HALF, ...WHOLE.slice(3)])
    // and with all its rows back the page counts all of it again, and asks nothing beside it
    const asked = await askedFirst()
    const again = await open()
    expect([pointsOf(again), again.older, await askedFirst()]).toEqual([WHOLE, undefined, asked])
  })

  test('a month that it still has whole is counted now, also the first one', async () => {
    const card = await forgotten(async () => {
      await k.a.erpShop.admin.query(`update sales.invoices set sent_on = '2026-03-01', amount = amount + 1 where no = 2`)
      return open()
    }, '2026-03-01')
    expect(card.older?.labels).toEqual(MONTHS.slice(0, 2))
    expect(pointsOf(card)!.map((value, at) => (at === 2 ? Number(value) - Number(WHOLE[2]) : value))).toEqual([...WHOLE.slice(0, 2), 1, ...WHOLE.slice(3)])
  })

  test('numbers that are kept over and over stay as old as they are', async () => {
    await forgotten(async () => {
      await k.to('2027-01-02T12:00:00.000Z')
      await open({ keep: true })
      expect((await k.pageOf(page.id)).kept).toMatchObject({ askedAt: '2027-01-02T12:00:00.000Z', older: { labels: MONTHS.slice(0, 3), at: THURSDAY } })
      await k.to('2027-01-03T12:00:00.000Z')
      const card = await open()
      expect([card.askedAt, pointsOf(card), card.older]).toEqual(['2027-01-03T12:00:00.000Z', WHOLE, { labels: MONTHS.slice(0, 3), at: THURSDAY }])
    })
  })

  test('somebody whom the kept numbers are not shown to gets none of them', async () => {
    await k.a.sql`update data_pages set kept_rules = ${'1'.repeat(64)} where id = ${page.id}`
    expect((await k.pageOf(page.id)).kept).toBeNull()
    const card = await forgotten(() => open())
    expect([pointsOf(card), card.older, await askedFirst()]).toEqual([[HALF, ...WHOLE.slice(3)], undefined, 0])
  })


  test('what changed in the map is counted anew where the rows are there, and the mail of Monday has both', async () => {
    page = await k.keep({ question: BY_MONTH, title: 'Turnover by month', look: { ...LOOK, labelColumn: 'month', row: 'all' } })
    await k.order(page)
    await k.changeAt('2027-01-01T09:00:00.000Z', 'number/turnover', { formula: 'sum(amount) * 2' }, 'Twice.')
    const both = [...WHOLE.slice(0, 3), ...MONTHS.slice(3).map((_, at) => turnoverOf(at + 4, 2))]
    try {
      await forgotten(async () => {
        await k.to(MONDAY)
        expect(await k.work()).toBe(1)
        const card = await open()
        expect([pointsOf(card), card.older]).toEqual([both, { labels: MONTHS.slice(0, 3), at: THURSDAY }])
      })
      const [told] = await k.told()
      expect(told!.payload).toMatchObject({ changes: [expect.objectContaining({ note: 'Twice' })], older: { labels: [MONTHS[0], MONTHS[2]], at: THURSDAY } })
      expect((told!.payload.rows as Array<{ value: string }>).map(({ value }) => value)).toEqual(both.slice(0, 10))
    } finally {
      await k.changeAt('2027-01-05T09:00:00.000Z', 'number/turnover', { formula: 'sum(amount)' })
    }
  })

  test('another way to count is no loss: a month that has nothing of it any more is gone, and no number of then stands there', async () => {
    await k.changeAt('2027-01-06T09:00:00.000Z', 'number/turnover', { where: 'sent_on >= 2026-03-01' }, 'Since March.')
    try {
      const card = await open()
      expect([card.points?.labels, pointsOf(card), card.older]).toEqual([MONTHS.slice(2), WHOLE.slice(2), undefined])
      expect(await askedFirst()).toBe(1)
    } finally {
      await k.changeAt('2027-01-07T09:00:00.000Z', 'number/turnover', { where: undefined })
    }
  })
})
