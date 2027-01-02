/**
 * "How many claims came within 14 days after the order had left us?" counted as all claims, and "L-20: pieces in stock?" as the whole stock: a small model leaves out a condition now and then, and the
 * number looks right (#2478). What a question says in digits is found again in the query, or in the line of the map about a number of the company that the query uses.
 */
import { speaksOfYear } from '@nexgile/agent-spec/asked'
import { halfIn, monthsIn, quarterIn, timeIn } from '@nexgile/shared/databases/asked-in'
import { GivenNumbers, plainDigits, writtenShort } from '@nexgile/shared/databases/given-numbers'
import { asksWhichOnes, withPlainNames } from '@nexgile/shared/databases/model-words'
import { countriesIn, hasCountry } from './countries.ts'

/** A letter of a code. Japanese, Chinese and Korean write a number between their words without a space: "過去90日の売上" is none. */
const LETTER = '(?:(?![\\p{Script=Han}\\p{Script=Hiragana}\\p{Script=Katakana}\\p{Script=Hangul}ー])\\p{L})'
/** `L-20`, `C4711`, `INV-2026-001`. Not the quarter, the half, the week or the year of somebody who counts in such, and no "B2B". */
const A_CODE = new RegExp(`(?<!${LETTER}|[\\p{N}._-])(?!(?:[qhtsw]|[kcs]w|[fgc][yj])[-_]?\\d)${LETTER}{1,6}(?:[-_]\\d|\\d\\d)(?:${LETTER}|\\p{N})*(?:[-_](?:${LETTER}|\\p{N})+)*`, 'giu')
/** `10,000`, `10.000`, `10 000` and `4711`. Not a year, a day or a part of one. */
const A_LONG_NUMBER = new RegExp(`(?<!${LETTER}|[\\p{N}.,/_-]|\\d )(?:\\d{1,3}(?:[.,’' ]\\d{3})+|(?!(?:19|20)\\d\\d(?!\\d))\\d{4,})(?!${LETTER}|[\\p{N}/_-]|[.,]\\d)`, 'gu')
/** `joined`: how Japanese, Chinese and Korean write it, without a space. "31日" alone is a day of a month, and "14日以内" is how long something lasts. */
const UNITS = [
  { days: [1 / 24, 1 / 24], each: null, words: 'hours?|stunden?|heures?|horas?|or[ae]|घं?ण?ट(?:ा|े|ों)|ساع(?:ة|ات)', joined: '時間|小[时時]|시간' },
  { days: [1, 1], each: null, words: 'days?|tag(?:en?)?|jours?|d[ií]as?|giorn[io]|दिन(?:ों)?|يوم(?:[ًا]{1,2})?|[أا]يام', joined: '日(?:間|以内|以上|未満|後|前|を超|以?内|之内)|天|일(?:간| ?이내| ?안에| ?이상| ?동안| ?넘)' },
  { days: [7, 7], each: null, words: 'weeks?|wochen?|semaines?|semanas?|settiman[ae]|हफ़?़?्त(?:ा|े|ों)|सप्ताह(?:ों)?|[أا]سبوع(?:[ًا]{1,2})?|[أا]سابيع', joined: '週間?|个?(?:周|星期|礼拜)|個?(?:星期|禮拜)|주(?:간|일)?(?![가-힣])|주 ?(?:이내|안에|이상|동안)' },
  { days: [28, 31], each: /\b\d{4}-\d\d/g, words: 'months?|monaten?|mois|mes(?:es)?|mes[ei]|महीन(?:ा|े|ों)|माह|شهر(?:[ًا]{1,2})?|[أا]شهر|شهور', joined: '[かカヶケヵ箇]月|[个個]月|개월' },
  { days: [365, 366], each: /\b(?:19|20)\d\d/g, words: 'years?|jahren?|ans?|années?|años?|anos?|ann[io]|साल(?:ों)?|वर्ष(?:ों)?|سن(?:ة|وات|ين)|عام(?:[ًا]{1,2})?|[أا]عوام', joined: '年(?:間|间|以内|以上|内|之内)|년(?:간| ?이내| ?이상| ?동안)' },
] as const
/** From two on, as one language after the other says it. */
const IN_WORDS = ['two zwei deux dos due dois duas दो 二 两 兩 두', 'three drei trois tres tre três तीन ثلاثة ثلاث 三 세', 'four vier quatre cuatro quattro quatro चार أربعة أربع 四 네', 'five fünf cinq cinco cinque पाँच पांच خمسة خمس 五 다섯', 'six sechs seis sei छह छः ستة ست 六 여섯', 'seven sieben sept siete sette sete सात سبعة سبع 七 일곱', 'eight acht huit ocho otto oito आठ ثمانية ثماني 八 여덟', 'nine neun neuf nueve nove नौ تسعة تسع 九 아홉', 'ten zehn dix diez dieci dez दस عشرة عشر 十 열'].map((words) => words.split(' '))
const COUNT = `\\d{1,3}|${IN_WORDS.flat().join('|')}`
/** The unit that stands there is the group of it in both of them. */
const SPANS = [
  new RegExp(`(?<![\\p{L}\\p{N}.,-])(${COUNT})[ -](?:${UNITS.map(({ words }) => `(${words})`).join('|')})(?![\\p{L}\\p{N}])`, 'giu'),
  // "第3週" is the third week, and 二十日間 are more than ten days
  new RegExp(`(?<![\\d.,第제二三四五六七八九十])(${COUNT}) ?(?:${UNITS.map(({ joined }) => `(${joined})`).join('|')})`, 'giu'),
]

/** The digits in a text, each group without what stands between thousands and without the zeros before it: `'000020'` is the 20 of L-20, and 2026 has none. */
const digitsIn = (text: string): Set<string> => new Set((text.replace(/(?<=\d)[.,’' ](?=\d{3}(?!\d))/g, '').match(/\d+/g) ?? []).map((one) => one.replace(/^0+(?=\d)/, '')))
const dayOf = (day: string): number => Date.parse(`${day}T00:00:00Z`) / 86_400_000

/** Without what stands in `NOT EXISTS (…)`: a day in there says that nothing was before it. */
function withoutNone(query: string): string {
  const begin = /\bnot\s+exists\s*\(/i.exec(query)
  if (!begin) return query
  let [at, depth] = [begin.index + begin[0].length, 1]
  for (; at < query.length && depth > 0; at++) depth += query[at] === '(' ? 1 : query[at] === ')' ? -1 : 0
  return `${query.slice(0, begin.index)} ${withoutNone(query.slice(at))}`
}

const A_LINE_EACH = /\b(?:date_trunc\s*\(\s*'(?:day|week|month|quarter)'|(?:year_)?month\s*\(|extract\s*\(\s*(?:month|day|week)\b)/i
/**
 * "avg order value dec" was the average of all orders that there ever were, and nobody was told (#2481). `days`: the days that the words of a time in the query stand for. From the first day to the last one
 * counts as chosen: rather one month too many than somebody who is asked about a right query. Where each month has its line, the one that is meant stands there.
 */
function monthLeftOut(question: string, query: string, days: string): string | null {
  // the quarters and halves of a business year have other months, and what is counted by the calendar there is told elsewhere
  const [quarter, half] = speaksOfYear(question) ? [null, null] : [quarterIn(question), halfIn(question)]
  const named = [...monthsIn(question), ...(quarter ? [{ said: quarter.said, month: quarter.quarter * 3 }] : []), ...(half ? [{ said: half.said, month: half.half * 6 }] : [])]
  if (named.length === 0 || A_LINE_EACH.test(query)) return null
  // `during(ordered_on, '2026-Q4')` inside `exists` is no time of the whole query, so its days are not among `days`
  const parts = [...query.matchAll(/(?<!\d)((?:19|20)\d\d)-([QH])([1-4])(?!\d)/gi)].flatMap(([, year, part, nr]) => {
    const [long, from] = [part!.toUpperCase() === 'Q' ? 3 : 6, Number(year) * 12]
    return [from + (Number(nr) - 1) * long, from + Number(nr) * long - 1]
  })
  const numberOf = (month: string): number => Number(month.slice(0, 4)) * 12 + Number(month.slice(5)) - 1
  // how something stood at the end of September is what had begun before the first of October
  const ends = [...withoutNone(query).matchAll(/<\s*'((?:19|20)\d\d-\d\d)-01(?!\d)/g)].map(([, month]) => numberOf(month!) - 1)
  const all = [...parts, ...ends, ...(`${query} ${days}`.match(/(?:19|20)\d\d-(?:0[1-9]|1[0-2])(?!\d)/g) ?? []).map(numberOf)]
  // a year stands beside it: that a query has no time at all is said elsewhere, also when it is about today
  if (all.length === 0 && timeIn(question) !== null) return null
  const [first, last] = [Math.min(...all), Math.max(...all)]
  const alone = new Set([...query.matchAll(/(?<![\d.'-])(\d{1,2})(?![\d.'-])/g)].map(([, one]) => Number(one)))
  // months that are counted from the year 0 on: the 12th one after this one is the same of the next year
  const isBetween = (month: number): boolean => all.length > 0 && first + ((((month - 1 - first) % 12) + 12) % 12) <= last
  return named.find(({ month }) => !alone.has(month) && !isBetween(month))?.said ?? null
}

const PERCENT = '[%％٪]|per ?cent|prozent|procent|pour ?cent|por ?ciento|por ?cento|percento|パーセント|퍼센트|प्रतिशत|بالمئة|بالمائة|في المئة|في المائة'
/** `78 percent`, `7,5 %`. */
const A_SHARE = new RegExp(`(?<![\\p{L}\\p{N}.,])(\\d{1,2}(?:[.,]\\d+)?)\\s?(?:${PERCENT})(?!\\p{Script=Latin})`, 'giu')
/** The line of the map about a number that is in percent, or what the map says of it, as it is kept. */
const IN_PERCENT = new RegExp(`^- ([\\w-]+) \\(in (?:${PERCENT})[,)]|"unit":"(?:${PERCENT})"`, 'iu')
/** `1.0` and `.78`, and no part of a day. */
const A_NUMBER = /(?<![\p{L}\p{N}_.-])\d*\.?\d+(?![\p{L}\p{N}_-]|\.\d)/gu
/**
 * "In which months did less than 78 percent leave on time?" came back with all twelve months, and 78 stood nowhere (#2481). 0.78 says the same of a column, and "10 % more than" is 1.1. A number of the
 * company that is in percent is 78 and not 0.78, so one that is held against 0.78 takes every line or none.
 */
function shareLeftOut(question: string, query: string, lines: readonly string[]): string | null {
  const numbers = [...query.matchAll(A_NUMBER)].map(([one]) => Number(one))
  const isThere = (wanted: number): boolean => numbers.some((one) => Math.abs(one - wanted) < 1e-9)
  const known = digitsIn(lines.join('\n'))
  const isInPercent = lines.some((line) => IN_PERCENT.test(line))
  for (const [said, written] of question.matchAll(A_SHARE)) {
    const share = Number(written!.replace(',', '.'))
    if (share === 0 || known.has(String(share)) || [share, 100 - share, 100 + share].some(isThere)) continue
    if (isInPercent || ![share / 100, 1 - share / 100, 1 + share / 100].some(isThere)) return said
  }
  return null
}

/** "Less than" and "at least", as they stand in front of a number, as Chinese writes them there without a space, and as Japanese, Chinese, Korean and Hindi write them behind it. */
const MORE_OR_LESS = ['(?:less|fewer|more) than|at (?:least|most)|(?:weniger|mehr) als|mindestens|höchstens|(?:moins|plus) de|au (?:moins|plus)|(?:menos|más|mais) de|al menos|pelo menos|(?:como|no) m[íá][nx]imo|(?:meno|più) di|almeno|al (?:massimo|minimo)|(?:[أا]قل|[أا]كثر) من|على ال[أا]قل|कम से कम|ज़्यादा से ज़्यादा', '超过|少于|多于|不到|至少|最多|低于|高于', '以上|以下|未満|より|を超え|以内|이상|이하|미만|보다| ?से (?:कम|अधिक|ज़्यादा)'] as const
const A_LIMIT = `(?<limit>\\d{1,3}(?:[.,]\\d+)?|${IN_WORDS.flat().join('|')})`
const LIMITS = [
  new RegExp(`(?:(?<!\\p{L})(?:${MORE_OR_LESS[0]})|${MORE_OR_LESS[1]})\\s?${A_LIMIT}(?![.,'’ ]?\\d)`, 'giu'),
  new RegExp(`(?<![\\p{N}.,第제])${A_LIMIT}\\s?[\\p{Script=Han}\\p{Script=Hangul}つ]{0,2}?\\s?(?:${MORE_OR_LESS[2]})`, 'giu'),
]
const PER_HUNDRED = new RegExp(`^\\s?(?:${PERCENT})`, 'iu')
/** What another rule reads: a span of time, and what is written with a word for the noughts. */
const NO_LIMIT = new RegExp(`^(?:[ -]?(?:${UNITS.map(({ words }) => words).join('|')})(?!\\p{L})| ?(?:${UNITS.map(({ joined }) => joined).join('|')})|\\s?(?:thousand|million|billion|tausend|milli|mille|mil(?!\\p{L})|mila|milion|milh|हज़ार|लाख|करोड़|ألف|آلاف|مليون|[万萬億亿千百만억천백]))`, 'iu')
/**
 * "How many of our active customers gave us less than three stars on average?" came back with everybody who had given any, and 3 stood nowhere (#2481). "At least four" is "more than three" too. One is
 * none of these: with at least one order is whoever has an order.
 */
function limitLeftOut(question: string, query: string, lines: readonly string[]): string | null {
  const all = lines.join('\n')
  const numbers = [...`${query}\n${all}`.matchAll(A_NUMBER)].map(([one]) => Number(one))
  for (const found of LIMITS.flatMap((pattern) => [...question.matchAll(pattern)])) {
    const written = found.groups!['limit']!.toLowerCase()
    const many = /\d/.test(written) ? Number(written.replace(',', '.')) : IN_WORDS.findIndex((words) => words.includes(written)) + 2
    const behind = question.slice(found.index + found[0].toLowerCase().indexOf(written) + written.length)
    // 78 % in digits was looked for already (`shareLeftOut`)
    const isShare = PER_HUNDRED.test(behind)
    if (many < 2 || NO_LIMIT.test(behind) || (isShare && /\d/.test(written))) continue
    const near = isShare ? [0, 100].flatMap((whole) => [many, many / 100, whole / 100 - many / 100, whole / 100 + many / 100, whole - many, whole + many]) : Number.isInteger(many) ? [many - 1, many, many + 1] : [many]
    if (!numbers.some((one) => near.some((other) => Math.abs(one - other) < 1e-9)) && !(/\D/.test(written) && new RegExp(`(?<!\\p{L})${RegExp.escape(written)}(?!\\p{L})`, 'iu').test(all))) return found[0]
  }
  return null
}

const TOO_LATE = /(?<!\p{L})(?:too late|late|delayed|behind time|unpünktlich\p{L}*|zu spät|verspätet\p{L}*|en retard|trop tard|con retraso|tarde|in ritardo|atrasad\p{L}*|com atraso)(?!\p{L})|遅れ|遅延|늦|지연|迟|晚|延误|देर|متأخر/iu
const ON_TIME = /(?<!\p{L})(?:on[ _-]time|punctual\p{L}*|pünktlich\p{L}*|rechtzeitig\p{L}*|à temps|à l['’]heure|a tiempo|puntual\p{L}*|in tempo|no prazo)(?!\p{L})|期日どおり|定刻|제때|정시|准时|按时/iu
/**
 * "How many of a hundred left too late?" was answered with the 80 that left on time (#2481): the number of the company is the other part of the whole. `said`: the word of the question, `name`: the number, when
 * its line names it. Null: query takes the rest already, or the number counts what is late.
 */
export function restAsked(question: string, query: string, lines: readonly string[]): { said: string; name: string | null } | null {
  const said = TOO_LATE.exec(question)?.[0]
  if (said === undefined || /(?<![\d.])100(?:\.0+)?\s*-/.test(query) || ON_TIME.test(question)) return null
  const line = lines.find((one) => IN_PERCENT.test(one) && ON_TIME.test(one) && !TOO_LATE.test(one))
  return line === undefined ? null : { said, name: IN_PERCENT.exec(line)?.[1] ?? null }
}

/** The year in which something was. "At the end of 2025" and "before 2026" are chosen by a day on one side of it, and name no such year here. */
const IN_A_YEAR = /(?<![\p{L}\p{M}])(?:in|im(?: jahre?| kalenderjahr)?|en(?: el año| l['’]an)?|nel|em|during|während)\s+((?:19|20)\d\d)(?![\d.,/-]*\d)|(?<!\d)((?:19|20)\d\d)(?:年(?!末|底|まで|初|[から前以\d])|년(?!\s*(?:말|초|까지|이전|이후|\d)))/giu
/**
 * "How many different customers ordered from us in 2025?" with `ordered_on < '2026-01-01'` counted everybody since the beginning (#2481). The query has a time, so nothing said that it is another one. Null:
 * it names the year, or it has no other year, and that is said elsewhere (`timeLeftOut`).
 */
function yearLeftOut(question: string, query: string, lines: readonly string[], daysOfQuery: string): string | null {
  const said = [withPlainNames(query), daysOfQuery].join(' ')
  if (!/(?<!\d)(?:19|20)\d\d(?=-|')/.test(said)) return null
  const all = [said, ...lines].join(' ')
  return [...question.matchAll(IN_A_YEAR)].map(([, year, other]) => (year ?? other)!).find((year) => !new RegExp(`(?<!\\d)${year}(?!\\d)`).test(all)) ?? null
}

/** What the question says and the query does not, as it was said. `lines`: what the map says of the numbers of the company that the query uses, `days`: the days that the words of a time in it stand for. Null: nothing. */
export function notWritten(asked: string, query: string, lines: readonly string[], today: string, daysOfQuery = ''): { said: string; is: 'code' | 'number' | 'span' | 'share' | 'limit' | 'month' | 'year' } | { said: string; is: 'country'; code: string } | null {
  const question = plainDigits(asked).replace(/\s+/g, ' ')
  const written = digitsIn([query, ...lines].join('\n'))
  for (const [is, pattern] of [['code', A_CODE], ['number', A_LONG_NUMBER]] as const) {
    for (const [said] of question.matchAll(pattern)) if (![...digitsIn(said)].every((one) => written.has(one))) return { said, is }
  }
  // "above 2 million" is 2000000 in the query. What a number of the company counts for each thousand can stand in its line in words
  const given = new GivenNumbers().text(lines.join('\n'))
  for (const [one] of query.matchAll(/\d+(?:\.\d+)?/g)) given.number(one)
  for (const { written: said, values } of writtenShort(question)) if (!values.some(given.gave)) return { said, is: 'number' }
  // the days of a query can be worked out already: `during('2026-07-05 to 2026-12-31')` are the last 180 days
  const days = [today, ...(query.match(/\d{4}-\d\d-\d\d/g) ?? [])].map(dayOf).filter(Number.isFinite)
  const spans = days.flatMap((one, at) => days.slice(at + 1).map((other) => Math.abs(one - other)))
  for (const [said, count, ...units] of SPANS.flatMap((span) => [...question.matchAll(span)])) {
    const many = /\d/.test(count!) ? Number(count) : IN_WORDS.findIndex((words) => words.includes(count!.toLowerCase())) + 2
    const { days: [least, most], each } = UNITS[units.findIndex((unit) => unit !== undefined)]!
    // three months are 84 to 93 days. "In each of the three years" has each year written by itself
    const isWritten = many < 2 || written.has(String(many)) || [...written].some((one) => Number(one) >= many * least && Number(one) <= many * most) || (least === 365 && written.has(String(many * 12))) || new Set(each && query.match(each)).size >= many
      || spans.some((span) => span >= many * least - 1 && span <= many * most + 1)
    if (!isWritten) return { said, is: 'span' }
  }
  const share = shareLeftOut(question, query, lines)
  if (share !== null) return { said: share, is: 'share' }
  const limit = limitLeftOut(question, query, lines)
  if (limit !== null) return { said: limit, is: 'limit' }
  const country = countriesIn(asked).find(({ code }) => !hasCountry(code, query, lines))
  if (country) return { said: country.name, is: 'country', code: country.code }
  const month = monthLeftOut(asked, query, daysOfQuery)
  if (month !== null) return { said: month, is: 'month' }
  const year = yearLeftOut(question, query, lines, daysOfQuery)
  return year === null ? null : { said: year, is: 'year' }
}

/**
 * "For which regions is the turnover above a million?" and for none of them: no line comes back, and "none" is the answer. A model that only reads that there is no number leaves the condition out and
 * shows all of them, or says that the sources know nothing about it. "Which product groups did we not sell?" with NOT EXISTS, when each of them was sold, is the same: a model then counted the
 * single products that nobody had bought. Empty: nothing in the statement chooses among lines.
 */
export const noneFits = (statement: string, count: string): string => {
  const [passes] = /\bhaving\b|\bnot\s+exists\b/i.exec(statement.replace(/'(?:[^']|'')*'/g, "''")) ?? []
  return passes === undefined ? '' : ` No line passes ${/^having$/i.test(passes) ? 'HAVING' : 'NOT EXISTS'}, and that can be the answer: there is none. When each condition says what the question says, also in the unit of its number, ${count}, and say in unit what one line stands for, such as "regions": the card then says 0. Never leave the condition out in place of that: the card would show those that do not fit.`
}

const SAYS_NOT = new RegExp([
  String.raw`(?<!\p{L})(?:${['not|never|none|neither|without', 'nicht|nie(?:mals)?|kein\\p{L}*|ohne', 'pas|jamais|aucune?s?|sans', 'nunca|ning[uú]n\\p{L}*|sin', 'non|mai|nessun\\p{L}*|senza', 'não|nenhum\\p{L}*|sem', 'niet|nooit|geen|zonder'].join('|')})(?!\p{L})|n['’]t(?!\p{L})|(?<=(?:which|who|whose|qu[eé]|cu[aá]les|qui[eé]n(?:es)?) (?:\p{L}+ ){0,4})no(?!\p{L}|\.? ?\d| (?:more|less|fewer|later) )`,
  'ない|なかった|ません', '[没沒未无無]|不(?!同)', '않|없|(?<!\\p{L})(?:안|못) ', String.raw`(?<![\p{L}\p{M}])(?:नहीं|बिना)(?![\p{L}\p{M}])`, String.raw`(?<!\p{L})(?:لم|لا|ليس|بدون|دون)(?!\p{L})`,
].join('|'), 'iu')
const CHOOSES_NOT = /\bnot\b|<>|!=|=\s*0(?![\d.])|\bis\s+null\b|<|\bexcept\b/i
/**
 * "Which product groups did we not sell at all in December?", answered with the turnover of each group that was sold, which were all of them (#2481). Only of a question for which ones: "how many orders
 * are not paid" can go by a state that says so.
 */
export const takesThoseThatHave = (question: string, query: string): boolean => asksWhichOnes(question) && SAYS_NOT.test(question.normalize('NFC')) && !CHOOSES_NOT.test(query.replace(/'(?:[^']|'')*'/g, "''"))
