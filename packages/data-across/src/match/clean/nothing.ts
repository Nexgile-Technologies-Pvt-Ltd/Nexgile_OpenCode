/** What people type into a field that has to be filled, and dates that stand for "nobody knows". It counts as empty. Pure. */
import { even } from './letters.ts'

const NOTHING: ReadonlySet<string> = new Set(['', 'unknown', 'unbekannt', 'inconnu', 'inconnue', 'nieznany', 'nieznana', 'nieznane', 'brak', 'keine', 'kein', 'keine angabe', 'k a', 'ohne', 'aucun', 'aucune', 'none', 'null', 'nil', 'nan', 'undefined', 'n a', 'na', 'n d', 'nd', 'tbd', 'tba', 'not provided', 'not available', 'not known', 'nicht bekannt', 'non renseigne', 'nie dotyczy', 'dummy', 'asdf', 'qwertz', 'qwerty', 'test', 'same', 'siehe oben', 'see above', 'xxx', 'xx', 'x', 'privat', 'private', 'default', 'anonymous', 'anonym', 'gast', 'guest', 'to be deleted', 'geloescht', 'gelöscht', 'deleted', 'supprime', 'usuniety'])
/** "Test customer 3", "Testfirma GmbH": made to try something. One digit at a time, so that a row of them can be read in one way alone and takes no time. */
const TRIED = /^(?:(?:test|tests|testing|demo|dummy|beispiel|sample|example|muster)(?:\s*(?:test|kunde|kunden|kundin|firma|customer|client|company|user|account|konto|klient|gmbh|ltd|inc|ag|name|entry|eintrag|\d))*)$/u

export function isNothing(text: string): boolean {
  const said = even(text).replace(/[^\p{L}\p{N}]+/gu, ' ').trim()
  return NOTHING.has(said) || TRIED.test(said) || /^(.)\1{3,}$/u.test(said.replaceAll(' ', '')) || /^0+$/.test(said)
}

const MONTHS = 12
const day = (year: number, month: number, date: number): string | null => {
  if (month < 1 || month > MONTHS || date < 1 || date > new Date(Date.UTC(year, month, 0)).getUTCDate()) return null
  return `${String(year).padStart(4, '0')}-${String(month).padStart(2, '0')}-${String(date).padStart(2, '0')}`
}
/**
 * A day of birth as `YYYY-MM-DD`. "31.12.1970", "1970-12-31", "12/31/1970". When month and day could be each other, the day stands first as in Europe; whoever compares two
 * knows that they can be swapped. Null: none, or one that a system writes when nobody knows it (1900, 1970-01-01, 9999).
 */
export function cleanDay(text: string): string | null {
  const said = even(text).trim()
  const iso = /^(\d{4})-?(\d{2})-?(\d{2})(?:[t\s].*)?$/.exec(said)
  const other = iso ? null : /^(\d{1,2})[./\s-](\d{1,2})[./\s-](\d{4})(?:\s.*)?$/.exec(said)
  const found = iso ? day(Number(iso[1]), Number(iso[2]), Number(iso[3])) : other ? (day(Number(other[3]), Number(other[2]), Number(other[1])) ?? day(Number(other[3]), Number(other[1]), Number(other[2]))) : null
  if (found === null || found <= '1900-01-02' || found === '1901-01-01' || found === '1970-01-01' || found >= '2100') return null
  return found
}

/** The number of a company for its taxes, or another one that somebody gave it: letters and digits, without the letters of its country and without zeros in front. `C-004971` and `c4971` are one. */
export function cleanNumber(text: string): string | null {
  const said = even(text).replace(/[^\p{L}\p{N}]+/gu, '').replace(/^[a-z]{2}(?=\d{5})/u, '').replace(/^([a-z]*)0+(?=\d)/u, '$1')
  return said.length < 4 || !/\d/.test(said) || /^(.)\1+$/u.test(said) || '1234567890'.startsWith(said) ? null : said
}
