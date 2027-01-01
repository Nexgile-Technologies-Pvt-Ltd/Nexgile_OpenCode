/**
 * USE-1 (#2465): the right map of the made-up shop (`infra/dev/fake-warehouses/shop-map.ts`), with which the mode Data is measured. Each question here is one of the 40 of `shop-company.ts`,
 * written with the names of the map, and has to give the number that is counted in the rows of the shop. What the map alone cannot say is a question that lies half in it.
 */
import { afterAll, beforeAll, expect, test } from 'bun:test'
import { isRight, openCompany, type ShopCompany } from '../../../../../../infra/dev/fake-warehouses/shop-company.ts'
import { ASKED_WITH_THE_MAP, shopMap, SHOP_MAP_RULES } from '../../../../../../infra/dev/fake-warehouses/shop-map.ts'
import type { AppDeps } from '../../../http/deps.ts'
import { type DataWorld, dataWorld, openShop } from '../../../data-connections/__tests__/data-world.ts'
import { companyMapHandlers } from '../../routes.ts'
import { COMPANY_MAP_FLAG, sourcesEnv } from '../../sources/env.ts'
import { takeInWhatIsNew } from '../../sources/jobs.ts'
import { askAcross } from '../ask.ts'

let x: DataWorld
let shop: Awaited<ReturnType<typeof openShop>>
let company: ShopCompany
beforeAll(async () => {
  let deps!: AppDeps
  ;[x, shop] = await Promise.all([dataWorld({}, (given) => { deps = given; return companyMapHandlers(given) }), openShop()])
  company = await openCompany((statement, values) => shop.admin.query(statement, values), [shop.reader])
  await x.connected(shop.body({ name: 'company' }), { seen: { schemas: [...company.schemas], tables: [] } })
  await x.w.t.admin`insert into feature_flags (key, rules, updated_at, updated_by) values (${COMPANY_MAP_FLAG}, ${{ enabled: true, percent: 100 }}::jsonb, now(), 'test')`
  await x.w.deps.flags.refresh()
  await takeInWhatIsNew(sourcesEnv(deps))
  for (const { kind, content } of shopMap()) {
    const call = async (method: string, rest: string, body: unknown, status: number) => {
      const answer = await x.api.call(method === 'POST' && rest === '' ? x.P.editor : x.P.admin, method, `/api/v1/orgs/${x.A}/company-map/entries${rest}`, body)
      if (answer.status !== status) throw new Error(`${kind}/${content.id}: ${answer.status} ${answer.text.slice(0, 1_500)}`)
      return answer.body
    }
    await call('POST', '', { kind, content: { ...SHOP_MAP_RULES, ...content } }, 201)
    const { digest: seen, revision } = await call('GET', `/${kind}/${content.id}`, undefined, 200)
    await call('POST', `/${kind}/${content.id}`, { decision: 'approve', seen, revision }, 200)
  }
}, 240_000)
afterAll(async () => {
  await x?.close()
  await shop?.close()
}, 60_000)

test('each number of the map is the one that is counted in the rows', async () => {
  const wrong: string[] = []
  for (const [words, question] of ASKED_WITH_THE_MAP) {
    const one = company.questions.find((of) => of.question === words)!
    const asked = await askAcross(x.env, { orgId: x.A, id: Bun.randomUUIDv7(), userId: x.P.editor.userId, workspaceId: null, sessionId: null, title: words, question }, new AbortController().signal)
    const value = asked.answer?.rows[0]?.[0] ?? null
    if (!isRight(one, value)) wrong.push(`${words} ${value} ${asked.question.message ?? ''}, counted: ${one.right!.value}`)
  }
  expect(wrong).toEqual([])
}, 120_000)
