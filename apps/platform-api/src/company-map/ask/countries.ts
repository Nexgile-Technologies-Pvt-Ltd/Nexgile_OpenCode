/**
 * The countries that somebody names in a question. "What did we sell in Poland this year?" was counted for the sales office East, and no word on the card said so (#2481). A program knows the names of
 * the countries in every language of the app, and sees whether a query has one of them.
 */
import type { TableNames } from '../across/told.ts'

const CODES = 'AD AE AF AG AL AM AO AR AT AU AZ BA BB BD BE BF BG BH BI BJ BN BO BR BS BT BW BY BZ CA CD CF CG CH CI CL CM CN CO CR CU CV CY CZ DE DJ DK DM DO DZ EC EE EG ER ES ET FI FJ FM FR GA GB GD GE GH GM GN GQ GR GT GW GY HK HN HR HT HU ID IE IL IN IQ IR IS IT JM JO JP KE KG KH KI KM KN KP KR KW KZ LA LB LC LI LK LR LS LT LU LV LY MA MC MD ME MG MH MK ML MM MN MR MT MU MV MW MX MY MZ NA NE NG NI NL NO NP NR NZ OM PA PE PG PH PK PL PS PT PW PY QA RO RS RU RW SA SB SC SD SE SG SI SK SL SM SN SO SR SS ST SV SY SZ TD TG TH TJ TL TM TN TO TR TT TV TW TZ UA UG US UY UZ VC VE VN VU WS XK YE ZA ZM ZW'.split(' ')
const LANGUAGES = ['en', 'de', 'fr', 'es', 'es-MX', 'it', 'pt', 'pt-PT', 'nl', 'pl', 'ja', 'ko', 'zh-Hans', 'hi', 'ar']
/** What people call them where the names of `Intl` are longer or older ones, in the words of `plain`. */
const ALSO: Readonly<Record<string, readonly string[]>> = {
  GB: ['vereinigten königreich', 'uk', 'great britain', 'britain', 'england', 'grossbritannien', 'gbr', 'grande-bretagne', 'angleterre', 'gran bretana', 'inglaterra', 'gran bretagna', 'inghilterra', 'gra-bretanha', 'groot-brittannie', 'engeland', 'イギリス', '英国', 'ब्रिटेन', 'इंग्लैंड', 'यूके', 'بريطانيا', 'إنجلترا', 'انجلترا', 'إنكلترا'],
  US: ['vereinigten staaten', 'usa', 'united states of america', 'u.s.', 'u.s.a.', 'etats-unis', 'eeuu', 'ee. uu.', 'ee.uu.', 'amerika', 'アメリカ', '米国', 'अमेरिका', 'यूएसए', 'أمريكا', 'امريكا', 'أميركا', 'الولايات المتحدة الأمريكية'],
  NL: ['niederlanden', 'holland', 'hollande', 'holanda', 'olanda', 'the netherlands', 'nld'], CZ: ['tschechischen republik', 'czech republic', 'tschechische republik', 'tschechei', 'republique tcheque', 'republica checa', 'republica tcheca', 'repubblica ceca', 'cze'],
  AE: ['uae', 'the emirates', 'den emiraten', 'emirati arabi', 'emirats', 'emiratos arabes', 'emirados arabes', '阿联酋', 'यूएई', 'الإمارات', 'الامارات'], SA: ['السعودية', 'サウジ', '沙特', 'सऊदी'], KR: ['korea', 'coree', 'corea', 'coreia', '한국', '南韩', 'कोरिया', 'كوريا'], TR: ['turkey', '터키', 'तुर्की'],
  AU: ['호주', '豪州'], ZA: ['남아공'], HK: ['hong kong', 'hongkong', '香港', '홍콩', 'हांगकांग', 'हॉन्ग कॉन्ग', 'هونغ كونغ'], BA: ['bosnia', 'bosnien', 'bosnie'], MK: ['macedonia', 'mazedonien', 'macedoine'], BY: ['weissrussland'], CI: ['ivory coast'], MD: ['moldawien'],
  DE: ['deu', 'ger', 'brd'], CH: ['che'], AT: ['aut'], ES: ['esp'], SE: ['swe'], DK: ['dnk'], PT: ['prt'], IE: ['irl'], PL: ['pol'],
}
/** These short ones are names in a question too. The other codes of two and three letters are words of some language, such as "in", "it" and "che". */
const SHORT_NAMES = new Set(['uk', 'usa', 'uae', 'u.s.', 'u.s.a.', 'eeuu', 'مصر'])
/** Countries only with a capital letter: "us" and "turkey" are words. A dollar is no country, and who writes all in capitals may mean "us". */
const WITH_CAPITAL: ReadonlyArray<readonly [RegExp, string]> = [[/(?<![\p{L}\p{N}.])US(?![\p{L}\p{N}$]|[- ]?(?:\$|[Dd]ollar))/u, 'US'], [/(?<!\p{L})Turkey(?!\p{L})/u, 'TR'], [/(?<!\p{L})Chili(?!\p{L})/u, 'CL']]
/** Names that are more often a word: "indie labels" (India in Polish), "chili", and in Arabic "financial" and "diameter". */
const WORDS = new Set(['turkey', 'chili', 'indie', 'مالي', 'قطر'])

const plain = (text: string): string => text.normalize('NFD').replace(/(?<=\p{Script=Latin})\p{M}+/gu, '').normalize('NFC').toLowerCase().replaceAll('ß', 'ss').replaceAll('ł', 'l').replaceAll('’', "'").replace(/\s+/g, ' ').trim()
const SPACED = /[\p{Script=Latin}\p{Script=Devanagari}\p{Script=Arabic}]/u

const spaced = (name: string): string => name.replace(/[-\s]+/g, ' ')
/**
 * How a name stands in a question. Arabic joins "in", "and" and "for" to it. In Japanese "タイ" begins the words for a type and for a tyre, in Korean "수단" and "인도" are also a means of payment and a
 * delivery, and "日本円" is money.
 */
function inQuestion(name: string): string {
  const own = RegExp.escape(name)
  if (/\p{Script=Arabic}/u.test(name)) return `(?<![\\p{L}\\p{M}\\p{N}])(?:[وبلفك]?${own}${name.startsWith('ال') ? `|[وف]?لل${RegExp.escape(name.slice(2))}` : ''})(?![\\p{L}\\p{M}\\p{N}])`
  if (SPACED.test(name)) return `(?<![\\p{L}\\p{M}\\p{N}])${own}(?![\\p{L}\\p{M}\\p{N}])`
  if (/^[\p{Script=Katakana}ー・]+$/u.test(name)) return `(?<![\\p{Script=Katakana}ー])${own}(?![\\p{Script=Katakana}ー])`
  if (/^\p{Script=Hangul}/u.test(name)) return `(?<!\\p{Script=Hangul})${own}${name === '수단' ? '(?=에서|산)' : name === '인도' ? '(?!일|받|\\s?(?:날짜|기준|기한|예정|완료|조건|지연|장소))' : ''}`
  return `${own}(?![円元语語盾文]|地方)`
}

interface Names { /** What the country is called, and its codes. */ of: ReadonlyMap<string, ReadonlySet<string>>; /** Every name that can stand in a question. */ pattern: RegExp; codeOf: ReadonlyMap<string, string> }
let made: Names | null = null
function namesOfCountries(): Names {
  if (made) return made
  const of = new Map(CODES.map((code) => [code, new Set([code.toLowerCase(), ...(ALSO[code] ?? []).map(plain)])]))
  for (const language of LANGUAGES) {
    const names = new Intl.DisplayNames([language], { type: 'region', fallback: 'none' })
    for (const code of CODES) { const name = names.of(code); if (name !== undefined) of.get(code)!.add(plain(name)) }
  }
  const codeOf = new Map([...of].flatMap(([code, names]) => [...names].filter((name) => !WORDS.has(name) && (SHORT_NAMES.has(name) || name.length >= 4 || !SPACED.test(name))).map((name) => [spaced(name), code] as const)))
  // the longest first: Indonesia is not India, also where no space stands between two words
  const all = [...codeOf.keys()].toSorted((a, b) => b.length - a.length).map(inQuestion)
  return (made = { of, pattern: new RegExp(all.join('|'), 'gu'), codeOf })
}

const IN_ENGLISH = new Intl.DisplayNames(['en'], { type: 'region' })
/** The countries in a question: the code of each, and its name for a model. */
export function countriesIn(question: string): Array<{ name: string; code: string }> {
  const { pattern, codeOf } = namesOfCountries()
  // "وفرنسا" is "and France", and "للسعودية" is "for Saudi Arabia"
  const codeIn = (said: string): string => codeOf.get(said) ?? codeOf.get(said.slice(1)) ?? codeOf.get(said.replace(/^[وف]?لل/, 'ال'))!
  const isLoud = !/\p{Ll}/u.test(question) && (question.match(/\p{Lu}{2,}/gu) ?? []).length > 1
  return [...new Set([...[...spaced(plain(question)).matchAll(pattern)].map(([said]) => codeIn(said)), ...WITH_CAPITAL.flatMap(([name, code]) => (!isLoud && name.test(question) ? [code] : []))])].map((code) => ({ code, name: IN_ENGLISH.of(code)! }))
}
/** Whether a query takes this country: by a code or a name of it in any language, also the beginning of one (`LIKE 'Pol%'`). `lines`: what the map says of the numbers in the query. */
export function hasCountry(code: string, query: string, lines: readonly string[] = []): boolean {
  const names = namesOfCountries().of.get(code)
  if (!names) return false
  const values = [...query.matchAll(/'((?:[^']|'')*)'/g)].map(([, value]) => plain(value!.replace(/[%_]/g, ' ')))
  return values.some((value) => names.has(value) || (value.length >= 3 && [...names].some((name) => name.startsWith(value)))) || lines.some((line) => countriesIn(line).some((one) => one.code === code))
}

const CALLED_COUNTRY = /(?<!\p{L})(?:countr(?:y|ies)|land|staat|nation|pays|pa[ií]s|paese)(?!\p{L})|国|국가|देश|دولة|بلد/iu
/**
 * Where the map says in which country something is: the first column that is called so. `told`: the lines of the map that the model was given, `tables`: what stands there, so that a part of a thing is
 * asked as the thing, to which the links lead. Null: it has none, or the question names no country.
 */
export function countryInMap(told: string, tables: ReadonlyArray<Pick<TableNames, 'name' | 'parts'>>, question: string): { country: string; code: string; table: string; column: string } | null {
  const [meant] = countriesIn(question)
  if (!meant) return null
  let table: string | null = null
  for (const line of told.split('\n')) {
    table = /^## ([\p{L}\p{N}_]+):/u.exec(line)?.[1] ?? table
    const [, column, title] = /^- ([\p{L}\p{N}_]+) \(text[^)]*\): ([^.]{1,200})/u.exec(line) ?? []
    if (table !== null && column !== undefined && [column.replaceAll('_', ' '), title!].some((name) => CALLED_COUNTRY.test(name))) return { country: meant.name, code: meant.code, table: tables.find(({ parts }) => parts.includes(table!))?.name ?? table, column }
  }
  return null
}

/** "Our French customers", "belgische Kunden": the languages of a country, whose names are those of its people as well, and the beginnings of words that have nothing of either. */
const SPOKEN: Readonly<Record<string, readonly string[]>> = {
  AT: [], AE: ['ar'], BR: [], CA: [], CH: ['swiss', 'suiss'], CN: ['zh'], CZ: ['cs'], DE: ['de'], DK: ['da'], ES: ['es'], FI: ['fi'], FR: ['fr'], GB: ['en', 'brit'], GR: ['el'], HU: ['hu'], IE: ['ga'], IL: ['he', 'israel'], IN: ['hi', 'indi'], IT: ['it'], JP: ['ja'], KR: ['ko'], NL: ['nl'], NO: ['nb', 'no'],
  PL: ['pl'], PT: ['pt'], RO: ['ro'], RU: ['ru'], SE: ['sv'], TR: ['tr'], UA: ['uk'], US: ['america', 'amerika', 'amerik', 'ameriq'],
}
/** Whether the words speak of the country without its name. Rather once too often: it only keeps somebody from being asked. */
function speaksOf(code: string, said: string): boolean {
  const words = plain(said).match(/[\p{L}\p{M}]{4,}/gu) ?? []
  const own = [...(namesOfCountries().of.get(code) ?? [])].filter((name) => name.length >= 5).map((name) => name.slice(0, Math.max(4, name.length - 3)))
  const people = (SPOKEN[code] ?? []).flatMap((one) => (one.length > 2 ? [one] : LANGUAGES.flatMap((language) => { const name = new Intl.DisplayNames([language], { type: 'language', fallback: 'none' }).of(one); return name === undefined ? [] : [plain(name).slice(0, Math.max(4, plain(name).length - 1))] })))
  return words.some((word) => [...own, ...people].some((begin) => word.startsWith(begin)))
}

/** `country = 'FR'`, `c.land IN ('FR', 'DE')`: a column that is called after countries, and what it is to be. */
const A_COUNTRY = /(?<![\p{L}\p{N}_])"?[\p{L}\p{N}_]*(?:countr|nation|land|staat|pays|pa[ií]s|paese)[\p{L}\p{N}_]*"?\s*(?:=\s*('(?:[^']|'')*')|in\s*\(((?:\s*'(?:[^']|'')*'\s*,?)+)\))/giu
/**
 * The country that a query takes and nobody has named: "how many orders were that?" after the Netherlands was counted for France, because an instruction had France in an example (#2481). `said`: the question
 * and what was asked before it, `before`: how that was counted. Null: each of them was named, or the query takes none.
 */
export function countryOfNobody(query: string, said: string, before: readonly string[]): { name: string } | null {
  const named = new Set(countriesIn(said).map(({ code }) => code))
  const { of } = namesOfCountries()
  for (const [, one, several] of query.matchAll(A_COUNTRY)) {
    for (const [, value] of (one ?? several ?? '').matchAll(/'((?:[^']|'')*)'/g)) {
      const code = [...of].find(([, names]) => names.has(plain(value!)))?.[0]
      if (code !== undefined && !named.has(code) && !speaksOf(code, said) && !before.some((statement) => hasCountry(code, statement))) return { name: IN_ENGLISH.of(code)! }
    }
  }
  return null
}
