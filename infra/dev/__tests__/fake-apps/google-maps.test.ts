/** The made-up Google Maps (APP-1, #2146). Each refusal of its guide has a test here; the documents are named there. */
import { afterAll, beforeAll, beforeEach, expect, it } from 'bun:test'
import { type FakeApps, googleMapsKey, idOfPlace, startFakeApps } from '../../fake-apps.ts'
import { ask } from './help.ts'

const START = new Date('2027-03-31T09:00:00Z')
let apps: FakeApps
let time = START
beforeAll(async () => { apps = await startFakeApps({ port: 0, now: () => time }) })
afterAll(() => apps.stop())
beforeEach(() => {
  time = START
  apps.reset()
})
const KEY = googleMapsKey()
const does = (command: string, input: object) => apps.do('google_maps', command, input)
const newer = (host: 'places' | 'geocode' | 'routes', path: string, mask: string | null, body?: unknown, key: string | null = KEY) =>
  ask(`${apps.at(`${host}.googleapis.com`)}${path}`, body === undefined ? 'GET' : 'POST', body, { ...(key !== null && { 'x-goog-api-key': key }), ...(mask !== null && { 'x-goog-fieldmask': mask }) })
const older = (path: string, query: Record<string, string>, key: string | null = KEY) => ask(`${apps.at('maps.googleapis.com')}/maps/api${path}?${new URLSearchParams({ ...query, ...(key !== null && { key }) })}`)
const search = (body: object, mask: string | null = 'places.id,nextPageToken') => newer('places', '/v1/places:searchText', mask, body)
const at = (address: string) => ({ address })
const way = (body: object, mask: string | null = 'routes.duration,geocodingResults') => newer('routes', '/directions/v2:computeRoutes', mask, { origin: at('Hafenstraße 4, Köln'), destination: at('Industriestraße 12, Siegburg'), ...body })
const reason = ({ status, body }: { status: number; body: any }) => [status, body.error?.details?.[0]?.reason ?? body.error?.status]

it('refuses a key that is not there: the new services with a status, the old ones inside of a good answer', async () => {
  expect(reason(await newer('places', `/v1/places/${idOfPlace('gate')}`, 'id', undefined, 'other'))).toEqual([400, 'API_KEY_INVALID'])
  expect(await older('/elevation/json', { locations: '50,7' }, 'other')).toMatchObject({ status: 200, body: { status: 'REQUEST_DENIED', error_message: 'The provided API key is invalid. ', results: [] } })
  expect(await older('/timezone/json', { location: '50,7', timestamp: '1' }, null)).toMatchObject({ status: 200, body: { status: 'REQUEST_DENIED', errorMessage: expect.stringContaining('You must use an API key') } })
  expect(await older('/staticmap', { center: 'Bonn', zoom: '9', size: '100x100' }, 'other')).toMatchObject({ status: 403, body: expect.stringContaining('The provided API key is invalid') })
  await does('end_key', {})
  expect(reason(await search({ textQuery: 'lamps' }))).toEqual([400, 'API_KEY_INVALID'])
})
it('says which service is not switched on, which the key may not use, and that a key is held to other addresses', async () => {
  await does('switch_off', { api: 'routes' })
  expect(reason(await way({}))).toEqual([403, 'SERVICE_DISABLED'])
  expect(reason(await search({ textQuery: 'lamps' }))).toEqual([200, undefined])
  await does('hold_key', { apis: ['routes'] })
  expect(reason(await search({ textQuery: 'lamps' }))).toEqual([403, 'API_KEY_SERVICE_BLOCKED'])
  await does('hold_key', { addresses: ['198.51.100.7'] })
  expect(reason(await search({ textQuery: 'lamps' }))).toEqual([403, 'API_KEY_IP_ADDRESS_BLOCKED'])
  await does('hold_key', {})
  await does('pay', { paid: false })
  expect(reason(await search({ textQuery: 'lamps' }))).toEqual([403, 'BILLING_DISABLED'])
})
it('answers only what the field mask names, and refuses a question without one', async () => {
  for (const mask of [null, 'places.id, places.rating', 'places.price']) expect((await search({ textQuery: 'lamps' }, mask)).status).toBe(400)
  expect((await way({}, null)).status).toBe(400)
  expect((await search({ textQuery: 'Hotel Dune' }, 'places.displayName')).body).toEqual({ places: [{ displayName: { text: 'Hotel Dune', languageCode: 'en' } }] })
  // the addresses do without
  expect((await newer('geocode', '/v4/geocode/address/Bonn', null)).body.results[0].formattedAddress).toContain('Bonn')
})
it('leaves an empty list out of its answer, as proto3 does', async () => {
  expect((await search({ textQuery: 'a bridge of glass' })).body).toEqual({})
  expect((await newer('geocode', '/v4/geocode/address/Nowhere%20at%20all', null)).body).toEqual({})
})
it('gives 20 places a page and 60 in all, and the next page only for the same question', async () => {
  expect((await search({ textQuery: 'lamps', locationBias: { circle: { center: { latitude: 50, longitude: 7 }, radius: 50_001 } } })).status).toBe(400)
  expect((await search({ textQuery: 'lamps', wrong: 1 })).status).toBe(400)
  const [seen, sizes] = [new Set<string>(), [] as number[]]
  let token: string | undefined
  do {
    const { body } = await search({ textQuery: 'lamps', ...(token && { pageToken: token }) })
    sizes.push(body.places.length)
    for (const { id } of body.places) seen.add(id)
    token = body.nextPageToken
    if (token) expect((await search({ textQuery: 'hotels', pageToken: token })).status).toBe(400)
  } while (token)
  expect([sizes, seen.size]).toEqual([[20, 20, 20], 60])
})
it('does not know a place whose number is over', async () => {
  expect(reason(await newer('places', '/v1/places/ChIJxxxxxxxxxxxxxxxxxxxxxxx', 'id'))).toEqual([404, 'NOT_FOUND'])
  expect((await newer('places', '/v1/places/x', 'id')).status).toBe(400)
  expect((await newer('places', `/v1/places/${idOfPlace('old-lamps')}`, 'businessStatus,movedPlaceId')).body).toEqual({ businessStatus: 'CLOSED_PERMANENTLY', movedPlaceId: idOfPlace('old-lamps-new') })
})
it('takes for a way only what the document says', async () => {
  expect((await way({})).body.routes).toHaveLength(1)
  const wrong: Array<[object, RegExp]> = [
    [{ departureTime: '2027-03-31T08:59:00Z' }, /future time/], [{ arrivalTime: '2027-04-01T08:00:00Z' }, /only be set for TRANSIT/], [{ intermediates: Array.from({ length: 26 }, () => at('Bonn')) }, /at most 25/],
    [{ travelMode: 'TRANSIT', intermediates: [at('Bonn')] }, /not supported for TRANSIT/], [{ travelMode: 'WALK', routingPreference: 'TRAFFIC_AWARE' }, /cannot be set for WALK/], [{ travelMode: 'FLY' }, /travel_mode/],
    [{ intermediates: [at('Bonn'), at('Mainz')], optimizeWaypointOrder: true }, /field mask/], [{ origin: { address: 'Bonn', placeId: 'x' } }, /Exactly one/], [{ departureTime: 'tomorrow' }, /Invalid time format/],
  ]
  for (const [body, words] of wrong) expect(await way(body)).toMatchObject({ status: 400, body: { error: { status: 'INVALID_ARGUMENT', message: expect.stringMatching(words) } } })
  expect((await way({ destination: at('Glasweg 9, Nowhere') })).body).toEqual({ geocodingResults: { origin: expect.any(Object), destination: expect.objectContaining({ geocoderStatus: { code: 5, message: 'NOT_FOUND' } }) } })
})
it('answers a table with one question, and none that is too large', async () => {
  const spots = (count: number) => Array.from({ length: count }, (_, index) => ({ waypoint: { location: { latLng: { latitude: 50 + index / 100, longitude: 7 } } } }))
  const table = (body: object) => newer('routes', '/distanceMatrix/v2:computeRouteMatrix', 'originIndex,destinationIndex,condition,duration', body)
  const { body } = await table({ origins: spots(3), destinations: spots(2) })
  expect(body).toHaveLength(6)
  expect((await table({ origins: spots(26), destinations: spots(25) })).status).toBe(400)
  expect((await table({ origins: spots(11), destinations: spots(10), travelMode: 'TRANSIT' })).status).toBe(400)
  expect((await table({ origins: Array.from({ length: 51 }, () => ({ waypoint: at('Bonn') })), destinations: spots(1) })).status).toBe(400)
})
it('has no time zone for a spot in the sea, and draws a map with a warning when a place on it is not found', async () => {
  expect((await older('/timezone/json', { location: '0,-30', timestamp: '1806559800' })).body).toMatchObject({ status: 'ZERO_RESULTS' })
  const map = await older('/staticmap', { markers: 'Glasweg 9, Nowhere', center: 'Bonn', zoom: '9', size: '100x100' })
  expect([map.status, map.headers.get('content-type'), map.headers.get('x-staticmap-api-warning')]).toEqual([200, 'image/png', 'Error geocoding: marker 1'])
  expect([...map.bytes.slice(0, 4)]).toEqual([0x89, 0x50, 0x4e, 0x47])
  expect((await older('/staticmap', { center: 'Bonn', size: '100x100' })).status).toBe(400)
  // longer than 16,384 signs. The server of this copy says no before the copy can say 413
  expect((await older('/staticmap', { center: 'Bonn', zoom: '9', size: '100x100', path: `enc:${'a'.repeat(17_000)}` })).status).toBeGreaterThan(400)
})
it('says that a day or a minute is full, without a time to wait', async () => {
  await does('day', { api: 'routes', left: 1 })
  expect((await way({})).status).toBe(200)
  const full = await way({})
  expect([reason(full), full.headers.get('retry-after')]).toEqual([[429, 'RATE_LIMIT_EXCEEDED'], null])
  await does('day', { api: 'elevation', left: 0 })
  expect((await older('/elevation/json', { locations: '50,7' })).body).toMatchObject({ status: 'OVER_QUERY_LIMIT', error_message: expect.stringContaining('daily') })
})
