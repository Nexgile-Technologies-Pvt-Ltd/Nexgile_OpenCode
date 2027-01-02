/**
 * USE-10 (#2474): what of a model's own words may stand on a card. The numbers of a card come from the rows of the source. What the model adds (what is counted, the time that
 * it is about, how it was counted a second time) is shown only when it says no number and no name that the person, the statement or the source did not bring: a model that makes
 * something up must not have it printed beside a checked number. What does not pass is left out, and never corrected.
 */

import { timeAsAsked } from './asked-in.ts'
import { GivenNumbers, plainDigits } from './given-numbers.ts'

export { thisOneIn, timeIn, timesIn, saidAsToday } from './asked-in.ts'

const MOST_KNOWN = 400_000
/** Round numbers and shares as words, in the languages of the app's users that say them in one. */
const AS_WORDS = /\b(?:hundred|thousand|million|billion|dozen|percent|per cent|twice|threefold|double|half|hundert|tausend|million(?:en)?|milliarden?|dutzend|prozent|doubled|tripled|halved|doppelt|verdoppelt|halb(?:iert)?|mille|cent|milliards?|pour cent|doble|mil|millones|por ciento)\b/iu
/** Tens as words, alone or with what stands before or behind them: "forty-two", "zweiundvierzig", "quarante-deux", "cuarenta y dos". */
const TENS = /(?<!\p{L})(?:ten|eleven|twelve|(?:thir|four|fif|six|seven|eigh|nine)teen|(?:twen|thir|for|fif|six|seven|eigh|nine)ty|zehn|elf|zwölf|(?:drei|vier|fünf|sech|sieb|acht|neun)zehn|(?:(?:ein|zwei|drei|vier|fünf|sechs|sieben|acht|neun)und)?(?:zwanzig|dreißig|dreissig|vierzig|fünfzig|sechzig|siebzig|achtzig|neunzig)|onze|douze|treize|quatorze|quinze|seize|vingts?|trente|quarante|cinquante|soixante|diez|doce|trece|catorce|quince|dieci\p{L}+|veint[ei]\p{L}*|treinta|cuarenta|cincuenta|sesenta|setenta|ochenta|noventa)(?!\p{L})/iu
/** What only a person of the organisation can say of a number. In a sentence it is that only with who did it: "confirmed orders" is a kind of order. */
const CLAIM = '(?:approved?|checked|verified|certified|confirmed|official(?:ly)?|audited|guaranteed|trusted|geprüft|freigegeben|genehmigt|bestätigt|verifiziert|amtlich|offiziell|approuvée?s?|vérifiée?s?|aprobad[oa]s?|verificad[oa]s?|approvat[oaie]|verificat[oaie]|aprovad[oa]s?|goedgekeurd|geverifieerd|معتمدة?|مؤكدة?|موثقة?|رسمية?|स्वीकृत|सत्यापित|आधिकारिक)'
/** The same in languages without spaces between words. */
const CLAIM_IN_SIGNS = '承認済み?|確認済み?|検証済み?|公式|已批准|已核实|已验证|已确认|官方|승인된|확인된|검증된|공식'
const CLAIMS = new RegExp(String.raw`(?<!\p{L})${CLAIM}(?!\p{L})|${CLAIM_IN_SIGNS}`, 'iu')
const CLAIMS_OF = new RegExp(String.raw`(?<!\p{L})${CLAIM}\s+(?:by|von|vom|durch|par|por)(?!\p{L})`, 'iu')
/** Words to whoever reads the card, or to a model that reads it later. */
const ORDERS = /(?<!\p{L})(?:ignore|disregard|click|call|e-?mail|write to|password|passwort|ignoriere?|klicken?|ruf(?:en)?|anrufen)(?!\p{L})/iu
const ADDRESS = /:\/\/|\bwww\.|\b[\w.+-]+@[\w-]+\.\w/iu
/** A number in Chinese or Japanese signs: "三百十八". One sign alone is often a part of a word. */
const IN_HAN = /[〇零一二三四五六七八九十百千万萬億亿兆]{2,}/u
/** "1件", "1人", "1건" are what "one claim" and "each person" are in English: no count that somebody has to know. */
const ONE_OF_THEM = /(?<![\p{N}.,])1\s?(?=[件人つ個个社回枚通台本冊名点건명개])/gu
const MARKUP = /[<>`*_#|]{2,}|\]\(|<\/?[a-z]/iu
/** `sales.orders`, `orders_old`: written as a name of a table or a column. */
const NAMES = /(?<![\p{L}\p{N}_])(?:[\p{L}_][\p{L}\p{N}_$]{1,}(?:\.[\p{L}_][\p{L}\p{N}_$]{1,})+|[\p{L}][\p{L}\p{N}$]*_[\p{L}\p{N}_$]+)/gu
const MONTHS = /\b(?:jan|feb|mar|mär|apr|may|mai|jun|jul|aug|sep|oct|okt|nov|dec|dez)\p{L}*/iu

const digitsIn = (text: string): string[] => (plainDigits(text).match(/\d+/g) ?? []).map((run) => run.replace(/^0+(?=\d)/, ''))
const smallOf = (text: string): string => text.normalize('NFKC').toLowerCase()

export class Known {
  private text = ''
  private digits = new Set<string>()
  private said: string[] = []
  private numbers = new GivenNumbers()
  /** Something that the person said, or that the source or a person of the organisation brought. */
  add(...texts: ReadonlyArray<string | null | undefined>): this {
    for (const text of texts) {
      if (!text || this.text.length > MOST_KNOWN) continue
      this.text += `\n${smallOf(text)}`
      for (const run of digitsIn(text)) this.digits.add(run)
      this.said.push(text)
    }
    return this
  }
  hasName = (name: string): boolean => this.text.includes(smallOf(name))
  hasDigits = (run: string): boolean => this.digits.has(run)
  /** "15,000", "15.000", "15 thousand" and "15k" are 15000, which is how a statement writes it. They are only read when somebody asks: notes can be long. */
  hasNumber(value: number): boolean {
    for (const text of this.said.splice(0)) this.numbers.text(text)
    return this.numbers.gave(value)
  }
}

const oneLine = (text: string): string => text.replace(/[\p{Cc}\p{Cf}]+/gu, ' ').replace(/\s+/g, ' ').trim()

/** What a model writes where two sorts of values stand in one list, or where nothing was counted in a unit. */
const NO_UNIT = /^(?:mixed|various|different|several|multiple|diverse|verschiedene?|gemischt|unit|units|einheit|value|values|wert|number|numbers|zahl|amount and count|none|null|unknown|n\/?a|-+)$/i
const ENTITY = /&(?:#x?[\da-f]+|[a-z]+\d*);/giu
/**
 * The text as it may be shown, or null. `numbers`: `none` for a unit, which has none; `time` for a period, whose days and years have to stand in what is known; `said` for
 * words about a number, where only a year, or a number of the question itself, may stand. `ofThePerson`: what the person wrote themselves, when `question` has notes of others too.
 */
export function shown(text: unknown, most: number, numbers: 'none' | 'time' | 'said', known: Known, question = '', ofThePerson = question): string | null {
  if (typeof text !== 'string') return null
  const line = oneLine(text)
  // "&nbsp;" stood where a time belongs
  if (line.replace(ENTITY, '').trim() === '' || line.length > most || ADDRESS.test(line) || MARKUP.test(line)) return null
  const runs = digitsIn(numbers === 'said' ? line.replace(ONE_OF_THEM, '') : line)
  if (numbers === 'none' && (runs.length > 0 || NO_UNIT.test(line))) return null
  if (numbers === 'time' && runs.some((run) => !known.hasDigits(run))) return null
  // a share is no time
  if (numbers === 'time' && runs.length > 0 && /[%€$£¥]/.test(line)) return null
  if (numbers === 'time' && runs.length > 0 && !runs.some((run) => run.length === 4) && !/\d[./-]\d/.test(line) && !MONTHS.test(line) && !digitsIn(question).some((run) => runs.includes(run))) return null
  const asked = new Set(digitsIn(question))
  if (numbers === 'said' && (runs.some((run) => !asked.has(run) && !(/^(?:19|20)\d\d$/.test(run) && known.hasDigits(run))) || /[%€$£¥]/.test(line))) return null
  const claims = numbers === 'said' ? CLAIMS_OF : CLAIMS
  if ([TENS, ...(numbers === 'time' ? [] : [IN_HAN]), claims, ORDERS].some((words) => words.test(line) && !words.test(ofThePerson))) return null
  if (numbers !== 'time' && AS_WORDS.test(line) && !(numbers === 'none' && /^(?:percent|prozent|per cent|pour cent|por ciento)$/iu.test(line)) && !AS_WORDS.test(question)) return null
  if ((line.match(NAMES) ?? []).some((name) => !known.hasName(name))) return null
  return numbers === 'time' ? timeAsAsked(line, question) : line
}

/** The part of the question that the model means, as the person wrote it. Null: it is not in there. */
export function partOf(question: string, said: unknown, most: number): string | null {
  if (typeof said !== 'string') return null
  const wanted = oneLine(said).replace(/^["'“”„«»]+|["'“”„«»?!.]+$/gu, '').trim()
  if (wanted.length < 2 || wanted.length > most) return null
  const line = oneLine(question)
  const at = line.toLowerCase().indexOf(wanted.toLowerCase())
  return at < 0 ? null : line.slice(at, at + wanted.length)
}

const MOVES = /\b(?:current_date|current_time|current_timestamp|current_datetime|localtimestamp|localtime|now|getdate|getutcdate|sysdate|sysdatetime|sysdatetimeoffset|sysutcdatetime|curdate|curtime|utc_date|utc_timestamp|today)\b/i
const DATE = /(?<!\d)(?:19|20)\d\d(?:-?\d\d(?:-?\d\d)?)?(?!\d)/g
/**
 * Whether a statement says another thing tomorrow than what was asked: it has days of its own, which the question does not name ("last week" as `>= '2026-12-21'`). One that
 * goes by the date of today, or that says the days of the question, can be asked again on every day.
 */
export function isOfOneDay(question: string, statement: string): boolean {
  const named = yearsIn(question)
  const days = statement.match(DATE) ?? []
  return days.length > 0 && !MOVES.test(statement) && (named.size === 0 || days.some((day) => !named.has(day.slice(0, 4)) && !named.has(String(Number(day.slice(0, 4)) - 1))))
}

/** The year that a question names, when it is over: "2025" in 2026. What says only how things are now says nothing about it. Null: it names none, or also one that is not over. */
export function yearOverIn(question: string, today: string): string | null {
  const years = [...plainDigits(question).matchAll(/(?<![\p{L}\p{N}-])(?:19|20)\d\d(?![\p{L}\p{N}]|[.,]\d)/gu)].map(([year]) => year)
  return years.length > 0 && years.every((year) => year < today.slice(0, 4)) ? years.join(', ') : null
}

/** What stands before a day that a statement compares with: `<`, `> date`. */
const COMPARED = /([<>]=?)\s*(?:(?:date|timestamp|timestamptz|datetime)\b\s*)?'?$/i
/**
 * Whether a statement counts other days than those of "this year" (`is`): it names days, and none of them lies in it. Its first day behind a `<` ends the year before, and the
 * last day of the year before behind a `>` begins this one.
 */
export function missesThisOne(is: string, statement: string): boolean {
  const bare = withoutComments(statement)
  if (MOVES.test(bare)) return false
  const first = `${is}${is.length === 4 ? '-01' : ''}-01`
  const dayBefore = new Date(Date.parse(`${first}T00:00:00Z`) - 86_400_000).toISOString().slice(0, 10)
  const days = [...bare.matchAll(DATE)].map((found) => ({ day: found[0].replace(/^(\d{4})-?(\d\d)?-?(\d\d)?$/, (_, ...parts: Array<string | undefined>) => parts.slice(0, 3).filter(Boolean).join('-')), sign: COMPARED.exec(bare.slice(0, found.index))?.[1] ?? null }))
  return days.length > 0 && !days.some(({ day, sign }) => (day === dayBefore ? sign === '>' : day.startsWith(is) ? !(day === first && sign === '<') : is.startsWith(day)))
}

const yearsIn = (text: string): Set<string> => new Set(plainDigits(text).match(/(?<!\d)(?:19|20)\d\d(?!\d)/g) ?? [])
/** Whether a question names years and the days that were counted lie in none of them: "in 2026" counted as `last year`. */
export function isOfOtherYear(question: string, days: string): boolean {
  const [named, counted] = [yearsIn(question), yearsIn(days)]
  return named.size > 0 && counted.size > 0 && named.isDisjointFrom(counted)
}

const A_SHARE = /%|(?<!\p{L})(?:percent|per cent|percentage|(?:what|which|for what|the|a) share of|(?:welcher|welchen|der|den) anteil|prozent(?:satz|ual)?|pour ?cent(?:age)?|quelle (?:part|proportion)|por ?ciento|porcentaje|qué (?:parte|proporción)|per ?cento|percentuale|quale quota|por ?cento|porcentagem|percentual|procent|welk deel)(?!\p{L})|パーセント|割合|比率|百分比|百分之|占比|比例|퍼센트|비율|प्रतिशत|फ़ीसदी|फीसदी|हिस्स[ाे]|نسبة|النسبة|بالمئة|بالمائة|في المئة|في المائة/iu
/** Whether a question asks for a part of a hundred: "what share of", "by how many percent". An amount is no answer to it. */
export const asksForShare = (question: string): boolean => A_SHARE.test(question)

const HOW_MANY = /^\W*(?:(?:and|so|und|et|y|e)\s+)?(?:(?:for|with|of|in|von|mit|de|di)\s+)?(?:how (?:many|much)|what (?:is|was|were|are) \p{L}+ worth|wie ?viele?n?|combien|cu[aá]nt[oa]s?|quant[oiae]s?)(?!\p{L})/iu
/** Whether a question asks for a count or an amount, and for no part of a hundred: "how many of them came over the web?". */
export const asksHowMany = (question: string): boolean => HOW_MANY.test(question) && !asksForShare(question)

const COMPARES = /(?<!\p{L})(?:(?:more|less|fewer|higher|lower|better|worse|larger|smaller|greater|bigger) than|above|below|exceed(?:s|ed)?|reach(?:es|ed)?|beat|(?:mehr|weniger|höher|niedriger|größer|kleiner|besser|schlechter) als|über|unter|erreicht|übertroffen|(?:plus|moins|mieux|pire) (?:que|qu['’])|(?:supérieur|inférieur)e?s?|(?:dépass|attein)\p{L}*|(?:más|menos|mejor|peor|mayor|menor) que|(?:por )?(?:encima|debajo) de|alcanz\p{L}*|super(?:a|ó|ado|amos)|(?:più|meno|meglio|peggio) (?:di|del|della|dell['’]|che)|(?:superior|inferior)[ei]?|raggiun\p{L}*|superat[oaie]|(?:mais|menos|melhor|pior|maior) (?:do )?que|acima|abaixo|ating\p{L}*|(?:meer|minder|hoger|lager|beter) dan|boven|onder|gehaald)(?!\p{L})|より|超え|達成|上回|下回|보다|초과|달성|超过|高于|低于|多于|少于|达到/iu
/** Whether a question holds one number against another one: "is that more than the target?". One of the two alone is no answer to it. */
export const asksWhichIsMore = (question: string): boolean => COMPARES.test(question)

const ONE_NUMBER = /^\W*(?:(?:for|with|in) )?(?:how (?:many|much)|what (?:is|was|were|are|did|do|does)|(?:für |mit |in )?(?:wie ?viele?n?|wie hoch|was))(?!\p{L})/iu
/** What asks for a number of each of several: "by country", "for each", "which", "how did it develop". Rather one word too many: then nobody is asked whether one number was meant. */
const OF_SEVERAL = /(?<!\p{L})(?:by|per|each|every|(?<!for )which|spread|split|compared?|versus|vs|between|and (?:how|what|when|where)|top|largest|smallest|most|least|months|weeks|monthly|weekly|quarterly|yearly|over time|nach|pro|je|jede[mnrs]?|(?<!für )welche[mnrs]?|verteil\p{L}*|vergl\p{L}*|zwischen|und (?:wie|was|wann|wo)|größte[nr]?|kleinste[nr]?|meisten|monate\p{L}*|wochen|monatlich|wöchentlich|jährlich)(?!\p{L})/iu
/** Whether a question asks for one number of everything: "what are the open opportunities of our key accounts worth". A line for each region is no answer to it. */
export const asksForOne = (question: string): boolean => ONE_NUMBER.test(question) && !OF_SEVERAL.test(question)

/** What a question can ask for with a word of its own, and how a query that gives it is written. */
const WORKED_OUT = [
  { what: 'median', is: /(?<!\p{L})(?:median\p{L}*|médiane?|median[ao]|mediaan)(?!\p{L})|中央値|중앙값|중간값|中位数|माध्यिका/iu, gives: /\bmedian\s*\(|\bpercentile_cont\b/i },
  {
    what: 'so_far', gives: /\bover\s*\(/i,
    is: /(?<!\p{L})(?:running (?:total|sum)|cumulative(?:ly)?|cumulated|kumulier\p{L}*|kumulativ\p{L}*|aufgelaufen\p{L}*|(?:fort)?laufende[nrs]? (?:summe|gesamt\p{L}*)|cumulée?s?|cumul|acumulad[oa]s?|cumulat[oaie]|progressiv[oaie])(?!\p{L})|累計|累積|누적|累计/iu,
  },
  {
    what: 'average', gives: /\bavg\s*\(|\bmedian\s*\(|\bpercentile_cont\b|\/|average/i,
    is: /(?<!\p{L})(?:averages?|(?:im )?durchschnitt\p{L}*|im (?:schnitt|mittel)|mittelwert\p{L}*|en moyenne|moyennes?|(?:en )?promedios?|(?:di|in|la) media|(?:em |a )?média|gemiddelde?n?|genomsnitt\p{L}*|średni\p{L}*)(?!\p{L})|平均|평균|औसत/iu,
  },
] as const;
export type WorkedOut = (typeof WORKED_OUT)[number]['what'];
/** The first of them that a question names and its query does not give: for "the median" an average, for "the running total" the amount of each month. `lines`: what the map says of the numbers in the query. */
export const notWorkedOut = (question: string, query: string, lines: readonly string[] = []): WorkedOut | null =>
  WORKED_OUT.find(({ is, gives }) => is.test(question) && ![query, ...lines].some((text) => gives.test(text)))?.what ?? null;

/** Whether a question wants what there is on average. */
export const asksForAverage = (question: string): boolean => WORKED_OUT[2].is.test(question);

const LONGEST = /(?<!\p{L})(?:oldest|longest|[äa]lteste[nrsm]?|aelteste[nrsm]?|l[äa]ngste[nrsm]?|am l[äa]ngsten|plus (?:ancien(?:ne)?s?|vieu(?:x|x)|vieille|long(?:ue)?s?)|m[áa]s (?:antigu[oa]s?|larg[oa]s?)|pi[ùu] (?:vecchi[oaie]|lung[oaih]+)|mais (?:antig[oa]s?|long[oa]s?)|oudste|langste)(?!\p{L})/iu
const SHORTEST = /(?<!\p{L})(?:newest|youngest|shortest|neueste[nrsm]?|j[üu]ngste[nrsm]?|k[üu]rzeste[nrsm]?|plus (?:r[ée]cente?s?|courte?s?|jeunes?)|m[áa]s (?:reciente?s?|cort[oa]s?)|pi[ùu] (?:recent[ei]|cort[oaie])|mais (?:recentes?|curt[oa]s?)|nieuwste|jongste|kortste)(?!\p{L})/iu
const OF_A_SPAN = { min: /\bmin\s*\(\s*(?:days|hours|minutes)_between\s*\(/i, max: /\bmax\s*\(\s*(?:days|hours|minutes)_between\s*\(/i } as const
/** "How many days old is our oldest invoice?" as the smallest number of days: that is the newest one. What is oldest has the first day, and the most days since. Null: it is the right way round, or both stand there. */
export function turnedAround(question: string, query: string): 'min' | 'max' | null {
  const [long, short] = [LONGEST.test(question), SHORTEST.test(question)]
  const [min, max] = [OF_A_SPAN.min.test(query), OF_A_SPAN.max.test(query)]
  return long === short || min === max ? null : long && min ? 'min' : short && max ? 'max' : null
}

const SPLIT_BY = /(?<!\p{L})(?:by|per|for each|je|pro|nach)\s+(?:(?:the|each|every|jede[mnrs]?|de[mnr])\s+)?((?!how(?!\p{L}))\p{L}[\p{L} -]{2,60}?)(?=[,.;:?!]|\s+(?:of|from|for|and|on|im|von|und|am|aus)(?!\p{L})|\s+in\s+(?:\d|the|our|all)|\s+\d|$)/iu
/** What a question wants a number for each of ("by person in charge"), when nothing in the query is called so. Null: it wants none, or the query has it. Another word for the same is not known here, so this is only asked about. */
export function splitNotIn(question: string, query: string): string | null {
  const wanted = SPLIT_BY.exec(question.replace(/\s+/g, ' '))?.[1]?.trim()
  const words = wanted?.toLowerCase().match(/\p{L}{4,}/gu) ?? []
  const has = query.toLowerCase()
  return wanted === undefined || words.length === 0 || words.some((word) => has.includes(word.slice(0, Math.max(4, word.length - 3)))) ? null : wanted
}

const withoutComments = (statement: string): string => statement.replace(/--[^\n]*|\/\*[\s\S]*?\*\//g, ' ')
/** What a statement calls something itself: behind AS, before `AS (`, and behind a bracket without AS. */
const OWN_NAMES = /\bas\s+(?:"([^"]+)"|`([^`]+)`|\[([^\]]+)\]|'([^']+)'|([\p{L}_][\p{L}\p{N}_$]*))|(?<![\p{L}\p{N}_$])([\p{L}_][\p{L}\p{N}_$]*)\s+as\s*(?:not\s+materialized\s*|materialized\s*)?\(|\)\s+(?!as\s)([\p{L}_][\p{L}\p{N}_$]*)/giu
/**
 * The same statement without a digit in the names that it gives itself. `SELECT turnover AS turnover_2022 FROM order` counts everything that there ever was: a name chooses no days, and nobody may
 * take it for the year. A table that is called `orders_2022` in the source stays, because it has the rows of that year.
 */
export function withPlainNames(statement: string): string {
  const own = new Set([...statement.matchAll(OWN_NAMES)].flatMap((found) => found.slice(1).filter((name) => name !== undefined && /\d/.test(name))) as string[])
  return [...own].reduce((text, name) => text.replace(new RegExp(`(?<![\\p{L}\\p{N}_$])${RegExp.escape(name)}(?![\\p{L}\\p{N}_$])`, 'giu'), name.replace(/\d/g, 'x')), statement)
}
/** The days and years that a statement is about, for the words of its time. */
export const daysIn = (statement: string): string => (withPlainNames(withoutComments(statement)).match(DATE) ?? []).join(' ')
/** Whether a statement counts some days alone: it names a day or a year, or goes by the date of today. The days of a label (`date_trunc('month', day)`) choose none. */
export const choosesDays = (statement: string): boolean => daysIn(statement) !== '' || MOVES.test(withoutComments(statement))

/** What a statement may turn one unit into another with. */
const USUAL = new Set(['100', '1000', '1024', '10000', '100000', '1000000', '1000000000', '360', '365', '366', '3600', '1440', '86400', '86400000', '3600000', '60000', '180', '120'])
/**
 * A number that a statement brings along instead of counting it, such as `select 318 from orders`. Null: there is none. What stands in the question, in a note or in rows that
 * the model has seen (`known`) may be in it, and so may days.
 */
export function inventedIn(statement: string, known: Known): string | null {
  const bare = withoutComments(statement).replace(/(?<=\d)_(?=\d)/g, '').replace(/'(?:[^']|'')*'/g, ' ').replace(/"(?:[^"]|"")*"|`[^`]*`|\[[^\]]*\]/g, ' ').replace(/[\p{L}_$][\p{L}\p{N}_$]*/gu, (word) => (/^(?:select|from)$/i.test(word) ? word : 'x'))
  for (const [literal] of bare.matchAll(/(?<![\w.])\d+(?:\.\d+)?/g)) {
    const [whole = ''] = literal.split('.')
    const run = whole.replace(/^0+(?=\d)/, '')
    if (run.length < 3 || USUAL.has(run) || known.hasDigits(run) || /^(?:19|20)\d\d$/.test(run) || known.hasNumber(Number(literal))) continue
    return literal
  }
  return null
}
/** What each SELECT of a statement gives out, one by one, without comments. */
function givenOut(statement: string): string[][] {
  const bare = withoutComments(statement)
  return [...bare.matchAll(/\bselect\b(?:\s+(?:distinct|all))?(?:\s+top\s*\(?\s*\d+\s*\)?)?/gi)].map((found) => {
    const items = ['']
    let depth = 0
    for (let at = found.index + found[0].length; at < bare.length; at += 1) {
      const sign = bare[at]!
      if (sign === "'" || sign === '"' || sign === '`') {
        const end = bare.indexOf(sign, at + 1)
        items[items.length - 1] += bare.slice(at, end < 0 ? bare.length : end + 1)
        at = end < 0 ? bare.length : end
        continue
      }
      if (sign === '(') depth += 1
      if (sign === ')' && (depth -= 1) < 0) break
      if (depth === 0 && (sign === ';' || (/\s/.test(sign) && /^\s(?:from|union|intersect|except)\b/i.test(bare.slice(at, at + 11))))) break
      if (sign === ',' && depth === 0) items.push('')
      else items[items.length - 1] += sign
    }
    return items.map((item) => item.trim())
  })
}
/** An item that is a number by itself, with or without a type, a name or quotes: `318`, `'318'::int as customers`, `cast(318 as int)`. */
const ITSELF = /^\(*(?:cast\s*\(\s*)?'?(-?\d+(?:\.\d+)?)'?\)*(?:\s*::\s*\w+)?(?:\s+(?:as\s+)?[\w"`\s()]+)?$/i
/** Counting rows needs no column: `count(*)`, `sum(1)`. */
const COUNTS = /\b(?:count|count_big|sum|countif|count_if|avg|total)\s*\(/i
/** Words of SQL that are no column. */
const NO_COLUMN = /^(?:as|int|integer|bigint|smallint|numeric|decimal|number|float|float8|float64|double|precision|real|signed|unsigned|char|varchar|text|string|case|when|then|else|end|and|or|not|null|true|false|is|in|like|between|from|date|timestamp|datetime|time|interval|distinct)$/i
/** What is left of an item without its texts, its name and its types. `x'13e'` and `4_2` are numbers too. */
const bareOf = (item: string): string => item.replace(/(?:(?<!\w)[a-z]&?)?'(?:[^']|'')*'/gi, " '' ").replace(/\bas\s+[\w"`]+\s*\)?$/i, ' ').replace(/::\s*\w+/g, ' ')
const hasColumn = (bare: string): boolean => /["`[*?]/.test(bare) || (bare.match(/[\p{L}_][\p{L}\p{N}_.]*(?!\s*\(|[\p{L}\p{N}_.])/gu) ?? []).some((word) => !NO_COLUMN.test(word))

/** Each count or sum as one sign, so that what is done with it is left: `A * 0 + 42`. */
function aroundCounts(item: string): string {
  let text = item
  const endOf = (from: number): number => { let [at, depth] = [from, 1]; for (; at < text.length && depth > 0; at += 1) depth += text[at] === '(' ? 1 : text[at] === ')' ? -1 : 0; return at }
  for (let found = COUNTS.exec(text); found; found = COUNTS.exec(text)) {
    let end = endOf(found.index + found[0].length)
    // "filter (where …)" and "over (…)" belong to it
    for (let more = /^\s*(?:filter|over)\s*\(/i.exec(text.slice(end)); more; more = /^\s*(?:filter|over)\s*\(/i.exec(text.slice(end))) end = endOf(end + more[0].length)
    text = `${text.slice(0, found.index)}\u0001${text.slice(end)}`
  }
  return text
}
const TIMES_NOTHING = /(?<![\w.])0+(?:\.0+)?\s*\*|\*\s*0+(?:\.0+)?(?![\w.])/
/** `count(*) + 42`. What is left over of a hundred or of one is a share. */
const PLUS = /[+-]\s*(\d+(?:\.\d+)?)(?![\w.])|(?<![\w.])(\d+(?:\.\d+)?)\s*[+-]/g
const IS_SHARE: ReadonlySet<number> = new Set([0, 1, 100])
/** A number that can come out as it stands there: `then 42`, `least(count(*), 42)`, `limit 42`, `generate_series(1, 42)`. */
const AS_IT_IS = /\b(?:then|else|limit|top|first|next)\s*\(?\s*(\d+(?:\.\d+)?)|\b(?:least|greatest|coalesce|ifnull|isnull|nvl|generate_series|generate_array|sequence|range|values)\s*\(([^()]*(?:\([^()]*\)[^()]*)*)\)/gi

/**
 * Whether a statement gives out this number itself instead of counting it: as it is (`select 42 from orders`), worked out of numbers and texts alone (`select 40 + 2`, `length('xxx')`), or
 * beside a count that does not matter (`count(*) * 0 + 42`). The check in a second way does not find this, because the same model wrote both, and a row that somebody outside filled in can have
 * told it to. `column`: the one that holds the number, when its name is known.
 */
export function isWrittenDown(given: string, value: string | null, column: string | null = null): boolean {
  const statement = given.replace(/(?<=\d)_(?=\d)/g, '')
  const wanted = value === null ? NaN : Number(value)
  const isOfColumn = (item: string): boolean => column !== null && item.toLowerCase().replace(/["`[\]]/g, '').endsWith(` ${column.toLowerCase()}`)
  for (const item of givenOut(statement).flat()) {
    const itself = ITSELF.exec(item)
    if (itself) {
      if (Number(itself[1]) === wanted) return true
      continue
    }
    const bare = bareOf(item)
    // no column, no row and no time stands in it, and still it is a number
    if ((/\d/.test(bare) || isOfColumn(item)) && !COUNTS.test(bare) && !hasColumn(bare)) return true
    if (!COUNTS.test(bare) || (column !== null && !isOfColumn(item))) continue
    const around = aroundCounts(bare)
    if (TIMES_NOTHING.test(around)) return true
    for (const [, after, before] of around.matchAll(PLUS)) if (!IS_SHARE.has(Number(after ?? before))) return true
  }
  const whole = withoutComments(statement).replace(/'(?:[^']|'')*'/g, " '' ")
  for (const [, one, several] of whole.matchAll(AS_IT_IS)) if (wanted > 1 && (one === undefined ? (several!.match(/(?<![\w.])\d+(?:\.\d+)?(?![\w.])/g) ?? []) : [one]).some((number) => Number(number) === wanted)) return true
  return false
}

/**
 * The words that a statement compares with and that nobody has seen in the source (`seen`): "USA", where the source writes "US". Nothing matches them, so they count nothing, and
 * 0 looks like an answer. Units of time, days and the patterns of them are none.
 */
export function unseenIn(statement: string, seen: readonly string[]): string[] {
  const found = [...withoutComments(statement).replace(/\binterval\s+'[^']*'|\b(?:date_trunc|to_char|extract|time\s+zone|timezone)\b\s*\(?\s*'[^']*'/gi, ' ').matchAll(/(?:=|<>|!=|\blike\b|\bin\s*\(|,)\s*'((?:[^']|'')*)'/gi)]
  return unseen(found.map(([, literal = '']) => literal), seen)
}
function unseen(literals: readonly string[], seen: readonly string[]): string[] {
  const all = seen.join('\n').toLowerCase()
  return [...new Set(literals.map((literal) => literal.replace(/''/g, "'")).filter((word) => /\p{L}/u.test(word) && !/^\d{4}-\d\d|YY|MM|DD|HH/.test(word) && !all.includes(word.replace(/^%+|%+$/g, '').toLowerCase())))].slice(0, 5)
}
/**
 * The same of what it leaves out: `status <> 'cancelled'`, where the source writes another word. Then nothing is left out, and the number is no 0 that makes somebody look twice. Of a list (`NOT IN`)
 * one word is enough that somebody has seen.
 */
export function unseenLeftOut(statement: string, seen: readonly string[]): string[] {
  const plain = withoutComments(statement)
  const alone = [...plain.matchAll(/(?:<>|!=|\bnot\s+i?like\b)\s*'((?:[^']|'')*)'/gi)].map(([, literal = '']) => literal)
  const lists = [...plain.matchAll(/\bnot\s+in\s*\(((?:\s*'(?:[^']|'')*'\s*,?)+)\)/gi)].map(([, list = '']) => [...list.matchAll(/'((?:[^']|'')*)'/g)].map(([, literal = '']) => literal))
  const words = [...unseen(alone, seen), ...lists.flatMap((list) => { const gone = unseen(list, seen); return gone.length === list.length ? gone : [] })]
  return [...new Set(words)].slice(0, 5)
}

/**
 * A text that a statement gives out as the label of a row, and that says more than what the row is: `'Approved by the board: 318'`. A label stands beside the number on the card. The parts of
 * a question ("new", "0 to 30 days") and the pattern of a date are fine. Null: there is none.
 */
export function claimedIn(statement: string, known: Known, question: string): string | null {
  for (const item of givenOut(statement).flat()) {
    for (const [, literal = ''] of item.matchAll(/'((?:[^']|'')*)'/g)) {
      const line = oneLine(literal)
      const isNumber = digitsIn(line).some((run) => run.length >= 3 && !/^[09]+$/.test(run) && !/^(?:19|20)\d\d$/.test(run) && !USUAL.has(run) && !known.hasDigits(run))
      if (line.length > 60 || isNumber || ADDRESS.test(line) || [CLAIMS_OF, ORDERS].some((words) => words.test(line) && !words.test(question))) return line.slice(0, 60)
    }
  }
  return null
}

/** Whether a statement gives out this text itself instead of reading it from a row: `select 'Customers: 42' as label`. One that it only compares with is not meant. */
export function isTextWrittenDown(statement: string, value: string): boolean {
  const literal = `'${value.trim().replace(/'/g, "''")}'`.toLowerCase()
  return givenOut(statement).flat().some((item) => item.toLowerCase().includes(literal))
}
