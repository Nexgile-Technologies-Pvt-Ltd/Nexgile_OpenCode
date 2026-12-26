/** The time of a release key ends (#1680): the operators read it while there is still time to sign with another one. */
import { SQL } from 'bun'
import { afterAll, beforeAll, beforeEach, describe, expect, test } from 'bun:test'
import { readPublicKey, type TrustedKey } from '@nexgile/agent-spec/release'
import { activateRelease, addRelease, type AreaTx, deactivateRelease, getActiveRelease, listTroubles, noteTrouble, setReleaseState, sha256, signReleaseAgain } from '../../store/index.ts'
import { createTestStore, type TestStore } from '../../store/testing/index.ts'
import { StoredReleases } from '../index.ts'
import { tellReleaseKeyEnds } from '../key-ends.ts'
import { type TestKey, testKey, testRelease } from '../testing/index.ts'

const DAY = 86_400_000
const START = Date.parse('2027-01-04T09:00:00Z')
const END = '2027-02-01T00:00:00Z'

let t: TestStore
let sql: SQL
let area: string
let count = 0
let finance: TestKey
let build: TestKey
const ids = new Map<TestKey, string>()
const clock = { at: START, now: () => new Date(clock.at), waitUntil: async () => {} }
const onDay = (day: string) => void (clock.at = Date.parse(day))
const inArea = <T>(work: (tx: AreaTx) => Promise<T>): Promise<T> => t.store.inArea(area, work)
const until = (key: TestKey, valid_until?: string, more: Partial<TrustedKey> = {}): TrustedKey => ({ ...key.trust, ...(valid_until && { valid_until }), ...more })
const look = (...keys: TrustedKey[]) => tellReleaseKeyEnds({ store: t.store, clock, keys }, area)
const told = async (withNoted = false) => (await inArea((tx) => listTroubles(tx, { withNoted }))).map(({ about, message, times }) => ({ name: about.name, message, times })).sort((a, b) => (a.message < b.message ? -1 : 1))
const packages = async () => (await told()).map(({ name, message }) => `${name}: ${/newest version of: ([^.]*)\./.exec(message)![1]}`)

/** A release as it lies in the table, active or not. */
async function release(name: string, version: string, keys: TestKey[], { isActive = true, isDraft = false, signedAt = new Date(START) } = {}): Promise<string> {
  const id = `${area}/${name}/${version}`
  await inArea(async (tx) => {
    const signed = { signer: keys[0]!.trust.name, signedAt, statement: {}, archive: { digest: sha256(id), size: 1 }, keyIds: keys.map((key) => ids.get(key)!) }
    await addRelease(tx, { id, package: name, version, digest: sha256(id), format: 'nexgile.agents/v1', needsConnections: [], installedBy: 'mia', installedAt: clock.now(), isDraft, ...signed })
    if (isActive) await activateRelease(tx, { releaseId: id, instead: (await getActiveRelease(tx, name))?.releaseId ?? null, by: 'mia', reason: 'test', at: clock.now() })
  })
  return id
}

beforeAll(async () => {
  t = await createTestStore()
  sql = new SQL(t.ownerUrl, { max: 1 })
  finance = await testKey('Finance')
  build = await testKey('Build server')
  for (const key of [finance, build]) ids.set(key, (await readPublicKey(key.trust.public_key))!.id)
})
afterAll(async () => {
  await sql?.close()
  await t?.drop()
})
beforeEach(async () => {
  clock.at = START
  area = `area-${++count}`
  await sql`insert into areas (id, name, time_zone, settings, created_at) values (${area}, ${area}, 'Europe/Berlin', '{}', now())`
})

describe('the end of the time of a release key', () => {
  test('is told 14 days before with the packages that nobody else signs, once, and once more when it is over', async () => {
    await release('refund', '1.0.0', [finance])
    await release('payroll', '2.1.0', [finance])
    await release('travel', '1.0.0', [build])
    onDay('2027-01-17T23:59:00Z')
    await look(until(finance, END), until(build))
    expect(await told()).toEqual([])
    onDay('2027-01-18T00:00:00Z')
    await Promise.all(Array.from({ length: 5 }, () => look(until(finance, END), until(build))))
    const next = 'Nobody else has signed the newest version of: payroll, refund. Write a new key beside it into the settings (releases.keys), or a later validUntil to this one, start the program again, and sign the next version with a key that is still valid.'
    expect(await told()).toEqual([{ name: 'Finance', times: 1, message: `The time of the release key "Finance" is over on 2027-02-01 at 01:00 (Europe/Berlin). What is installed goes on, but after that nothing new that it has signed can be installed. ${next}` }])
    const [entry] = await inArea((tx) => listTroubles(tx))
    expect(entry!.about).toEqual({ name: 'Finance', key: ids.get(finance)!.slice(0, 16) })
    expect(await inArea((tx) => noteTrouble(tx, entry!.id, { by: 'mia', at: clock.now(), times: 1 }))).toBe(true)
    // a new version that the same key has signed is no news
    await release('refund', '1.1.0', [finance], { signedAt: clock.now() })
    onDay('2027-01-31T23:59:00Z')
    await look(until(finance, END), until(build))
    expect([await told(), (await told(true))[0]!.times]).toEqual([[], 1])
    onDay(END)
    await look(until(finance, END), until(build))
    expect(await told()).toEqual([{ name: 'Finance', times: 2, message: `The time of the release key "Finance" was over on 2027-02-01 at 01:00 (Europe/Berlin). What is installed goes on, but nothing new that it has signed can be installed. ${next}` }])
    // it is there as long as it is so
    onDay('2027-09-01T00:00:00Z')
    await look(until(finance, END), until(build))
    expect((await told()).map(({ times }) => times)).toEqual([2])
  })

  test('is over when the settings have a later time, when the key was revoked, and package by package when another key signs', async () => {
    const id = await release('refund', '1.0.0', [finance])
    await release('payroll', '2.1.0', [finance])
    onDay('2027-01-25T00:00:00Z')
    const ending = () => look(until(finance, END), until(build))
    await ending()
    expect(await packages()).toEqual(['Finance: payroll, refund'])
    // the new key alone changes nothing before it has signed something
    await release('payroll', '2.2.0', [build], { isActive: false, signedAt: clock.now() })
    await ending()
    expect(await packages()).toEqual(['Finance: refund'])
    // the same files, signed again with the new key
    await inArea((tx) => signReleaseAgain(tx, id, { signer: 'Build server', signedAt: clock.now(), statement: {}, archive: { digest: sha256('again'), size: 1 }, keyIds: [ids.get(build)!] }))
    await ending()
    expect(await told()).toEqual([])

    await release('travel', '1.0.0', [finance])
    for (const repaired of [until(finance, '2028-02-01T00:00:00Z'), until(finance), until(finance, END, { state: 'revoked' })]) {
      await ending()
      expect(await packages()).toEqual(['Finance: travel'])
      await look(repaired, until(build))
      expect(await told()).toEqual([])
    }
    await ending()
    await look(until(build))
    expect(await told()).toEqual([])
  })

  test('counts for a package as its last key does, and for none that nobody uses', async () => {
    await release('both', '1.0.0', [finance, build])
    await release('not-active', '1.0.0', [finance], { isActive: false })
    const stopped = await release('stopped', '1.0.0', [finance])
    await inArea((tx) => deactivateRelease(tx, stopped))
    onDay('2027-01-25T00:00:00Z')
    await look(until(finance, END), until(build))
    expect(await told()).toEqual([])
    // somebody tries a draft of a package that the new key signs already
    await release('travel', '1.0.0', [build])
    await release('travel', '1.1.0', [finance], { isActive: false, isDraft: true, signedAt: clock.now() })
    await look(until(finance, END), until(build))
    expect(await told()).toEqual([])
    // both end: the later one is named
    await look(until(finance, END), until(build, '2027-02-05T00:00:00Z'))
    expect(await packages()).toEqual(['Build server: both, travel'])
    // the later one of them was revoked
    await look(until(finance, END), until(build, '2027-02-05T00:00:00Z', { state: 'revoked' }))
    expect(await packages()).toEqual(['Finance: both'])
    // a release whose keys are all revoked has an entry of its own
    const taken = await release('taken', '1.0.0', [build])
    await inArea((tx) => setReleaseState(tx, taken, 'revoked', 'The key was revoked.'))
    await look(until(finance), until(build, '2027-01-26T00:00:00Z', { state: 'revoked' }))
    expect(await told()).toEqual([])
  })

  test('a key that stands in the settings twice counts for the longer time, and two with the same name are two', async () => {
    const twin = await testKey('Finance')
    ids.set(twin, (await readPublicKey(twin.trust.public_key))!.id)
    await release('refund', '1.0.0', [finance])
    await release('payroll', '1.0.0', [twin])
    onDay('2027-01-25T00:00:00Z')
    await look(until(finance, END), until(finance), until(twin, END))
    expect(await packages()).toEqual(['Finance: payroll'])
    await look(until(finance), until(finance, END), until(twin, END))
    expect(await packages()).toEqual(['Finance: payroll'])
    await look(until(finance, END), until(twin, END))
    expect(await packages()).toEqual(['Finance: payroll', 'Finance: refund'])
  })

  test('a long list of packages is cut, and a key of another area is not told here', async () => {
    for (let index = 0; index < 13; index++) await release(`package-${String(index).padStart(2, '0')}`, '1.0.0', [finance])
    onDay('2027-01-25T00:00:00Z')
    await look(until(finance, END))
    expect(await packages()).toEqual([`Finance: ${Array.from({ length: 10 }, (_, index) => `package-0${index}`).join(', ')} and 3 more`])
    area = `area-${++count}`
    await sql`insert into areas (id, name, time_zone, settings, created_at) values (${area}, ${area}, 'UTC', '{}', now())`
    await look(until(finance, END))
    expect(await told()).toEqual([])
  })

  test('with releases as they are installed: the words hold on the day before and on the last one', async () => {
    const keys = [until(finance, END), until(build)]
    const releases = new StoredReleases({ store: t.store, clock, keys, models: () => ({ main: 'made-up', reserve: 'made-up-small' }), isForTests: () => true })
    const install = async (key: TestKey, version: string) => releases.install({ areaId: area, archive: await testRelease(key, { version, signedAt: clock.now(), report: null }), actor: { kind: 'person', id: 'mia' }, from: 'upload' })
    const first = await install(finance, '1.0.0')
    if (first.kind !== 'installed') throw new Error(JSON.stringify(first))
    await inArea((tx) => activateRelease(tx, { releaseId: first.release.id, instead: null, by: 'mia', reason: 'test', at: clock.now() }))
    onDay('2027-01-31T23:00:00Z')
    await releases.lookAtKeyEnds(area)
    expect(await packages()).toEqual(['Finance: refund'])
    expect(await install(finance, '1.1.0')).toMatchObject({ kind: 'installed' })
    onDay(END)
    expect(await install(finance, '1.2.0')).toMatchObject({ kind: 'refused', reason: 'key_expired' })
    await releases.lookAtKeyEnds(area)
    expect((await told())[0]!.message).toContain('was over on')
    expect(await install(build, '1.2.0')).toMatchObject({ kind: 'installed' })
    await releases.lookAtKeyEnds(area)
    expect(await told()).toEqual([])
  })
})
