/** What the card "Search in the web" asks and shows (APP-4, docs/agents/web.md): each try goes the way of every call of a package, in an area and with a connection for tests. */
import type { Answer } from '../../api/client.ts'
import type { Where } from '../where.ts'

export type Search = NonNullable<Where['searches']>[number]
export type Finds = Search['finds'][number]
/** What is tried: a search for something, or a question that the service answers itself. */
export type Tried = Finds | 'answer'
export type Look = Answer<'connections.tries.look'>

export const SINCE = ['day', 'week', 'month', 'year'] as const

/** The two letters of every country (ISO 3166-1). The browser knows their names in each language. */
const COUNTRIES =
  'AD AE AF AG AI AL AM AO AQ AR AS AT AU AW AX AZ BA BB BD BE BF BG BH BI BJ BL BM BN BO BQ BR BS BT BV BW BY BZ CA CC CD CF CG CH CI CK CL CM CN CO CR CU CV CW CX CY CZ DE DJ DK DM DO DZ EC EE EG EH ER ES ET FI FJ FK FM FO FR GA GB GD GE GF GG GH GI GL GM GN GP GQ GR GS GT GU GW GY HK HM HN HR HT HU ID IE IL IM IN IO IQ IR IS IT JE JM JO JP KE KG KH KI KM KN KP KR KW KY KZ LA LB LC LI LK LR LS LT LU LV LY MA MC MD ME MF MG MH MK ML MM MN MO MP MQ MR MS MT MU MV MW MX MY MZ NA NC NE NF NG NI NL NO NP NR NU NZ OM PA PE PF PG PH PK PL PM PN PR PS PT PW PY QA RE RO RS RU RW SA SB SC SD SE SG SH SI SJ SK SL SM SN SO SR SS ST SV SX SY SZ TC TD TF TG TH TJ TK TL TM TN TO TR TT TV TW TZ UA UG UM US UY UZ VA VC VE VG VI VN VU WF WS YE YT ZA ZM ZW'
export function countriesIn(language: string): ReadonlyArray<{ id: string; name: string }> {
  const names = new Intl.DisplayNames(language, { type: 'region' })
  return COUNTRIES.split(' ').map((id) => ({ id, name: names.of(id) ?? id })).sort((a, b) => a.name.localeCompare(b.name, language))
}
export const countryIn = (language: string, id: string): string => new Intl.DisplayNames(language, { type: 'region' }).of(id) ?? id

export interface Asked { words: string; country: string; since: string }
/** For the route: an empty choice is left out, and then the settings of the connection say it. */
export const inputOf = (tried: Tried, { words, country, since }: Asked): Record<string, unknown> => ({
  [tried === 'answer' ? 'question' : 'words']: words.trim(),
  ...(country !== '' && { country }),
  ...(since !== '' && { since }),
})

/** One thing that was found, as far as the service says something of it. What comes from outside can have any shape. */
export interface Found { title: string; address: string; site: string; day: string | null; about: string | null }
const text = (value: unknown): string | null => (typeof value === 'string' && value.trim() !== '' ? value : null)
export const siteOf = (address: string): string => (URL.canParse(address) ? new URL(address).hostname : address)

export function foundIn(value: unknown): Found[] {
  if (!Array.isArray(value)) return []
  return value.flatMap((one): Found[] => {
    if (typeof one !== 'object' || one === null) return []
    const { title, address, changed_at: day, by, length, width, height } = one as Record<string, unknown>
    const at = text(address)
    if (at === null) return []
    const size = typeof width === 'number' && typeof height === 'number' ? `${width} × ${height}` : null
    return [{ title: text(title) ?? at, address: at, site: siteOf(at), day: text(day), about: [text(by), text(length), size].filter((part) => part !== null).join(' · ') || null }]
  })
}

export interface Written { answer: string; sources: ReadonlyArray<Found & { number: number }> }
export function writtenIn(value: unknown): Written | null {
  if (typeof value !== 'object' || value === null) return null
  const { answer, sources } = value as Record<string, unknown>
  const said = text(answer)
  if (said === null) return null
  const listed = Array.isArray(sources) ? sources : []
  return {
    answer: said,
    sources: listed.flatMap((one) => {
      const number = (one as { number?: unknown } | null)?.number
      const [found] = foundIn([one])
      return found && typeof number === 'number' ? [{ ...found, number }] : []
    }),
  }
}

/** The answer in pieces: its words, and the numbers in it that lead to a source. `[7]` without a source stays what it is. */
export function piecesOf({ answer, sources }: Written): ReadonlyArray<string | Written['sources'][number]> {
  return answer.split(/(\[\d{1,3}\])/).filter((piece) => piece !== '').map((piece) => sources.find(({ number }) => piece === `[${number}]`) ?? piece)
}
