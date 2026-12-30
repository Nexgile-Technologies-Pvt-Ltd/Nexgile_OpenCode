/**
 * Google Maps: places, addresses, ways and maps. https://developers.google.com/maps/documentation
 *
 * Nothing here changes anything. The newer services say with a status that something is wrong, the older ones (maps as a picture, time zones) with
 * a word inside of a good answer. What the answers may be used for and how long they may be kept stands in `leaves_record` of the description.
 */
import { BadInput } from '../calls/fill.ts'
import { isObject, type Json, type JsonObject } from '../json.ts'
import type { AppRequest } from '../schema/index.ts'
import { isText } from './common.ts'
import type { AppFunction, AppFunctions, AppPrepares, FunctionParts } from './index.ts'

const [SECOND, MINUTE] = [1_000, 60_000]

/** An answer that holds what was asked for. Half an answer must not become "there is no way" or "zero minutes". */
function said<Answer>({ value }: { value?: Json }, isWhole: (answer: Answer) => boolean = () => true): Answer {
  if (!isObject(value) || !isWhole(value as Answer)) throw new TypeError('Google gave half an answer.')
  return value as Answer
}

// ── What a person calls a place ──────────────────────────────────────────

type Point = { spot: { latitude: number; longitude: number } } | { place: string } | { address: string }

const SPOT = /^\s*(-?\d{1,3}(?:\.\d+)?)\s*,\s*(-?\d{1,3}(?:\.\d+)?)\s*$/
/** "Place IDs: ChIJgUbEo8cfqokR5lP9_Wh_DaM" is one word with capitals, small letters and digits, and no address is. https://developers.google.com/maps/documentation/places/web-service/place-id */
const isPlaceNumber = (text: string): boolean => /^[\w-]{20,}$/.test(text) && /[A-Z]/.test(text) && /[a-z]/.test(text) && /[\d_-]/.test(text)

function pointOf(value: Json | undefined, what: string): Point {
  if (!isText(value)) throw new BadInput(`"${what}" is empty.`)
  const found = SPOT.exec(value)
  if (found) {
    const [latitude, longitude] = [Number(found[1]), Number(found[2])]
    if (Math.abs(latitude) > 90 || Math.abs(longitude) > 180) throw new BadInput(`"${what}" has no place on the earth: the latitude goes from -90 to 90 and comes first, the longitude from -180 to 180.`)
    return { spot: { latitude, longitude } }
  }
  return isPlaceNumber(value.trim()) ? { place: value.trim() } : { address: value.trim() }
}
const pointsOf = (value: Json | undefined, what: string): Point[] => (Array.isArray(value) ? value : []).map((one, index) => pointOf(one, `${what}, number ${index + 1}`))

const waypoint = (point: Point): JsonObject => ('spot' in point ? { location: { latLng: point.spot } } : 'place' in point ? { placeId: point.place } : { address: point.address })
const spotOf = ({ latitude, longitude }: { latitude: number; longitude: number }): string => `${latitude},${longitude}`
/** What a link to Google Maps calls it. A number has to stand beside some words, and Google reads the number first. https://developers.google.com/maps/documentation/urls/get-started */
const wordsOf = (point: Point): string => ('spot' in point ? spotOf(point.spot) : 'place' in point ? point.place : point.address)
const linkTo = (words: string, place?: string): string => `https://www.google.com/maps/search/?${new URLSearchParams({ api: '1', query: words, ...(place !== undefined && { query_place_id: place }) })}`

// ── Ways ────────────────────────────────────────────────────────────

const [CAR, MOTORBIKE, TRANSIT] = ['DRIVE', 'TWO_WHEELER', 'TRANSIT']
const BY_LINK: Readonly<Record<string, string>> = { DRIVE: 'driving', TWO_WHEELER: 'two-wheeler', BICYCLE: 'bicycling', WALK: 'walking', TRANSIT: 'transit' }
const AVOIDS: Readonly<Record<string, string>> = { tolls: 'avoidTolls', motorways: 'avoidHighways', ferries: 'avoidFerries', tunnels: 'avoidTunnels' }

/** Google writes a time as "1534s" or "3.5s". */
const msOf = (value: unknown): number => (typeof value === 'string' && /^\d+(\.\d+)?s$/.test(value) ? Number(value.slice(0, -1)) * SECOND : 0)
const minutes = (ms: number): number => Math.round(ms / MINUTE)
const inUtc = (at: number): string => `${new Date(at).toISOString().slice(0, 19)}Z`
function timeOf(value: Json | undefined, what: string): number | null {
  if (!isText(value)) return null
  const at = Date.parse(value)
  if (Number.isNaN(at)) throw new BadInput(`"${what}" is no time.`)
  return at
}

interface Asked {
  by: string
  hasTraffic: boolean
  leave: number | null
  arrive: number | null
  modifiers: JsonObject
}
/** What holds for one way and for a table of them. */
function askedIn({ input, now }: Pick<FunctionParts, 'input' | 'now'>): Asked {
  const by = isText(input.by) ? input.by : CAR
  const isDriven = by === CAR || by === MOTORBIKE
  const [leave, arrive] = [timeOf(input.leaveAt, 'leaveAt'), timeOf(input.arriveAt, 'arriveAt')]
  if (leave !== null && arrive !== null) throw new BadInput('Say when to leave or when to be there, and not both.')
  const avoid = Array.isArray(input.avoid) ? input.avoid.map(String) : []
  if (avoid.length > 0 && !isDriven) throw new BadInput('Only a way by car or motorbike can avoid something.')
  // "You can specify a departureTime in the past only when TRAVEL_MODE is set to TRANSIT". A clock that is a little behind makes no past of now
  const at = now().getTime()
  if (leave !== null && by !== TRANSIT && leave < at - 5 * MINUTE) throw new BadInput('This time to leave is over. Google knows only what comes.')
  if (arrive !== null && arrive < at) throw new BadInput('This time to be there is over.')
  return { by, hasTraffic: isDriven && input.withoutTraffic !== true, leave, arrive, modifiers: Object.fromEntries(avoid.map((one) => [AVOIDS[one]!, true])) }
}
/** The parts of a question that say when, as whom and how. Google takes a time to leave only when it lies ahead. */
const timing = ({ by, hasTraffic }: Asked, leave: number | null, arrive: number | null, now: number): JsonObject => ({
  travelMode: by,
  ...(by === CAR || by === MOTORBIKE ? { routingPreference: hasTraffic ? 'TRAFFIC_AWARE' : 'TRAFFIC_UNAWARE' } : {}),
  ...(leave !== null && (by === TRANSIT || (hasTraffic && leave > now)) && { departureTime: inUtc(leave) }),
  ...(arrive !== null && by === TRANSIT && { arrivalTime: inUtc(arrive) }),
})
const words = ({ language, country }: JsonObject): JsonObject => ({ ...(isText(language) && { languageCode: language }), ...(isText(country) && { regionCode: country }) })

interface Leg { distanceMeters?: number; duration?: string; staticDuration?: string; steps?: Step[]; endLocation?: { latLng: { latitude: number; longitude: number } } }
interface Step {
  distanceMeters?: number
  staticDuration?: string
  travelMode?: string
  navigationInstruction?: { maneuver?: string; instructions?: string }
  transitDetails?: { stopDetails?: { departureStop?: { name?: string }; arrivalStop?: { name?: string }; departureTime?: string; arrivalTime?: string }; headsign?: string; transitLine?: { name?: string; nameShort?: string } }
}
interface Money { currencyCode?: string; units?: string; nanos?: number }
interface Route {
  distanceMeters?: number
  duration?: string
  staticDuration?: string
  legs?: Leg[]
  warnings?: string[]
  polyline?: { encodedPolyline?: string }
  optimizedIntermediateWaypointIndex?: number[]
  travelAdvisory?: { tollInfo?: { estimatedPrice?: Money[] } }
}
interface Geocoded { geocoderStatus?: { code?: number }; partialMatch?: boolean; placeId?: string; intermediateWaypointRequestIndex?: number }
interface Found { routes?: Route[]; fallbackInfo?: { reason?: string }; geocodingResults?: { origin?: Geocoded; destination?: Geocoded; intermediates?: Geocoded[] } }

const LEG = 'routes.legs.'
/** Which fields are asked for decides what Google charges, and nothing comes that nobody asked for. https://developers.google.com/maps/documentation/routes/choose_fields */
const wayFields = ({ hasOrder, hasToll, hasSteps, isTransit }: Record<'hasOrder' | 'hasToll' | 'hasSteps' | 'isTransit', boolean>): string =>
  [
    'routes.distanceMeters', 'routes.duration', 'routes.staticDuration', 'routes.polyline.encodedPolyline', 'routes.warnings', `${LEG}distanceMeters`, `${LEG}duration`, `${LEG}staticDuration`, `${LEG}endLocation`,
    `${LEG}steps.navigationInstruction`, 'geocodingResults', 'fallbackInfo',
    ...(hasSteps || isTransit ? [`${LEG}steps.distanceMeters`, `${LEG}steps.staticDuration`, `${LEG}steps.travelMode`] : []),
    ...(isTransit ? [`${LEG}steps.transitDetails`] : []),
    ...(hasOrder ? ['routes.optimizedIntermediateWaypointIndex'] : []),
    ...(hasToll ? ['routes.travelAdvisory.tollInfo'] : []),
  ].join(',')

/** "12" and 500,000,000 billionths are "12.50". */
function amountOf({ currencyCode = '', units = '0', nanos = 0 }: Money): JsonObject {
  const rest = String(nanos).padStart(9, '0').replace(/0+$/, '').padEnd(2, '0')
  return { amount: `${units}.${rest}`, currency: currencyCode }
}

/** When a train or a bus leaves decides when somebody has to set off: the steps before the first one take their time first. */
function transitTimes(steps: readonly Step[]): { leaves: number; arrives: number } | null {
  const rides = steps.flatMap(({ transitDetails }, index) => (transitDetails?.stopDetails?.departureTime && transitDetails.stopDetails.arrivalTime ? [{ index, from: Date.parse(transitDetails.stopDetails.departureTime), to: Date.parse(transitDetails.stopDetails.arrivalTime) }] : []))
  if (rides.length === 0) return null
  const lasts = (some: readonly Step[]): number => some.reduce((sum, { staticDuration }) => sum + msOf(staticDuration), 0)
  const [first, last] = [rides[0]!, rides.at(-1)!]
  return { leaves: first.from - lasts(steps.slice(0, first.index)), arrives: last.to + lasts(steps.slice(last.index + 1)) }
}

function stepShown({ navigationInstruction, distanceMeters, staticDuration, transitDetails }: Step): JsonObject {
  const { stopDetails, transitLine, headsign } = transitDetails ?? {}
  const line = transitLine?.nameShort ?? transitLine?.name
  return {
    text: navigationInstruction?.instructions?.replace(/\s*\n\s*/g, ' ') ?? (line === undefined ? '' : `${line}${headsign === undefined ? '' : `, ${headsign}`}`),
    metres: distanceMeters ?? 0,
    minutes: minutes(msOf(staticDuration)),
    ...(line !== undefined && { line }),
    ...(stopDetails?.departureStop?.name !== undefined && { from: stopDetails.departureStop.name }),
    ...(stopDetails?.arrivalStop?.name !== undefined && { to: stopDetails.arrivalStop.name }),
    ...(stopDetails?.departureTime !== undefined && { leavesAt: inUtc(Date.parse(stopDetails.departureTime)) }),
    ...(stopDetails?.arrivalTime !== undefined && { arrivesAt: inUtc(Date.parse(stopDetails.arrivalTime)) }),
  }
}

/** So near to the wanted time is good enough, and each further question costs money. */
const NEAR_ENOUGH = 3 * MINUTE
const MOST_QUESTIONS = 3
/** The number of google.rpc.Code for "not found". */
const isUnknown = ({ geocoderStatus }: Geocoded): boolean => (geocoderStatus?.code ?? 0) !== 0

const way: AppFunction = async ({ input, ask, now, note }) => {
  const asked = askedIn({ input, now })
  const [from, to, over] = [pointOf(input.from, 'from'), pointOf(input.to, 'to'), pointsOf(input.over, 'over')]
  const isTransit = asked.by === TRANSIT
  if (isTransit && over.length > 0) throw new BadInput('A way by train and bus has no stops on it. Ask for each part of the way by itself.')
  if (isTransit && input.withToll === true) throw new BadInput('There is no toll by train and bus.')
  const [hasOrder, hasSteps, hasToll] = [input.bestOrder === true && over.length > 1, input.withSteps === true, input.withToll === true]
  const stay = Number(input.stay ?? 0) * MINUTE
  const stays = stay * over.length
  const today = now().getTime()

  const request = (leave: number | null): AppRequest => ({
    at: 'routes', method: 'POST', path: '/directions/v2:computeRoutes', headers: { 'X-Goog-FieldMask': wayFields({ hasOrder, hasSteps, hasToll, isTransit }) },
    body: {
      origin: waypoint(from), destination: waypoint(to), ...(over.length > 0 && { intermediates: over.map(waypoint) }), ...timing(asked, leave, asked.arrive, today),
      ...(hasOrder && { optimizeWaypointOrder: true }), ...(hasToll && { extraComputations: ['TOLLS'] }), ...(Object.keys(asked.modifiers).length > 0 && { routeModifiers: asked.modifiers }), ...words(input), units: 'METRIC',
    },
  })
  const answered = async (leave: number | null): Promise<Found> => said<Found>(await ask(request(leave)), ({ routes = [] }) => routes.every(({ duration, legs }) => duration !== undefined && legs?.length === over.length + 1 && legs.every((leg) => leg.duration !== undefined)))

  let leave = asked.leave
  let found: Found
  if (asked.arrive === null || isTransit) found = await answered(leave)
  else {
    // Google counts back from the end only for trains and buses. By car the traffic is another one at another time, so it is asked again
    leave = asked.arrive - stays
    for (let question = 1; ; question++) {
      found = await answered(leave)
      const route = found.routes?.[0]
      if (!route) break
      const best = asked.arrive - stays - msOf(route.duration)
      const isGood = leave <= best && best - leave <= NEAR_ENOUGH
      const isLast = question === MOST_QUESTIONS || !asked.hasTraffic
      if (!isGood) leave = best
      if (isGood || isLast) break
      if (best < today) break
    }
    if (found.routes?.[0] && leave < today) note('It is too late to be there at this time: somebody would have to have left already.')
  }

  const { routes: [route] = [], geocodingResults: places = {}, fallbackInfo } = found
  const known = [{ point: from, is: places.origin }, ...over.map((point, index) => ({ point, is: places.intermediates?.find((one) => (one.intermediateWaypointRequestIndex ?? 0) === index) })), { point: to, is: places.destination }]
  for (const { point, is } of known) {
    if (is === undefined || !('address' in point)) continue
    if (isUnknown(is)) note(`Google does not find the address "${point.address}".`)
    else if (is.partialMatch === true) note(`Google found only a part of the address "${point.address}", so the way may lead to another place. Look at the link beside it.`)
  }
  if (!route) return { isFound: false }
  if (fallbackInfo !== undefined && asked.hasTraffic) note('Google had no traffic for this, so these are the times without it.')

  const order = route.optimizedIntermediateWaypointIndex?.filter((one) => one >= 0) ?? over.map((_, index) => index)
  const stops = [from, ...order.map((one) => over[one]!), to]
  const numbers = [places.origin, ...order.map((one) => places.intermediates?.find((each) => (each.intermediateWaypointRequestIndex ?? 0) === one)), places.destination]
  const legs = route.legs ?? []
  const steps = legs.flatMap((leg) => leg.steps ?? [])
  const total = msOf(route.duration)
  const ride = isTransit ? transitTimes(steps) : null
  const begins = ride?.leaves ?? leave ?? (isTransit && asked.arrive !== null ? asked.arrive - total : today)
  let clock = begins
  const shown = legs.map((leg, index): JsonObject => {
    const [starts, lasts] = [clock, msOf(leg.duration)]
    const ends = ride && legs.length === 1 ? ride.arrives : starts + lasts
    clock = ends + stay
    const point = stops[index + 1]!
    const spot = leg.endLocation?.latLng
    return {
      from: wordsOf(stops[index]!), to: wordsOf(point), minutes: minutes(lasts), metres: leg.distanceMeters ?? 0, leavesAt: inUtc(starts), arrivesAt: inUtc(ends),
      link: linkTo('place' in point && spot ? spotOf(spot) : wordsOf(point), 'place' in point ? point.place : numbers[index + 1]?.placeId),
    }
  })
  return {
    isFound: true,
    minutes: minutes(total),
    minutesWithoutTraffic: minutes(msOf(route.staticDuration)),
    metres: route.distanceMeters ?? 0,
    leavesAt: inUtc(begins),
    arrivesAt: ride && legs.length === 1 ? inUtc(ride.arrives) : inUtc(begins + total + stays),
    legs: shown,
    hasFerry: steps.some(({ navigationInstruction }) => navigationInstruction?.maneuver?.startsWith('FERRY') === true),
    ...(hasToll && { toll: (route.travelAdvisory?.tollInfo?.estimatedPrice ?? []).map(amountOf) }),
    warnings: route.warnings ?? [],
    ...(hasSteps && { steps: steps.map(stepShown).filter(({ text }) => text !== '') }),
    ...(route.polyline?.encodedPolyline !== undefined && { line: route.polyline.encodedPolyline }),
    link: linkOfWay(stops, asked.by),
  }
}

/** https://developers.google.com/maps/documentation/urls/get-started#directions-action: at most nine stops, and a number beside words */
function linkOfWay(stops: readonly Point[], by: string): string {
  const [from, over, to] = [stops[0]!, stops.slice(1, -1), stops.at(-1)!]
  const numbers = over.map((one) => ('place' in one ? one.place : ''))
  return `https://www.google.com/maps/dir/?${new URLSearchParams({
    api: '1', origin: wordsOf(from), ...('place' in from && { origin_place_id: from.place }), destination: wordsOf(to), ...('place' in to && { destination_place_id: to.place }),
    ...(over.length > 0 && { waypoints: over.map(wordsOf).join('|') }), ...(numbers.length > 0 && numbers.every((one) => one !== '') && { waypoint_place_ids: numbers.join('|') }), travelmode: BY_LINK[by]!,
  })}`
}

// ── A table of ways ────────────────────────────────────────────────────

interface Element { originIndex?: number; destinationIndex?: number; status?: { code?: number; message?: string }; condition?: string; distanceMeters?: number; duration?: string; staticDuration?: string }
const TABLE_FIELDS = 'originIndex,destinationIndex,status,condition,distanceMeters,duration,staticDuration'

/** One question for all of them, as Google has it: https://developers.google.com/maps/documentation/routes/compute_route_matrix */
const table: AppFunction = async ({ input, ask, now }) => {
  const asked = askedIn({ input, now })
  if (asked.arrive !== null && asked.by !== TRANSIT) throw new BadInput('Only a table by train and bus takes a time to be there. By car, say when to leave.')
  const [from, to] = [pointsOf(input.from, 'from'), pointsOf(input.to, 'to')]
  const [count, most] = [from.length * to.length, asked.by === TRANSIT ? 100 : 625]
  if (count > most) throw new BadInput(`These are ${count} ways, and Google answers ${most} at once. Ask for fewer starts or ends.`)
  const named = [...from, ...to].filter((one) => !('spot' in one)).length
  if (named > 50) throw new BadInput(`${named} of these are addresses or numbers of places, and Google takes 50 of them at once. Give latitude and longitude, or ask for fewer.`)
  const { value } = await ask({
    at: 'routes', method: 'POST', path: '/distanceMatrix/v2:computeRouteMatrix', headers: { 'X-Goog-FieldMask': TABLE_FIELDS },
    body: {
      origins: from.map((one) => ({ waypoint: waypoint(one), ...(Object.keys(asked.modifiers).length > 0 && { routeModifiers: asked.modifiers }) })), destinations: to.map((one) => ({ waypoint: waypoint(one) })),
      ...timing(asked, asked.leave, asked.arrive, now().getTime()), ...words(input), units: 'METRIC',
    },
  })
  // they come in the order in which Google has them, and a number that is zero is left out
  const elements = new Map((value as unknown as Element[]).map((one) => [`${one.originIndex ?? 0}/${one.destinationIndex ?? 0}`, one]))
  return {
    ways: from.flatMap((start, row) => to.map((end, column): JsonObject => {
      const one = elements.get(`${row}/${column}`)
      const names = { from: wordsOf(start), to: wordsOf(end) }
      if (one?.condition !== 'ROUTE_EXISTS') return { ...names, isFound: false, why: one === undefined ? 'Google left it out of its answer.' : isText(one.status?.message) ? one.status.message : 'There is no way between them.' }
      if (one.duration === undefined) throw new TypeError('Google gave half an answer.')
      return { ...names, isFound: true, minutes: minutes(msOf(one.duration)), minutesWithoutTraffic: minutes(msOf(one.staticDuration ?? one.duration)), metres: one.distanceMeters ?? 0 }
    })),
  }
}

// ── Addresses, maps, times ──────────────────────────────────────────────

const ADDRESS_FIELDS = ['placeId', 'formattedAddress', 'location', 'granularity', 'postalAddress', 'types']
const addressOf: AppFunction = async ({ input, ask }) => {
  const [hasPlace, hasSpot] = [isText(input.place), input.latitude !== undefined && input.latitude !== null && input.longitude !== undefined && input.longitude !== null]
  if (hasPlace === hasSpot) throw new BadInput('Give the number of a place, or a latitude and a longitude.')
  const query = { regionCode: '${input.country}', languageCode: '${input.language}' }
  // the answer about a place is the one result, and the one about a spot a list with the best first
  if (hasPlace) return said<JsonObject>(await ask({ at: 'geocode', method: 'GET', path: '/geocode/places/{place}', query, headers: { 'X-Goog-FieldMask': ADDRESS_FIELDS.join(',') } }))
  const spot = spotOf({ latitude: Number(input.latitude), longitude: Number(input.longitude) })
  const { results = [] } = said<{ results?: Json[] }>(await ask({ at: 'geocode', method: 'GET', path: '/geocode/location/{spot}', query, headers: { 'X-Goog-FieldMask': ADDRESS_FIELDS.map((one) => `results.${one}`).join(',') } }, { ...input, spot }))
  return results[0] ?? { formattedAddress: null }
}

const MOST_PICTURE = 5 * 1024 * 1024
/** "Maps Static API URLs are restricted to 16384 characters in size", with the key in it */
const MOST_ADDRESS = 16_000
const mapPicture: AppFunction = async ({ input, ask, keep }) => {
  const places = pointsOf(input.places, 'places')
  const all = [...places, ...(isText(input.centre) ? [pointOf(input.centre, 'centre')] : [])]
  if (all.length === 0 && !isText(input.line)) throw new BadInput('Say what the map shows: places, the line of a way, or its middle.')
  if (isText(input.centre) && places.length === 0 && !isText(input.line) && input.zoom === undefined) throw new BadInput('Say with "zoom" how near the map is, because it has only a middle.')
  if (all.some((one) => 'place' in one)) throw new BadInput('A map takes no number of a place. Give its address, or its latitude and longitude.')
  if (all.filter((one) => 'address' in one).length > 15) throw new BadInput('Google finds 15 addresses at most for one map. Give latitude and longitude for the others.')
  // a "|" stands between two things there
  const said = (point: Point): string => wordsOf(point).replaceAll('|', ' ')
  const query = {
    size: `${input.width ?? 640}x${input.height ?? 400}`, scale: '2', format: 'png', maptype: isText(input.kind) ? input.kind : 'roadmap',
    ...(isText(input.centre) && { center: said(pointOf(input.centre, 'centre')) }), ...(input.zoom !== undefined && { zoom: String(input.zoom) }),
    ...(places.length > 0 && { markers: places.map((one, index) => `label:${String.fromCharCode(65 + index)}|${said(one)}`) }),
    ...(isText(input.line) && { path: `weight:5|color:0x1a73e8cc|enc:${input.line}` }),
    ...(isText(input.language) && { language: input.language }), ...(isText(input.country) && { region: input.country }),
  }
  const length = Object.entries(query).flatMap(([name, value]) => [value].flat().map((one) => name.length + encodeURIComponent(one).length + 2)).reduce((sum, one) => sum + one, 0)
  if (length > MOST_ADDRESS) throw new BadInput('This way is too long for one picture. Give the line of a part of it.')
  // the signs of what somebody wrote are values here and no references
  const { file, headerOf } = await ask({ at: 'maps', method: 'GET', path: '/staticmap', query: Object.fromEntries(Object.keys(query).map((name) => [name, `\${input.${name}}`])) }, query, { asFile: MOST_PICTURE })
  // "you can identify the warning": the map comes, with a yellow bar over it, and something is missing on it
  const warning = headerOf('x-staticmap-api-warning')
  if (isText(warning)) throw new BadInput(`Google did not find everything for this map. It says: ${warning.slice(0, 300)}`)
  if (file?.type?.startsWith('image/') !== true) throw new BadInput('Google gave no picture for this map.')
  return { picture: keep({ name: 'map.png', type: file.type, bytes: file.bytes }) }
}

/** To the centimetre: Google reckons with fifteen digits, and nobody has measured them. */
const rounded = (value: number, digits: number): string => String(Number(value.toFixed(digits)))
const heights: AppFunction = async ({ input, ask }) => {
  const spots = pointsOf(input.places, 'places').map((one) => {
    if (!('spot' in one)) throw new BadInput('Give latitude and longitude, such as 50.9413, 6.9583. Finding where an address is gives them.')
    return spotOf(one.spot)
  })
  const { results } = said<{ results: Array<{ elevation: number; location: { lat: number; lng: number }; resolution?: number }> }>(
    await ask({ at: 'maps', method: 'GET', path: '/elevation/json', query: { locations: '${input.spots}' } }, { spots: spots.join('|') }), ({ results }) => results?.length === spots.length,
  )
  return { heights: results.map(({ elevation, location: { lat, lng }, resolution }) => ({ latitude: lat, longitude: lng, height: rounded(elevation, 2), ...(resolution !== undefined && { exactness: rounded(resolution, 1) }) })) }
}

const timeZone: AppFunction = async ({ input, ask, now }) => {
  const at = timeOf(input.at, 'at') ?? now().getTime()
  const { timeZoneId, timeZoneName, rawOffset, dstOffset } = said<{ timeZoneId: string; timeZoneName: string; rawOffset: number; dstOffset: number }>(await ask({ at: 'maps', method: 'GET', path: '/timezone/json', query: { location: '${input.spot}', timestamp: '${input.seconds}', language: '${input.language}' } }, { spot: spotOf({ latitude: Number(input.latitude), longitude: Number(input.longitude) }), seconds: Math.floor(at / SECOND), ...(isText(input.language) && { language: input.language }) }), (one) => isText(one.timeZoneId) && Number.isFinite(one.rawOffset) && Number.isFinite(one.dstOffset))
  return { timeZone: timeZoneId, name: timeZoneName, minutesAhead: Math.round((rawOffset + dstOffset) / 60), isSummerTime: dstOffset !== 0, localTime: new Date(at + (rawOffset + dstOffset) * SECOND).toISOString().slice(0, 16).replace('T', ' ') }
}

export const RUN: AppFunctions[string] = { way, table, 'address-of': addressOf, 'map-picture': mapPicture, heights, 'time-zone': timeZone }

export const PREPARE: AppPrepares[string] = {
  /** What lies near the spot comes first. It is a wish and no border, as Google has it. */
  near({ input: { latitude, longitude, within } }): JsonObject {
    const has = [latitude, longitude].map((one) => one !== undefined && one !== null)
    if (has[0] !== has[1]) throw new BadInput('A spot has a latitude and a longitude. Give both, or none.')
    if (!has[0] && within !== undefined) throw new BadInput('"within" says how far around a spot. Give its latitude and longitude too.')
    if (!has[0]) return {}
    return { near: { circle: { center: { latitude: Number(latitude), longitude: Number(longitude) }, radius: Number(within ?? 5_000) } } }
  },
}
