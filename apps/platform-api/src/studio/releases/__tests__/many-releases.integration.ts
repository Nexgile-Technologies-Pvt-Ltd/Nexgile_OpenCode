/** An organisation with more releases than the list for its Runtimes holds (#1684). Run by `bun run test:platform studio/releases/__tests__/many-releases`. */
import { afterAll, beforeAll, expect, setDefaultTimeout, test } from 'bun:test'
import { STUDIO_LINK_LIMITS, StudioLinkReleases, type StudioLinkRelease } from '@nexgile/agent-spec/studio-link'
import { StudioRelease, type StudioFileInput } from '@nexgile/platform-client'
import type { Person } from '../../../../test/helpers/two-orgs.ts'
import { REFUND } from '../../ontology/__tests__/map-world.ts'
import { closePackageReading } from '../../reading/index.ts'
import { MadeUpRuntime } from '../../runtimes/__tests__/made-up-runtime.ts'
import { RELEASES } from '../list.ts'
import { LISTED_TAKEN_BACK } from '../store.ts'
import { DAY, HEAD, releasesWorld, type ReleasesWorld } from './releases-world.ts'

setDefaultTimeout(60_000)

const MOST = STUDIO_LINK_LIMITS.releases
const BUSY = 2_600

let r: ReleasesWorld
let A: Record<'owner' | 'admin' | 'editor' | 'viewer', Person>
let first: { id: string; release: StudioRelease }
let runtime: MadeUpRuntime

const named = (name: string): StudioFileInput[] => REFUND.map((file) => (file.path === HEAD ? { ...file, content: file.content.replace('name: refund', `name: ${name}`) } : file))
async function signed(name: string): Promise<{ id: string; release: StudioRelease }> {
  const id = await r.ready(named(name))
  const { id: release } = await r.ask(id)
  await r.approve(id, release)
  return { id, release: await r.sign(id, release) }
}

/** Copies of the first release with files of their own: each came a minute after the one before, and the last one a day ago. */
const released = (to: { package: string; count: number; forTests?: boolean; back?: boolean }) => r.m.w.t.admin`
  insert into studio_releases (id, org_id, project_id, project_version, package, version, digest, for_tests, state, report_id, asked_by, asked_at, asked_words, reviewed_by, reviewed_at, reviewed_words, statement, signed_with, published_by, published_at,
    file_digest, file_bytes, taken_back_by, taken_back_at, taken_back_words)
  select gen_random_uuid(), org_id, project_id, project_version, ${to.package}, '2.' || n || '.0', encode(sha256((${to.package} || n)::bytea), 'hex'), ${to.forTests ?? false}, case when ${to.back ?? false} then 'taken_back' else 'published' end,
    report_id, asked_by, asked_at, asked_words, reviewed_by, reviewed_at, reviewed_words, statement, signed_with, published_by, ${new Date(r.m.w.clock.now - DAY)}::timestamptz - (${to.count}::int - n) * interval '1 minute', encode(sha256((${to.package} || 'file' || n)::bytea), 'hex'), file_bytes,
    case when ${to.back ?? false} then asked_by end, case when ${to.back ?? false} then ${new Date(r.m.w.clock.now - DAY)}::timestamptz - (${to.count}::int - n) * interval '1 minute' end, case when ${to.back ?? false} then 'It books twice.' end
  from studio_releases, generate_series(1, ${to.count}) n where id = ${first.release.id}`

/** What the Runtime gets for its question. It reads the list as every installed Runtime does, which refuses a longer one. */
async function heard(): Promise<StudioLinkRelease[]> {
  const { releases } = StudioLinkReleases.parse((await runtime.news()).releases)
  expect(releases.length).toBeLessThanOrEqual(MOST)
  expect(new Set(releases.map(({ digest }) => digest)).size).toBe(releases.length)
  expect(await r.m.inA((tx) => RELEASES.list(tx, runtime.id))).toEqual(releases)
  return releases
}
const versions = (list: readonly StudioLinkRelease[], name: string) => list.filter((one) => one.package === name).map(({ version }) => Number(version.split('.')[1])).sort((a, b) => a - b)
const stateOf = (list: readonly StudioLinkRelease[], digest: string) => list.find((one) => one.digest === digest)?.state ?? null
const takeBack = async ({ id, release }: { id: string; release: StudioRelease }) =>
  StudioRelease.parse((await r.call(A.admin, 'POST', id, `/releases/${release.id}/take-back`, { words: 'It books twice.' })).body)

beforeAll(async () => {
  r = await releasesWorld('many')
  ;({ A } = r.m.c.members)
  await r.haveKey()
  first = await signed('long-ago')
  await r.m.w.t.admin`update studio_releases set published_at = ${new Date(r.m.w.clock.now - 300 * DAY)} where id = ${first.release.id}`
  const made = (await r.m.w.call(A.owner, 'POST', `/api/v1/orgs/${r.m.c.orgA.id}/studio/runtimes`, { name: 'Finance' })).body
  runtime = new MadeUpRuntime(r.m.w, r.m.w.clock)
  expect((await runtime.pair(made.pairing.code)).status).toBe(200)
})
afterAll(async () => {
  closePackageReading()
  await r?.m.w.close()
})

test('after more releases than the list holds somebody signs the next one, and a Runtime hears of it', async () => {
  await released({ package: 'every-hour', count: BUSY })
  await released({ package: 'in-tests', count: 3, forTests: true })
  const urgent = await signed('urgent-repair')
  expect(urgent.release.state).toBe('published')

  const list = await heard()
  expect(list).toHaveLength(MOST)
  expect(stateOf(list, urgent.release.digest)).toBe('published')
  // the newest of each package is there, also of one that was released before all the others, and the newest one that is for tests
  expect(stateOf(list, first.release.digest)).toBe('published')
  expect(versions(list, 'in-tests')).toEqual([3])
  // it says of itself that it is for tests alone, and no other one does: an area for the real work does not offer it
  expect(list.filter(({ forTests }) => forTests).map(({ package: name }) => name)).toEqual(['in-tests'])
  const busy = versions(list, 'every-hour')
  expect([busy.length, busy[0], busy.at(-1)]).toEqual([MOST - 3, BUSY - (MOST - 3) + 1, BUSY])
})

test('what is taken back reaches the Runtimes, also when it is too old for the list', async () => {
  const again = await signed('taken-back-late')
  // it is one of a package with a newer release, and older than all that have room
  await r.m.w.t.admin`update studio_releases set package = 'every-hour', version = '1.0.0', published_at = ${new Date(r.m.w.clock.now - 299 * DAY)} where id = ${again.release.id}`
  expect(stateOf(await heard(), again.release.digest)).toBeNull()
  expect((await takeBack(again)).state).toBe('taken_back')
  const list = await heard()
  expect([list.length, stateOf(list, again.release.digest)]).toEqual([MOST, 'taken_back'])
  // it stays there, whatever is released after it
  await released({ package: 'and-more', count: BUSY })
  expect(stateOf(await heard(), again.release.digest)).toBe('taken_back')
})

test('when very much was taken back, the last of it is in the list and the newest releases still have room', async () => {
  await released({ package: 'taken-back', count: LISTED_TAKEN_BACK + 100, back: true })
  const urgent = await signed('urgent-again')
  const list = await heard()
  expect([list.length, list.filter(({ state }) => state === 'taken_back').length]).toEqual([MOST, LISTED_TAKEN_BACK])
  // the one of the test before was taken back after them
  expect(versions(list, 'taken-back')).toEqual(Array.from({ length: LISTED_TAKEN_BACK - 1 }, (_, n) => n + 102))
  expect([stateOf(list, urgent.release.digest), stateOf(list, first.release.digest)]).toEqual(['published', 'published'])

  await expectQuick()
})

test('releases that go to some areas only are there as quickly, each with the areas of this Runtime', async () => {
  const other = { runtimeId: crypto.randomUUID(), area: 'sales' }
  const [here, elsewhere] = [[{ runtimeId: runtime.id, area: 'finance' }, other], [other]].map((places) => JSON.stringify(places))
  await released({ package: 'by-steps', count: BUSY })
  await r.m.w.t.admin`
    update studio_releases set places = (case when split_part(version, '.', 2)::int % 2 = 0 then ${here} else ${elsewhere} end)::text::jsonb
    where package in ('by-steps', 'taken-back')`
  const list = await heard()
  const areasOf = (name: string, isHere: boolean) => new Set(list.filter((one) => one.package === name && (Number(one.version.split('.')[1]) % 2 === 0) === isHere).map(({ areas }) => areas?.join()))
  expect([areasOf('by-steps', true), areasOf('by-steps', false)]).toEqual([new Set(['finance']), new Set()])
  // what was taken back reaches every Runtime, also those that never got it
  expect([areasOf('taken-back', true), areasOf('taken-back', false)]).toEqual([new Set(['finance']), new Set([''])])
  expect(list.filter(({ package: name, areas }) => !['by-steps', 'taken-back'].includes(name) && areas !== undefined)).toEqual([])
  await expectQuick()
})

/** 25 seconds later each connected Runtime asks again: with 7,000 releases the list has to be there quickly. */
async function expectQuick() {
  const times: number[] = []
  for (let n = 0; n < 5; n++) {
    const start = performance.now()
    await r.m.inA((tx) => RELEASES.list(tx, runtime.id))
    times.push(performance.now() - start)
  }
  console.log(`the list of ${MOST} out of ${(await r.m.w.t.admin`select count(*)::int as n from studio_releases`)[0]!.n} releases: ${times.map((ms) => `${Math.round(ms)} ms`).join(', ')}`)
  expect(Math.min(...times)).toBeLessThan(1_000)
}
