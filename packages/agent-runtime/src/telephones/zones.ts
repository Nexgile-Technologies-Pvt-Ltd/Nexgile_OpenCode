/** In which country a clock hangs: an area says its time zone, and most often that says where its people are. */
import { COUNTRIES_WITH_PHONES } from '@nexgile/agent-spec/telephones'

/** What the time zones of a country are called by now. The list that comes with this program has the names from before. */
const BEFORE: Readonly<Record<string, string>> = {
  'Africa/Asmara': 'Africa/Asmera', 'America/Argentina/Buenos_Aires': 'America/Buenos_Aires', 'America/Argentina/Cordoba': 'America/Cordoba', 'America/Argentina/Mendoza': 'America/Mendoza',
  'America/Atikokan': 'America/Coral_Harbour', 'America/Indiana/Indianapolis': 'America/Indianapolis', 'America/Kentucky/Louisville': 'America/Louisville', 'America/Nuuk': 'America/Godthab',
  'Asia/Ho_Chi_Minh': 'Asia/Saigon', 'Asia/Kathmandu': 'Asia/Katmandu', 'Asia/Kolkata': 'Asia/Calcutta', 'Asia/Yangon': 'Asia/Rangoon', 'Atlantic/Faroe': 'Atlantic/Faeroe', 'Europe/Kyiv': 'Europe/Kiev',
  'Pacific/Chuuk': 'Pacific/Truk', 'Pacific/Pohnpei': 'Pacific/Ponape',
}

let countries: ReadonlyMap<string, string> | null = null
function countriesByZone(): ReadonlyMap<string, string> {
  if (countries) return countries
  const all = new Map<string, string>()
  for (const country of COUNTRIES_WITH_PHONES) {
    const place = new Intl.Locale(`und-${country}`) as Intl.Locale & { getTimeZones?(): string[] | undefined; timeZones?: string[] }
    for (const zone of place.getTimeZones?.() ?? place.timeZones ?? []) if (!all.has(zone)) all.set(zone, country)
  }
  return (countries = all)
}

/** By ISO 3166. Null: it is the clock of no country, such as UTC. */
export const countryOfZone = (timeZone: string): string | null => countriesByZone().get(timeZone) ?? countriesByZone().get(BEFORE[timeZone] ?? '') ?? null
