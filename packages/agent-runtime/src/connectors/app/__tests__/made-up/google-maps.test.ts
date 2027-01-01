/** Google Maps against its made-up copy: which address was meant, when to leave, the best order of four customers, and what a held key says (APP-1, #2146). */
import { describe, expect, test } from 'bun:test'
import { DEV_GOOGLE_MAPS, googleMapsKey, idOfPlace } from '../../../../../../../infra/dev/fake-apps.ts'
import type { JsonObject } from '../../../../contracts/index.ts'
import { createAppConnector } from '../../index.ts'
import { madeUpWorld, MINUTE } from './world.ts'

const [OFFICE, NORTHWIND] = ['Hafenstraße 4, 50676 Köln', 'Industriestraße 12, 53721 Siegburg']
/** A Thursday, ten past eight in Köln. */
const THURSDAY = '2027-04-01T08:10:00+02:00'
const CUSTOMERS = ['Sternstraße 60, Bonn', 'Kölner Straße 8, Düsseldorf', 'Industriestraße 12, Siegburg', 'Ehrenstraße 41, Köln']

describe('Google Maps', () => {
  const world = madeUpWorld({ app: 'google-maps', service: 'google_maps', secretOf: googleMapsKey, person: 'mia', fields: { project: DEV_GOOGLE_MAPS.project } })
  const { read, answered, notRead, state } = world
  const does = (command: string, input: JsonObject) => world.apps.do('google_maps', command, input)
  const way = (more: object = {}) => read('find-way', { from: OFFICE, to: NORTHWIND, leaveAt: THURSDAY, ...more })

  test('places by words, the nearest first, page after page, and no more than Google has', async () => {
    const near = await read('find-places', { words: 'lamp shops', latitude: '50.7374', longitude: '7.0982', within: 20_000 })
    expect(near[0]).toMatchObject({ name: 'Lamp Studio Bonn', state: 'open', place: idOfPlace('lamp-studio') })
    const all = await answered('find-places', { words: 'lamp shops' }, { limit: 100 })
    // Google allows to keep nothing of it but the numbers of the places
    expect(all.leaves).toEqual({ system: 'Google Maps', docs: 'https://cloud.google.com/maps-platform/terms/maps-service-terms', hours: 0, stays: ['place'] })
    expect([(all.output as any[]).length, new Set((all.output as any[]).map(({ place }) => place)).size, state().questions.places]).toEqual([60, 60, 6])
    expect(await read('find-places', { words: 'a bridge of glass' })).toHaveLength(0)
    await notRead('find-places', { words: 'lamp shops', latitude: '50.7374' }, /Give both/)
    await notRead('find-places', { words: 'lamp shops', within: 500 }, /Give its latitude/)
  })
  test('a shop that is closed for good says so, and where it has moved to', async () => {
    const [old, there] = [await read('read-place', { place: idOfPlace('old-lamps') }), await read('read-place', { place: idOfPlace('old-lamps-new') })]
    expect([old.state, old.movedTo, there.state, there.name]).toEqual(['closed_for_good', idOfPlace('old-lamps-new'), 'open', 'Old Town Lamps'])
    expect(old.isOpenNow).toBeUndefined()
    // whose words they are has to be said beside them
    expect((await read('read-place', { place: idOfPlace('island-hotel') })).sources).toEqual([{ name: 'Island Hotels Guide', link: 'https://island-hotels.test/' }])
    await notRead('read-place', { place: 'ChIJxxxxxxxxxxxxxxxxxxxxxxx' }, /no longer valid/, 'not_found')
  })
  test('an address that exists in five towns gives all five, each with its town and its link', async () => {
    const five = await read('find-address', { address: 'Hauptstraße 5' })
    expect(five.map((one: any) => one.town).toSorted()).toEqual(['Berlin', 'Bonn', 'Heidelberg', 'Köln', 'Mainz'])
    expect(new Set(five.map((one: any) => one.link)).size).toBe(5)
    expect(await read('find-address', { address: 'Hauptstraße 5, Bonn' })).toHaveLength(1)
    expect(await read('find-address', { address: 'Glasweg 9, Nowhere' })).toHaveLength(0)
    // a street without its number is no building
    expect((await read('find-address', { address: 'Hauptstraße, Bonn' }))[0].exactness).toBe('middle_of_it')
  })
  test('from a spot to its address, and from the sea to none', async () => {
    expect(await read('read-address-of-place', { latitude: '50.80214', longitude: '7.19033' })).toMatchObject({ address: 'Industriestraße 12, 53721 Siegburg, Deutschland' })
    expect(await read('read-address-of-place', { place: idOfPlace('northwind'), language: 'en' })).toMatchObject({ address: 'Industriestraße 12, 53721 Siegburg, Germany', town: 'Siegburg' })
    expect((await read('read-address-of-place', { latitude: '0', longitude: '-30' })).address).toBeNull()
    await notRead('read-address-of-place', {}, /number of a place, or a latitude/)
    await notRead('read-address-of-place', { place: idOfPlace('northwind'), latitude: '1', longitude: '1' }, /number of a place, or a latitude/)
  })

  test('a way with the traffic of a Thursday morning, and without it', async () => {
    const found = await way()
    expect(found).toMatchObject({ isFound: true, minutes: 39, minutesWithoutTraffic: 23, leavesAt: '2027-04-01T06:10:00Z', arrivesAt: '2027-04-01T06:48:31Z', hasFerry: false })
    expect(found.legs).toEqual([expect.objectContaining({ from: OFFICE, to: NORTHWIND, minutes: 39, link: expect.stringMatching(/^https:\/\/www\.google\.com\/maps\/search\/\?api=1&query=Industriestra/) })])
    expect((await way({ withoutTraffic: true })).minutes).toBe(23)
    // on a Sunday the road is empty
    expect((await way({ leaveAt: '2027-04-04T08:10:00+02:00' })).minutes).toBeLessThan(39)
    await notRead('find-way', { from: OFFICE, to: NORTHWIND, leaveAt: '2027-03-01T08:00:00Z' }, /is over/)
    await notRead('find-way', { from: OFFICE, to: NORTHWIND, leaveAt: THURSDAY, arriveAt: THURSDAY }, /not both/)
    for (const [wrong, words] of [['   ', /"from" is empty/], ['95.1, 7.2', /no place on the earth/], ['50.9, 181', /no place on the earth/]] as const) await notRead('find-way', { from: wrong, to: NORTHWIND }, words)
    await notRead('find-way', { from: OFFICE, to: NORTHWIND, over: ['Bonn', '   '] }, /"over, number 2" is empty/)
  })
  test('when Google does not know the traffic, the times without it say so', async () => {
    await does('traffic', { known: false })
    const { output, notes } = await answered('find-way', { from: OFFICE, to: NORTHWIND, leaveAt: THURSDAY })
    expect([(output as any).minutes, notes]).toEqual([23, [expect.stringMatching(/had no traffic/)]])
    // who has not asked for it, does not miss it
    expect((await answered('find-way', { from: OFFICE, to: NORTHWIND, leaveAt: THURSDAY, withoutTraffic: true })).notes ?? []).toEqual([])
  })
  test('when to leave by car, so that somebody is there in time: three questions at most', async () => {
    const wanted = Date.parse('2027-04-01T09:00:00+02:00')
    const { output, notes = [] } = await answered('find-way', { from: OFFICE, to: NORTHWIND, arriveAt: '2027-04-01T09:00:00+02:00' })
    const early = wanted - Date.parse((output as any).arrivesAt)
    expect([early >= 0, early <= 5 * MINUTE, notes, state().questions.routes <= 3]).toEqual([true, true, [], true])
    const before = state().questions.routes
    // in ten minutes nobody gets there, and to ask once more would only cost
    const late = await answered('find-way', { from: OFFICE, to: NORTHWIND, arriveAt: new Date(world.time.getTime() + 10 * MINUTE).toISOString() })
    expect([late.notes, state().questions.routes - before]).toEqual([[expect.stringMatching(/too late/)], 1])
    expect<unknown>(await read('find-way', { from: OFFICE, to: idOfPlace('far-hut'), arriveAt: '2027-04-01T09:00:00+02:00' })).toEqual({ isFound: false })
  })
  test('four customers in the best order, with the time at each and a link for each address', async () => {
    const trip = { from: OFFICE, to: OFFICE, over: CUSTOMERS, leaveAt: THURSDAY, stay: 45 }
    const [best, asWritten] = [await read('find-way', { ...trip, bestOrder: true }), await read('find-way', trip)]
    expect(best.legs).toHaveLength(5)
    expect(best.legs.slice(0, 4).map((one: any) => one.to).toSorted()).toEqual(CUSTOMERS.toSorted())
    expect(asWritten.legs.map((one: any) => one.to)).toEqual([...CUSTOMERS, OFFICE])
    expect(best.metres).toBeLessThan(asWritten.metres)
    // somebody stays 45 minutes with each of them before the next leg begins
    for (const [index, leg] of best.legs.entries()) {
      expect(leg.link).toStartWith('https://www.google.com/maps/search/?api=1&query=')
      if (index > 0) expect(Date.parse(leg.leavesAt) - Date.parse(best.legs[index - 1].arrivesAt)).toBe(45 * MINUTE)
      expect(leg.from).toBe(index === 0 ? OFFICE : best.legs[index - 1].to)
    }
    expect(best.legs.at(-1).arrivesAt).toBe(best.arrivesAt)
    expect(state().questions.routes).toBe(2)
  })
  test('a way over a ferry says so, and one that nobody can drive is no way', async () => {
    expect(await way({ to: 'Strandstraße 1, Norderney' })).toMatchObject({ isFound: true, hasFerry: true })
    expect(await way({ to: 'Strandstraße 1, Norderney', avoid: ['ferries'] })).toEqual({ isFound: false })
    expect(await way({ to: idOfPlace('far-hut') })).toEqual({ isFound: false })
  })
  test('an address that Google finds in part, or not at all, is said beside the way', async () => {
    const part = await answered('find-way', { from: OFFICE, to: 'Unbekannte Gasse 99, Bonn', leaveAt: THURSDAY })
    expect([(part.output as any).isFound, part.notes]).toEqual([true, [expect.stringMatching(/only a part of the address "Unbekannte Gasse 99, Bonn"/)]])
    const lost = await answered('find-way', { from: OFFICE, to: 'Glasweg 9, Nowhere', leaveAt: THURSDAY })
    expect([lost.output, lost.notes]).toEqual([{ isFound: false }, ['Google does not find the address "Glasweg 9, Nowhere".']])
  })
  test('by train there is the line, and the minute to leave the house', async () => {
    const found = await way({ by: 'train_and_bus', withSteps: true })
    const ride = found.steps.find((one: any) => one.line !== undefined)
    expect(ride).toMatchObject({ from: 'Main Station', to: 'City Hall' })
    expect([Date.parse(found.leavesAt) < Date.parse(ride.leavesAt), Date.parse(found.arrivesAt) > Date.parse(ride.arrivesAt)]).toEqual([true, true])
    const inTime = await read('find-way', { from: OFFICE, to: NORTHWIND, by: 'train_and_bus', arriveAt: '2027-04-01T09:00:00+02:00' })
    expect(Date.parse(inTime.arrivesAt)).toBeLessThanOrEqual(Date.parse('2027-04-01T07:00:00Z'))
    await notRead('find-way', { from: OFFICE, to: NORTHWIND, by: 'train_and_bus', over: ['Bonn'] }, /no stops on it/)
    await notRead('find-way', { from: OFFICE, to: NORTHWIND, by: 'train_and_bus', withToll: true }, /no toll/)
    await notRead('find-way', { from: OFFICE, to: NORTHWIND, by: 'train_and_bus', arriveAt: '2027-03-01T08:00:00Z' }, /time to be there is over/)
    // next door no train goes: it is a walk, which begins when somebody wants to
    const near = await read('find-way', { from: '50.93011, 6.95604', to: '50.93311, 6.95604', by: 'train_and_bus', leaveAt: THURSDAY, withSteps: true })
    expect([near.leavesAt, near.steps.length, near.steps[0].line]).toEqual(['2027-04-01T06:10:00Z', 1, undefined])
    await notRead('find-way', { from: OFFICE, to: NORTHWIND, by: 'foot', avoid: ['tolls'] }, /by car or motorbike/)
  })

  test('a table of ten times ten is one question', async () => {
    const [from, to] = [0, 10].map((first) => Array.from({ length: 10 }, (_, index) => `Ringstraße ${first + index + 1}, Köln`))
    const { ways } = await read('table-of-ways', { from: from!, to: to!, leaveAt: THURSDAY })
    expect([ways.length, ways.every((one: any) => one.isFound && one.minutes >= 0), state().questions.routes]).toEqual([100, true, 1])
    expect([ways[0], ways[99]].map(({ from, to }: any) => [from, to])).toEqual([[from![0], to![0]], [from![9], to![9]]])
    const many = Array.from({ length: 26 }, (_, index) => `50.${900 + index}, 6.9`)
    expect((await read('table-of-ways', { from: many.slice(1), to: many.slice(1) })).ways).toHaveLength(625)
    await notRead('table-of-ways', { from: many, to: many.slice(1) }, /These are 650 ways/)
    await notRead('table-of-ways', { from: many.slice(0, 11), to: many.slice(0, 10), by: 'train_and_bus' }, /answers 100 at once/)
    await notRead('table-of-ways', { from: Array.from({ length: 51 }, (_, index) => `Ringstraße ${index + 1}, Köln`), to: [OFFICE] }, /takes 50 of them/)
    await notRead('table-of-ways', { from: [OFFICE], to: [NORTHWIND], arriveAt: THURSDAY }, /Only a table by train and bus/)
    expect(state().questions.routes).toBe(2)
    // a spot needs no looking up, so there can be more than fifty
    expect((await read('table-of-ways', { from: Array.from({ length: 51 }, (_, index) => `50.${900 + index}, 6.9`), to: ['50.93011, 6.95604'] })).ways).toHaveLength(51)
  })
  test('in a table, the way that there is not stands beside those that there are', async () => {
    const { ways } = await read('table-of-ways', { from: [OFFICE], to: [NORTHWIND, idOfPlace('far-hut')], leaveAt: THURSDAY })
    expect(ways.map(({ isFound }: any) => isFound)).toEqual([true, false])
    expect(ways[1].why).not.toBe('')
  })

  test('a map as a picture, and none when an address on it was not found', async () => {
    const { line } = await way()
    const { output, files = [] } = await answered('make-map-picture', { places: [OFFICE, NORTHWIND], line, width: 300, height: 200 })
    expect([(output as any).picture, files.map(({ name, mediaType }: any) => [name, mediaType])]).toEqual(['came-along:0', [['map.png', 'image/png']]])
    await notRead('make-map-picture', { places: [OFFICE, 'Glasweg 9, Nowhere'] }, /did not find everything.*marker 2/)
    await notRead('make-map-picture', {}, /what the map shows/)
    await notRead('make-map-picture', { centre: OFFICE }, /how near/)
    await notRead('make-map-picture', { places: [idOfPlace('northwind')] }, /takes no number/)
    await notRead('make-map-picture', { places: Array.from({ length: 16 }, (_, index) => `Ringstraße ${index + 1}, Köln`) }, /15 addresses at most/)
    await notRead('make-map-picture', { places: [OFFICE], line: '|'.repeat(6_000) }, /too long/)
  })
  test('heights, and what the clocks say in winter and in summer', async () => {
    expect((await read('read-height', { places: ['50.93011, 6.95604', '50.80214, 7.19033'] })).heights.map((one: any) => one.height)).toEqual(['53', '71'])
    await notRead('read-height', { places: [OFFICE] }, /latitude and longitude/)
    const zone = (at: string) => read('read-time-zone', { latitude: '50.9413', longitude: '6.9583', at })
    expect([await zone('2027-01-10T08:00:00Z'), await zone('2027-07-10T08:00:00Z')].map(({ timeZone, minutesAhead, isSummerTime, localTime }) => [timeZone, minutesAhead, isSummerTime, localTime])).toEqual([['Europe/Berlin', 60, false, '2027-01-10 09:00'], ['Europe/Berlin', 120, true, '2027-07-10 10:00']])
    await notRead('read-time-zone', { latitude: '0', longitude: '-30' }, /./, 'not_found')
  })

  const [NEW, OLD] = [['find-way', { from: OFFICE, to: NORTHWIND }], ['read-height', { places: ['50.93011, 6.95604'] }]] as const
  for (const [action, input] of [NEW, OLD]) describe(action, () => {
    const api = action === 'find-way' ? 'routes' : 'elevation'
    const refused = async (words: RegExp, code: string) => {
      const outcome = await world.connector.read(world.call(action, input as never))
      expect(outcome).toMatchObject({ kind: 'refused', code })
      expect((outcome as { message: string }).message).toMatch(words)
      // an older service takes the key in its address, and nobody reads it in a sentence
      expect(JSON.stringify(outcome)).not.toContain('AIza')
    }
    test('a key that is held to other addresses says that, and is not asked for again', async () => {
      await does('hold_key', { addresses: ['198.51.100.7'] })
      await refused(/address/i, 'server_refused')
    })
    test('a service that is switched off, or that the key may not use, names it', async () => {
      await does('switch_off', { api })
      await refused(/./, 'not_allowed')
      await does('switch_off', { api, on: true })
      await does('hold_key', { apis: ['places'] })
      await refused(/./, 'not_allowed')
    })
    test('a key that has ended has to be written in again', async () => {
      await does('end_key', {})
      await refused(/key/i, 'sign_in_needed')
    })
    test('nobody pays any more', async () => {
      await does('pay', { paid: false })
      await refused(/billing/i, 'server_refused')
    })
    test('429 without a time to wait is asked again, and a failure of the server too', async () => {
      world.apps.fault({ fault: 'limit_429', service: 'google_maps', times: 2 })
      expect(await read(action, input as never)).toBeObject()
      world.apps.fault({ fault: 'error_500', service: 'google_maps' })
      expect(await read(action, input as never)).toBeObject()
      world.apps.fault({ fault: 'lost_answer', service: 'google_maps' })
      expect(await read(action, input as never)).toBeObject()
    })
  })
  test('the key stands in a header for the newer services, and only behind the "?" for the older ones', async () => {
    const seen: Array<{ url: URL; headers: Headers }> = []
    const connect = (secret: string) => createAppConnector({
      connectionOf: async () => ({ settings: { app: 'google-maps', sign_in: 'key', fields: { project: DEV_GOOGLE_MAPS.project } }, secret }),
      lookup: async () => [{ address: '203.0.113.9', family: 4 }],
      fetch: async (url: string | URL, init?: RequestInit) => {
        seen.push({ url: new URL(String(url)), headers: new Headers(init?.headers) })
        return Response.json({ status: 'OK', results: [], routes: [] })
      },
    } as unknown as Parameters<typeof createAppConnector>[0])
    for (const [action, input] of [NEW, OLD]) await connect(googleMapsKey()).read(world.call(action, input as never))
    expect(seen.map(({ url, headers }) => [url.host, headers.get('x-goog-api-key'), url.searchParams.get('key')])).toEqual([['routes.googleapis.com', googleMapsKey(), null], ['maps.googleapis.com', null, googleMapsKey()]])
    // a key with a sign that ends the address would say something else over there
    expect(await connect('AIza&key=other').read(world.call(OLD[0], OLD[1] as never))).toMatchObject({ kind: 'not_sent', code: 'bad_secret' })
    expect(seen).toHaveLength(2)
  })
  test('the questions of a day are used up: the run waits, and does not hammer', async () => {
    await does('day', { api: 'routes', left: 0 })
    await notRead(...NEW, /per day/, 'day_used_up')
  })
})
