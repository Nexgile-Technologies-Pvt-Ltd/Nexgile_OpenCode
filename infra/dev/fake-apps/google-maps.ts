/**
 * A made-up Google Maps (APP-1, #2146): places, addresses, ways, tables of ways, maps as a picture, heights and time zones, for some keys of an API.
 * Its towns are real, its shops and companies are not (`google-maps/world.ts`).
 *
 * The newer services refuse with a status and `google.rpc.Status`, the older ones answer 200 with a word such as `REQUEST_DENIED`. Nothing in here
 * can be changed over the interface. Sources: `guide` at the end of this file. Where a document leaves something open, the code says `Not
 * documented` and takes the stricter way.
 */
import { BadCommand, isRecord, jsonOf, mediaType, onlyFields, partsOf, textIn, type Answer, type AppCall, type AppService, type Around, type Input } from './core.ts'
import { mapPicture } from './google-maps/picture.ts'
import { addressOf, bent, clockAt, countryName, decodedLine, encodedLine, metresBetween, nearest, offsetsOf, type Site, SITES, sitesAt, sitesFor, type Spot, type Way, wayBetween } from './google-maps/world.ts'

export { idOfPlace } from './google-maps/world.ts'

const DOCS = 'https://developers.google.com/maps/documentation'
/** A key of 39 signs, as Google makes them. `mia` is that of the test people, and every key may do everything until a command says otherwise. */
export const googleMapsKey = (of = 'mia'): string => `AIzaMadeUp-${of.replace(/[^A-Za-z0-9]/g, '')}-${'0'.repeat(39)}`.slice(0, 39)
export const DEV_GOOGLE_MAPS = { project: 'acme-maps-2027', number: '557700112233' } as const

const APIS = {
  places: { name: 'Places API (New)', host: 'places.googleapis.com' }, geocode: { name: 'Geocoding API', host: 'geocoding-backend.googleapis.com' }, routes: { name: 'Routes API', host: 'routes.googleapis.com' },
  staticmap: { name: 'Maps Static API', host: 'static-maps-backend.googleapis.com' }, elevation: { name: 'Maps Elevation API', host: 'elevation-backend.googleapis.com' }, timezone: { name: 'Time Zone API', host: 'timezone-backend.googleapis.com' },
} as const
type Api = keyof typeof APIS
/** Questions a minute: https://developers.google.com/maps/documentation/routes/usage-and-billing, …/geocoding/usage-and-billing, …/elevation/usage-and-billing */
const PER_MINUTE: Record<Api, number> = { places: 600, geocode: 1_500, routes: 3_000, staticmap: 30_000, elevation: 6_000, timezone: 30_000 }

/** `google.rpc.Status`, with the reason of https://github.com/googleapis/googleapis/blob/master/google/api/error_reason.proto */
class No extends Error {
  constructor(readonly status: number, readonly word: string, message: string, readonly reason: string | null = null, readonly metadata: Record<string, string> = {}) {
    super(message)
  }
  get body(): Record<string, unknown> {
    const details = this.reason === null ? undefined : [{ '@type': 'type.googleapis.com/google.rpc.ErrorInfo', reason: this.reason, domain: 'googleapis.com', metadata: this.metadata }, { '@type': 'type.googleapis.com/google.rpc.LocalizedMessage', locale: 'en-US', message: this.message }]
    return { error: { code: this.status, message: this.message, status: this.word, ...(details && { details }) } }
  }
}
const bad = (message: string) => new No(400, 'INVALID_ARGUMENT', message)
/** The older services: "status" and "error_message", or "errorMessage" about a time zone, in an answer with 200. */
class OldNo extends Error {
  constructor(readonly word: string, message: string) { super(message) }
}

// ── Field masks ─────────────────────────────────────────────────────

/** Every field that an answer can have, as far as it is played. A list counts as its entries. */
const PLACE = ['id', 'name', 'displayName.text', 'displayName.languageCode', 'formattedAddress', 'location.latitude', 'location.longitude', 'primaryType', 'types', 'primaryTypeDisplayName.text', 'primaryTypeDisplayName.languageCode', 'businessStatus', 'googleMapsUri', 'attributions.provider', 'attributions.providerUri',
  'internationalPhoneNumber', 'websiteUri', 'currentOpeningHours.openNow', 'regularOpeningHours.openNow', 'regularOpeningHours.weekdayDescriptions', 'timeZone.id', 'rating', 'userRatingCount', 'accessibilityOptions.wheelchairAccessibleEntrance', 'movedPlace', 'movedPlaceId', 'utcOffsetMinutes']
const GEOCODED = ['place', 'placeId', 'location.latitude', 'location.longitude', 'granularity', 'formattedAddress', 'postalAddress.regionCode', 'postalAddress.languageCode', 'postalAddress.postalCode', 'postalAddress.administrativeArea', 'postalAddress.locality', 'postalAddress.addressLines', 'types']
const under = (name: string, fields: readonly string[]): string[] => fields.map(one => `${name}.${one}`)
const WAYPOINT_FOUND = ['geocoderStatus.code', 'geocoderStatus.message', 'type', 'partialMatch', 'placeId', 'intermediateWaypointRequestIndex']
const STEP = ['distanceMeters', 'staticDuration', 'travelMode', 'navigationInstruction.maneuver', 'navigationInstruction.instructions', ...under('transitDetails', ['stopDetails.departureStop.name', 'stopDetails.arrivalStop.name', 'stopDetails.departureTime', 'stopDetails.arrivalTime', 'headsign', 'transitLine.name', 'transitLine.nameShort', 'stopCount'])]
const ROUTES = [
  ...under('routes', ['distanceMeters', 'duration', 'staticDuration', 'polyline.encodedPolyline', 'warnings', 'description', 'optimizedIntermediateWaypointIndex', 'travelAdvisory.tollInfo.estimatedPrice', ...under('legs', ['distanceMeters', 'duration', 'staticDuration', 'startLocation.latLng', 'endLocation.latLng', ...under('steps', STEP)])]),
  'fallbackInfo.routingMode', 'fallbackInfo.reason', ...under('geocodingResults.origin', WAYPOINT_FOUND), ...under('geocodingResults.destination', WAYPOINT_FOUND), ...under('geocodingResults.intermediates', WAYPOINT_FOUND),
]
const ELEMENT = ['originIndex', 'destinationIndex', 'status.code', 'status.message', 'condition', 'distanceMeters', 'duration', 'staticDuration', 'fallbackInfo.reason']

/** "If you omit the field mask, the method returns an error." And only what it names comes back. */
function maskIn({ headers, query }: AppCall, fields: readonly string[], isNeeded = true): (value: unknown) => unknown {
  const said = headers['x-goog-fieldmask'] ?? query.get('$fields') ?? query.get('fields')
  if (said === undefined || said === null || said === '') {
    if (!isNeeded) return value => value
    throw bad("FieldMask is a required parameter. See https://cloud.google.com/apis/docs/system-parameters on how to provide it as a URL parameter ($fields, or fields), or as a HTTP/gRPC header (X-Goog-FieldMask). See https://protobuf.dev/reference/protobuf/google.protobuf/#field-mask on how to specify the field mask paths. FieldMask should not contain any spaces.")
  }
  if (/\s/.test(said)) throw bad('Request contains an invalid argument: the field mask has a space in it.')
  const names = said.split(',')
  for (const name of names) if (name !== '*' && !fields.some(one => one === name || one.startsWith(`${name}.`) || (name.endsWith('.*') && one.startsWith(name.slice(0, -1))) || name.startsWith(`${one}.`))) throw bad(`Error expanding 'fields' parameter. Cannot find matching fields for path '${name}'.`)
  const wants = (path: string): boolean => names.some(name => name === '*' || name === path || path.startsWith(`${name.replace(/\.\*$/, '')}.`))
  const leads = (path: string): boolean => names.some(name => name.startsWith(`${path}.`))
  const cut = (value: unknown, path: string): unknown => {
    if (path !== '' && wants(path)) return value
    if (Array.isArray(value)) return value.map(one => cut(one, path))
    if (!isRecord(value)) return undefined
    return Object.fromEntries(Object.entries(value).flatMap(([name, one]) => {
      const inner = path === '' ? name : `${path}.${name}`
      const kept = wants(inner) || leads(inner) ? cut(one, inner) : undefined
      return kept === undefined ? [] : [[name, kept]]
    }))
  }
  return value => cut(value, '')
}

/** What the body may say: a wrong name is refused, as everywhere at Google. */
function fieldsAre(value: unknown, allowed: Record<string, unknown>, where = ''): void {
  if (!isRecord(value)) throw bad(`Invalid value at '${where || 'body'}'.`)
  for (const [name, one] of Object.entries(value)) {
    if (!Object.hasOwn(allowed, name)) throw bad(`Invalid JSON payload received. Unknown name "${name}"${where === '' ? '' : ` at '${where}'`}: Cannot find field.`)
    const inside = allowed[name]
    const at = where === '' ? name : `${where}.${name}`
    if (isRecord(inside)) for (const each of Array.isArray(one) ? one : [one]) fieldsAre(each, inside, at)
  }
}
const WAYPOINT = { address: 1, placeId: 1, location: { latLng: { latitude: 1, longitude: 1 }, heading: 1 }, via: 1, vehicleStopover: 1, sideOfRoad: 1 }
const MODIFIERS = { avoidTolls: 1, avoidHighways: 1, avoidFerries: 1, avoidTunnels: 1, avoidIndoor: 1, vehicleInfo: { emissionType: 1 }, tollPasses: 1 }
const WAY_BODY = { origin: WAYPOINT, destination: WAYPOINT, intermediates: WAYPOINT, travelMode: 1, routingPreference: 1, polylineQuality: 1, polylineEncoding: 1, departureTime: 1, arrivalTime: 1, computeAlternativeRoutes: 1, routeModifiers: MODIFIERS, languageCode: 1, regionCode: 1, units: 1, optimizeWaypointOrder: 1, requestedReferenceRoutes: 1, extraComputations: 1, trafficModel: 1, transitPreferences: 1 }
const TABLE_BODY = { origins: { waypoint: WAYPOINT, routeModifiers: MODIFIERS }, destinations: { waypoint: WAYPOINT }, travelMode: 1, routingPreference: 1, departureTime: 1, arrivalTime: 1, languageCode: 1, regionCode: 1, units: 1, extraComputations: 1, trafficModel: 1, transitPreferences: 1 }
const SEARCH_BODY = { textQuery: 1, includedType: 1, includePureServiceAreaBusinesses: 1, languageCode: 1, locationBias: { circle: { center: { latitude: 1, longitude: 1 }, radius: 1 }, rectangle: 1 }, locationRestriction: { rectangle: 1 }, maxResultCount: 1, minRating: 1, openNow: 1, pageSize: 1, pageToken: 1, priceLevels: 1, rankPreference: 1, regionCode: 1, strictTypeFiltering: 1 }

const MODES = ['DRIVE', 'BICYCLE', 'WALK', 'TWO_WHEELER', 'TRANSIT']
const DAY = 86_400_000
const inUtc = (at: number): string => new Date(at).toISOString().replace('.000Z', 'Z')
const seconds = (count: number): string => `${count}s`
const languageOf = (said: unknown, country = 'DE'): 'en' | 'de' => (typeof said === 'string' && said !== '' ? (said.toLowerCase().startsWith('de') ? 'de' : 'en') : country === 'DE' ? 'de' : 'en')

interface Key { of: string; value: string; apis: readonly string[] | null; addresses: readonly string[] | null; isOver: boolean }
interface Heading { site: Site | Spot; found: Record<string, unknown> | null }

export function createGoogleMaps({ now, limits, at }: Around): AppService {
  let keys = new Map<string, Key>()
  let closed = new Set<string>()
  let isPaid = true
  /** Whether Google knows how full the roads are. */
  let knowsTraffic = true
  let dayLeft: Partial<Record<Api, number>> = {}
  let asked: Partial<Record<string, number>> = {}
  let elements = 0
  let pages = new Map<string, { ids: string[]; body: string }>()

  function reset(): void {
    keys = new Map(['mia', 'olivia', 'grace'].map(of => [googleMapsKey(of), { of, value: googleMapsKey(of), apis: null, addresses: null, isOver: false }]))
    ;[closed, isPaid, knowsTraffic, dayLeft, asked, elements, pages] = [new Set(), true, true, {}, {}, 0, new Map()]
  }

  // ── Who asks ────────────────────────────────────────────────────

  const consumer = `projects/${DEV_GOOGLE_MAPS.number}`
  /** The key of the call, when it may use this service. The new services say no with a status, the old ones with a word. */
  function mayAsk(call: AppCall, api: Api, isOld: boolean): void {
    const { host, name } = APIS[api]
    const said = isOld ? call.query.get('key') : (call.headers['x-goog-api-key'] ?? call.query.get('key'))
    const no = (status: number, word: string, message: string, reason: string, old: string): Error => (isOld ? new OldNo('REQUEST_DENIED', old) : new No(status, word, message, reason, { service: host, consumer }))
    if (said === null || said === undefined || said === '') throw isOld ? new OldNo('REQUEST_DENIED', 'You must use an API key to authenticate each request to Google Maps Platform APIs. For additional information, please refer to http://g.co/dev/maps-no-account') : new No(403, 'PERMISSION_DENIED', "Method doesn't allow unregistered callers (callers without established identity). Please use API Key or other form of API consumer identity to call this API.")
    const key = keys.get(said)
    if (!key || key.isOver) throw no(400, 'INVALID_ARGUMENT', key ? 'API key expired. Please renew the API key.' : 'API key not valid. Please pass a valid API key.', 'API_KEY_INVALID', 'The provided API key is invalid. ')
    if (closed.has(api)) throw no(403, 'PERMISSION_DENIED', `${name} has not been used in project ${DEV_GOOGLE_MAPS.number} before or it is disabled. Enable it by visiting https://console.developers.google.com/apis/api/${host}/overview?project=${DEV_GOOGLE_MAPS.number} then retry.`, 'SERVICE_DISABLED', 'This API project is not authorized to use this API.')
    if (key.apis !== null && !key.apis.includes(api)) throw no(403, 'PERMISSION_DENIED', `Requests to this API ${host} method are blocked.`, 'API_KEY_SERVICE_BLOCKED', 'This API key is not authorized to use this service or API.')
    if (key.addresses !== null) throw no(403, 'PERMISSION_DENIED', 'The provided API key has an IP address restriction. The originating IP address of the call (203.0.113.9) violates this restriction.', 'API_KEY_IP_ADDRESS_BLOCKED', 'This IP, site or mobile application is not authorized to use this API key. Request received from IP address 203.0.113.9, with empty referer')
    if (!isPaid) throw no(403, 'PERMISSION_DENIED', `This API method requires billing to be enabled. Please enable billing on project #${DEV_GOOGLE_MAPS.number} by visiting https://console.developers.google.com/billing/enable?project=${DEV_GOOGLE_MAPS.number} then retry.`, 'BILLING_DISABLED', 'You must enable Billing on the Google Cloud Project at https://console.cloud.google.com/project/_/billing/enable Learn more at https://developers.google.com/maps/gmp-get-started')
    if (limits.take(`google-maps/${api}`, PER_MINUTE[api], PER_MINUTE[api] / 60) !== null) throw full(api, isOld, 'per minute')
    if (dayLeft[api] !== undefined && dayLeft[api]! <= 0) throw full(api, isOld, 'per day')
    if (dayLeft[api] !== undefined) dayLeft[api]!--
    asked[api] = (asked[api] ?? 0) + 1
  }
  /** Not documented: the exact words. No "Retry-After" is documented, so none comes. */
  function full(api: Api, isOld: boolean, per: 'per minute' | 'per day'): Error {
    if (isOld) return new OldNo('OVER_QUERY_LIMIT', `You have exceeded your ${per === 'per day' ? 'daily request quota' : 'rate-limit'} for this API.`)
    const { host } = APIS[api]
    return new No(429, 'RESOURCE_EXHAUSTED', `Quota exceeded for quota metric 'Requests' and limit 'Requests ${per}' of service '${host}' for consumer 'project_number:${DEV_GOOGLE_MAPS.number}'.`, 'RATE_LIMIT_EXCEEDED', { service: host, consumer, quota_metric: `${host}/requests`, quota_limit: per === 'per day' ? 'RequestsPerDayPerProject' : 'RequestsPerMinutePerProject' })
  }
  const bodyOf = (call: AppCall): Record<string, unknown> => {
    const given = mediaType(call.headers) === 'application/json' ? jsonOf(call.body) : undefined
    if (!isRecord(given)) throw bad('Invalid JSON payload received. Unexpected end of string.')
    return given
  }
  const timeIn = (value: unknown, name: string): number | null => {
    if (value === undefined) return null
    const found = typeof value === 'string' && /^\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d(\.\d+)?(Z|[+-]\d\d:\d\d)$/.test(value) ? Date.parse(value) : Number.NaN
    if (Number.isNaN(found)) throw bad(`Invalid value at '${name}' (type.googleapis.com/google.protobuf.Timestamp), Field '${name}', Invalid time format.`)
    return found
  }

  // ── Places ──────────────────────────────────────────────────────

  const isOpen = ({ hours, zone, status }: Site): boolean | null => {
    if (hours === null || status !== 'OPERATIONAL') return null
    const { weekday, hour } = clockAt(zone, now().getTime())
    return hours[1] - hours[0] === 24 || (weekday !== 0 && weekday !== 6 && hour >= hours[0] && hour < hours[1])
  }
  const WEEK = { en: ['Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday', 'Sunday'], de: ['Montag', 'Dienstag', 'Mittwoch', 'Donnerstag', 'Freitag', 'Samstag', 'Sonntag'] }
  const hoursShown = ({ hours }: Site, language: 'en' | 'de'): string[] => WEEK[language].map((day, index) => {
    const isAlways = hours![1] - hours![0] === 24
    const says = isAlways ? { en: 'Open 24 hours', de: '24 Stunden geöffnet' } : index > 4 ? { en: 'Closed', de: 'Geschlossen' } : { en: `${hours![0]}:00 – ${hours![1]}:00`, de: `${String(hours![0]).padStart(2, '0')}:00–${hours![1]}:00 Uhr` }
    return `${day}: ${says[language]}`
  })
  function placeShown(one: Site, language: 'en' | 'de'): Record<string, unknown> {
    const open = isOpen(one)
    const text = (value: string) => ({ text: value, languageCode: language })
    return {
      id: one.id, name: `places/${one.id}`, displayName: text(one.name ?? one.street ?? one.town), formattedAddress: addressOf(one, language), location: { latitude: one.latitude, longitude: one.longitude }, types: [one.type, 'point_of_interest', 'establishment'],
      ...(one.kind === 'shop' && { primaryType: one.type, primaryTypeDisplayName: text(one.typeName[language]), businessStatus: one.status }), googleMapsUri: `https://maps.google.com/?cid=${Number.parseInt(Buffer.from(one.id).toString('hex').slice(8, 20), 16)}&g_mp=made-up`,
      ...(one.phone && { internationalPhoneNumber: one.phone }), ...(one.website && { websiteUri: one.website }), timeZone: { id: one.zone },
      ...(one.hours && one.status === 'OPERATIONAL' && { currentOpeningHours: { openNow: open }, regularOpeningHours: { openNow: open, weekdayDescriptions: hoursShown(one, language) } }),
      ...(one.rating !== null && { rating: one.rating, userRatingCount: 12 + one.metres }), ...(one.type === 'hotel' && { accessibilityOptions: { wheelchairAccessibleEntrance: true }, attributions: [{ provider: 'Island Hotels Guide', providerUri: 'https://island-hotels.test/' }] }),
      ...(one.movedTo !== null && { movedPlace: `places/${one.movedTo}`, movedPlaceId: one.movedTo }),
    }
  }
  function findPlaces(call: AppCall): Answer {
    const body = bodyOf(call)
    const mask = maskIn(call, ['nextPageToken', 'contextualContents', ...under('places', PLACE)])
    fieldsAre(body, SEARCH_BODY)
    if (typeof body.textQuery !== 'string' || body.textQuery.trim() === '') throw bad('Empty text_query. ')
    const size = body.pageSize === undefined || body.pageSize === 0 ? 20 : body.pageSize
    if (typeof size !== 'number' || !Number.isInteger(size) || size < 0) throw bad('page_size must be a positive number.')
    const circle = isRecord(body.locationBias) && isRecord(body.locationBias.circle) ? body.locationBias.circle : null
    const middle = circle && isRecord(circle.center) ? (circle.center as unknown as Spot) : null
    if (circle && (middle === null || typeof middle.latitude !== 'number' || typeof middle.longitude !== 'number')) throw bad('Invalid location_bias.circle.center.')
    if (circle && !(typeof circle.radius === 'number' && circle.radius >= 0 && circle.radius <= 50_000)) throw bad('Invalid location_bias.circle.radius. Must be in the range of [0.0, 50000.0].')
    // "all parameters other than pageToken, pageSize, and maxResultCount must match those of the initial request"
    const { pageToken, pageSize: _, ...same } = body
    let ids: string[]
    if (pageToken === undefined) {
      const found = sitesFor(body.textQuery).filter(one => body.openNow !== true || isOpen(one) === true)
      const near = middle ? found.sort((a, b) => metresBetween(middle, a) - metresBetween(middle, b)) : found
      // "returns a maximum of 60 results across all pages"
      ids = near.slice(0, 60).map(({ id }) => id)
    } else {
      const known = pages.get(String(pageToken))
      if (!known) throw bad('Invalid page_token.')
      if (known.body !== JSON.stringify(same)) throw bad('Request parameters must match the initial request for the page token.')
      ids = known.ids
    }
    const most = Math.min(size, 20, call.pageSize ?? 20)
    const rest = ids.slice(most)
    const token = rest.length === 0 ? null : Buffer.from(`${ids[0]}/${rest.length}/${most}`).toString('base64url')
    if (token !== null) pages.set(token, { ids: rest, body: JSON.stringify(same) })
    const places = ids.slice(0, most).map(id => { const one = SITES.find(each => each.id === id)!; return placeShown(one, languageOf(body.languageCode, 'EN')) })
    return { status: 200, body: mask({ ...(places.length > 0 && { places }), ...(token !== null && { nextPageToken: token }) }) }
  }
  const siteOf = (id: string): Site => {
    const found = SITES.find(one => one.id === id)
    if (!found) throw /^[\w-]{20,}$/.test(id) ? new No(404, 'NOT_FOUND', 'The Place ID is no longer valid. Please refresh cached Place IDs as per https://developers.google.com/maps/documentation/places/web-service/place-id#save-id.') : bad(`Not a valid Place ID: ${id.slice(0, 60)}`)
    return found
  }

  // ── Addresses ───────────────────────────────────────────────────

  const geocoded = (one: Site, said: string | null) => {
    const language = languageOf(said, one.country)
    return {
      place: `//places.googleapis.com/places/${one.id}`, placeId: one.id, location: { latitude: one.latitude, longitude: one.longitude }, granularity: one.kind === 'town' ? 'APPROXIMATE' : one.kind === 'street' ? 'GEOMETRIC_CENTER' : 'ROOFTOP', formattedAddress: addressOf(one, language),
      postalAddress: { regionCode: one.country, languageCode: language, ...(one.kind !== 'town' && { postalCode: one.postalCode }), administrativeArea: one.state, locality: one.town, ...(one.street && { addressLines: [one.street] }) },
      types: one.kind === 'town' ? ['locality', 'political'] : one.kind === 'street' ? ['route'] : one.kind === 'shop' ? [one.type, 'establishment', 'point_of_interest'] : ['street_address'],
    }
  }
  const spotIn = (text: string): Spot | null => {
    const found = /^(-?\d+(?:\.\d+)?),(-?\d+(?:\.\d+)?)$/.exec(text)
    const spot = found && { latitude: Number(found[1]), longitude: Number(found[2]) }
    return spot && Math.abs(spot.latitude) <= 90 && Math.abs(spot.longitude) <= 180 ? spot : null
  }
  function geocode(call: AppCall): Answer {
    const [byText, bySpot, byPlace] = [partsOf(call.path, '/v4/geocode/address/{text}'), partsOf(call.path, '/v4/geocode/location/{spot}'), partsOf(call.path, '/v4/geocode/places/{id}')]
    for (const name of call.query.keys()) if (!['regionCode', 'languageCode', 'key', '$fields', 'fields'].includes(name) && !(byText && name.startsWith('locationBias.')) && !(bySpot && ['types', 'granularity'].includes(name))) throw bad(`Invalid JSON payload received. Unknown name "${name}": Cannot bind query parameter. Field '${name}' could not be found in request message.`)
    const language = call.query.get('languageCode')
    if (byPlace) return { status: 200, body: maskIn(call, GEOCODED, false)(geocoded(siteOf(byPlace.id!), language)) }
    const mask = maskIn(call, [...under('results', GEOCODED), 'plusCode.globalCode'], false)
    if (byText) {
      const { sites, isPartial } = sitesAt(byText.text!)
      const country = call.query.get('regionCode')?.toUpperCase()
      // "This parameter will also influence, but not fully restrict, results"
      const found = [...sites].sort((a, b) => Number(b.country === country) - Number(a.country === country)).slice(0, isPartial ? 1 : 10)
      return { status: 200, body: mask(found.length === 0 ? {} : { results: found.map(one => geocoded(one, language)) }) }
    }
    if (bySpot) {
      const spot = spotIn(bySpot.spot!)
      if (!spot) throw bad('Invalid location.')
      const one = nearest(spot)
      const town = one && SITES.find(each => each.kind === 'town' && each.town === one.town)
      return { status: 200, body: mask(one ? { results: [geocoded({ ...one, kind: 'address', name: null }, language), ...(town ? [geocoded(town, language)] : [])] } : {}) }
    }
    throw new No(404, 'NOT_FOUND', 'Method not found.')
  }

  // ── Ways ────────────────────────────────────────────────────────

  function headingOf(value: unknown, where: string): Heading {
    if (!isRecord(value)) throw bad(`${where} is a required field.`)
    const given = ['address', 'placeId', 'location'].filter(name => value[name] !== undefined)
    if (given.length !== 1) throw bad(`Exactly one of location, place_id or address has to be set in ${where}.`)
    if (value.location !== undefined) {
      const { latitude, longitude } = ((value.location as Record<string, unknown>).latLng ?? {}) as Record<string, unknown>
      if (typeof latitude !== 'number' || typeof longitude !== 'number' || Math.abs(latitude) > 90 || Math.abs(longitude) > 180) throw bad(`Invalid lat_lng in ${where}.`)
      return { site: { latitude, longitude }, found: null }
    }
    if (value.placeId !== undefined) return { site: siteOf(String(value.placeId)), found: null }
    const { sites: [site], isPartial } = sitesAt(String(value.address))
    // Not documented: what happens with an address that Google does not know. It says it beside the answer, and there is no way
    if (!site) return { site: { latitude: 0, longitude: 0 }, found: { geocoderStatus: { code: 5, message: 'NOT_FOUND' }, type: [], placeId: '' } }
    return { site, found: { geocoderStatus: {}, type: geocoded(site, null).types, ...(isPartial && { partialMatch: true }), placeId: site.id } }
  }
  const isLost = ({ found }: Heading): boolean => found !== null && (found.geocoderStatus as { code?: number }).code !== undefined

  interface Terms { by: string; leaves: number; arrives: number | null; hasTraffic: boolean }
  function termsIn(body: Record<string, unknown>): Terms {
    const by = body.travelMode === undefined ? 'DRIVE' : String(body.travelMode)
    if (!MODES.includes(by)) throw bad(`Invalid value at 'travel_mode' (type.googleapis.com/google.maps.routing.v2.RouteTravelMode), "${by}"`)
    const isDriven = by === 'DRIVE' || by === 'TWO_WHEELER'
    const { routingPreference: preference } = body
    if (preference !== undefined && !['TRAFFIC_UNAWARE', 'TRAFFIC_AWARE', 'TRAFFIC_AWARE_OPTIMAL'].includes(String(preference))) throw bad("Invalid value at 'routing_preference'.")
    if (preference !== undefined && !isDriven) throw bad(`Routing preference cannot be set for ${by}.`)
    const [leaves, arrives, today] = [timeIn(body.departureTime, 'departure_time'), timeIn(body.arrivalTime, 'arrival_time'), now().getTime()]
    if (arrives !== null && by !== 'TRANSIT') throw bad('Arrival time can only be set for TRANSIT.')
    if (arrives !== null && leaves !== null) throw bad('Only one of departure_time and arrival_time can be set.')
    if (leaves !== null && by !== 'TRANSIT' && leaves < today) throw bad('Timestamp must be set to a future time.')
    for (const one of [leaves, arrives]) if (by === 'TRANSIT' && one !== null && (one < today - 7 * DAY || one > today + 100 * DAY)) throw bad('The time of a TRANSIT route has to lie between 7 days ago and 100 days from now.')
    return { by, leaves: leaves ?? today, arrives, hasTraffic: preference === 'TRAFFIC_AWARE' || preference === 'TRAFFIC_AWARE_OPTIMAL' }
  }
  const avoidIn = (value: unknown): Set<string> => new Set(isRecord(value) ? Object.entries(value).filter(([, one]) => one === true).map(([name]) => name) : [])
  const lasts = ({ seconds: empty, withTraffic }: Way, { hasTraffic }: Terms): number => (hasTraffic && knowsTraffic ? withTraffic : empty)

  function stepsOf(way: Way, { by, leaves, arrives }: Terms, from: Heading, to: Heading): Record<string, unknown>[] {
    const step = (metres: number, time: number, maneuver: string, instructions: string, more = {}) => ({ distanceMeters: metres, staticDuration: seconds(time), travelMode: by, navigationInstruction: { maneuver, instructions }, ...more })
    const named = ({ site }: Heading): string => ('street' in site ? (site.street ?? site.town) : 'the pin')
    if (by === 'TRANSIT') {
      // so near that no train goes there: a walk, and at its end a step without words, as Google gives some
      if (way.metres < 1_500) return [step(way.metres, way.seconds, 'DEPART', `Walk to ${named(to)}`, { travelMode: 'WALK' }), { travelMode: 'WALK' }]
      const [walk, ride] = [420, way.seconds - 840]
      // a train every twenty minutes, at :10, :30 and :50 of the hour
      const every = 20 * 60_000
      const first = arrives === null ? Math.ceil((leaves + walk * 1000 - every / 2) / every) * every + every / 2 : Math.floor((arrives - walk * 1000 - ride * 1000 - every / 2) / every) * every + every / 2
      return [
        step(560, walk, 'DEPART', 'Walk to Main Station', { travelMode: 'WALK' }),
        step(way.metres - 1_120, ride, 'NAME_CHANGE', 'Train towards the river', { transitDetails: { stopDetails: { departureStop: { name: 'Main Station' }, arrivalStop: { name: 'City Hall' }, departureTime: inUtc(first), arrivalTime: inUtc(first + ride * 1000) }, headsign: 'River', transitLine: { name: 'City Rail 6', nameShort: 'S 6' }, stopCount: 9 } }),
        step(560, walk, 'TURN_LEFT', `Walk to ${named(to)}`, { travelMode: 'WALK' }),
      ]
    }
    const share = (part: number): [number, number] => [Math.round(way.metres * part), Math.round(way.seconds * part)]
    return [
      step(...share(0.1), 'DEPART', `Head north on ${named(from)}`),
      ...(way.ferry ? [step(...share(0.3), 'FERRY', 'Take the ferry to the island')] : []),
      step(...share(way.ferry ? 0.5 : 0.8), way.toll ? 'MERGE' : 'TURN_RIGHT', way.toll ? 'Merge onto the motorway\nToll road' : 'Turn right onto the main road'),
      step(...share(0.1), 'TURN_LEFT', `Turn left onto ${named(to)}`),
    ]
  }

  function way(call: AppCall): Answer {
    const body = bodyOf(call)
    const mask = maskIn(call, ROUTES)
    fieldsAre(body, WAY_BODY)
    const terms = termsIn(body)
    const [from, to] = [headingOf(body.origin, 'origin'), headingOf(body.destination, 'destination')]
    if (body.intermediates !== undefined && !Array.isArray(body.intermediates)) throw bad("Invalid value at 'intermediates'.")
    const over = ((body.intermediates ?? []) as unknown[]).map((one, index) => headingOf(one, `intermediates[${index}]`))
    if (over.length > 25) throw bad('Too many intermediate waypoints: at most 25 are allowed.')
    if (over.length > 0 && terms.by === 'TRANSIT') throw bad('Intermediate waypoints are not supported for TRANSIT.')
    const wantsOrder = body.optimizeWaypointOrder === true
    if (wantsOrder && !/optimizedIntermediateWaypointIndex|routes\.\*|^\*$|(^|,)routes(,|$)/.test(call.headers['x-goog-fieldmask'] ?? '')) throw bad('routes.optimized_intermediate_waypoint_index has to be in the field mask when optimize_waypoint_order is set.')
    if (wantsOrder && body.routingPreference === 'TRAFFIC_AWARE_OPTIMAL') throw bad('optimize_waypoint_order cannot be used with TRAFFIC_AWARE_OPTIMAL.')
    const avoid = avoidIn(body.routeModifiers)
    const places = [from, ...over, to]
    const numbered = over.flatMap(({ found }, index) => (found ? [{ ...found, ...(index > 0 && { intermediateWaypointRequestIndex: index }) }] : []))
    const geocodingResults = { ...(from.found && { origin: from.found }), ...(to.found && { destination: to.found }), ...(numbered.length > 0 && { intermediates: numbered }) }
    const nothing = { status: 200, body: mask({ geocodingResults }) }
    if (places.some(isLost)) return nothing
    asked.ways = (asked.ways ?? 0) + 1

    const between = (one: Heading, two: Heading, leaves: number): Way | null => wayBetween(one.site, two.site, { by: terms.by, at: leaves, avoid })
    // from each stop to the nearest one that is left, and then every turn that makes it shorter
    let order = over.map((_, index) => index)
    if (wantsOrder && over.length > 1) {
      const length = (some: readonly number[]): number => [from, ...some.map(one => over[one]!), to].reduce((sum, one, index, all) => sum + (index === 0 ? 0 : (between(all[index - 1]!, one, terms.leaves)?.seconds ?? 1e9)), 0)
      for (let isShorter = true; isShorter; ) {
        isShorter = false
        for (let a = 0; a < order.length - 1; a++) for (let b = a + 1; b < order.length; b++) {
          const turned = [...order.slice(0, a), ...order.slice(a, b + 1).reverse(), ...order.slice(b + 1)]
          if (length(turned) < length(order)) [order, isShorter] = [turned, true]
        }
      }
    }
    const stops = [from, ...order.map(one => over[one]!), to]
    let clock = terms.leaves
    const legs: Array<{ way: Way; shown: Record<string, unknown> }> = []
    for (let index = 1; index < stops.length; index++) {
      const [start, end] = [stops[index - 1]!, stops[index]!]
      const one = between(start, end, clock)
      if (!one) return nothing
      clock += lasts(one, terms) * 1000
      legs.push({ way: one, shown: { distanceMeters: one.metres, duration: seconds(lasts(one, terms)), staticDuration: seconds(one.seconds), startLocation: { latLng: { latitude: start.site.latitude, longitude: start.site.longitude } }, endLocation: { latLng: { latitude: end.site.latitude, longitude: end.site.longitude } }, steps: stepsOf(one, terms, start, end) } })
    }
    const sum = (of: (one: Way) => number): number => legs.reduce((all, { way: one }) => all + of(one), 0)
    const tolls = Array.isArray(body.extraComputations) && body.extraComputations.includes('TOLLS') && legs.some(one => one.way.toll)
    const route = {
      distanceMeters: sum(one => one.metres), duration: seconds(sum(one => lasts(one, terms))), staticDuration: seconds(sum(one => one.seconds)), description: 'Main road', polyline: { encodedPolyline: encodedLine(stops.slice(1).flatMap((one, index) => bent(stops[index]!.site, one.site).slice(index === 0 ? 0 : 1))) }, legs: legs.map(one => one.shown),
      ...(['WALK', 'BICYCLE', 'TWO_WHEELER'].includes(terms.by) && { warnings: [`${{ WALK: 'Walking', BICYCLE: 'Bicycling', TWO_WHEELER: 'Two-wheeler' }[terms.by]} directions are in beta. Use caution – This route may be missing ${terms.by === 'WALK' ? 'sidewalks or pedestrian paths' : terms.by === 'BICYCLE' ? 'streets that aren\'t suited for bicycling' : 'streets that aren\'t suited for two-wheelers'}.`] }),
      ...(wantsOrder && { optimizedIntermediateWaypointIndex: over.length === 1 ? [-1] : order }), ...(tolls && { travelAdvisory: { tollInfo: { estimatedPrice: [{ currencyCode: 'EUR', units: '4', nanos: 700_000_000 }] } } }),
    }
    return { status: 200, body: mask({ routes: [route], geocodingResults, ...(terms.hasTraffic && !knowsTraffic && { fallbackInfo: { routingMode: 'FALLBACK_TRAFFIC_UNAWARE', reason: 'SERVER_ERROR' } }) }) }
  }

  function table(call: AppCall): Answer {
    const body = bodyOf(call)
    const mask = maskIn(call, ELEMENT)
    fieldsAre(body, TABLE_BODY)
    const terms = termsIn(body)
    const [origins, destinations] = [body.origins, body.destinations]
    if (!Array.isArray(origins) || !Array.isArray(destinations) || origins.length === 0 || destinations.length === 0) throw bad('At least one origin and one destination are required.')
    const most = terms.by === 'TRANSIT' || body.routingPreference === 'TRAFFIC_AWARE_OPTIMAL' ? 100 : 625
    if (origins.length * destinations.length > most) throw bad(`The request exceeds the limit of ${most} elements.`)
    const points = [...origins, ...destinations].map(one => (isRecord(one) ? one.waypoint : null))
    if (points.filter(one => isRecord(one) && (one.placeId !== undefined || one.address !== undefined)).length > 50) throw bad('Too many waypoints with a place ID or an address: at most 50 are allowed.')
    const [starts, ends] = [origins.map((one, index) => ({ ...headingOf(one.waypoint, `origins[${index}]`), avoid: avoidIn(one.routeModifiers) })), destinations.map((one, index) => headingOf(one.waypoint, `destinations[${index}]`))]
    elements += starts.length * ends.length
    const all = starts.flatMap((from, originIndex) => ends.map((to, destinationIndex) => {
      const at = { ...(originIndex > 0 && { originIndex }), ...(destinationIndex > 0 && { destinationIndex }) }
      if (isLost(from) || isLost(to)) return { ...at, status: { code: 5, message: 'NOT_FOUND: the address was not found.' } }
      const one = wayBetween(from.site, to.site, { by: terms.by, at: terms.leaves, avoid: from.avoid })
      return one ? { ...at, status: {}, condition: 'ROUTE_EXISTS', distanceMeters: one.metres, duration: seconds(lasts(one, terms)), staticDuration: seconds(one.seconds) } : { ...at, status: {}, condition: 'ROUTE_NOT_FOUND' }
    }))
    // "the elements in the response are not guaranteed to be returned in any order"
    const mixed = [...all.filter((_, index) => index % 2 === 1), ...all.filter((_, index) => index % 2 === 0)]
    return { status: 200, body: mixed.map(mask) }
  }

  // ── The older services ──────────────────────────────────────────

  function heights({ query }: AppCall): Answer {
    const said = query.get('locations')
    if (said === null) throw new OldNo('INVALID_REQUEST', "Invalid request. Missing the 'locations' or 'path' parameter.")
    const spots = said.startsWith('enc:') ? decodedLine(said.slice(4)) : said.split('|').map(spotIn)
    if (!spots || spots.includes(null)) throw new OldNo('INVALID_REQUEST', "Invalid request. Invalid 'locations' parameter.")
    if (spots.length > 512) throw new OldNo('OVER_DAILY_LIMIT', 'Too many locations: 512 are allowed in one request.')
    const results = (spots as Spot[]).map(spot => {
      const site = nearest(spot)
      // "negative values denote … the depth of the ocean floor"
      return { elevation: site ? site.metres + Math.round(metresBetween(spot, site) / 10) / 100 : -1204.5, location: { lat: spot.latitude, lng: spot.longitude }, resolution: 9.543951988220215 }
    })
    return { status: 200, body: { results, status: 'OK' } }
  }
  function zoneAt({ query }: AppCall): Answer {
    const [spot, stamp] = [spotIn(query.get('location') ?? ''), query.get('timestamp')]
    if (!spot || stamp === null || !/^\d+$/.test(stamp)) throw new OldNo('INVALID_REQUEST', `Invalid request. Invalid '${spot ? 'timestamp' : 'location'}' parameter.`)
    const site = nearest(spot)
    // "The request was successful but no time zone data could be found … Confirm that the request is for a location on land"
    if (!site) return { status: 200, body: { status: 'ZERO_RESULTS' } }
    const { raw, dst } = offsetsOf(site.zone, Number(stamp) * 1000)
    const name = new Intl.DateTimeFormat(languageOf(query.get('language'), 'EN'), { timeZone: site.zone, timeZoneName: 'long' }).formatToParts(Number(stamp) * 1000).find(one => one.type === 'timeZoneName')!.value
    return { status: 200, body: { dstOffset: dst, rawOffset: raw, status: 'OK', timeZoneId: site.zone, timeZoneName: name } }
  }
  function picture(call: AppCall): Answer {
    const { query } = call
    const plain = (status: number, body: string): Answer => ({ status, headers: { 'content-type': 'text/plain; charset=UTF-8' }, body })
    const size = /^(\d+)x(\d+)$/.exec(query.get('size') ?? '')
    const scale = Number(query.get('scale') ?? 1)
    if (!size || Number(size[1]) < 1 || Number(size[2]) < 1 || ![1, 2].includes(scale)) return plain(400, `The Google Maps Platform server rejected your request. Invalid request. ${size ? "Invalid 'scale' parameter." : "Invalid or missing 'size' parameter."}`)
    const kind = query.get('maptype') ?? 'roadmap'
    if (!['roadmap', 'satellite', 'terrain', 'hybrid'].includes(kind)) return plain(400, "The Google Maps Platform server rejected your request. Invalid request. Invalid 'maptype' parameter.")
    // "Maps Static API URLs are restricted to 16384 characters in size"
    if (`https://maps.googleapis.com${call.path}?${query}`.length > 16_384) return plain(413, 'Your client issued a request that was too large.')
    let looked = 0
    const lost: string[] = []
    const spotOf = (text: string, what: string): Spot[] => {
      const spot = spotIn(text.replace(/\s/g, ''))
      if (spot) return [spot]
      const { sites: [site] } = ++looked > 15 ? { sites: [] } : sitesAt(text)
      if (!site) lost.push(what)
      return site ? [site] : []
    }
    const pins = query.getAll('markers').flatMap((one, index) => {
      const parts = one.split('|')
      const styles = parts.filter(part => /^(size|color|label|scale|anchor|icon):/.test(part))
      const label = styles.find(part => part.startsWith('label:'))?.slice(6).toUpperCase() ?? ''
      return parts.filter(part => !styles.includes(part) && part !== '').flatMap(part => spotOf(part, `marker ${index + 1}`)).map(({ latitude, longitude }) => ({ latitude, longitude, label }))
    })
    const line = query.getAll('path').flatMap(one => {
      const at = one.indexOf('enc:')
      const found = at < 0 ? [] : decodedLine(one.slice(at + 4))
      return found ?? (lost.push('path'), [])
    })
    const [centre, zoom] = [query.get('center'), query.get('zoom')]
    if (pins.length === 0 && line.length === 0 && lost.length === 0 && (centre === null || zoom === null)) return plain(400, "The Google Maps Platform server rejected your request. Invalid request. Missing the 'center' or 'zoom' parameter.")
    const middle = centre === null ? null : (spotOf(centre, 'center')[0] ?? null)
    const shown = pins.length + line.length > 0 || middle ? { pins, line, centre: middle } : { pins, line, centre: { latitude: 0, longitude: 0 } }
    // sizes above 640 are drawn with 640
    const bytes = mapPicture({ width: Math.min(640, Number(size[1])), height: Math.min(640, Number(size[2])), scale, ...shown, zoom: zoom === null ? null : Number(zoom), warning: lost.length > 0 })
    return { status: 200, headers: { 'content-type': 'image/png', ...(lost.length > 0 && { 'x-staticmap-api-warning': `Error geocoding: ${lost.join(', ')}` }) }, body: bytes }
  }

  function answer(call: AppCall): Answer {
    if (call.host === 'places.googleapis.com') {
      mayAsk(call, 'places', false)
      if (call.method === 'POST' && call.path === '/v1/places:searchText') return findPlaces(call)
      const one = partsOf(call.path, '/v1/places/{id}')
      if (call.method === 'GET' && one) return { status: 200, body: maskIn(call, PLACE)(placeShown(siteOf(one.id!), languageOf(call.query.get('languageCode'), 'EN'))) }
      throw new No(404, 'NOT_FOUND', 'Method not found.')
    }
    if (call.host === 'geocode.googleapis.com') {
      mayAsk(call, 'geocode', false)
      if (call.method !== 'GET') throw new No(404, 'NOT_FOUND', 'Method not found.')
      return geocode(call)
    }
    if (call.host === 'routes.googleapis.com') {
      mayAsk(call, 'routes', false)
      if (call.method === 'POST' && call.path === '/directions/v2:computeRoutes') return way(call)
      if (call.method === 'POST' && call.path === '/distanceMatrix/v2:computeRouteMatrix') return table(call)
      throw new No(404, 'NOT_FOUND', 'Method not found.')
    }
    const old = { '/maps/api/elevation/json': ['elevation', heights], '/maps/api/timezone/json': ['timezone', zoneAt], '/maps/api/staticmap': ['staticmap', picture] } as const
    const service = call.method === 'GET' ? old[call.path as keyof typeof old] : undefined
    if (!service) return { status: 404, headers: { 'content-type': 'text/html; charset=UTF-8' }, body: '<title>Error 404 (Not Found)!!1</title>' }
    mayAsk(call, service[0], true)
    return service[1](call)
  }
  function refused(error: unknown, call: Pick<AppCall, 'path'>): Answer {
    if (error instanceof No) return { status: error.status, body: error.body }
    if (!(error instanceof OldNo)) throw error
    // "An error image displayed instead of a map", or a text: with a status, because there is no JSON around it
    if (call.path === '/maps/api/staticmap') return { status: error.word === 'OVER_QUERY_LIMIT' ? 429 : 403, headers: { 'content-type': 'text/plain; charset=UTF-8' }, body: `The Google Maps Platform server rejected your request. ${error.message}` }
    return { status: 200, body: { ...(call.path.includes('elevation') && { results: [] }), ...(error.message !== '' && { [call.path.includes('timezone') ? 'errorMessage' : 'error_message']: error.message }), status: error.word } }
  }
  const isOldHost = (call: AppCall): boolean => call.host === 'maps.googleapis.com'
  const apiOf = (call: AppCall): Api => (call.host === 'places.googleapis.com' ? 'places' : call.host === 'geocode.googleapis.com' ? 'geocode' : call.host === 'routes.googleapis.com' ? 'routes' : call.path.includes('elevation') ? 'elevation' : call.path.includes('timezone') ? 'timezone' : 'staticmap')
  const keyIn = (input: Input): Key => {
    const of = textIn(input, 'key', 'mia')
    const key = [...keys.values()].find(one => one.of === of)
    if (!key) throw new BadCommand(`there is no key of ${of}: there is ${[...keys.values()].map(one => one.of).join(', ')}`)
    return key
  }
  const apiIn = (value: string): Api => {
    if (!Object.hasOwn(APIS, value)) throw new BadCommand(`there is no service ${value}: there is ${Object.keys(APIS).join(', ')}`)
    return value as Api
  }

  reset()
  return {
    name: 'google_maps',
    label: 'Google Maps: places, addresses, ways and maps',
    hosts: ['places.googleapis.com', 'geocode.googleapis.com', 'routes.googleapis.com', 'maps.googleapis.com'],
    handle(call) {
      try {
        return answer(call)
      } catch (error) {
        return refused(error, call)
      }
    },
    failure(kind, call) {
      const isOld = isOldHost(call)
      // no "Retry-After" is documented
      if (kind === 'limit_429') return refused(full(apiOf(call), isOld, 'per minute'), call)
      if (kind === 'error_500') return isOld ? { status: 500, body: { error_message: 'The request could not be processed due to a server error. The request may succeed if you try again.', status: 'UNKNOWN_ERROR' } } : { status: 500, body: new No(500, 'INTERNAL', 'Internal error encountered.').body }
      const key = keys.get((isOld ? call.query.get('key') : call.headers['x-goog-api-key']) ?? '')
      if (key) key.isOver = true
      return refused(isOld ? new OldNo('REQUEST_DENIED', 'The provided API key is invalid. ') : new No(400, 'INVALID_ARGUMENT', 'API key expired. Please renew the API key.', 'API_KEY_INVALID', { service: APIS[apiOf(call)].host }), call)
    },
    state: () => ({
      keys: [...keys.values()].map(({ of, apis, addresses, isOver }) => ({ of, apis, addresses, is_over: isOver })), switched_off: [...closed], is_paid: isPaid, day_left: dayLeft, questions: asked, elements_of_tables: elements,
      places: SITES.filter(one => one.kind === 'shop').slice(0, 12).map(one => ({ id: one.id, name: one.name, address: addressOf(one, 'en'), status: one.status, reached: one.reached })),
    }),
    signIns: () => ({ api: at('places.googleapis.com'), project: DEV_GOOGLE_MAPS.project, keys: Object.fromEntries([...keys.values()].map(one => [one.of, one.value])) }),
    guide: {
      follows: [`${DOCS}/places/web-service/text-search`, `${DOCS}/places/web-service/place-details`, `${DOCS}/geocoding/geocoding`, `${DOCS}/geocoding/reverse-geocoding`, `${DOCS}/routes/reference/rest/v2/TopLevel/computeRoutes`, `${DOCS}/routes/reference/rest/v2/TopLevel/computeRouteMatrix`, `${DOCS}/elevation/requests-elevation`, `${DOCS}/timezone/requests-timezone`, `${DOCS}/maps-static/start`, 'https://github.com/googleapis/googleapis/blob/master/google/api/error_reason.proto'],
      read: '2026-12-30',
      notPlayed: ['photos and reviews of places, searching near by, and suggestions while somebody writes', 'styles and other forms of a map, and a signature for its address', 'real roads: a way is the straight line and a third more, and the traffic follows the clock of the place', 'what Google charges'],
      refusals: [
        { what: 'A key that is not there or has ended', answer: '400 INVALID_ARGUMENT with API_KEY_INVALID; the older services 200 with REQUEST_DENIED', document: 'https://github.com/googleapis/googleapis/blob/master/google/api/error_reason.proto' },
        { what: 'A service that nobody has switched on, or that the key may not use', answer: '403 PERMISSION_DENIED with SERVICE_DISABLED or API_KEY_SERVICE_BLOCKED', document: 'https://github.com/googleapis/googleapis/blob/master/google/api/error_reason.proto' },
        { what: 'A key that is held to other addresses', answer: '403 with API_KEY_IP_ADDRESS_BLOCKED', document: 'https://developers.google.com/maps/api-security-best-practices' },
        { what: 'A question about places or ways without a field mask, with a space in it, or with a field that there is not', answer: '400 INVALID_ARGUMENT', document: `${DOCS}/routes/choose_fields` },
        { what: 'A radius above 50,000 metres, and the next page of another question', answer: '400', document: `${DOCS}/places/web-service/text-search` },
        { what: 'The number of a place that is no longer there', answer: '404 NOT_FOUND', document: `${DOCS}/places/web-service/place-id` },
        { what: 'A time to leave that is over, a time to be there without a train, more than 25 stops, stops by train', answer: '400', document: `${DOCS}/routes/reference/rest/v2/TopLevel/computeRoutes` },
        { what: 'A table with more than 625 ways, or 100 by train, or more than 50 addresses and numbers of places', answer: '400', document: `${DOCS}/routes/reference/rest/v2/TopLevel/computeRouteMatrix` },
        { what: 'The time zone of a spot in the sea', answer: '200 with ZERO_RESULTS', document: `${DOCS}/timezone/requests-timezone` },
        { what: 'A map with a place that Google does not find', answer: '200 with a picture and X-Staticmap-API-Warning', document: `${DOCS}/maps-static/error-messages` },
        { what: 'Too many questions in a minute, or in a day', answer: '429 RESOURCE_EXHAUSTED without Retry-After; the older services 200 with OVER_QUERY_LIMIT', document: `${DOCS}/places/web-service/usage-and-billing` },
      ],
    },
    commands: {
      switch_off: {
        takes: '{ api, on? } nobody has switched on this service for the project: places, geocode, routes, staticmap, elevation or timezone. With on: true it is there again',
        run(input) {
          onlyFields(input, 'api', 'on')
          const api = apiIn(textIn(input, 'api'))
          if (input.on === true) closed.delete(api)
          else closed.add(api)
          return { switched_off: [...closed] }
        },
      },
      hold_key: {
        takes: '{ key?, apis?, addresses? } the key takes only these services, or only calls from these addresses of the internet: { "key": "mia", "apis": ["places"] }. Without both it takes everything',
        run(input) {
          onlyFields(input, 'key', 'apis', 'addresses')
          const key = keyIn(input)
          key.apis = Array.isArray(input.apis) ? input.apis.map(one => apiIn(String(one))) : null
          key.addresses = Array.isArray(input.addresses) ? input.addresses.map(String) : null
          return { key: key.of, apis: key.apis, addresses: key.addresses }
        },
      },
      end_key: { takes: '{ key? } somebody deletes the key', run(input) { onlyFields(input, 'key'); keyIn(input).isOver = true; return { ended: true } } },
      pay: { takes: '{ paid } false: nobody pays for the project any more', run(input) { onlyFields(input, 'paid'); isPaid = input.paid !== false; return { is_paid: isPaid } } },
      traffic: { takes: '{ known } false: Google does not know how full the roads are, and gives the times without it', run(input) { onlyFields(input, 'known'); knowsTraffic = input.known !== false; return { knows_traffic: knowsTraffic } } },
      day: {
        takes: '{ api, left } so many questions to this service are left for today: { "api": "routes", "left": 0 }. Without left, there is no such limit',
        run(input) {
          onlyFields(input, 'api', 'left')
          const api = apiIn(textIn(input, 'api'))
          if (input.left === undefined) delete dayLeft[api]
          else dayLeft[api] = Number(input.left)
          return { day_left: dayLeft }
        },
      },
    },
    reset,
  }
}
