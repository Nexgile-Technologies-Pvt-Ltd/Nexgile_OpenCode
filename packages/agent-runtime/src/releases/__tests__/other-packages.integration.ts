/** Releases that use each other (FLW-5): what is asked before one is activated, retired, taken back or deleted, and who is told. */
import { SQL } from 'bun'
import { afterAll, beforeAll, beforeEach, describe, expect, test } from 'bun:test'
import { addRun, type AreaTx, getRelease, listPackageUses, listReleasesInUse, listTroubles, putConnection, takeCase } from '../../store/index.ts'
import { createTestStore, type TestStore } from '../../store/testing/index.ts'
import { StoredReleases } from '../index.ts'
import { exampleFiles, type TestKey, testKey, testRelease, type TestReleaseOptions } from '../testing/index.ts'

const NOW = new Date('2027-01-04T09:00:00Z')
const clock = { now: () => NOW, waitUntil: async () => { await Bun.sleep(1) } }
const by = { actor: { kind: 'person', id: 'mia' }, reason: 'A test.' } as const

let t: TestStore
let sql: SQL
let key: TestKey
let sales: TestKey
let area: string
let count = 0
let releases: StoredReleases
const inArea = <T>(work: (tx: AreaTx) => Promise<T>): Promise<T> => t.store.inArea(area, work)

beforeAll(async () => {
  t = await createTestStore()
  sql = new SQL(t.ownerUrl, { max: 2 })
  key = await testKey()
  sales = await testKey('Sales')
})
afterAll(async () => {
  await sql?.close()
  await t?.drop()
})
const releasesWith = (keys: TestKey[]) => new StoredReleases({ store: t.store, clock, keys: keys.map(({ trust }) => trust), models: () => ({ main: 'made-up' }), isForTests: () => true, features: () => ['flows'] })
beforeEach(async () => {
  area = `area-${++count}`
  await sql`insert into areas (id, name, time_zone, settings, created_at) values (${area}, ${area}, 'Europe/Berlin', '{}', now())`
  await inArea(async (tx) => {
    for (const name of ['ledgerly', 'offerly']) await putConnection(tx, { name, kind: 'http', settings: {}, by: 'mia', at: NOW })
  })
  releases = releasesWith([key, sales])
})

const install = async (name: 'credit-check' | 'new-offer', version: string, more: TestReleaseOptions = {}): Promise<string> => {
  const files = exampleFiles(name)
  const manifest = new TextDecoder().decode(files.get('agent-package.yaml'))
  files.set('agent-package.yaml', new TextEncoder().encode(manifest.replace(/^version: .*$/m, 'version: "1.0.0"')))
  // its writer also asks an agent of the other package: that has tests of its own
  const without = (path: string, what: RegExp) => { if (files.has(path)) files.set(path, new TextEncoder().encode(new TextDecoder().decode(files.get(path)).replace(what, ''))) }
  without('agents/writer.yaml', /^team:\n(?: .*\n)+/m)
  without('tests/pays-first.yaml', /^.*agent: credit-expert.*\n/m)
  const result = await releases.install({ areaId: area, archive: await testRelease(name === 'credit-check' ? key : sales, { files, version, report: null, ...more }), actor: by.actor, from: 'upload' })
  if (result.kind !== 'installed') throw new Error(JSON.stringify(result))
  return result.release.id
}
const activate = (releaseId: string, more: { isConfirmed?: boolean } = {}) => releases.activate({ areaId: area, releaseId, ...by, ...more })
const active = async (...ids: string[]): Promise<void> => {
  for (const id of ids) {
    const result = await activate(id)
    if (result.kind !== 'active') throw new Error(result.message)
  }
}
const uses = async () => (await inArea((tx) => listPackageUses(tx))).map(({ package: name, used, range, releaseId }) => `${name} ${used} ${range} ${releaseId}`)
/** Without the flow that the other package calls. */
const CLOSED = { change: { 'workflows/check-customer.yaml': ['open_to: [new-offer]', 'open_to: [someone-else]'] } } satisfies TestReleaseOptions
/** A flow that asks nobody. */
const ALONE = {
  change: { 'workflows/new-offer.yaml': null, 'tests/finance-away.yaml': null, 'tests/pays-first.yaml': null },
  add: { 'workflows/new-offer.yaml': 'id: new-offer\ntitle: Write an offer\ntime_zone: Europe/Berlin\ncase: { key: "${input.enquiryId}" }\ntriggers: [{ id: by-hand, kind: manual }]\ninput: { type: object, properties: { enquiryId: { type: string, maxLength: 40 } }, required: [enquiryId] }\nsteps:\n  - { id: save, title: Save it, kind: action, action: save-offer, with: { enquiryId: "${input.enquiryId}", text: "None." }, on_failure: stop }\ndeadline: 1d\n' },
} satisfies TestReleaseOptions

describe('activate', () => {
  test('a package that uses one that is not here is refused, or activated by somebody who has read it', async () => {
    const offer = await install('new-offer', '1.0.0')
    expect(await activate(offer)).toMatchObject({ kind: 'refused', reason: 'packages_later', about: [{ package: 'credit-check', message: 'No release of "credit-check" is active in this area.' }], message: 'This release uses packages that are not here yet, and its steps that need them fail until they are. No release of "credit-check" is active in this area.' })
    expect(await activate(offer, { isConfirmed: true })).toMatchObject({ kind: 'active', missing: { others: [{ package: 'credit-check', range: '^3.2', why: 'not_active' }] } })
    expect(await uses()).toEqual(['new-offer credit-check ^3.2 null'])
    const check = await install('credit-check', '3.2.0')
    await active(check)
    expect(await uses()).toEqual([`new-offer credit-check ^3.2 ${check}`])
  })

  test('one that is there and does not fit is no question of time: nobody can confirm it', async () => {
    await active(await install('credit-check', '3.2.0', CLOSED))
    const offer = await install('new-offer', '1.0.0')
    expect(await activate(offer, { isConfirmed: true })).toMatchObject({ kind: 'refused', reason: 'missing_packages', message: expect.stringContaining('does not let "new-offer" use it') })
  })

  test('a release that breaks those who use the package is refused, with their names', async () => {
    const check = await install('credit-check', '3.2.0')
    await active(check, await install('new-offer', '1.0.0'))
    const closed = await install('credit-check', '3.3.0', CLOSED)
    for (const isConfirmed of [false, true]) {
      expect(await activate(closed, { isConfirmed })).toMatchObject({
        kind: 'refused', reason: 'breaks_others', about: [{ package: 'new-offer' }],
        message: 'Other packages of this area use "credit-check", and 3.3.0 does not give them what they expect. new-offer 1.0.0: The owner of the workflow "check-customer" of credit-check 3.3.0 does not let "new-offer" use it: "open_to" does not name it.',
      })
    }
    // it changes what comes back
    const other = await install('credit-check', '3.4.0', { change: { 'workflows/check-customer.yaml': ['  onAccount: ${steps.answer.output.onAccount}\n', ''] } })
    expect(await activate(other)).toMatchObject({ reason: 'breaks_others', message: expect.stringContaining('gives back is not what "new-offer" expects') })
    // and this one does neither
    expect(await activate(await install('credit-check', '3.5.0'))).toMatchObject({ kind: 'active', stay: [] })
  })

  test('with a new major release they stay with the one of before, which counts as one in use', async () => {
    const check = await install('credit-check', '3.2.0')
    await active(check, await install('new-offer', '1.0.0'))
    expect(await activate(await install('credit-check', '4.0.0', CLOSED))).toMatchObject({ kind: 'active', stay: [{ package: 'new-offer', used: 'credit-check', range: '^3.2', version: '3.2.0' }] })
    expect(await uses()).toEqual([`new-offer credit-check ^3.2 ${check}`])
    expect((await inArea((tx) => listReleasesInUse(tx))).map(({ package: name, version, isActive }) => [name, version, isActive])).toEqual([['credit-check', '4.0.0', true], ['new-offer', '1.0.0', true], ['credit-check', '3.2.0', false]])
  })
})

describe('retire and delete', () => {
  test('a release that others use asks first, and says who', async () => {
    const check = await install('credit-check', '3.2.0')
    await active(check, await install('new-offer', '1.0.0'))
    const retire = (releaseId: string, isConfirmed = false) => releases.retire({ areaId: area, releaseId, ...by, isConfirmed })
    expect(await retire(check)).toMatchObject({ kind: 'refused', reason: 'used_by_others', about: [{ package: 'new-offer', message: 'new-offer 1.0.0 uses it.' }], message: 'Another package uses this release: new-offer 1.0.0. Without it, their steps that need it fail in new runs. Ask those who answer for it first.' })
    expect((await inArea((tx) => getRelease(tx, check)))!.state).toBe('installed')
    expect(await retire(check, true)).toMatchObject({ kind: 'retired' })
    expect(await uses()).toEqual(['new-offer credit-check ^3.2 null'])
  })

  test('an older release that nobody uses is retired at once, and so is the one that uses the others', async () => {
    const [old, check] = [await install('credit-check', '3.2.0'), await install('credit-check', '3.3.0')]
    const offer = await install('new-offer', '1.0.0')
    await active(old, check, offer)
    expect(await releases.retire({ areaId: area, releaseId: old, ...by })).toMatchObject({ kind: 'retired' })
    expect(await releases.retire({ areaId: area, releaseId: offer, ...by })).toMatchObject({ kind: 'retired' })
    expect(await uses()).toEqual([])
  })

  test('an older release that still has a run says nothing any more of what the package uses', async () => {
    const [check, offer] = [await install('credit-check', '3.2.0'), await install('new-offer', '1.0.0')]
    await active(check, offer)
    await inArea(async (tx) => {
      const [id, caseId] = [Bun.randomUUIDv7(), Bun.randomUUIDv7()]
      await takeCase(tx, { caseId, package: 'new-offer', workflow: 'new-offer', key: 'one', runId: id, until: NOW, at: NOW })
      await addRun(tx, { id, caseId, releaseId: offer, package: 'new-offer', workflow: 'new-offer', state: 'running', startedBy: { kind: 'person', id: 'mia' }, input: { inline: {} }, at: NOW })
    })
    await active(await install('new-offer', '1.1.0', ALONE))
    expect((await inArea((tx) => listReleasesInUse(tx))).filter(({ package: name }) => name === 'new-offer').map(({ version, isActive }) => [version, isActive])).toEqual([['1.1.0', true], ['1.0.0', false]])
    expect(await uses()).toEqual([])
    expect(await releases.retire({ areaId: area, releaseId: check, ...by })).toMatchObject({ kind: 'retired' })
  })

  test('nobody deletes a release that others use', async () => {
    const check = await install('credit-check', '3.2.0')
    await active(check, await install('new-offer', '1.0.0'), await install('credit-check', '4.0.0'))
    expect(await releases.remove({ areaId: area, releaseId: check, ...by })).toMatchObject({ kind: 'refused', reason: 'in_use', message: 'This release cannot be deleted. The package "new-offer" uses it.' })
  })
})

describe('what nobody asks for', () => {
  const troubles = async () => (await inArea((tx) => listTroubles(tx, {}))).map(({ code, message }) => `${code} ${message}`)

  test('taken back in Studio: the operators read who uses it, also of an older one', async () => {
    const check = await install('credit-check', '3.2.0')
    await active(check, await install('new-offer', '1.0.0'), await install('credit-check', '4.0.0'))
    const { digest } = (await inArea((tx) => getRelease(tx, check)))!
    expect(await releases.takeBack(area, [digest])).toEqual([])
    expect(await troubles()).toEqual([expect.stringContaining('No run of it is open. The package "new-offer" uses it: the steps that need it fail in new runs, as long as no other release fits. Activate another version.')])
    expect(await uses()).toEqual(['new-offer credit-check ^3.2 null'])
  })

  test('its key is revoked: the same, and it comes back when the key is trusted again', async () => {
    const check = await install('credit-check', '3.2.0')
    await active(check, await install('new-offer', '1.0.0'))
    await releasesWith([sales]).followKeys(area)
    expect(await troubles()).toEqual([expect.stringContaining('The package "new-offer" uses it')])
    expect(await uses()).toEqual(['new-offer credit-check ^3.2 null'])
    await releasesWith([key, sales]).followKeys(area)
    expect(await uses()).toEqual([`new-offer credit-check ^3.2 ${check}`])
  })

  test('a program that starts writes down who uses whom, for an area of before', async () => {
    const check = await install('credit-check', '3.2.0')
    await active(check, await install('new-offer', '1.0.0'))
    await sql`delete from package_uses where area_id = ${area}`
    await releases.followStarts(area)
    expect(await uses()).toEqual([`new-offer credit-check ^3.2 ${check}`])
  })
})

test('two people activate and retire at the same moment: it is one after the other, and nobody is left without a word', async () => {
  const check = await install('credit-check', '3.2.0')
  const offer = await install('new-offer', '1.0.0')
  await active(check)
  const [activated, retired] = await Promise.all([activate(offer), releases.retire({ areaId: area, releaseId: check, ...by })])
  // whoever came second was told
  expect([activated.kind === 'active' ? 'active' : activated.reason, retired.kind === 'retired' ? 'retired' : retired.reason].sort()).toBeOneOf([['active', 'used_by_others'], ['packages_later', 'retired']])
})
