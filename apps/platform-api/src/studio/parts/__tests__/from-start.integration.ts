/**
 * RDY-2 on PostgreSQL through platform-api: what a new organisation begins with, with the one line of `ON_FROM_THE_START` as it is today and with its first
 * step turned on, and that an organisation that exists keeps what it had, in both directions. Run by `bun run test:platform studio/parts` with TEST_DATABASE_URL.
 */
import { afterAll, afterEach, beforeAll, beforeEach, expect, setDefaultTimeout, test } from 'bun:test'
import { groupsFromStart } from '@nexgile/agent-spec/parts'
import { STUDIO_GAPS_GROUPS, StudioParts } from '@nexgile/platform-client'
import type { WorldApp } from '../../../../test/helpers/two-orgs.ts'
import { runAdmin } from '../../../admin/cli.ts'
import { FlagService } from '../../../flags/flags.ts'
import { dbFlagSource } from '../../../flags/store.ts'
import { createCapturingLogger } from '../../../observability/logger.ts'
import { accessWorld, type AccessWorld } from '../../access/__tests__/access-world.ts'
import { registerPartsFromStart } from '../from-start.ts'

setDefaultTimeout(300_000)

const FIRST = ['flw', 'lib', 'org']
let s: AccessWorld
/** Two copies of the service, each with its own switches. The second one hears of a change only by what the database tells it. */
let one: WorldApp
let two: WorldApp
const running: FlagService[] = []
let remove = () => {}
/** The release in which somebody writes a number into the first step, and every other one. */
const release = (first: `${number}.${number}.${number}` | null) => {
  remove()
  remove = registerPartsFromStart(() => groupsFromStart({ 1: first, 2: null }))
}

async function copy(): Promise<WorldApp> {
  const flags = new FlagService({ env: 'test', source: dbFlagSource(s.w.t.db), logger: createCapturingLogger({ env: 'test', version: 'test' }).logger })
  await flags.start()
  running.push(flags)
  return s.w.app({ deps: { flags } })
}
async function command(...args: string[]): Promise<string[]> {
  const [out, err]: [string[], string[]] = [[], []]
  const code = await runAdmin([...args, ...(args.includes('parts') ? [] : ['--reason', 'For the test', '--operator', 'ops@nexgile.test'])], {}, { io: { out: (line) => void out.push(line), err: (line) => void err.push(line) }, db: s.w.t.db, config: s.w.config })
  if (code !== 0) throw new Error(err.join('\n'))
  for (const flags of running) await flags.reread()
  return out
}
const owner = () => s.c.members.A.owner
async function make(slug: string): Promise<string> {
  const made = await one.call(owner(), 'POST', '/api/v1/orgs', { name: slug, slug })
  expect(made.status).toBe(201)
  return made.body.org.id
}
const partsOf = async (orgId: string, app = one) => StudioParts.parse((await app.call(owner(), 'GET', `/api/v1/orgs/${orgId}/studio/parts`)).body).parts
const onIn = async (orgId: string, app = one) => (await partsOf(orgId, app)).filter(({ isOn }) => isOn).map(({ part }) => part).sort()
const turn = (orgId: string, part: string, isOn: boolean, number: number) => one.call(owner(), 'PUT', `/api/v1/orgs/${orgId}/studio/parts/${part}`, { isOn, number, reason: 'We decide it ourselves' })

beforeAll(async () => {
  s = await accessWorld('fromstart')
  one = await copy()
  two = await copy()
  await command('flags', 'set', 'studio.enabled', '--enabled', 'true', '--percent', '100')
})
afterAll(async () => {
  for (const flags of running) await flags.stop()
  await s?.close()
})
beforeEach(() => void (s.w.clock.now += 3_700_000))
afterEach(() => {
  remove()
  remove = () => {}
})

test('as the line is today a new organisation begins with nothing: nobody has a part that nobody turned on', async () => {
  remove = registerPartsFromStart()
  const orgId = await make('as-today')
  expect(await onIn(orgId)).toEqual([])
  expect((await partsOf(orgId)).map(({ standing, fromStart }) => `${standing} ${fromStart}`)).toEqual(Array(STUDIO_GAPS_GROUPS.length).fill('closed false'))
  expect(await s.w.t.admin`select part from org_studio_parts where org_id = ${orgId}`).toHaveLength(0)
})

test('with the first step on, what is new has its parts at once in every copy; what was there before has exactly the parts of before; and back again', async () => {
  release(null)
  const before = await make('before-the-release')
  await command('studio', 'open', 'cnx', '--org', 'before-the-release')
  expect((await turn(before, 'cnx', true, 0)).status).toBe(200)

  release('9.4.0')
  const after = await make('after-the-release')
  // the first request after the answer: the page asks for the switches right away
  expect((await one.call(owner(), 'GET', `/api/v1/orgs/${after}/flags`)).body.flags).toMatchObject({ 'studio.gaps.org': true, 'studio.gaps.flw': true, 'studio.gaps.lib': true, 'studio.gaps.cht': false, 'studio.gaps.cnx': false })
  expect((await one.call(owner(), 'GET', `/api/v1/orgs/${after}/studio/units`)).status).toBe(200)
  expect(await onIn(after)).toEqual(FIRST)
  expect((await partsOf(after)).find(({ part }) => part === 'org')).toEqual({ part: 'org', standing: 'on', isOn: true, lacks: null, turned: null, number: 0, fromStart: true, asked: null })
  const until = performance.now() + 5_000
  while ((await two.call(owner(), 'GET', `/api/v1/orgs/${after}/studio/units`)).status !== 200) {
    if (performance.now() > until) throw new Error('the second copy has not heard of it after 5 s')
    await Bun.sleep(10)
  }
  // a space of one person begins like any other
  const space = await one.call(owner(), 'POST', '/api/v1/me/personal-space')
  expect(space.status).toBeLessThan(300)
  expect(await onIn(space.body.org.id)).toEqual(FIRST)
  for (const flags of running) await flags.reread()
  expect([await onIn(before), await onIn(before, two), await onIn(s.A), await onIn(s.A, two)]).toEqual([['cnx'], ['cnx'], [], []])

  // the release after it takes the line back: nobody who has the parts loses them, and nobody new gets them
  release(null)
  const last = await make('after-the-next-release')
  for (const flags of running) await flags.reread()
  expect([await onIn(before), await onIn(after), await onIn(last)]).toEqual([['cnx'], FIRST, []])
})

test('its Owner turns one of them off and on like any other, and Nexgile can close it for this organisation alone', async () => {
  release('9.4.0')
  const [orgId, other] = [await make('turns-one-off'), await make('keeps-all')]
  const off = await turn(orgId, 'org', false, 0)
  expect(off.body).toMatchObject({ part: 'org', isOn: false, standing: 'on', number: 1, fromStart: true, turned: { reason: 'We decide it ourselves' } })
  expect((await one.call(owner(), 'GET', `/api/v1/orgs/${orgId}/studio/units`)).body.error.code).toBe('feature_disabled')
  expect((await turn(orgId, 'org', true, 1)).body).toMatchObject({ isOn: true, number: 2, fromStart: true })

  expect(await command('studio', 'close', 'lib', '--org', 'turns-one-off')).toContain('lib\tclosed')
  expect([await onIn(orgId), await onIn(other)]).toEqual([['flw', 'org'], FIRST])
  expect((await turn(orgId, 'lib', true, 0)).status).toBe(409)
  const lines = await command('studio', 'parts', '--org', 'keeps-all')
  expect(lines.filter((line) => line.includes('began with it')).map((line) => line.split('\t')[1]).sort()).toEqual(FIRST)
  // shut for everybody it is shut for them too
  await command('flags', 'kill', 'studio.gaps.flw')
  expect([await onIn(orgId), await onIn(other)]).toEqual([['org'], ['lib', 'org']])
  await command('flags', 'set', 'studio.gaps.flw', '--enabled', 'true')
  expect(await onIn(other)).toEqual(FIRST)
})

test('an organisation that was not made has nothing of it: a name that is taken writes no row', async () => {
  release('9.4.0')
  await make('is-taken')
  const count = async () => (await s.w.t.admin`select count(*)::int as n from org_studio_parts`)[0]!.n
  const before = await count()
  expect((await one.call(owner(), 'POST', '/api/v1/orgs', { name: 'Again', slug: 'is-taken' })).status).toBe(409)
  expect(await count()).toBe(before)
})
