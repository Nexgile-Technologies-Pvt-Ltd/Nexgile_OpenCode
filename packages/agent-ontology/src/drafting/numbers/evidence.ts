/** Whether words of a company say something: a number in digits or in a word, the value of a state, or a currency (DRF-2). Only then may a formula hold it. */
import { standsIn } from '../../papers/stems.ts'

const COUNT_WORDS: Readonly<Record<string, number>> = {
  one: 1, two: 2, three: 3, four: 4, five: 5, six: 6, seven: 7, eight: 8, nine: 9, ten: 10, eleven: 11, twelve: 12, fourteen: 14, fifteen: 15, twenty: 20, thirty: 30, sixty: 60, ninety: 90, half: 0.5,
  ein: 1, eine: 1, einem: 1, einer: 1, eines: 1, zwei: 2, drei: 3, vier: 4, fünf: 5, sechs: 6, sieben: 7, acht: 8, neun: 9, zehn: 10, elf: 11, zwölf: 12, vierzehn: 14, fünfzehn: 15, zwanzig: 20, dreißig: 30, sechzig: 60, neunzig: 90,
  // without those that are a word of another language here: "due", "once", "sei", "um"
  un: 1, une: 1, deux: 2, trois: 3, quatre: 4, cinq: 5, sept: 7, huit: 8, neuf: 9, dix: 10, onze: 11, douze: 12, quinze: 15, vingt: 20, trente: 30, soixante: 60,
  una: 1, dos: 2, tres: 3, cuatro: 4, cinco: 5, seis: 6, siete: 7, ocho: 8, nueve: 9, diez: 10, doce: 12, quince: 15, veinte: 20, treinta: 30, sesenta: 60, noventa: 90,
  tre: 3, quattro: 4, cinque: 5, sette: 7, otto: 8, nove: 9, dieci: 10, undici: 11, dodici: 12, quindici: 15, venti: 20, trenta: 30, sessanta: 60, novanta: 90,
  uma: 1, dois: 2, duas: 2, três: 3, quatro: 4, sete: 7, oito: 8, dez: 10, doze: 12, vinte: 20, trinta: 30,
}
/** Chinese and Japanese count with signs of their own, and Korean with words in front of a time. */
const SIGNS: Readonly<Record<string, number>> = { 一: 1, 二: 2, 两: 2, 三: 3, 四: 4, 五: 5, 六: 6, 七: 7, 八: 8, 九: 9, 한: 1, 두: 2, 세: 3, 네: 4 }
function readSigns(text: string): number | null {
  if (/^\d/.test(text)) return Number(text)
  const [, tens, ones] = /^(?:([二两三四五六七八九]?)十)?([一二两三四五六七八九한두세네]?)$/u.exec(text) ?? []
  return tens === undefined && !ones ? null : (tens === undefined ? 0 : (SIGNS[tens] ?? 1) * 10) + (SIGNS[ones!] ?? 0)
}
/** A time in days, as people count it. */
const DAYS: ReadonlyArray<readonly [RegExp, readonly number[]]> = [
  [/^(?:week|weeks|woche|wochen|semaines?|semanas?|settiman[ae])$/, [7]], [/^(?:fortnight|fortnights)$/, [14]], [/^(?:month|months|monat|monate|monaten|monats|mois|meses|mês|mes[ei])$/, [30, 31]], [/^(?:quarter|quarters|quartal|quartale|quartalen|trimestres?|trimestri)$/, [90, 91, 92]], [/^(?:year|years|jahr|jahre|jahren|jahres|ans|années?|años?|ann[oi]|anos?)$/, [365, 366]],
]
/** "90日", "3か月", "两周", "1년": the unit follows its number without a space. "4月" is April, and no four months. */
const TIMES = /(?<![\d.,])(\d{1,4}|[一二两三四五六七八九]?十?[一二两三四五六七八九十]|[한두세네](?=\s?[주달]))\s?(日|天|일|週|周|星期|주|[かヶケカヵ箇個个]月|개월|달|四半期|季度|분기|年|년)/gu
const LENGTHS: ReadonlyArray<readonly [RegExp, readonly number[]]> = [[/^[日天일]$/u, [1]], [/^[週周주]|^星期/u, [7]], [/月$|^개월|^달/u, [30, 31]], [/^(?:四半期|季度|분기)$/u, [90, 91, 92]], [/^[年년]$/u, [365, 366]]]
/** "Un an" and "un mes". Alone both are a word of another language. */
const ONE_TIME = /(?<![\p{L}\d])(\d+|un) (an|mes)(?!\p{L})/giu
const timesIn = (text: string): Array<{ count: number; lengths: readonly number[] }> => [...[...text.matchAll(ONE_TIME)].map(([, count, unit]) => ({ count: /^\d/.test(count!) ? Number(count) : 1, lengths: /^an$/i.test(unit!) ? [365, 366] : [30, 31] })), ...[...text.matchAll(TIMES)].flatMap(([, written, unit]) => {
  const count = readSigns(written!)
  return count === null ? [] : [{ count, lengths: LENGTHS.find(([name]) => name.test(unit!))![1] }]
})]
const CURRENCY_WORDS: Readonly<Record<string, string>> = {
  EUR: 'euro|euros|€|ユーロ|欧元|유로', USD: 'dollar|dollars|us$|dólar|dólares|dollaro|dollari|ドル|美元|달러', GBP: 'pound|pounds|pfund|£|livres sterling|ポンド|英镑|파운드', CHF: 'franken|francs|sfr|francs suisses', JPY: 'yen|¥|円|日元|엔', CNY: 'yuan|renminbi|人民币|人民元|元|위안', KRW: 'won|₩|원|ウォン|韩元', INR: 'rupee|rupees|₹', PLN: 'zloty|złoty', SEK: 'kronor|kronen', DKK: 'kroner', CZK: 'koruna|kronen', TRY: 'lira', BRL: 'reais',
}

export interface Evidence {
  /** `ofDays`: it is compared with a number of days, and then "three months" says 90 too. "The first of these 90 days" makes it one more or less. */
  hasNumber(value: number, ofDays?: boolean): boolean
  hasText(value: string): boolean
  hasCurrency(code: string): boolean
}

export function evidenceOf(texts: readonly string[]): Evidence {
  const all = texts.filter((one) => one !== '')
  const [numbers, days] = [new Set<number>(), new Set<number>()]
  for (const text of all) {
    const words = text.toLowerCase().match(/\d+(?:[.,]\d+)*|[\p{L}\p{M}]+/gu) ?? []
    words.forEach((word, at) => {
      const count = /^\d/.test(word) ? readNumber(word) : COUNT_WORDS[word] === undefined ? null : [COUNT_WORDS[word]!]
      for (const one of count ?? []) numbers.add(one)
      const unit = DAYS.find(([name]) => name.test(word))?.[1]
      const before = at === 0 ? undefined : words[at - 1]!
      // "more than a month ago" has no number before it
      const times = before === undefined ? [1] : /^\d/.test(before) ? readNumber(before) : [COUNT_WORDS[before] ?? 1]
      for (const length of unit ?? []) for (const one of times) days.add(length * one)
    })
    for (const { count, lengths } of timesIn(text)) { numbers.add(count); for (const length of lengths) days.add(length * count) }
  }
  return {
    hasNumber: (value, ofDays = false) => numbers.has(value) || (ofDays && [value, value - 1, value + 1].some((one) => numbers.has(one) || days.has(one))),
    hasText: (value) => value.trim() === '' || all.some((text) => standsIn(text, value)),
    hasCurrency: (code) => all.some((text) => standsIn(text, code) || (CURRENCY_WORDS[code] ?? '').split('|').some((word) => word !== '' && standsIn(text, word))),
  }
}
/** "Within 5 days", "innerhalb von 5 Tagen", "a week": a time is named there, however long it is. */
export function saysDays(texts: readonly string[]): boolean {
  return texts.some((text) => timesIn(text).length > 0 || (text.toLowerCase().match(/\d+(?:[.,]\d+)*|[\p{L}\p{M}]+/gu) ?? []).some((word, at, words) => DAYS.some(([name]) => name.test(word)) || (/^(?:days?|tage?n?|jours?|d[ií]as?|giorn[oi])$/.test(word) && at > 0 && (/^\d/.test(words[at - 1]!) || COUNT_WORDS[words[at - 1]!] !== undefined))))
}
/** "The day on which we count is the first of these 90 days": that day is one of the 90, whatever "at most 90 days old" says before it. */
export function countsFirstDay(texts: readonly string[], days: number): boolean {
  const first = new RegExp(`(?<!\\p{L})(?:first|erste[nmrs]?|premier|primero?|primeiro|primo|eerste)(?!\\p{L})[^.;\\d]{0,30}${days}(?![\\d.,]*\\d)`, 'iu')
  // "この90日の初日", "这90天的第一天", "90일의 첫날"
  const behind = new RegExp(`(?<![\\d.,])${days}\\s?[日天일][^。.;\\d]{0,12}(?:初日|最初の日|1日目|一日目|第一天|首日|第1天|첫날|첫째 날|첫 번째 날)`, 'u')
  return texts.some((text) => first.test(text) || behind.test(text))
}
/** A currency is named there, whichever it is. */
export function saysCurrency(texts: readonly string[]): boolean { const said = evidenceOf(texts); return Object.keys(CURRENCY_WORDS).some((code) => said.hasCurrency(code)) }
const RATE = /(?<!\p{L})(?:rates?|\p{L}*kurs(?:e|es)?|\p{L}*koers|taux|c[aâ]mbio|tasso)(?!\p{L})|レート|為替|汇率|환율/iu
/** What a sentence about currencies says of the rate: "… with the rate [of the month in which the order was placed]". Null: it says nothing of one. */
export function saidOfRate(text: string): string | null {
  const at = RATE.exec(text)
  // a table of the days or months is no thing whose day is meant
  return at && saysCurrency([text]) ? (text.slice(at.index + at[0].length).split(/[.;]\s/)[0] ?? '').replace(/\p{L}+/gu, (word) => (/^(?:days?|dates?|tage?s?|datums?)$/i.test(word) || DAYS.some(([name]) => name.test(word.toLowerCase())) ? '' : word)) : null
}
/** "1,000" is a thousand in one language and one in another, and both are what somebody wrote. */
function readNumber(text: string): number[] {
  const plain = [text.replaceAll(',', ''), text.replaceAll('.', '').replace(',', '.')].map(Number).filter(Number.isFinite)
  return [...new Set(plain)]
}
