/**
 * DRF-1 (#2446): where a draft ends, and what stays: the most that it may cost, a model that is away or says nonsense, a source that is away or has answered enough for today, a right that is
 * taken away in the middle, and somebody who presses Stop. What was written before stays each time, and the page says why it ended.
 */
import { afterAll, afterEach, beforeAll, describe, expect, test } from 'bun:test'
import type { CompanyMapDraftRun } from '@nexgile/platform-client'
import { whileShut } from '../../../../test/helpers/shut-organisation.ts'
import { afterDayPause } from '../work.ts'
import { type Call, CRM_TABLES, type DraftWorld, draftWorld, MODEL, steps } from './draft-world.ts'

let w: DraftWorld
beforeAll(async () => { w = await draftWorld({ isTwice: false }) }, 120_000)
afterAll(async () => { await w?.close() }, 60_000)
afterEach(async () => { w.model.reset(); await w.empty() })

const ACCOUNTS: Call = ['write_tables', { source: 'crm', tables: [{ table: 'sales.accounts', title: 'Company', meaning: 'Somebody who buys.' }] }]
const keys = async () => (await w.entries()).map(({ key }) => key)
/** A run with this model, as far as it comes. */
async function ran(says: Parameters<typeof w.model.reset>[0], order: Parameters<typeof w.start>[0] = {}): Promise<CompanyMapDraftRun> {
  w.model.reset(says)
  const run = await w.start({ model: MODEL, ...order })
  await w.work(run.id)
  return w.get(run.id)
}
const EVERYTHING = 14

describe('the agent ends early, and the programs write the rest', () => {
  test('the most that it may cost is reached: what is there stays, and what was spent is right', async () => {
    // each answer costs more than a cent here, and a question is asked only when what it can cost at most has room
    const run = await ran((_, n) => (n === 1 ? { calls: [ACCOUNTS as never], usage: { in: 60_000, out: 2_000 } } : { calls: [['note', { text: 'And so on.' }]], usage: { in: 60_000, out: 2_000 } }), { mostUsd: 0.03 })
    expect(run).toMatchObject({ state: 'done', why: 'money', mostUsd: 0.03 })
    expect(run.usd).toBeGreaterThan(0.005)
    expect(run.usd).toBeLessThanOrEqual(0.03)
    expect(run.asked.model).toBe(w.model.asked.length)
    const entries = await w.entries()
    expect(entries.find(({ key }) => key === 'object/account')!.content.title).toBe('Company')
    expect(entries.length).toBe(EVERYTHING)
  }, 60_000)

  test('a run that may cost nothing asks no model', async () => {
    const run = await ran(steps(), { mostUsd: 0 })
    expect(run).toMatchObject({ state: 'done', why: 'money', usd: 0, asked: { model: 0 }, drafts: EVERYTHING })
    expect(w.model.asked).toEqual([])
  }, 60_000)

  test.each([
    ['is away', { status: 503 }], ['says 429 each time', { status: 429 }], ['stops in the middle of a sentence', { text: 'I think', breaks: true }], ['does not know its key', { status: 401 }],
  ] as const)('a model that %s', async (_, says) => {
    const run = await ran(() => says)
    expect(run).toMatchObject({ state: 'done', why: 'model', drafts: EVERYTHING })
    expect(run.asked.model).toBe('status' in says && says.status === 401 ? 1 : 3)
  }, 60_000)

  test('a model that is away once goes on', async () => {
    const run = await ran((got, n) => (n === 1 ? { status: 503 } : steps([ACCOUNTS])(got, n - 1)))
    expect(run).toMatchObject({ state: 'done', why: null })
    expect((await w.entries()).find(({ key }) => key === 'object/account')!.content.title).toBe('Company')
  }, 60_000)

  test('a new model that thinks until its answer is full gets more room, and the draft goes on', async () => {
    const run = await ran((got, n) => (n === 1 ? { isCut: true } : steps([ACCOUNTS])(got, n - 1)))
    expect(run).toMatchObject({ state: 'done', why: null })
    expect(w.model.asked.slice(0, 2).map(({ room }) => room)).toEqual([12_000, 16_000])
    expect((await w.entries()).find(({ key }) => key === 'object/account')!.content.title).toBe('Company')
  }, 60_000)

  test('a model that only talks, and one whose answers are cut, are told so, and end after three times', async () => {
    const talks = await ran(() => ({ text: 'I would begin with the customers.' }))
    expect(talks).toMatchObject({ state: 'done', why: 'model', drafts: EVERYTHING, asked: { model: 3 } })
    expect(w.model.asked[1]!.talk.at(-1)).toContain('Nobody reads what you write here')
    await w.empty()
    const cut = await ran(() => ({ calls: [ACCOUNTS as never], isCut: true }))
    expect(cut).toMatchObject({ state: 'done', why: 'model', asked: { model: 3 } })
    expect(w.model.asked[1]!.talk.at(-1)).toContain('was cut, so nothing of it was done')
  }, 60_000)

  test('nonsense: tools that do not exist, and arguments of another shape, change nothing', async () => {
    const run = await ran(steps(
      [['approve', { entry: 'object/account' }], ['run_sql', { sql: 'drop table accounts' }], ['write_tables', { tables: 7 }], ['write_tables', { source: 'hr', tables: [] }], ['leave_out', { source: 'crm', tables: [{ table: 'sales.nothing', why: 'x' }] }]],
      [['write_tables', { source: 'crm', tables: [{ table: 'sales.accounts', title: 'Customer of NetWeaver 7.5', meaning: 'There are 8127731 of them in HANA.' }, { table: 'sales.invented', title: 'Ghost', meaning: 'x' }] }]],
    ))
    expect(run.state).toBe('done')
    const text = JSON.stringify(await w.entries())
    for (const word of ['NetWeaver', '8127731', 'HANA', 'invented', 'Ghost']) expect([word, text.includes(word)]).toEqual([word, false])
    const answers = w.model.asked[1]!.talk.filter((one) => one.startsWith('tool: '))
    expect(answers[0]).toContain('There is no tool of this name')
    expect((await w.entries()).every(({ state, counts }) => state === 'draft' && !counts)).toBe(true)
  }, 60_000)

  test('with areas the agent writes what belongs to them, and everything else is left out with the reason', async () => {
    const run = await ran(steps([['write_tables', { source: 'crm', tables: [{ table: 'sales.deals', title: 'Deal', meaning: 'A chance to sell.', area: 'Sales' }, { table: 'sales.accounts', title: 'Customer', meaning: 'Who buys.', area: 'Sales' }] }]], [['finish', {}]]), { areas: ['Sales'] })
    expect(run).toMatchObject({ state: 'done', areas: ['Sales'] })
    expect(await keys()).toEqual(['link/deal-account', 'object/account', 'object/deal'])
    expect(run.leftOut.filter(({ why }) => why === 'area').map(({ table }) => table)).toEqual(['sales.calls', 'sales.contacts', 'sales.KNA1', 'sales.VBAK', 'sales.VBAP'])
  }, 60_000)
})

describe('a source', () => {
  test('that is away in the middle makes the draft wait, and it goes on when the source is back', async () => {
    const run = await w.start()
    await w.erpShop.admin.query(`alter role ${w.erpShop.reader} nologin`)
    w.env.sessions.close()
    try {
      expect(await w.work(run.id)).toBe('waiting')
      const waits = await w.get(run.id)
      expect(waits).toMatchObject({ state: 'waiting', pause: { why: 'source', source: 'erp' } })
      expect(Date.parse(waits.pause!.next)).toBeGreaterThan(w.w.clock.now)
      // nobody goes on before that
      expect(await w.work(run.id)).toBe('nothing')
    } finally { await w.erpShop.admin.query(`alter role ${w.erpShop.reader} login`) }
    await w.halfAMinute()
    await w.w.t.admin`update company_draft_runs set next_try_at = next_try_at - interval '2 hours'`
    expect(await w.work(run.id)).toBe('done')
    expect(await w.get(run.id)).toMatchObject({ pause: null, why: null, drafts: EVERYTHING })
  }, 90_000)

  test('that has answered as much as it may in one day makes the draft wait until the next day, or until somebody raised the limit', async () => {
    const limit = async (bytes: number) => { await w.w.t.admin`update data_connections set person_day_bytes = ${bytes} where id = ${w.erp.id}` }
    const before = (await w.w.t.admin`select person_day_bytes::bigint as bytes from data_connections where id = ${w.erp.id}`)[0]!.bytes as number
    const run = await w.start()
    await limit(1)
    try {
      expect(await w.work(run.id)).toBe('waiting')
      const { pause } = await w.get(run.id)
      expect(pause).toMatchObject({ why: 'day', source: 'erp' })
      expect(pause!.next).toBe(afterDayPause(w.w.clock.now).toISOString())
    } finally { await limit(before) }
    // it is no new day: somebody raised the limit, and it looks again within an hour
    await w.w.t.admin`update company_draft_runs set next_try_at = next_try_at - interval '2 hours'`
    expect(await w.work(run.id)).toBe('done')
    expect(await w.get(run.id)).toMatchObject({ pause: null, why: null })
    // and when midnight is nearer than an hour, it goes on at midnight
    expect(['2027-01-01T19:20:00.000Z', '2027-01-01T23:20:00.000Z', '2027-01-02T00:00:00.000Z'].map((at) => afterDayPause(Date.parse(at)).toISOString()))
      .toEqual(['2027-01-01T20:20:00.000Z', '2027-01-02T00:00:00.000Z', '2027-01-02T01:00:00.000Z'])
  }, 90_000)

  // #2507: what was not compared is no "nothing in common"
  test('that does not answer in time about one table: the draft ends, and says for how many tables something can be missing', async () => {
    await w.w.t.admin`update data_connections set max_seconds = 5 where id = ${w.erp.id}`
    const said = async () => (await w.get((await runs.at(-1)!).id)).steps.find((step) => step.do === 'found')
    const runs: Array<Promise<{ id: string }>> = []
    try {
      await w.erpShop.admin.query('begin; lock table sales."KNA1" in access exclusive mode')
      runs.push(w.start())
      expect(await w.work((await runs[0]!).id)).toBe('done')
      expect(await said()).toMatchObject({ isDone: true, several: 0, unheard: 1 })
    } finally {
      await w.erpShop.admin.query('rollback')
    }
    // once more, when it answers: what both know is there, and nothing is missing
    runs.push(w.start())
    expect(await w.work((await runs[1]!).id)).toBe('done')
    expect(await said()).toMatchObject({ isDone: true, several: 1 })
    expect(await said()).not.toHaveProperty('unheard')
    await w.w.t.admin`update data_connections set max_seconds = 60 where id = ${w.erp.id}`
  }, 120_000)

  test('that stays away ends the draft after some hours, with its name', async () => {
    const run = await w.start()
    await w.erpShop.admin.query(`alter role ${w.erpShop.reader} nologin`)
    w.env.sessions.close()
    const waited: number[] = []
    try {
      for (let state = await w.work(run.id); state !== 'failed'; state = await w.work(run.id)) {
        expect([state, waited.length < 20]).toEqual(['waiting', true])
        waited.push(Math.round((Date.parse((await w.get(run.id)).pause!.next) - w.w.clock.now) / 60_000))
        await w.w.t.admin`update company_draft_runs set next_try_at = next_try_at - interval '2 hours'`
      }
    } finally { await w.erpShop.admin.query(`alter role ${w.erpShop.reader} login`) }
    await w.halfAMinute()
    expect(waited.slice(-14)).toEqual([1, 2, 5, 10, 20, 30, 60, 60, 60, 60, 60, 60, 60, 60])
    // as long as the other source gives something new, the count begins again
    expect(waited.length).toBeLessThan(18)
    expect(await w.get(run.id)).toMatchObject({ state: 'failed', why: 'source' })
    // and both sources are free for the next one
    expect((await w.start()).state).toBe('waiting')
  }, 60_000)
})

describe('somebody', () => {
  test('whose right is taken away in the middle: from the next step on nothing is asked, and nothing more is written', async () => {
    const before = await w.asked()
    w.model.reset(async (got, n) => {
      if (n === 2) await w.w.t.admin`update memberships set role = 'viewer' where org_id = ${w.A} and user_id = ${w.P.editor.userId}`
      return steps([ACCOUNTS], [['write_tables', { source: 'crm', tables: [{ table: 'sales.deals', title: 'Deal', meaning: 'A chance.' }] }]])(got, n)
    })
    const run = await w.start({ model: MODEL })
    try {
      expect(await w.work(run.id)).toBe('failed')
      expect(w.model.asked.length).toBe(2)
      expect(await keys()).toEqual(['object/account'])
      expect(await w.asked()).toBeGreaterThan(before)
    } finally { await w.w.t.admin`update memberships set role = 'editor' where org_id = ${w.A} and user_id = ${w.P.editor.userId}` }
    expect(await w.get(run.id)).toMatchObject({ state: 'failed', why: 'no_right', drafts: 1 })
  }, 60_000)

  test('who may not ask one of its sources any more: the same, though they may still draft and ask the other one', async () => {
    const other = w.erp.id
    w.model.reset(async (got, n) => {
      if (n === 2) await w.w.t.admin`update data_connections set audience = 'people' where id = ${other}`
      return steps([ACCOUNTS], [['write_tables', { source: 'crm', tables: [{ table: 'sales.deals', title: 'Deal', meaning: 'A chance.' }] }]])(got, n)
    })
    const run = await w.start({ model: MODEL })
    try {
      expect(await w.work(run.id)).toBe('failed')
      expect(w.model.asked.length).toBe(2)
      expect(await keys()).toEqual(['object/account'])
    } finally { await w.w.t.admin`update data_connections set audience = 'everyone' where id = ${other}` }
    expect(await w.get(run.id)).toMatchObject({ state: 'failed', why: 'no_right', drafts: 1 })
  }, 60_000)

  test('who presses Stop: the model is not asked again, and what was written stays', async () => {
    let id = ''
    w.model.reset(async (got, n) => { if (n === 2) expect((await w.stop(id)).status).toBe(200); return steps([ACCOUNTS], [['note', { text: 'too late' }]])(got, n) })
    id = (await w.start({ model: MODEL })).id
    expect(await w.work(id)).not.toBe('done')
    expect(await w.get(id)).toMatchObject({ state: 'stopped', why: null, drafts: 1, openPoints: [], may: { stop: false } })
    expect(w.model.asked.length).toBe(2)
    expect(await w.due()).toMatchObject({ due: 0 })
  }, 60_000)

  test('else who starts a draft over the same source is told, and can when the first one has ended', async () => {
    const run = await w.start({ sources: ['crm'] })
    const taken = await w.call(w.P.admin, 'POST', '', { id: Bun.randomUUIDv7(), sources: ['crm', 'erp'], model: null })
    expect([taken.status, taken.body.error]).toMatchObject([409, { message: 'Another draft works with CRM now. Wait for its end, or stop it.', details: { reason: 'taken', sources: ['crm'] } }])
    expect((await w.list(w.P.admin)).start!.sources.map(({ key, isTaken }) => [key, isTaken])).toEqual([['crm', true], ['erp', false]])
    await w.stop(run.id, w.P.admin)
    expect((await w.start({ sources: ['crm', 'erp'] }, w.P.admin)).state).toBe('waiting')
  }, 60_000)
})

test('a table of which each person sees their own rows is tried with those of who started it: the page says so, and nobody is told how many rows the others have', async () => {
  const rows = (sees: 'own' | 'all', name: string) => ({ schema: 'sales', name, sees, column: sees === 'own' ? 'city' : null, is: sees === 'own' ? 'field' as const : null, field: sees === 'own' ? 'city' : null })
  const people = `/api/v1/orgs/${w.A}/data-people`
  const { version } = ((await w.x.call(w.P.admin, 'GET', `${people}?limit=100`, undefined, 200)).items as Array<{ id: string; version: number }>).find(({ id }) => id === w.P.editor.userId)!
  await w.x.call(w.P.admin, 'PUT', `${people}/${w.P.editor.userId}`, { expectedVersion: version, fields: { city: ['Bremen'] } }, 200)
  await w.change(w.crm.id, { rows: { by: 'column', tables: [rows('own', 'accounts'), ...CRM_TABLES.filter((name) => name !== 'accounts').map((name) => rows('all', name))] } })
  try {
    w.model.reset(steps([['look_at_tables', { source: 'crm', tables: ['sales.accounts'] }]]))
    const run = await w.start({ model: MODEL })
    await w.work(run.id)
    const { steps: did, groups } = await w.get(run.id)
    expect(did.find((step) => step.do === 'read')).toMatchObject({ sources: 2, tables: 10, partly: 1 })
    expect(groups.flatMap(({ entries }) => entries.map(({ kind, id }) => `${kind}/${id}`))).toEqual(expect.arrayContaining(['object/account', 'link/contact-account']))
    // 400 accounts, and 133 of them in Bremen
    const told = w.model.asked.flatMap(({ talk }) => talk).join('\n').replaceAll(/\\+"/g, '"').split(/"table": ?/)
    const saidOf = (table: string) => told.filter((part) => part.startsWith(`"${table}"`))
    expect(saidOf('sales.accounts').length).toBeGreaterThan(0)
    expect(saidOf('sales.contacts').some((part) => /"rows": ?400/.test(part))).toBe(true)
    expect(saidOf('sales.accounts').filter((part) => part.includes('"rows":'))).toEqual([])
    expect(JSON.stringify(await w.entries())).not.toMatch(/\b(?:400|133)\b/)
  } finally { await w.change(w.crm.id, { rows: { by: 'everyone', tables: [] } }) }
}, 60_000)

test('the switch is off: the work that is there does not go on, and every address is closed', async () => {
  const run = await w.start()
  await w.flag('cloud.company_map', false)
  try {
    expect(await w.due()).toMatchObject({ due: 0 })
    for (const answer of [w.call(w.P.editor, 'GET'), w.call(w.P.editor, 'GET', `/${run.id}`), w.stop(run.id)]) expect((await answer).status).toBe(403)
  } finally { await w.flag('cloud.company_map', true) }
  await w.w.t.admin`update company_draft_runs set next_try_at = ${new Date(w.env.now() - 60_000)}`
  await whileShut(w.w.t.admin, w.A, async () => expect(await w.due()).toMatchObject({ due: 0 }))
  expect(await w.due()).toMatchObject({ due: 1 })
})
