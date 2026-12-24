/**
 * TRC-4: the days from and until which a text says that it holds: "Valid from 1 July 2027", "gültig bis 30.06.2027",
 * "自 2027 年 7 月 1 日起施行".
 *
 * It is a proposal. A wrong one costs a person a click, a missing one costs nothing they had before. So a day counts only
 * beside words for it, and a text that names several first or several last days, such as a list of rates, says nothing of
 * itself. A day that can be read in two ways (03/04/2027) is left out.
 *
 * `findDays` reads the first page of a file, and its name. In a passage a person picked (`findDaysOfPassage`), "from 1 July
 * 2027" is enough.
 */
import { KNOWLEDGE_VALIDITY_FIRST_DAY, KNOWLEDGE_VALIDITY_LAST_DAY, KNOWLEDGE_VALIDITY_WORDS_MAX_CHARS, type KnowledgeValidityFound } from '@nexgile/platform-client'

/** Raised when other words are found: every file is then read again (read.ts). */
export const VALIDITY_READ_VERSION = 2

const MONTHS: readonly string[] = [
  'january|januar|jänner|jaenner|jan|jän',
  'february|februar|feb',
  'march|märz|maerz|mar|mär|mrz',
  'april|apr',
  'may|mai',
  'june|juni|jun',
  'july|juli|jul',
  'august|aug',
  'september|sept|sep',
  'october|oktober|oct|okt',
  'november|nov',
  'december|dezember|dec|dez',
]
const MONTH = `(?:${MONTHS.join('|')})(?!\\p{L})\\.?`
/** 2027年7月1日, 2027 年 7 月, 2027.7.1 */
const DAY_ZH = String.raw`\d{4}\s?年\s?\d{1,2}\s?月(?:\s?\d{1,2}\s?[日号號])?|\d{4}\.\d{1,2}\.\d{1,2}`
const DAY = String.raw`(?:\d{4}[-/]\d{2}[-/]\d{2}|\d{1,2}(?:st|nd|rd|th|\.)?\s*(?:of\s+)?${MONTH},?\s*\d{4}|${MONTH}\s*\d{1,2}(?:st|nd|rd|th)?,?\s+\d{4}|\d{1,2}\.\s?\d{1,2}\.\s?(?:\d{4}|\d{2})|\d{1,2}/\d{1,2}/\d{4}|${MONTH}\s*\d{4}|${DAY_ZH})(?![\d/-])`

const DAYS_IN = (year: number, month: number) => new Date(Date.UTC(year, month, 0)).getUTCDate()

function dayOf(year: number, month: number, day: number): string | null {
  if (month < 1 || month > 12 || day < 1 || day > DAYS_IN(year, month)) return null
  const iso = `${String(year).padStart(4, '0')}-${String(month).padStart(2, '0')}-${String(day).padStart(2, '0')}`
  return iso >= KNOWLEDGE_VALIDITY_FIRST_DAY && iso <= KNOWLEDGE_VALIDITY_LAST_DAY ? iso : null
}

const monthOf = (word: string) => MONTHS.findIndex((names) => names.split('|').includes(word.toLowerCase())) + 1

/** One day as people write it; of a month without a day its first one, or its last one for an end. */
export function readDay(text: string, edge: 'from' | 'to'): string | null {
  const t = text.trim()
  const iso = /^(\d{4})[-/](\d{2})[-/](\d{2})$/.exec(t)
  if (iso) return dayOf(Number(iso[1]), Number(iso[2]), Number(iso[3]))
  const chinese = /^(\d{4})(?:\s?年\s?|\.)(\d{1,2})(?:\s?月\s?|\.)(\d{1,2})?/.exec(t)
  if (chinese) {
    const [year, month] = [Number(chinese[1]), Number(chinese[2])]
    return dayOf(year, month, chinese[3] ? Number(chinese[3]) : edge === 'from' ? 1 : DAYS_IN(year, month))
  }
  const dotted = /^(\d{1,2})\.\s?(\d{1,2})\.\s?(\d{4}|\d{2})$/.exec(t)
  if (dotted) return dayOf(Number(dotted[3]) + (dotted[3]!.length === 2 ? 2000 : 0), Number(dotted[2]), Number(dotted[1]))
  const slashed = /^(\d{1,2})\/(\d{1,2})\/(\d{4})$/.exec(t)
  if (slashed) {
    const [a, b, year] = [Number(slashed[1]), Number(slashed[2]), Number(slashed[3])]
    // the day comes first in one half of the world, the month in the other
    if (a !== b && a <= 12 && b <= 12) return null
    return a > 12 ? dayOf(year, b, a) : dayOf(year, a, b)
  }
  const word = /\p{L}{3,}/gu.exec(t.replace(/\d(?:st|nd|rd|th)(?!\p{L})/giu, (n) => n[0]!).replace(/\bof\b/i, ''))?.[0]
  const month = word ? monthOf(word) : 0
  if (month === 0) return null
  const numbers = (t.match(/\d+/g) ?? []).map(Number)
  const year = numbers.at(-1)!
  return numbers.length === 1 ? dayOf(year, month, edge === 'from' ? 1 : DAYS_IN(year, month)) : dayOf(year, month, numbers[0]!)
}

function dayBefore(day: string): string {
  return new Date(Date.parse(`${day}T00:00:00Z`) - 86_400_000).toISOString().slice(0, 10)
}

const GUELTIG = '(?:gültig|gueltig)'
const HOLDS = String.raw`(?:effective|applicable|applies|in\s+force|in\s+effect|binding)`
const FROM_WORDS = [
  String.raw`valid\s+(?:as\s+)?(?:from|of|since)`,
  String.raw`valid\s+starting(?:\s+on)?`,
  String.raw`${HOLDS}\s+(?:as\s+)?(?:from|of|since|on|starting(?:\s+on)?)`,
  String.raw`effective(?:\s+date)?`,
  String.raw`with\s+effect\s+from`,
  String.raw`(?:comes?|came|enters?|entered|goes|come|enter)\s+into\s+(?:force|effect)(?:\s+(?:on|from|as\s+of))?`,
  String.raw`takes?\s+effect(?:\s+(?:on|from|as\s+of))?`,
  String.raw`${GUELTIG}\s+(?:ab|seit|vom|von)`,
  String.raw`gilt\s+(?:ab|seit|vom)`,
  String.raw`wirksam\s+(?:ab|seit|zum)`,
  String.raw`in\s+kraft\s+(?:ab|seit)`,
  String.raw`inkrafttreten`,
  String.raw`mit\s+wirkung\s+(?:vom|ab|zum)`,
  String.raw`gültigkeitsbeginn`,
  String.raw`(?:生效|施行|实施|實施|执行|執行|启用|啟用)(?:日期|时间|時間|日)`,
].join('|')
const TO_WORDS = [
  String.raw`valid\s+(?:until|till|through|to|up\s+to)`,
  String.raw`${HOLDS}\s+(?:until|till|through)`,
  String.raw`expir(?:es|y|ation|ing)(?:\s+date)?(?:\s+on)?`,
  String.raw`(?:end\s+of\s+validity|validity\s+ends?(?:\s+on)?)`,
  String.raw`no\s+longer\s+valid\s+after`,
  String.raw`${GUELTIG}\s+bis(?:\s+(?:zum|einschließlich|einschliesslich))?`,
  String.raw`gilt\s+(?:nur\s+)?(?:noch\s+)?bis(?:\s+(?:zum|einschließlich|einschliesslich))?`,
  String.raw`befristet\s+bis(?:\s+zum)?`,
  String.raw`(?:gültigkeitsende|ablaufdatum)`,
  String.raw`有效(?:期限?|日期)?\s?[:：]?\s?(?:至|到|截止(?:至|到)?|截至)`,
  String.raw`(?:失效|到期|截止|终止|終止|废止|廢止)(?:日期|时间|時間|日)`,
].join('|')
/** Words for a period that need both of its days beside them. */
const BOTH_WORDS = String.raw`valid(?:ity)?(?:\s+(?:period|between))?|period\s+of\s+validity|gültigkeit(?:szeitraum|sdauer)?|geltungsdauer|${GUELTIG}|有效(?:期限?|日期|时间|時間)`
const LOOSE_FROM = String.raw`自|从|從|(?:as\s+)?from|since|as\s+of|starting(?:\s+on)?|beginning(?:\s+on)?|ab|seit|vom`
const LOOSE_TO = String.raw`截至|截止到?|至|到|until|till|through|up\s+to|bis(?:\s+(?:zum|einschließlich|einschliesslich))?`

/** What may stand between the words and the day: a colon, a cell's border, "the". */
const SEP = String.raw`[\s|:：=*–—-]{0,8}(?:(?:自|从|從|为|為|至|到)\s?|(?:the|dem|den|and\s+including)\s+)?`
const TILL = String.raw`\s*,?\s*(?:to|until|till|through|and(?:\s+(?:valid\s+)?until)?|bis(?:\s+(?:zum|einschließlich|einschliesslich))?|(?:起\s?)?[至到]|[–—~～-])\s*(?:the\s+|dem\s+)?`
/** No word goes on here; Chinese ones have no space between them. */
const START = String.raw`(?:(?<![\p{L}\d])|(?<=\p{Script=Han}))`

const patterns = (from: string, to: string) => ({
  from: new RegExp(`${START}(?:${from})${SEP}(${DAY})(?:${TILL}(${DAY}))?`, 'giu'),
  to: new RegExp(`${START}(?:${to})${SEP}(${DAY})`, 'giu'),
})
const STRICT = patterns(FROM_WORDS, TO_WORDS)
const LOOSE = patterns(`${FROM_WORDS}|${LOOSE_FROM}`, `${TO_WORDS}|${LOOSE_TO}`)
const BOTH = new RegExp(`${START}(?:${BOTH_WORDS})${SEP}(${DAY})${TILL}(${DAY})`, 'giu')
/** German puts the verb around the day: "tritt am 1. Juli 2027 in Kraft", and "außer Kraft". */
const COMES = new RegExp(String.raw`${START}(?:tritt|treten)\s+(?:am|zum|mit)\s+(${DAY})\s+(in|außer|ausser)\s+kraft`, 'giu')
const RUNS_OUT = new RegExp(String.raw`${START}(?:läuft|laufen|endet|enden)\s+(?:am|zum|mit)\s+(${DAY})(?:\s+(?:ab|aus))?`, 'giu')
const LAPSES = new RegExp(String.raw`${START}(?:tritt|treten)\s+mit\s+ablauf\s+des\s+(${DAY})\s+(?:außer|ausser)\s+kraft`, 'giu')
/** So does Chinese: 自 2027 年 7 月 1 日起施行, and 起废止. */
const SINCE = new RegExp(String.raw`(?:(?:自|从|從|于|於)\s?(${DAY})\s?(?:起|开始|開始|正式){0,2}|(${DAY})\s?(?:起|开始|開始)(?:正式)?)\s?(生效|施行|实施|實施|执行|執行|启用|啟用|适用|適用|有效|废止|廢止|失效|作废|作廢|停用)`, 'giu')
const ENDS_ZH = /[废廢失作停]/u
/** "not valid until 1 July" says when it begins, and "nicht mehr gültig ab" when it ends: neither is proposed. */
const NEGATED = /(?<!\p{L})(?:not(?:\s+yet)?|never|no\s+longer|nicht(?:\s+mehr)?|kein\w*)\s+$|(?:不|未|非|尚未)\s?$/iu

interface Named {
  from: string | null
  to: string | null
  at: number
  words: string
}

function namedIn(text: string, loose: boolean): Named[] {
  const out: Named[] = []
  const add = (m: RegExpExecArray | RegExpMatchArray, from: string | null, to: string | null) => {
    if ((from ?? to) !== null && !NEGATED.test(text.slice(Math.max(0, m.index! - 20), m.index))) out.push({ from, to, at: m.index!, words: m[0] })
  }
  const { from, to } = loose ? LOOSE : STRICT
  for (const m of text.matchAll(from)) add(m, readDay(m[1]!, 'from'), m[2] === undefined ? null : readDay(m[2], 'to'))
  for (const m of text.matchAll(to)) add(m, null, readDay(m[1]!, 'to'))
  for (const m of text.matchAll(BOTH)) add(m, readDay(m[1]!, 'from'), readDay(m[2]!, 'to'))
  for (const m of text.matchAll(COMES)) {
    const day = readDay(m[1]!, 'from')
    // out of force on a day: the day before is the last one
    if (day) add(m, m[2]!.toLowerCase() === 'in' ? day : null, m[2]!.toLowerCase() === 'in' ? null : dayBefore(day))
  }
  for (const m of text.matchAll(SINCE)) {
    const [day, over] = [readDay((m[1] ?? m[2])!, 'from'), ENDS_ZH.test(m[3]!)]
    if (day) add(m, over ? null : day, over ? dayBefore(day) : null)
  }
  if (!loose) for (const m of text.matchAll(LAPSES)) add(m, null, readDay(m[1]!, 'to'))
  else for (const pattern of [LAPSES, RUNS_OUT]) for (const m of text.matchAll(pattern)) add(m, null, readDay(m[1]!, 'to'))
  return out.sort((a, b) => a.at - b.at)
}

const only = (days: ReadonlyArray<string | null>): string | null | 'several' => {
  const all = [...new Set(days.filter((d) => d !== null))]
  return all.length > 1 ? 'several' : (all[0] ?? null)
}

const flat = (words: string) => words.replace(/[|*\s]+/gu, ' ').trim()

function daysOf(text: string, loose: boolean): KnowledgeValidityFound | null {
  const named = namedIn(text, loose)
  const from = only(named.map((n) => n.from))
  const to = only(named.map((n) => n.to))
  if (from === 'several' || to === 'several' || (from === null && to === null) || (from !== null && to !== null && from > to)) return null
  // each day once, with the words that say it
  const words: string[] = []
  const said = { from: false, to: false }
  for (const n of named) {
    if ((n.from === null || said.from) && (n.to === null || said.to)) continue
    said.from ||= n.from !== null
    said.to ||= n.to !== null
    words.push(flat(n.words))
  }
  const all = Array.from([...new Set(words)].join(' … '))
  return { from, to, words: all.length > KNOWLEDGE_VALIDITY_WORDS_MAX_CHARS ? `${all.slice(0, KNOWLEDGE_VALIDITY_WORDS_MAX_CHARS - 1).join('')}…` : all.join('') }
}

const RULE = /^\|?\s*:?-{2,}/
const cellsOf = (row: string) => row.trim().replace(/^\|/, '').replace(/\|$/, '').split(/(?<!\\)\|/).map((c) => c.trim())

/** A table of a head and one row says "head: cell"; of any other each row is a line of its own. */
function plain(markdown: string): string {
  const out: string[] = []
  let table: string[] = []
  const end = () => {
    if (table.length === 2) {
      const [head, row] = table.map(cellsOf) as [string[], string[]]
      out.push(...table, ...head.map((h, i) => `${h}: ${row[i] ?? ''}`))
    } else out.push(...table)
    table = []
  }
  for (const line of markdown.split(/\r?\n/)) {
    if (/^\s*\|/.test(line)) {
      if (!RULE.test(line.trim())) table.push(line)
      continue
    }
    end()
    out.push(line)
  }
  end()
  // a line that ends in the middle of a sentence goes on in the next one; a mark between two blocks keeps them apart
  return out.join('\n').normalize('NFC').replace(/\n\s*\n+/g, ' ¶ ').replace(/\s+/gu, ' ')
}

/** What a file's name and the start of its text say, or null. */
export function findDays(name: string, start: string): KnowledgeValidityFound | null {
  const inText = daysOf(plain(start), false)
  if (inText) return inText
  return namedIn(plain(start), false).length > 0 ? null : daysOf(name.normalize('NFC').replace(/\.[\p{L}\d]{1,8}$/u, '').replace(/[_\s]+/gu, ' '), false)
}

/** What the words a requirement quotes say, or null. */
export const findDaysOfPassage = (quote: string): KnowledgeValidityFound | null => daysOf(plain(quote), true)
