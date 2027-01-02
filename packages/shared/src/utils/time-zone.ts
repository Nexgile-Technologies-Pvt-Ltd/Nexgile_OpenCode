/**
 * Time zone names as a person reads them (WEB-12 step 10). `Intl` keeps CLDR's stable identifiers, which for a few
 * zones are names the IANA database has since replaced: Chromium, WebKit and Electron answer `Asia/Calcutta` in
 * Kolkata. Both names work everywhere (`Intl`, Node, the runner's `TZ`); what is shown or stored uses the current one.
 */

/** Old name to current name, for the zones `Intl` still answers with the old one. */
const RENAMED_ZONES: Readonly<Record<string, string>> = {
  'Africa/Asmera': 'Africa/Asmara',
  'America/Buenos_Aires': 'America/Argentina/Buenos_Aires',
  'America/Catamarca': 'America/Argentina/Catamarca',
  'America/Coral_Harbour': 'America/Atikokan',
  'America/Cordoba': 'America/Argentina/Cordoba',
  'America/Godthab': 'America/Nuuk',
  'America/Indianapolis': 'America/Indiana/Indianapolis',
  'America/Jujuy': 'America/Argentina/Jujuy',
  'America/Louisville': 'America/Kentucky/Louisville',
  'America/Mendoza': 'America/Argentina/Mendoza',
  'Asia/Calcutta': 'Asia/Kolkata',
  'Asia/Katmandu': 'Asia/Kathmandu',
  'Asia/Rangoon': 'Asia/Yangon',
  'Asia/Saigon': 'Asia/Ho_Chi_Minh',
  'Atlantic/Faeroe': 'Atlantic/Faroe',
  'Europe/Kiev': 'Europe/Kyiv',
  'Pacific/Enderbury': 'Pacific/Kanton',
  'Pacific/Ponape': 'Pacific/Pohnpei',
  'Pacific/Truk': 'Pacific/Chuuk',
}

/** A zone's current IANA name: `Asia/Kolkata` for `Asia/Calcutta`; any other name as it is. */
export function currentZoneName(zone: string): string {
  return RENAMED_ZONES[zone] ?? zone
}

/** This machine's (or browser's) IANA time zone by its current name, or null when `Intl` names none. */
export function localTimeZone(): string | null {
  try {
    const zone = Intl.DateTimeFormat().resolvedOptions().timeZone
    return zone ? currentZoneName(zone) : null
  } catch {
    return null
  }
}

/** A zone by its current name, or null for what no clock knows: whatever somebody else sent. */
export function knownTimeZone(name: unknown): string | null {
  if (typeof name !== 'string' || !/^[A-Za-z][A-Za-z0-9_+\-/]{0,63}$/.test(name)) return null
  try {
    new Intl.DateTimeFormat('en', { timeZone: name })
    return currentZoneName(name)
  } catch {
    return null
  }
}
