/**
 * PRV-8 (#2521): everybody who asks the map for a number reads the times of a source by the clock that its connection says. `across/__tests__/clocks.integration.ts` counts many moments in one answer and in
 * several sources; here the same few receipts are asked by each of the others: a watched number, a goal, a kept answer, a known answer, an answer that somebody called wrong, and a number that is tried.
 * Each of them is asked without the clock too, so that a place that forgets it is seen.
 */
import { afterAll, beforeAll, expect, test } from 'bun:test'
import { RunnerDataNumberLine } from '@nexgile/platform-client/internal'
import { RunnerEventSinks } from '../../modules/runners/event-sinks.ts'
import { askKept } from '../kept/ask.ts'
import { countFields } from '../leads/count.ts'
import { takeFields } from '../leads/store.ts'
import { countAgain } from '../quality/known.ts'
import { watchEnv } from '../watch/env.ts'
import { lookAfterRead } from '../watch/jobs.ts'
import { countWith } from '../wrong/count.ts'
import { registerNumberGoalSink } from '../watched-numbers/goals.ts'
import { DAY, SEVEN, type WatchedWorld, watchedWorld } from '../watched-numbers/__tests__/watched-world.ts'

const BERLIN = 'Europe/Berlin'
/** As a till in Berlin writes them. By the clock of UTC the three of New Year's Eve are receipts of the new year, and the one of the evening before is one of New Year's Eve. */
const RUNG = ['2026-12-30 23:30', '2026-12-31 00:30', '2026-12-31 23:30', '2026-12-31 23:30', '2026-12-31 23:30', '2027-01-01 00:30']
const RIGHT = { yesterday: '4', lastMonth: '5', thisYear: '1' }
const AS_UTC = { yesterday: '2', lastMonth: '2', thisYear: '4' }
type Clock = typeof BERLIN | null

let m: WatchedWorld
let workspace: string
beforeAll(async () => {
  m = await watchedWorld()
  await m.erpShop.admin.query(`create table sales.receipts (no int generated always as identity primary key, rung_at timestamp); grant select on sales.receipts to ${m.erpShop.reader}`)
  await m.erpShop.admin.query('insert into sales.receipts (rung_at) select * from unnest($1::timestamp[])', [RUNG])
  // the same visits in both systems. The CRM writes each time with its zone, the ERP as the clock on the wall in Berlin shows it: half past ten there is half past nine in UTC
  await m.crmShop.admin.query(`create table sales.visits (no text primary key, seen_at timestamptz, note text, updated_at timestamptz); grant select on sales.visits to ${m.crmShop.reader};
    insert into sales.visits select 'V' || n, '2026-12-31 23:30:00+01', 'says the CRM', '2027-01-02 10:00:00+00' from generate_series(1, 30) n`)
  await m.erpShop.admin.query(`create table sales.visits (no text primary key, seen_at timestamp, note text, updated_at timestamp); grant select on sales.visits to ${m.erpShop.reader};
    insert into sales.visits select 'V' || n, '2026-12-31 23:30:00', 'says the ERP', '2027-01-02 10:30:00' from generate_series(1, 30) n`)
  for (const { id } of [m.crm, m.erp]) await m.x.call(m.admin, 'POST', m.x.at(`${id}/check`), undefined, 202)
  await m.x.work()
  const may = (...agents_may: string[]) => ({ agents_may })
  for (const [key, content] of Object.entries({
    'object/receipt': {
      title: 'Receipt', table: 'sales.receipts', key: ['no'], questions: { connection: 'erp', time_zone: BERLIN, rows: [{ who: 'role:sales', all: true }] },
      fields: { no: { type: 'integer', description: 'Its number.', ...may('show', 'group') }, rung_at: { type: 'string', format: 'date-time', description: 'When it was rung up.', ...may('show', 'group') } },
    },
    ...Object.fromEntries(['crm', 'erp'].map((connection) => [`object/${connection}-visit`, {
      title: `Visit in the ${connection}`, table: 'sales.visits', key: ['no'], questions: { connection, time_zone: BERLIN, rows: [{ who: 'role:sales', all: true }] },
      fields: { no: { type: 'string', description: 'Its number.', ...may('show', 'join') }, seen_at: { type: 'string', format: 'date-time', description: 'When.', ...may('show') }, note: { type: 'string', description: 'What was said.', ...may('show') } },
    }])),
    'thing/visit': { title: 'Visit', in: { crm: { object: 'crm-visit', key: 'no' }, erp: { object: 'erp-visit', key: 'no' } }, leading: 'crm', leads: {}, owner: `person:${m.owner.userId}` },
    'number/receipts': { title: 'Receipts', object: 'receipt', formula: 'count()', unit: 'receipts', day: 'rung_at' },
    'number/receipts-of-2027': { title: 'Receipts of 2027', object: 'receipt', formula: 'count()', where: 'rung_at >= 2027-01-01', unit: 'receipts' },
  })) { await m.write(key, content); await m.approve(key) }
  workspace = await m.x.workspace()
}, 180_000)
afterAll(async () => { await m?.close() }, 60_000)

async function writesBy(zone: Clock): Promise<void> {
  const { time_zone: _before, sign_in: way, ...others } = (await m.x.get(m.erp.id)).settings!
  await m.x.change(m.erp.id, { place: { way, settings: { ...others, ...(zone !== null && { time_zone: zone }) }, relaySystemId: null } } as never)
  await m.x.work()
}
const { signal } = new AbortController()
const LOOK = { question: 'How many receipts were there last month?', unit: null, period: null, dataUntil: null, why: null, valueColumn: 'receipts', labelColumn: null, seriesColumn: null, row: 'all', checkColumn: null, checkedHow: null, because: null } as const
const LAST_MONTH = "SELECT receipts FROM receipt WHERE during('last month')"
const PLAN = { statement: LAST_MONTH, checkStatement: null, look: LOOK, noteIds: [], isCount: false, isMap: true } as never
const asker = () => ({ orgId: m.x.A, userId: m.editor.userId, manages: false })
const valueIn = (answered: object): string | null => { if (!('card' in answered) || !answered.card) throw new Error(JSON.stringify(answered)); return (answered.card as { value: string | null }).value }

/** What each of them says. */
const PLACES: Record<string, { says: keyof typeof RIGHT; asks(): Promise<string | null | undefined> }> = {
  'a watched number': {
    says: 'yesterday',
    async asks() {
      await m.to('2027-01-01T05:00:00.000Z')
      const { id } = await m.watch({ numberId: 'receipts', days: 1, rule: { is: 'under', limit: '1' } })
      await m.to(SEVEN)
      expect(await m.work()).toHaveLength(1)
      const { looks } = await m.one(id)
      await m.must(m.editor, 'DELETE', m.at(`/${id}`), undefined, 200).catch(() => {})
      return looks[0]!.value
    },
  },
  'the goal of a workstream': {
    says: 'yesterday',
    async asks() {
      const now = { workstream: 'More receipts', slug: 'more-receipts', way: 'over', target: 3, until: '2027-03-31', unit: 'receipts', isPaused: false, numbers: [{ id: 'receipts', days: 1, isMain: true }] }
      const res = await m.x.runner(workspace)('data/number', { personId: m.editor.userId, projectId: 'p1', number: 'receipts', days: 1, timeZone: BERLIN, goal: { projectId: 'p1', goalId: 'goal-1', version: 1, now } })
      const last = RunnerDataNumberLine.parse(JSON.parse((await res.text()).trimEnd().split('\n').at(-1)!))
      return (last as { value?: string }).value ?? JSON.stringify(last)
    },
  },
  'a kept answer': { says: 'lastMonth', asks: async () => valueIn(await askKept(m.x.env, { ...asker(), isAgain: true }, { title: 'Receipts', statement: LAST_MONTH, checkStatement: null, look: LOOK, noteIds: [] }, signal)) },
  'a known answer': { says: 'lastMonth', asks: async () => valueIn(await countAgain(m.x.env, asker(), { connectionId: null, plan: PLAN }, signal)) },
  'an answer that somebody called wrong': { says: 'lastMonth', asks: async () => valueIn(await countWith(m.x.env as never, asker(), { query: LAST_MONTH, plan: { look: LOOK, isCount: false }, mapAt: undefined }, signal)) },
  'a number that is tried': {
    says: 'thisYear',
    async asks() {
      const app = m.x.w.app({ deps: { flags: m.x.w.deps.flags }, config: { rateLimitFactor: 1_000, dataHosts: { allowPrivateAddresses: ['127.0.0.0/8', '::1/128'] } } } as never)
      const { body, text } = await app.call(m.editor, 'POST', `/api/v1/orgs/${m.x.A}/company-map/models/try`, { numbers: ['receipts-of-2027'] })
      return body?.numbers?.[0]?.value ?? text
    },
  },
}

for (const [place, { says, asks }] of Object.entries(PLACES)) {
  test(`${place} counts by the clock that the source writes, and by UTC while nobody has said it`, async () => {
    await m.to(SEVEN)
    await writesBy(BERLIN)
    const right = await asks()
    await writesBy(null)
    expect({ right, asUtc: await asks() }).toEqual({ right: RIGHT[says], asUtc: AS_UTC[says] })
  }, 60_000)
}

test('the audit log says that somebody changed it, and a zone that is none is refused at its field', async () => {
  await writesBy(null)
  const before = (await m.x.audits(m.erp.id)).length
  await writesBy(BERLIN)
  const since = (await m.x.audits(m.erp.id)).slice(before)
  expect(since).toMatchObject([{ action: 'data.connection_updated', details: { connection: 'ERP', fields: ['place'] } }])
  expect(await writesBy('Berlin' as never).catch((error: Error) => error.message)).toContain('time_zone')
})

/** Somebody says the clock while others already use the numbers. What was counted before came out of other days, so it does not go on as if nothing had happened. */
test('a watched number stops when its source gets another clock, in place of telling a change that never was, and one without such times goes on', async () => {
  await m.clear()
  await writesBy(null)
  await m.to('2027-01-01T05:00:00.000Z')
  const changes = { days: 1, rule: { is: 'changes', percent: 10 } } as const
  const [receipts, pieces] = [await m.watch({ ...changes, numberId: 'receipts' }), await m.watch({ ...changes, numberId: 'pieces' })]
  await m.to(SEVEN)
  await m.work()
  expect((await m.one(receipts.id)).looks.map(({ value }) => value)).toEqual([AS_UTC.yesterday])

  await writesBy(BERLIN)
  await m.to(SEVEN, DAY)
  await m.work()
  const { watch, looks } = await m.one(receipts.id)
  // the look of the day before keeps its value and its time, and nobody hears that the number has doubled
  expect([watch.paused, looks.at(-1)!.value, (await m.told()).map(({ type }) => type)]).toEqual(['meaning', AS_UTC.yesterday, ['company_map.watch_stopped']])
  expect((await m.one(pieces.id)).watch.paused).toBeNull()

  // whoever looks at the limit lets it go on, and it counts by the clock that was said
  await m.changeWatch(receipts.id, { isRight: true } as never)
  expect((await m.one(receipts.id)).watch.paused).toBeNull()
}, 60_000)

test('a goal says that its last value was counted with another meaning', async () => {
  await m.clear()
  await m.to(SEVEN)
  await writesBy(null)
  const stop = registerNumberGoalSink()
  const now = { workstream: 'More receipts', slug: 'more-receipts', way: 'over', target: 3, until: '2027-03-31', unit: 'receipts', isPaused: false, numbers: [{ id: 'receipts', days: 1, isMain: true }] }
  await m.deps.db.withOrg(m.x.A, async (tx) => {
    for (const sink of new RunnerEventSinks().for('workstream_goal.number')) {
      await sink({ id: Bun.randomUUIDv7(), type: 'workstream_goal.number', at: new Date(m.x.w.clock.now).toISOString(), userId: m.editor.userId, data: { projectId: 'p1', goalId: 'goal-1', version: 1, now } } as never, { tx, orgId: m.x.A, workspaceId: workspace, runnerInstanceId: null } as never)
    }
  }, { name: 'test.tells' })
  stop()
  const goal = async () => (await m.must(m.editor, 'GET', `/api/v1/orgs/${m.x.A}/company-map/numbers/receipts/goals`)).goals[0]
  expect(await PLACES['the goal of a workstream']!.asks()).toBe(AS_UTC.yesterday)
  expect(await goal()).toMatchObject({ value: AS_UTC.yesterday, isOther: false })
  await writesBy(BERLIN)
  expect(await goal()).toMatchObject({ value: AS_UTC.yesterday, isOther: true })
}, 60_000)

test('where two systems do not say the same: one moment is the same in both, and the one that was changed last is found', async () => {
  await m.to(SEVEN, 10 * DAY)
  await writesBy(null)
  const env = watchEnv(m.deps)
  for (const { id } of [m.crm, m.erp]) await lookAfterRead(env, m.x.A, id)
  const count = async () => {
    // a source that is being looked at is not asked
    m.x.w.clock.now += 60_000
    const at = m.x.w.clock.now
    await m.deps.db.withOrg(m.x.A, (tx) => takeFields(tx, 'visit', new Date(at), new Date(at + 3_600_000)), { name: 'test.takes' })
    const outcome = await countFields(env, m.x.A, 'visit', signal)
    const [row] = (await m.sql`select fields from company_map_key_counts where kind = 'thing' and entry_id = 'visit'`) as unknown as [{ fields: { fields: Array<{ field: string; compared: number; differ: number; spelling: number; parts: Record<string, { newest: number }> }> } }]
    const { seen_at: seen, note } = Object.fromEntries(row.fields.fields.map((one) => [one.field, one]))
    return { outcome, times: { of: seen!.compared, differ: seen!.differ, otherwise: seen!.spelling }, newest: { crm: note!.parts.crm!.newest, erp: note!.parts.erp!.newest } }
  }
  // a time that is off by just the clock counts as one that is written in another way, and the row that was changed last is the wrong one
  expect(await count()).toEqual({ outcome: 'counted', times: { of: 30, differ: 0, otherwise: 30 }, newest: { crm: 0, erp: 30 } })
  expect((await count()).outcome).toBe('still_right')
  // another clock: they are counted again at once, and not after a week
  await writesBy(BERLIN)
  expect(await count()).toEqual({ outcome: 'counted', times: { of: 30, differ: 0, otherwise: 0 }, newest: { crm: 30, erp: 0 } })
  expect((await count()).outcome).toBe('still_right')
}, 60_000)

test('the kept numbers of an answer are shown to nobody any more, and it is asked again', async () => {
  await m.clear()
  await writesBy(null)
  const pages = (rest = '') => `/api/v1/orgs/${m.x.A}/data-pages${rest}`
  const asked = (await m.ask(LAST_MONTH)).question
  const keep = async (id: string) => (await m.x.call(m.editor, 'POST', pages(), { id: Bun.randomUUIDv7(), title: 'Receipts', look: LOOK, asked: id, checked: null, opensWith: 'kept' }, 200)).page
  const kept = async (id: string): Promise<string | null> => { const { page } = await m.x.call(m.editor, 'GET', pages(`/${id}`), undefined, 200); return page.kept && page.kept.value }
  const page = await keep(asked.id)
  expect(await kept(page.id)).toBe(AS_UTC.lastMonth)

  await writesBy(BERLIN)
  expect(await kept(page.id)).toBeNull()
  const again = await m.x.call(m.editor, 'POST', pages(`/${page.id}/answers`), {}, 200)
  expect(again.card.value).toBe(RIGHT.lastMonth)
  // an answer from before the change that somebody keeps after it is counted once more for that
  expect(await kept((await keep(asked.id)).id)).toBe(RIGHT.lastMonth)
}, 60_000)
