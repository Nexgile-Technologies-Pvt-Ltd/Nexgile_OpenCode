/** A telephone number, whichever way somebody wrote it: `+49 (0)170 123 45 67`, `0049 170/1234567` and `0170 1234567`. */

/** Countries whose number for calls has one or two digits. All others have three. */
const SHORT_COUNTRY = /^(?:1|7|2[07]|3[0-469]|4[013-9]|5[1-8]|6[0-6]|8[1246]|9[0-58])/

export interface PhoneNumber {
  /** Null: it was written without one. */
  country: string | null
  /** The number inside the country, without the zero in front. */
  national: string
  /** A zero stood in front of it. */
  hasZero: boolean
}

/** In Italy, San Marino and the Vatican a zero in front is a part of the number, also from abroad. */
const KEEPS_ZERO = new Set(['39', '378', '379'])
/** Where nobody dials a zero before a number of the own country (ITU-T E.164, national prefixes). */
const WITHOUT_ZERO = new Set(['1', '7', '30', '34', '36', '45', '47', '48', '65', '350', '351', '352', '354', '356', '357', '370', '371', '372', '377', '420', '852', '853', '965', '968', '973', '974'])

export function phoneOf(value: string): PhoneNumber {
  const text = value.normalize('NFKC').trim()
  const digits = text.replace(/\(0\)/, '').replace(/\D/g, '')
  const abroad = text.startsWith('+') || text.startsWith('(+') ? digits : digits.startsWith('00') ? digits.slice(2) : null
  const country = abroad === null ? null : (SHORT_COUNTRY.exec(abroad)?.[0] ?? abroad.slice(0, 3))
  const rest = abroad === null ? digits : abroad.slice(country!.length)
  return { country, national: rest.replace(/^0/, ''), hasZero: rest.startsWith('0') }
}

/** As somebody dials it in its own country. */
export const inland = ({ country, national, hasZero }: PhoneNumber): string =>
  country !== null && (WITHOUT_ZERO.has(country) || (KEEPS_ZERO.has(country) && !hasZero)) ? national : `0${national}`
/** Behind the number of the country. */
export const fromAbroad = ({ country, national, hasZero }: PhoneNumber): string => `${country ?? ''}${country !== null && KEEPS_ZERO.has(country) && hasZero ? '0' : ''}${national}`
