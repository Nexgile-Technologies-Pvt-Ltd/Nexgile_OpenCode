import { expect, test } from 'bun:test'
import { allPlaces, placeOfPhone } from '../places.ts'

const WINTER = Date.UTC(2027, 0, 15, 12)
const SUMMER = Date.UTC(2027, 6, 15, 12)
/** In minutes ahead of UTC. */
function ahead(timeZone: string, at: number): number {
  const parts = Object.fromEntries(new Intl.DateTimeFormat('en-US', { timeZone, hourCycle: 'h23', year: 'numeric', month: 'numeric', day: 'numeric', hour: 'numeric', minute: 'numeric' }).formatToParts(at).map(({ type, value }) => [type, Number(value)]))
  return (Date.UTC(parts.year!, parts.month! - 1, parts.day!, parts.hour!, parts.minute!) - at) / 60_000
}
const spanOf = (zones: readonly string[], at: number): [number, number] => {
  const all = zones.map((zone) => ahead(zone, at))
  return [Math.min(...all), Math.max(...all)]
}

/** Left out on purpose: few people live there, or nobody, or the country itself goes by another clock. */
const LEFT_OUT: Readonly<Record<string, readonly string[]>> = {
  // the islands that belong to them have codes of their own, or some hundred people
  US: ['Pacific/Honolulu', 'America/Adak', 'America/Anchorage', 'America/Juneau', 'America/Sitka', 'America/Nome', 'America/Yakutat', 'America/Metlakatla'],
  CA: ['America/St_Johns'],
  AU: ['Australia/Lord_Howe', 'Antarctica/Macquarie', 'Australia/Eucla'],
  BR: ['America/Noronha'],
  CL: ['Pacific/Easter'],
  EC: ['Pacific/Galapagos'],
  GL: ['America/Thule', 'America/Scoresbysund', 'America/Danmarkshavn'],
  KI: ['Pacific/Kiritimati', 'Pacific/Enderbury', 'Pacific/Kanton'],
  NZ: ['Pacific/Chatham'],
  PF: ['Pacific/Marquesas', 'Pacific/Gambier'],
  // all of China goes by the clock of Beijing
  CN: ['Asia/Urumqi'],
  // its telephones have numbers with the 7 today
  UA: ['Europe/Simferopol'],
}

test('each country has the clocks of all its people: nothing of it lies further to the west or to the east', () => {
  const byCountry = Map.groupBy(allPlaces().values(), ({ country }) => country)
  const wrong: string[] = []
  for (const [country, places] of byCountry) {
    if (country === 'XK') continue
    const known = (new Intl.Locale(`und-${country}`) as unknown as { getTimeZones(): string[] }).getTimeZones().filter((zone) => !(LEFT_OUT[country] ?? []).includes(zone))
    for (const place of new Set(places)) {
      // these have clocks of their own in their own digits
      if (['America/Anchorage', 'Pacific/Honolulu', 'America/St_Johns'].includes(place.zones[0]!) || (country === 'RE' && place.zones.length === 2)) continue
      for (const at of [WINTER, SUMMER]) if (spanOf(place.zones, at).join() !== spanOf(known, at).join()) wrong.push(`${country}: ${place.zones.join(' ')} are ${spanOf(place.zones, at).join('..')}, and ${known.join(' ')} ${spanOf(known, at).join('..')}`)
    }
  }
  expect(wrong).toEqual([])
})

test('the first digits say the country, and the longest that fit', () => {
  const of = (digits: string) => { const place = placeOfPhone(digits); return place && `${place.country} ${place.zones.join(' ')}` }
  expect(of('491701234567')).toBe('DE Europe/Berlin')
  expect(of('81312345678')).toBe('JP Asia/Tokyo')
  expect(of('12125550123')).toBe('US America/New_York America/Los_Angeles')
  expect(of('18085550123')).toBe('US Pacific/Honolulu')
  expect(of('14165550123')).toBe('CA America/Toronto America/Vancouver America/Halifax')
  expect(of('17095550123')).toBe('CA America/St_Johns')
  expect(of('18765550123')).toBe('JM America/Jamaica')
  expect(of('77011234567')).toBe('KZ Asia/Almaty')
  expect(of('79161234567')).toBe('RU Europe/Moscow Europe/Kaliningrad Asia/Kamchatka')
  expect(of('38344123456')).toBe('XK Europe/Belgrade')
  // Iridium, and no country at all
  expect(of('881612345678')).toBeNull()
  expect(of('999123456')).toBeNull()
  expect(of('')).toBeNull()
})
