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
const timesOf = (days: string | undefined): Map<string, Days> =>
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
const wordsSaid = (question: string): number => question.trim().split(/\s+/).length + Math.floor((question.match(WRITTEN_TOGETHER)?.length ?? 0) / 2.5)
/** "And in November?" asks for nothing without the question before it. */
export const goesOn = (question: string): boolean => GOES_ON.test(question.trim()) || wordsSaid(question) < 5

/** A question that goes on and names no time was about the one before it: "And what were those worth?" after December 2026 came as December 2025. The time that holds, as a query writes it. Null: nothing to say. */
export function timeOfNobody(question: string, days: string | undefined, before: string | undefined): string | null {
  const [[was, other], now] = [[...timesOf(before)], [...timesOf(days).keys()]]
  if (was === undefined || other !== undefined || now.length === 0 || now.includes(was[0])) return null
  return timeIn(question) !== null || monthsIn(question).length > 0 || MOVES.test(question) ? null : during(nameOf(was[1]))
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
