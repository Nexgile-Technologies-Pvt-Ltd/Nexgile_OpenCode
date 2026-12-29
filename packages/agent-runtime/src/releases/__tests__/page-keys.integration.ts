/** Releases with a key that two people trust on a page (FIN-6, #2101), in two copies of the program of which one hears of it later than the other. */
import { SQL } from 'bun'
import { afterAll, beforeAll, beforeEach, expect, test } from 'bun:test'
import { getRelease, putPerson } from '../../store/index.ts'
import { addTestRun, createTestStore, type TestStore } from '../../store/testing/index.ts'
import { StudioTrust } from '../../studio-trust/index.ts'
import { StoredReleases } from '../index.ts'
import { type TestKey, testKey, testRelease } from '../testing/index.ts'

const MIA = { kind: 'person', id: 'mia' } as const
const clock = { now: () => new Date('2027-01-04T09:00:00Z'), waitUntil: async () => {} }
const keys = { current: 'one', keys: new Map([['one', new Uint8Array(32).fill(1)]]) }

let t: TestStore
let sql: SQL
let [inFile, house]: TestKey[] = []
let area: string
let count = 0
beforeAll(async () => {
  t = await createTestStore({ connections: 12 })
  sql = new SQL(t.ownerUrl, { max: 1 })
  for (const id of ['ada', 'ben']) await t.store.asAdministrator((tx) => putPerson(tx, { id, issuer: 'https://id.example.com', subject: id, email: null, name: id, at: new Date() }))
  ;[inFile, house] = [await testKey('Settings'), await testKey('2027')]
})
afterAll(async () => {
  await sql?.close()
  await t?.drop()
})
beforeEach(async () => {
  area = `area-${++count}`
  await sql`delete from studio_trust where answers is not null`
  await sql`delete from studio_trust`
  await sql`insert into areas (id, name, time_zone, settings, created_at) values (${area}, ${area}, 'Europe/Berlin', '{}', now())`
})

/** A copy of the program. It hears of what another one did only when it looks, which nothing here does for it. */
async function copy(isOn = true) {
  const trust = new StudioTrust({ store: t.store, clock, keys, inFile: [inFile!.trust], isOn, log: { info: () => {}, warn: () => {} } })
  await trust.look()
  const releases = new StoredReleases({ store: t.store, clock, keys: [inFile!.trust], pageKeys: trust, models: () => ({ main: 'made-up', reserve: 'made-up-small' }), isForTests: () => true })
  return { trust, releases, install: async (version: string, key = house!) => releases.install({ areaId: area, archive: await testRelease(key, { version }), actor: MIA, from: 'upload' }) }
}
type Copy = Awaited<ReturnType<typeof copy>>
async function agree({ trust }: Copy, name = '2027', key = house!): Promise<void> {
  const asked = await trust.ask({ name, publicKey: key.trust.public_key }, 'ada', 'ours')
  if (asked.kind !== 'asked') throw new Error(asked.kind)
  expect((await trust.answer(asked.request, true, 'ben', 'ours')).kind).toBe('done')
}
const idOf = async (): Promise<string> => (await copy()).trust.now.keys[0]!.signingKey
const stateOf = async (id: string) => (await t.store.inArea(area, (tx) => getRelease(tx, id)))?.state

test('what one copy installs with a new key, the other one opens, and does not take back before it has heard of the key', async () => {
  const [here, there] = [await copy(), await copy()]
  expect(await here.install('1.0.0')).toMatchObject({ kind: 'refused', reason: 'unknown_key' })
  await agree(here)
  const installed = await here.install('1.0.0')
  if (installed.kind !== 'installed') throw new Error(installed.kind)
  const { id, digest } = installed.release
  expect(there.trust.trusted).toEqual([])
  expect((await there.releases.open(area, digest)).manifest.version).toBe('1.0.0')

  const late = await copy()
  await here.trust.end(await idOf(), 'ada', 'lost')
  await agree(here)
  // `late` still believes in the state before both
  expect(await late.releases.followKeys(area)).toEqual({ takenBack: [], trustedAgain: [] })
  expect(await stateOf(id)).toBe('installed')
})

test('Studio signs with a new key: its releases wait until two people trust it, and those of the key before go on', async () => {
  const here = await copy()
  await agree(here)
  const before = await here.install('1.0.0')
  if (before.kind !== 'installed') throw new Error(before.kind)
  const next = await testKey('2028')
  expect(await here.install('1.1.0', next)).toMatchObject({ kind: 'refused', reason: 'unknown_key' })
  const asked = await here.trust.ask({ name: '2028', publicKey: next.trust.public_key }, 'ada', 'the new one')
  if (asked.kind !== 'asked') throw new Error(asked.kind)
  // one alone is not enough
  expect(await here.install('1.1.0', next)).toMatchObject({ kind: 'refused', reason: 'unknown_key' })
  expect((await here.releases.open(area, before.release.digest)).manifest.version).toBe('1.0.0')
  expect((await here.trust.answer(asked.request, true, 'ben', 'I compared it')).kind).toBe('done')
  expect((await here.install('1.1.0', next)).kind).toBe('installed')

  // the old key is not needed any more, and its releases go on until somebody takes the trust back
  expect(await here.releases.followKeys(area)).toEqual({ takenBack: [], trustedAgain: [] })
  expect(await stateOf(before.release.id)).toBe('installed')
  expect((await here.install('1.0.1')).kind).toBe('installed')
})

test('a key that is taken back stops the open runs of its releases in every area, and brings them back when two people trust it again', async () => {
  const [here, there] = [await copy(), await copy()]
  await agree(here)
  const installed = await here.install('1.0.0')
  if (installed.kind !== 'installed') throw new Error(installed.kind)
  const { id } = installed.release
  await here.releases.activate({ areaId: area, releaseId: id, actor: MIA, reason: 'first' })
  await addTestRun(t.store, area, { releaseId: id })
  expect(await here.trust.end(await idOf(), 'ada', 'It leaked')).toBe(true)
  // both copies come to it at once, and one of them does it
  const both = await Promise.all([here, there].map(({ releases }) => releases.followKeys(area)))
  expect(both.flatMap(({ takenBack }) => takenBack.map(({ state, stateReason }) => [state, stateReason]))).toEqual([['revoked', 'The key "2027" was revoked.']])
  expect(await sql`select 1 from stops where area_id = ${area} and ended_at is null`).toHaveLength(1)
  expect(await there.install('1.1.0')).toMatchObject({ kind: 'refused', reason: 'key_revoked' })

  await agree(there)
  expect((await there.releases.followKeys(area)).trustedAgain.map(({ state }) => state)).toEqual(['installed'])
  expect(await sql`select 1 from stops where area_id = ${area} and ended_at is null`).toHaveLength(0)
  // the settings file does not have the page any more
  expect((await (await copy(false)).releases.followKeys(area)).takenBack.map(({ stateReason }) => stateReason)).toEqual(['The key "2027" was trusted on a page, and the settings do not allow that any more ("studio.onPages").'])
})

test('with a key of the settings file beside it nothing changes, and 40 times the race of taking back and installing ends in one of two ways', async () => {
  const here = await copy()
  const own = await here.install('9.0.0', inFile!)
  if (own.kind !== 'installed') throw new Error(own.kind)
  const ends = { refused: 0, revoked: 0 }
  for (let round = 1; round <= 40; round++) {
    const [one, two] = [await copy(), await copy()]
    await agree(one)
    await two.trust.look()
    const [result] = await Promise.all([two.install(`1.${round}.0`), idOf().then((key) => Bun.sleep(round % 8).then(() => one.trust.end(key, 'ada', 'lost'))).then(() => one.releases.followKeys(area))])
    // what the other copy installed after this one had looked is taken back by its own look
    await two.trust.look()
    await two.releases.followKeys(area)
    if (result.kind === 'refused') ends.refused++
    else {
      ends.revoked++
      expect(await stateOf(result.release.id)).toBe('revoked')
    }
  }
  expect(ends.refused + ends.revoked).toBe(40)
  expect(await stateOf(own.release.id)).toBe('installed')
}, 60_000)
