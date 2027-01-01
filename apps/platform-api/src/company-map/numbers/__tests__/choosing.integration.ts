/** What somebody says when they choose the numbers of a token (USE-9): bodies that do not fit, a map that is switched off, and two people who choose in the same moment. */
import { afterAll, beforeAll, expect, test } from 'bun:test'
import type { ApiTokenNumbers } from '@nexgile/platform-client'
import { COMPANY_MAP_FLAG } from '../../__tests__/company-world.ts'
import { type Answer, type NumbersWorld, numbersWorld } from './numbers-world.ts'

let m: NumbersWorld
beforeAll(async () => {
  m = await numbersWorld()
  await m.write('number/complaints', { title: 'Complaints', object: 'complaint', formula: 'count()' })
  await m.approve('number/complaints')
}, 120_000)
afterAll(() => m?.close(), 60_000)

const ASK = 'company_map:ask'
const pathsOf = ({ status, body }: Answer): [number, string[]] => [status, (body?.error?.details as Array<{ path: string }> | undefined)?.map(({ path }) => path) ?? []]
const make = async (body: object, kind: 'personal' | 'service') => m.x.api.call(kind === 'personal' ? m.editor : m.admin, 'POST', `/api/v1/orgs/${m.x.A}/${kind === 'personal' ? 'me/' : ''}api-tokens`, { name: 'program', ...(kind === 'service' && { role: 'editor' }), ...body })
const tokens = async (): Promise<number> => (await m.sql<[{ n: number }]>`select count(*)::int as n from api_tokens where org_id = ${m.x.A}`)[0].n

test('numbers and the right to ask them come together, and each mistake has its place in the body', async () => {
  const wrong: Array<[object, string]> = [
    [{ scopes: [ASK] }, 'body.numbers'], [{ scopes: ['company_map:read'], numbers: [{ id: 'turnover' }] }, 'body.numbers'], [{ scopes: [ASK], numbers: [] }, 'body.numbers'],
    [{ scopes: [ASK], numbers: [{ id: 'turnover' }, { id: 'turnover' }] }, 'body.numbers'], [{ scopes: [ASK], numbers: [{ id: 'turnover', by: ['customer.region', 'customer.region'] }] }, 'body.numbers.0.by'],
    [{ scopes: [ASK], numbers: [{ id: 'turnover', by: ['region'] }] }, 'body.numbers.0.by.0'], [{ scopes: [ASK], numbers: [{ id: 'turnover', by: ['customer.no_such'] }] }, 'body.numbers.0.by.0'],
    [{ scopes: [ASK], numbers: [{ id: 'Turnover' }] }, 'body.numbers.0.id'], [{ scopes: [ASK], numbers: [{ id: 'turnover' }, { id: 'no-such' }] }, 'body.numbers.1.id'],
    [{ scopes: [ASK], numbers: [{ id: 'turnover', rows: true }] }, 'body.numbers.0.rows'], [{ scopes: [ASK], numbers: Array.from({ length: 51 }, (_, n) => ({ id: `n${n}` })) }, 'body.numbers'],
  ]
  const before = await tokens()
  for (const kind of ['personal', 'service'] as const) {
    for (const [body, path] of wrong) expect([kind, JSON.stringify(body).slice(0, 120), pathsOf(await make(body, kind))]).toEqual([kind, JSON.stringify(body).slice(0, 120), [400, [path]]])
  }
  // a role that may not ask a database would get no value: it is said at once, and only about this right
  expect(pathsOf(await make({ scopes: [ASK], numbers: [{ id: 'turnover' }], role: 'viewer' }, 'service'))).toEqual([400, ['body.role']])
  const reader = await make({ name: 'reader', scopes: ['company_map:read'], role: 'viewer' }, 'service')
  expect(reader.status).toBe(201)
  // and the same where they are chosen anew
  const token = await m.token(m.editor, { numbers: [{ id: 'turnover' }] })
  for (const body of [{}, { numbers: [] }, { numbers: 'turnover' }, { numbers: [{ id: 'no-such' }] }]) {
    expect([body, (await m.x.api.call(m.editor, 'PUT', `/api/v1/orgs/${m.x.A}/api-tokens/${token.id}/numbers`, body)).status]).toEqual([body, 400])
  }
  expect((await token.call('GET', m.value('turnover'))).status).toBe(200)
  expect(await tokens()).toBe(before + 2)
})

test('while the map is switched off nobody makes a token for its numbers, the one that is there gets nothing, and every other token is made as before', async () => {
  const token = await m.token(m.editor, { numbers: [{ id: 'turnover' }] })
  const switchTo = async (enabled: boolean) => {
    await m.sql`update feature_flags set rules = ${{ enabled, percent: 100 }}, updated_at = now() where key = ${COMPANY_MAP_FLAG}`
    await m.x.w.deps.flags.refresh()
  }
  await switchTo(false)
  try {
    const before = await tokens()
    for (const kind of ['personal', 'service'] as const) {
      const { status, body } = await make({ scopes: [ASK], numbers: [{ id: 'turnover' }] }, kind)
      expect([kind, status, body.error.code, body.error.details]).toEqual([kind, 403, 'feature_disabled', { flag: COMPANY_MAP_FLAG }])
      expect((await make({ scopes: ['org:read'] }, kind)).status).toBe(201)
    }
    expect(await tokens()).toBe(before + 2)
    expect((await token.call('GET', m.value('turnover'))).body.error).toMatchObject({ code: 'feature_disabled' })
  } finally {
    await switchTo(true)
  }
  expect((await token.call('GET', m.value('turnover'))).status).toBe(200)
})

test('two people choose for the same token in the same moment: one choice after the other, never a mixture, and both stand in the audit log', async () => {
  const token = await m.token(m.admin, { numbers: [{ id: 'turnover' }], role: 'editor' })
  const choices = [[{ id: 'turnover', by: ['customer.region'] }, { id: 'complaints', by: [] }], [{ id: 'complaints', by: [] }]]
  for (let round = 0; round < 5; round++) {
    const answers = await Promise.all([m.admin, m.owner, m.admin, m.owner].map((who, n) => m.x.api.call(who, 'PUT', `/api/v1/orgs/${m.x.A}/api-tokens/${token.id}/numbers`, { numbers: choices[n % 2] })))
    expect(answers.map(({ status }) => status)).toEqual([200, 200, 200, 200])
    const now = (await m.x.api.call(m.admin, 'GET', `/api/v1/orgs/${m.x.A}/api-tokens/${token.id}/numbers`)).body as ApiTokenNumbers
    const said = now.numbers.map(({ id, by }) => ({ id, by }))
    // whoever chose last is the one whose rights count, and it is their whole choice
    expect(said).toEqual((now.chosenBy?.userId === m.admin.userId ? choices[0] : choices[1])!.toSorted((a, b) => (a.id < b.id ? -1 : 1)))
  }
  const [{ n }] = await m.sql<[{ n: number }]>`select count(*)::int as n from audit_events where org_id = ${m.x.A} and action = 'api_token.numbers_chosen' and target_id = ${token.id}`
  expect(n).toBe(1 + 20)
})
