/** Files behind a connection to a store that speaks HTTP, such as Amazon S3: against a made-up one that is as strict. */
import { afterAll, beforeAll, beforeEach, describe, expect, test } from 'bun:test'
import { type FakeLargeFiles, manyRows, ofBytes, startFakeLargeFiles } from '../../../../../../infra/dev/fake-large-files.ts'
import type { JsonObject } from '../../../contracts/index.ts'
import type { LinkedBy, LinkedFile, LinkedRefused } from '../../../contracts/linked-files.ts'
import { createLinkedSystems } from '../index.ts'

const GB = 1024 ** 3
let store: FakeLargeFiles
beforeAll(() => { store = startFakeLargeFiles() })
afterAll(() => store.stop())
beforeEach(() => {
  store.files.clear()
  store.asked.length = 0
  store.fail([])
  store.files.set('plans/Hall 2/measurements.csv', manyRows(3 * GB))
  store.files.set('plans/Hall 2/a+b & c.txt', ofBytes(new TextEncoder().encode('a small one')))
  store.files.set('salaries/list.csv', ofBytes(new TextEncoder().encode('secret')))
})

const BY: LinkedBy = { areaId: 'halls', connection: 'store', forPerson: null }
/** The connection ends at the bucket; `secret`: what is given for it. */
const systems = (settings: JsonObject = {}, secret: string | null = store.key.replace('Bearer ', '')) =>
  createLinkedSystems({
    about: async (_, name) => (name === 'store' ? { kind: 'http', system: null, isOfPersons: false, sites: null } : null), ofApp: { reads: () => Promise.reject(new Error('Nobody asks an app.')) },
    connectionOf: async () => ({ settings: { url: store.url, sign_in: 'bearer', ...settings }, secret }),
  })
const refused = async (work: Promise<unknown>): Promise<Pick<LinkedRefused, 'why' | 'message'>> => {
  try {
    await work
  } catch (error) {
    const { why, message } = error as LinkedRefused
    if (why === undefined) throw error
    return { why, message }
  }
  throw new Error('This should be refused.')
}
const text = (bytes: Uint8Array): string => new TextDecoder().decode(bytes)
const PLANS = { below: 'plans', at: 'Hall 2 / measurements.csv' }

describe('a file of three gigabytes in a store', () => {
  test('is found by its way below the place, and by its address, and only the parts are read that somebody asks for', async () => {
    const linked = systems()
    const file = await linked.find(BY, PLANS)
    expect(file).toEqual({ key: { url: `${store.url}/plans/Hall%202/measurements.csv` }, version: manyRows(3 * GB).tag!, size: 3 * GB, name: 'measurements.csv', path: 'Hall 2/measurements.csv' })
    expect(store.bytesSent()).toBe(0)
    expect(await linked.find(BY, { below: `${store.url}/plans/`, at: ` ${store.url}/plans/Hall%202/measurements.csv?X-Amz-Signature=somebody#a ` })).toEqual(file)

    const before = store.bytesSent()
    expect(text(await linked.read(BY, file, 0, 32))).toBe(`${'row;place;value'.padEnd(31)}\n`)
    expect(text(await linked.read(BY, file, 3 * GB - 32, 3 * GB))).toStartWith('0100663295;hall 2')
    expect((await linked.read(BY, file, 5_000_000, 6_000_000)).length).toBe(1_000_000)
    expect(store.bytesSent() - before).toBe(1_000_064)
    await linked.look(BY, file)
  })

  test('a name with signs that mean something in an address, and the name that the store says', async () => {
    const linked = systems()
    expect(await linked.find(BY, { below: 'plans/Hall 2', at: 'a+b & c.txt' })).toMatchObject({ name: 'a+b & c.txt', size: 11 })
    store.files.get('plans/Hall 2/a+b & c.txt')!.name = 'Übersicht.txt'
    expect((await linked.find(BY, { below: 'plans', at: 'Hall 2/a+b & c.txt' })).name).toBe('Übersicht.txt')
  })
})

describe('what is refused', () => {
  test('nothing outside of the place, however it is written', async () => {
    const linked = systems()
    for (const at of ['../salaries/list.csv', 'Hall 2/../../salaries/list.csv', `${store.url}/salaries/list.csv`, `${store.url}/plans/../salaries/list.csv`, `${store.url}/plans/%2e%2e/salaries/list.csv`, `${store.url}/plans/..%2fsalaries/list.csv`, `${store.url}/plans-old/a.csv`, 'http://elsewhere.test/plans/a.csv'])
      expect([at, (await refused(linked.find(BY, { below: 'plans', at }))).why]).toEqual([at, 'not_below'])
    expect(store.asked).toEqual([])
    for (const at of ['', ' / ', '//']) expect((await refused(linked.find(BY, { below: 'plans', at }))).why).toBe('not_there')
    // the file was handed in, and the connection leads somewhere else now
    const file = await linked.find(BY, PLANS)
    expect((await refused(systems({ url: `${store.url}/salaries` }).read(BY, file, 0, 10))).why).toBe('not_below')
    expect((await refused(systems({ url: `${store.url}/salaries` }).look(BY, file))).why).toBe('not_below')
    expect((await refused(systems().find(BY, { below: 'http://elsewhere.test/plans', at: 'a.csv' }))).why).toBe('wrong_place')
  })

  test('nothing there, a wrong key, a file in the archive, and another connection', async () => {
    const linked = systems()
    expect(await refused(linked.find(BY, { below: 'plans', at: 'Hall 3/measurements.csv' }))).toEqual({ why: 'not_there', message: 'There is no file "Hall 3/measurements.csv" in this place, or the account of the connection does not see it.' })
    // a store says the same of a wrong key and of a right that is missing
    expect((await refused(systems({}, 'another').find(BY, PLANS))).why).toBe('not_allowed')
    expect((await refused(systems({}, null).find(BY, PLANS))).why).toBe('no_sign_in')
    expect((await refused(linked.find({ ...BY, connection: 'none' }, PLANS))).why).toBe('wrong_place')
    const file = await linked.find(BY, PLANS)
    store.files.get('plans/Hall 2/measurements.csv')!.archived = true
    expect((await refused(linked.read(BY, file, 0, 10))).why).toBe('not_allowed')
    store.files.delete('plans/Hall 2/measurements.csv')
    expect((await refused(linked.read(BY, file, 0, 10))).why).toBe('changed')
    expect((await refused(linked.look(BY, file))).why).toBe('not_there')
  })

  test('a store that gives no parts, and one that says no version', async () => {
    const linked = systems()
    const file = store.files.get('plans/Hall 2/measurements.csv')!
    file.ranges = false
    const found = await linked.find(BY, PLANS)
    expect((await refused(linked.read(BY, found, 0, 1000))).why).toBe('only_whole')
    // it does not send three gigabytes to somebody who does not want them
    expect(store.bytesSent()).toBeLessThan(50 * 1024 * 1024)
    // a small one that comes whole is what was asked for
    const small = store.files.get('plans/Hall 2/a+b & c.txt')!
    small.ranges = false
    const one = await linked.find(BY, { below: 'plans/Hall 2', at: 'a+b & c.txt' })
    expect(text(await linked.read(BY, one, 0, one.size))).toBe('a small one')
    file.tag = null
    expect((await refused(linked.find(BY, PLANS))).why).toBe('no_version')
  })

  test('another version than the one that was handed in, with a strong tag and with a weak one', async () => {
    const linked = systems()
    for (const weak of ['', 'W/']) {
      const old = { ...manyRows(3 * GB), tag: `${weak}"one"` }
      store.files.set('plans/Hall 2/measurements.csv', old)
      const file = await linked.find(BY, PLANS)
      expect((await linked.read(BY, file, 0, 100)).length).toBe(100)
      store.files.set('plans/Hall 2/measurements.csv', { ...manyRows(3 * GB, 'hall 3'), tag: `${weak}"two"` })
      expect((await refused(linked.read(BY, file, 100, 200))).why).toBe('changed')
      expect(await refused(linked.look(BY, file))).toEqual({ why: 'changed', message: 'This file was changed in its system after it was handed in. Hand in the link once more.' })
    }
    // it is shorter now, with the same tag
    store.files.set('plans/Hall 2/measurements.csv', { ...manyRows(1000), tag: 'W/"two"' })
    const long: LinkedFile = { key: { url: `${store.url}/plans/Hall%202/measurements.csv` }, version: 'W/"two"', size: 2000 }
    for (const [from, to] of [[0, 500], [500, 1500], [1500, 2000]] as const) expect((await refused(linked.read(BY, long, from, to))).why).toBe('changed')
  })

  test('says when the store is only away for a moment', async () => {
    const linked = systems()
    const file = await linked.find(BY, PLANS)
    // a line that breaks once is asked again at once
    store.fail(['cut'])
    expect((await linked.read(BY, file, 0, 2_000_000)).length).toBe(2_000_000)
    store.fail(['cut', 'cut', 'cut', 'cut'])
    expect((await refused(linked.read(BY, file, 0, 2_000_000))).why).toBe('away')
    store.fail([])
    store.fail([503])
    expect(await linked.read(BY, file, 0, 10).then(() => null, ({ why, waitMs }) => ({ why, waitMs }))).toEqual({ why: 'away', waitMs: 30_000 })
    // and it is not asked while it wants its pause
    const before = store.asked.length
    expect([(await refused(linked.read(BY, file, 0, 10))).why, store.asked.length]).toEqual(['away', before])
    expect((await refused(systems({ url: 'http://127.0.0.1:9' }).find(BY, { below: '', at: 'a.csv' }))).why).toBe('away')
  })

  test('ends when nobody waits for it any more', async () => {
    const linked = systems()
    const file = await linked.find(BY, PLANS)
    const stop = new AbortController()
    stop.abort(new Error('Nobody waits.'))
    expect(await linked.read(BY, file, 0, 10, stop.signal).then(() => null, ({ message }) => message)).toBe('Nobody waits.')
  })
})
