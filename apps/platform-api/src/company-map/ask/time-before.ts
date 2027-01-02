/**
 * "And in the year before?" after the turnover of November 2026 was the whole of 2025, "and the month before" after October was November, and "a year earlier" after August went back to the October of the
 * first question (#2481). Which time the last answer was about, and which ones lie beside it, is a matter of a program: the model hears them as they are written in a query.
 */
import { type Days, daysMoved, nameOfUnit, PERIOD_UNITS, type PeriodUnit, unitAround } from '@nexgile/agent-spec/asked'
import { monthsIn, timeAsAsked, timeIn } from '@nexgile/shared/databases/asked-in'

const during = (days: string): string => `during('${days}')`
const unitOf = ({ from, to }: Days): PeriodUnit | null => PERIOD_UNITS.find((unit) => { const whole = unitAround(from, unit); return whole?.from === from && whole.to === to }) ?? null
const nameOf = (time: Days): string => { const unit = unitOf(time); return unit ? nameOfUnit(time.from, unit) : `${time.from} to ${time.to}` }

/** The times in the facts of an answer, each once. */
export const timesOf = (days: string | undefined): Map<string, Days> =>
  new Map([...(days ?? '').matchAll(/" is (\d{4}-\d\d-\d\d)(?: to (\d{4}-\d\d-\d\d))?\./g)].map(([, from, to = from]) => [`${from} ${to}`, { from: from!, to: to! }]))

/** Words that move a time or name one, in the languages of the app, and in Hindi, Arabic and Dutch: who says one of these means another time than the last one, or may. */
const MOVES = new RegExp([
  String.raw`(?<![\p{L}\p{M}])(?:before|after|earlier|later|previous|prior|preceding|following|next|since|today|currently|ever|always|ago|until|so far|total|overall|years?|months?|quarters?|weeks?|days?|yearly|monthly|weekly|daily)(?![\p{L}\p{M}])`,
  // "now by region" is no time, and "and now?" is one
  String.raw`(?<![\p{L}\p{M}])(?:now|then|jetzt|dann|maintenant|ahora|agora|adesso|ora|nu)[\s?!.]*$`,
  String.raw`(?<![\p{L}\p{M}])(?:davor|danach|zuvor|vorher|nachher|früher|später|seit\p{L}*|heute|aktuell|derzeit|bisher|jemals|immer|insgesamt|überhaupt|nächste[nmrs]?|folgende[nmrs]?|damals|bis)(?![\p{L}\p{M}])|jahr|monat|quartal|woche|täglich`,
  String.raw`(?<![\p{L}\p{M}])(?:avant|après|plus tôt|plus tard|suivante?s?|prochaine?s?|depuis|aujourd|actuellement|jamais|toujours|total|ans?|années?|mois|trimestres?|semaines?|jours?)(?![\p{L}\p{M}])`,
  String.raw`(?<![\p{L}\p{M}])(?:antes|después|depois|anterior(?:es)?|siguientes?|seguintes?|próxim[oa]s?|desde|hoy|hoje|siempre|sempre|años?|anos?|mes(?:es)?|mês|trimestres?|semanas?|días?|dias?)(?![\p{L}\p{M}])`,
  String.raw`(?<![\p{L}\p{M}])(?:prima|dopo|precedent[ei]|successiv[oi]|prossim[oi]|da allora|oggi|sempre|ann[oi]|mes[ei]|trimestr[ei]|settiman[ae]|giorn[oi])(?![\p{L}\p{M}])`,
  String.raw`(?<![\p{L}\p{M}])(?:daarvoor|daarna|eerder|later|volgende?|sinds|vandaag|ooit|altijd|jaar|jaren|maand(?:en)?|kwarta(?:al|len)|we(?:ek|ken)|dag(?:en)?)(?![\p{L}\p{M}])`,
  '[前次後后先翌]|以[来來]|今|現在|现在|年|月|日|週|周|期|전|후|다음|이후|지금|현재|오늘|년|달|월|분기|주',
  'पहल|बाद|अगल|अब|आज|साल|वर्ष|मही|तिमाही|दिन|قبل|بعد|التالي|منذ|الآن|اليوم|سنة|السنة|عام|العام|شهر|الشهر|ربع|الربع|أسبوع',
].join('|'), 'iu')

const GOES_ON = new RegExp(String.raw`^[^\p{L}\p{N}]*(?:${[
  'and|but|only|or|also|the same|what about|how about', 'und|aber|nur|oder|auch|das gleiche|dasselbe', 'et|mais|ou|seulement|aussi|la même chose|pareil', 'y|pero|o|sólo|solo|también|lo mismo', 'e|ma|anche|invece|solo|lo stesso', 'mas|só|também|o mesmo', 'en|maar|ook|alleen|hetzelfde', 'och|men|og',
  'और|लेकिन|या|सिर्फ़?|केवल|वही|तो', 'لكن|[أا]و|فقط|[أا]يض[ًا]{0,2}|نفس|وماذا|وكم|وما|وفي|ومن',
].join('|')})(?![\p{L}\p{M}])|^(?:では|じゃあ|それ|その|そして|同じ|でも|しかし|ちなみに|あと|うち|那么?|[這这]|它|其中|而|但|同样|另外|还有|그럼|그러면|그리고|그건|그것|그중|하지만|그런데|같은|그 )`, 'iu')
/** Japanese and Chinese put nothing between two words, and a whole question of them is no single one. */
const WRITTEN_TOGETHER = /[\p{Script=Han}\p{Script=Hiragana}\p{Script=Katakana}]/gu
const wordsSaid = (question: string): number => (question.match(/[^\s]*[\p{L}\p{N}][^\s]*/gu)?.length ?? 0) + Math.floor((question.match(WRITTEN_TOGETHER)?.length ?? 0) / 2.5)
/** "From how many different customers?" says nothing of what came from them. */
const OF_IT = /^[^\p{L}\p{N}]*(?:from|of|by|with|for|in|to|at|on|von|aus|bei|nach|mit|für|in|an|zu|de|à|par|pour|avec|dans|chez|a|por|para|con|en|da|di|per|em|com|van|voor|met|bij|naar)\s/iu
/** "And in November?" asks for nothing without the question before it. */
export const goesOn = (question: string): boolean => GOES_ON.test(question.trim()) || wordsSaid(question) < (OF_IT.test(question.trim()) ? 6 : 5)

/** A question that goes on and names no time was about the one before it: "And what were those worth?" after December 2026 came as December 2025. The time that holds, as a query writes it. Null: nothing to say. */
export function timeOfNobody(question: string, days: string | undefined, before: string | undefined): string | null {
  const [[was, other], now] = [[...timesOf(before)], [...timesOf(days).keys()]]
  if (was === undefined || other !== undefined || now.length === 0 || now.includes(was[0])) return null
  return hasTime(question) ? null : during(nameOf(was[1]))
}

/**
 * "Only repairs" after the jobs of December came as the repairs of all years, 638 in place of 37, and nothing was said (#2481). `days`: '' where the query chooses no time at all, and undefined where it
 * could not be read. Whoever calls it knows that both count the same: "And how many customers do we have?" after a turnover of December asks for no month.
 */
export function timeDropped(question: string, days: string | undefined, before: string | undefined): string | null {
  const [was, other] = [...timesOf(before).values()]
  return days !== '' || was === undefined || other !== undefined || hasTime(question) ? null : during(nameOf(was))
}
const hasTime = (question: string): boolean => timeIn(question) !== null || monthsIn(question).length > 0 || MOVES.test(question)

/**
 * "The same for November" after December 2026 came as November 2025, with a 0 that nothing was said about (#2481). A month without a year is the last one that there was, or the one of the year that the last
 * answer was about. `question`: as it was typed. `before`: the facts of the last answer that had a time. Null: the question names no month alone, or one of these two is counted.
 */
export function yearOfNobody(question: string, days: string | undefined, before: string | undefined, today: string): { said: string; was: string; meant: string } | null {
  const [[was, other], [named, second]] = [[...timesOf(days).values()], monthsIn(question)]
  if (was === undefined || other !== undefined || named === undefined || second !== undefined || unitOf(was) !== 'month' || Number(was.from.slice(5, 7)) !== named.month) return null
  const rest = question.normalize('NFC').replace(named.said, ' ')
  if (/\p{N}/u.test(rest) || MOVES.test(rest) || LAST_ONE.test(rest)) return null
  const [year, month] = [Number(today.slice(0, 4)), String(named.month).padStart(2, '0')]
  const last = `${today.slice(5, 7) < month ? year - 1 : year}`
  // in the first week of January "in January" is the month that has just begun, or the whole one of last year: the card says which
  const may = [last, ...(today.slice(5, 7) === month && Number(today.slice(8, 10)) < 8 ? [`${year - 1}`] : []), ...[...timesOf(before).values()].flatMap(({ from, to }) => [from.slice(0, 4), to.slice(0, 4)])]
  return may.includes(was.from.slice(0, 4)) ? null : { said: named.said, was: was.from.slice(0, 4), meant: during(`${last}-${month}`) }
}
/** "Last November" and "next March" say for themselves which one. */
const LAST_ONE = /(?<![\p{L}\p{M}])(?:last|letzte[mnrs]?|vergangene[mnrs]?|vorige[mnrs]?|derni(?:er|ère)|passée?|pasad[oa]|últim[oa]|scors[oa]|passad[oa]|vorige?|afgelopen|कल|पिछल\p{M}?)(?![\p{L}\p{M}])|الماضي|[去昨]|지난|작년/iu

/** "Only repairs" after a number is that number, of these rows alone: a small model asked back what it should count (#2481). */
const ONLY = new RegExp(String.raw`^[^\p{L}\p{N}]*(?:(?:and|now|then|but|und|jetzt|dann|aber|et|mais|y|pero|e|ma|mas|en|maar)[\s,]+)?(?:only|just|nur|bloß|lediglich|ausschließlich|seulement|uniquement|juste|sólo|solo|solamente|únicamente|soltanto|apenas|só|somente|alleen|enkel|slechts|सिर्फ़?|केवल|فقط|[只仅僅])(?![\p{Script=Latin}\p{Script=Devanagari}\p{Script=Arabic}\p{M}])|(?:\s(?:only|nur|seulement|uniquement|solamente|solo|apenas|alleen)|だけ|のみ|만|فقط)[\s?!.。？]*$`, 'iu')
export const takesSome = (question: string): boolean => ONLY.test(question.trim()) && wordsSaid(question) < 8

/** What speaks of the rows or the amount of the answer before. */
const THAT = new RegExp([
  String.raw`(?<![\p{L}\p{M}])(?:that|those|these|them|they|it|this|das|davon|diese[mnrs]?|die|sie|denen|deren|ça|cela|ceux|celles|eux|elles|ils|es[oa]s?|ell[oa]s|est[oa]s|quest[oaei]|quell[oaei]|loro|isso|ess[ea]s?|del[ea]s|el[ea]s|dat|deze|die|ze|daarvan)(?![\p{L}\p{M}])`,
  'それ|その|そのうち|[这這那]|其中|它|그|이 중|이들|वह|वे|उन|इन|ये|यह|ذلك|هذ[ها]|هؤلاء|منه|تلك',
].join('|'), 'iu')
export const speaksOfThat = (question: string): boolean => goesOn(question) && THAT.test(question) || /^[^\p{L}]*(?:how many|wie ?viele?n?|combien|cu[áa]nt[oa]s|quant[ei]|quant[oa]s|hoeveel)\s/iu.test(question) && THAT.test(question) && wordsSaid(question) < 9

const JOINED = /^(?:and|und|et|y|e|ed|en|och|og|और|و) /u
const plainly = (text: string): string => text.normalize('NFC').toLowerCase().replace(/[^\p{L}\p{M}\p{N}]+/gu, ' ').trim()
/**
 * "How much money is overdue today, and how many customers is that?" is no whole form of "How many customers is that?": the first half has its answer already, and the card said that half of what was asked
 * is missing (#2481). Then the question stands as it was typed, with the one that it goes on from behind it.
 */
export function withoutAnswered(whole: string, question: string, before: readonly string[]): string {
  const [all, own] = [plainly(whole), plainly(question).replace(JOINED, '')]
  const first = before.find((one) => {
    const was = plainly(one)
    const rest = was !== '' && all.startsWith(`${was} `) ? all.slice(was.length + 1) : ''
    return JOINED.test(rest) && rest.replace(JOINED, '') === own
  })
  return first === undefined || own === '' ? whole : `${question.trim()} (${first.trim()})`
}

const MONTH = new Intl.DateTimeFormat('en', { year: 'numeric', month: 'long', timeZone: 'UTC' })
/** The time of an answer for its card, in the language of the question, where the model chose days and did not say which: two bars for "Is that more than the target?" had no month. Null: it was about no time, or about several. */
export function timeOfCard(days: string | undefined, question: string): string | null {
  const [time, other] = [...timesOf(days).values()]
  if (time === undefined || other !== undefined) return null
  const unit = unitOf(time)
  const year = time.from.slice(0, 4)
  return timeAsAsked(unit === 'year' ? year : unit === 'quarter' ? `${nameOf(time).slice(-2)} ${year}` : unit === 'month' ? MONTH.format(Date.parse(time.from)) : unit === 'day' ? time.from : `${time.from} to ${time.to}`, question)
}

/** What nothing can have happened in yet, as a query writes it: every time of the answer begins after today (`2026-12-31`). Null: one of them has begun, or there is none. */
export function notYetCome(days: string | undefined, today: string): string | null {
  const times = [...timesOf(days).values()]
  return times.length > 0 && times.every(({ from }) => from > today) ? times.map((time) => during(nameOf(time))).join(', ') : null
}

/** `days`: the facts of the last answer, such as `"last month" is 2026-11-01 to 2026-11-30.` Null: it was about no time, or about several, and then nobody knows which of them the next question goes by. */
export function timesBeside(days: string | undefined): string | null {
  const [time, other] = [...timesOf(days).values()]
  if (time === undefined || other !== undefined) return null
  const unit = unitOf(time)
  const [before, after] = unit === null ? [null, null] : [daysMoved(time, unit, -1), daysMoved(time, unit, 1)]
  // the weeks of two years do not lie on the same days
  const yearBefore = unit === 'year' || unit === 'week' ? null : daysMoved(time, 'year', -1)
  return [
    `Its time was ${during(nameOf(time))}.`, ...(before ? [`"The ${unit} before" it is ${during(nameOf(before))}.`] : []), ...(after ? [`"The ${unit} after" it is ${during(nameOf(after))}.`] : []),
    ...(yearBefore ? [`"The year before", "a year before" and "a year earlier" mean the same ${unit ?? 'days'} of the other year, ${during(nameOf(yearBefore))}, and not the whole year.`] : []),
  ].join(' ')
}
