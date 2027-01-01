/**
 * WIS-5 (#2367): the made-up company whose 40 questions a real model is asked (`infra/dev/fake-warehouses/shop-company.ts`). Its answers are counted in its rows; here each is
 * asked for with a statement, through a connection as a chat has one, and has to be the same. Whoever steps into a trap has to get another number, else it is none.
 */
import { afterAll, beforeAll, describe, expect, test } from 'bun:test'
import { type CompanyQuestion, isRight, openCompany, type ShopCompany } from '../../../../../infra/dev/fake-warehouses/shop-company.ts'
import { type DataWorld, dataWorld, openShop } from './data-world.ts'

let x: DataWorld
let shop: Awaited<ReturnType<typeof openShop>>
let company: ShopCompany
let id: string
beforeAll(async () => {
  [x, shop] = await Promise.all([dataWorld(), openShop()])
  company = await openCompany((statement, values) => shop.admin.query(statement, values), [shop.reader])
  id = (await x.connected(shop.body({ name: 'company' }), { seen: { schemas: [...company.schemas], tables: [] } })).id
}, 120_000)
afterAll(async () => {
  await x?.close()
  await shop?.close()
}, 60_000)

const first = async ({ question }: CompanyQuestion, statement: string) => {
  const { state, message, answer } = await x.ask(id, statement)
  if (state !== 'ok') throw new Error(`${question}: ${state} ${message}`)
  return answer!.rows[0]!
}

describe('the made-up company', () => {
  test('has 12 tables and 40 questions, the same each time', () => {
    expect([company.tables.size, company.questions.length, new Set(company.questions.map(({ question }) => question)).size]).toEqual([12, 40, 40])
    expect(company.questions.filter(({ right }) => right === null)).toHaveLength(2)
  })

  test('each right answer is also what a statement finds', async () => {
    const wrong: string[] = []
    for (const one of company.questions.filter(({ sql }) => sql !== null)) {
      const [value, name] = await first(one, one.sql!)
      if (!isRight(one, value!) || (one.right!.name !== undefined && one.right!.name !== name)) wrong.push(`${one.question} ${value} ${name ?? ''}, counted: ${one.right!.value} ${one.right!.name ?? ''}`)
    }
    expect(wrong).toEqual([])
  }, 60_000)

  test('each trap gives another number', async () => {
    const same: string[] = []
    for (const one of company.questions.filter(({ trap }) => trap !== undefined)) if (isRight(one, (await first(one, one.trap!))[0]!)) same.push(one.question)
    expect(same).toEqual([])
    expect(company.questions.filter(({ trap }) => trap !== undefined).length).toBeGreaterThan(35)
  }, 60_000)

  test('its notes are about tables that are there', () => {
    expect(company.notes.flatMap(({ about }) => ('table' in about && !company.tables.has(about.table) ? [about.table] : []))).toEqual([])
  })
})
