/**
 * In what a source keeps an amount that it does not keep in full, where its words say it: in the name of a column (`NETTO_CT`, `umsatz_teur`, `cost_micros`, `金額（千円）`) or in its comment ("in whole
 * cents", "in Tsd. EUR"). Whoever reads 4711 there and means euros is wrong by a hundred (docs/agents/questions.md, "Cents and thousands"). The draft says it, and a person is asked.
 */
import { isKeptInCents } from '@nexgile/agent-spec/asked'
import { moved, movesOf } from '@nexgile/agent-spec/meanings'
import { CURRENCIES, isExchangeRate, nameWords, namesMoney } from '@nexgile/agent-spec/names'
import type { KeptIn, ObjectField } from '@nexgile/agent-spec/schema'

/** A field as a draft has it, whatever it came from. */
interface Drafted { type?: unknown; format?: unknown; title?: unknown; description?: unknown; currency?: unknown; currency_field?: unknown; unit?: unknown; unit_field?: unknown; kept_in?: unknown }
export interface KeptSaid { kept: KeptIn; /** The words name the currency too: "TEUR". */ currency?: string; /** The field beside it that has the one of each row, where nobody has said it yet. */ currency_field?: string }
export interface KeptGuess { value: Record<string, KeptIn>; text: string; reason: string }

const MANY: ReadonlyArray<readonly [KeptIn, string]> = [
  ['thousands', 'thousands?|thsds?|thds|tausend|tsd|tds|milliers|miles|migliaia|milhares'], ['millions', 'millions?|mill?|mio|mln|mn|millionen|millones|milhoes|milioni'], ['billions', 'billions?|bn|mrd|mia|milliarden?|milliards?|miliardi|miliardos'],
  ['hundred_thousands', 'lakhs?|lacs?'], ['ten_millions', 'crores?'], ['millionths', 'micros?|millionths'],
]
/** `umsatz_mio`, `cost_micros`. A word that is a distance, a coin or a thousand of something else in a name is only read in a sentence. */
const IN_NAMES = new Map(MANY.flatMap(([kept, words]) => words.replaceAll('?', '').split('|').filter((word) => !['miles', 'mil', 'mill', 'mn', 'bn', 'tds', 'thds', 'micro', 'mia'].includes(word)).map((word) => [word, kept] as const)).concat([['thousand', 'thousands'], ['million', 'millions'], ['billion', 'billions'], ['lakh', 'hundred_thousands'], ['lac', 'hundred_thousands'], ['crore', 'ten_millions'], ['mrd', 'billions']]))
/** `TEUR` and `KUSD` are a thousand of them, and `MEUR` a million. */
function ofCurrency(word: string): KeptSaid | null {
  const [, size, code] = /^([tkm])([a-z]{3})$/.exec(word) ?? []
  return code !== undefined && CURRENCIES.has(code) && word !== 'tzar' ? { kept: size === 'm' ? 'millions' : 'thousands', currency: code.toUpperCase() } : null
}
/** A price for a thousand of something, and parts of a million. */
const FOR_EACH = /(?<!\p{L})(?:per|pro|je|par|por|cada|each|every|parts?|ppm|cpm|tkp)(?!\p{L})/iu

// 百万円 has 万円 in it, and 1,000万円 in a sentence is a limit and not the way in which a column is kept
const EAST: ReadonlyArray<readonly [KeptIn, string]> = [
  ['billions', '十億|十亿|십억'], ['hundred_millions', '億|亿|억'], ['ten_millions', '千万|千萬|천만'], ['millions', '百万|百萬|백만'], ['ten_thousands', '万|萬|만'], ['thousands', '千|천'],
]
const COIN: Readonly<Record<string, string>> = { 円: 'JPY', 元: 'CNY', 원: 'KRW' }
const IN_EAST = new RegExp(`(?:[（(\\[【]|(?:単位|单位|單位|단위)\\s*[:：]?\\s*|^|_)(${EAST.map(([, words]) => words).join('|')})\\s?(円|元|원)(?:[)）\\]】]|\\s*(?:単位|单位|單位|단위)|$)`, 'u')
function inEast(text: string): KeptSaid | null {
  const [, size, coin] = IN_EAST.exec(text) ?? []
  const kept = size === undefined ? undefined : EAST.find(([, words]) => words.split('|').includes(size))?.[0]
  return kept === undefined ? null : { kept, currency: COIN[coin!]! }
}

const WHOLE = '(?:(?:whole|full|ganzen?|vollen?)\\s+)?'
const SAID = MANY.map(([kept, words]) => [kept, new RegExp(`(?<!\\p{L})(?:in|en|em|as|als)\\s+${WHOLE}(?:${words})(?!\\p{L})|[([]\\s*(?:in\\s+)?(?:${words})(?!\\p{L})`, 'iu')] as const)
const SIGNED = /(?<![\p{L}\p{N}])([TtKkMm])(€|\$|£|EUR|USD|GBP|CHF|SEK|NOK|DKK|PLN|CZK)(?![\p{L}\p{N}])/u
const SIGNS: Readonly<Record<string, string>> = { '€': 'EUR', $: 'USD', '£': 'GBP' }
const MINOR = /(?:minor|smallest)\s+(?:currency\s+)?(?:units?|coins?|denominations?)|(?:kleinste[rn]?\s+w(?:ä|ae)hrungseinheit)|plus\s+petite\s+unit(?:é|e)/iu

/** What a comment or a title says: "Net sales (TEUR)", "Umsatz in Tsd. EUR", "montant en milliers d'euros". Null: nothing, or two things. */
export function keptSaid(text: string): KeptSaid | null {
  const words = text.normalize('NFC').replace(/\s+/g, ' ')
  const east = inEast(words)
  if (east) return east
  if (FOR_EACH.test(words)) return null
  if (MINOR.test(words)) return { kept: 'minor_units' }
  const [, size, sign] = SIGNED.exec(words) ?? []
  if (size !== undefined) return { kept: /m/i.test(size) ? 'millions' : 'thousands', currency: SIGNS[sign!] ?? sign! }
  const found = SAID.filter(([, pattern]) => pattern.test(words)).map(([kept]) => kept)
  return found.length === 1 ? { kept: found[0]! } : null
}
/** What its name says: `umsatz_teur`, `sales_in_thousands`, `cost_micros`, `amount_minor`. */
export function keptInName(column: string): KeptSaid | null {
  const east = inEast(column.normalize('NFC'))
  if (east) return east
  const words = nameWords(column)
  if (FOR_EACH.test(words.join(' '))) return null
  const code = words.map(ofCurrency).find((one) => one !== null)
  if (code) return code
  if (words.includes('minor') && (namesMoney(column) || words.some((word) => /^units?$/.test(word)))) return { kept: 'minor_units' }
  const found = [...new Set(words.flatMap((word) => IN_NAMES.get(word) ?? []))]
  return found.length === 1 && words.length > 1 ? { kept: found[0]! } : null
}

/** `tax_ct` beside `net_ct`. Alone, `visits_ct` and `order_ct` are counts, so only what is money as well. */
const MONEY_TOO = new Set('tax taxes vat ust mwst steuer tva iva impuesto imposta imposto gst duty zoll shipping freight fracht versand porto delivery discount rabatt skonto tip refund refunded deposit balance saldo due paid bezahlt subtotal fees salary gehalt wage lohn budget credit debit interest zinsen profit gewinn margin commission provision bonus rent miete'.split(' '))
const isShortCents = (name: string): boolean => { const words = nameWords(name); return words.some((word) => word === 'ct' || word === 'cts') && words.some((word) => MONEY_TOO.has(word)) }
const COINS = new Set('currency curr cur ccy waehrung wahrung waehr waers waerk devise moneda moeda valuta waluta'.split(' '))
const BESIDE_COINS = new Set('code key iso id schluessel order document doc beleg transaction'.split(' '))
/** The one text that holds the currency of each row: `currency`, `WAERS`, `currency_code`. Null: none, or two. */
function currencyBeside(fields: Readonly<Record<string, Drafted>>, columnOf: (field: string) => string): string | null {
  const [only, ...others] = Object.entries(fields).filter(([name, { type, format }]) => { const words = nameWords(columnOf(name)); return type === 'string' && format === undefined && words.some((word) => COINS.has(word)) && words.every((word) => COINS.has(word) || BESIDE_COINS.has(word)) })
  return only === undefined || others.length > 0 ? null : only[0]
}

const isNumber = ({ type, format }: Drafted): boolean => type === 'integer' || (type === 'string' && format === 'decimal')
const text = (value: unknown): string => (typeof value === 'string' ? value : '')
const quoted = (names: readonly string[]): string => new Intl.ListFormat('en').format(names.map((name) => `"${name}"`))
const inEnglish = (digits: string): string => new Intl.NumberFormat('en', { maximumFractionDigits: 20 }).format(digits as `${number}`)
/** With an example, because "hundredths" says less to most people than 4,711 and 47.11. */
function asks(kept: KeptIn, names: readonly string[]): string {
  const moves = movesOf(kept)
  const digits = moves < 0 ? '4711' : '12'
  const full = inEnglish(moved(digits, moves)!)
  return `Does ${inEnglish(digits)} in ${quoted(names)} mean ${kept === 'minor_units' ? `${full} euros, and ${inEnglish(digits)} yen` : full}?`
}
/**
 * How the numbers of a table are kept. `columnOf`: what a field is called in its source. What has a unit already, such as kilograms, is none of them. `guess` asks a person, because each answer over such a
 * column is another one with it.
 */
export function keptsIn(fields: Readonly<Record<string, Drafted>>, columnOf: (field: string) => string = (field) => field): { kepts: Record<string, KeptSaid>; guess: KeptGuess | null } {
  const kepts: Record<string, KeptSaid> = {}
  // an amount times the rate of its row is in the company's own currency, and only a person or a model can say here which of the two a number means
  const hasRate = Object.keys(fields).some((name) => isExchangeRate(columnOf(name), []))
  const beside = hasRate ? null : currencyBeside(fields, columnOf)
  for (const [name, field] of Object.entries(fields)) {
    if (!isNumber(field) || field.unit !== undefined || field.unit_field !== undefined || field.kept_in !== undefined) continue
    const column = columnOf(name)
    // what somebody has written about the column counts more than its name
    const said = keptSaid(text(field.description)) ?? keptSaid(text(field.title)) ?? keptInName(column)
    const { currency: _, ...own } = field
    const isCents = said === null && [column, name].some((one) => isKeptInCents(one, own as ObjectField) || isShortCents(one))
    const found: KeptSaid | null = said ?? (isCents ? { kept: 'hundredths' } : null)
    if (found === null) continue
    const isSaid = field.currency !== undefined || field.currency_field !== undefined
    const isCoin = found.kept === 'hundredths' || found.kept === 'minor_units'
    // whoever keeps cents beside a column with the currency keeps whole yen there
    const holder = isCoin && !isSaid && found.currency === undefined ? beside : null
    const ofRow = holder ?? (field.currency === undefined ? text(field.currency_field) : '')
    const kept = !isCoin ? found.kept : ofRow !== '' && !ofRow.includes('.') ? 'minor_units' : found.kept === 'minor_units' && field.currency !== undefined ? found.kept : 'hundredths'
    kepts[name] = { kept, ...(holder !== null && { currency_field: holder }), ...(!isSaid && found.currency !== undefined && { currency: found.currency }) }
  }
  const names = Object.keys(kepts)
  if (names.length === 0) return { kepts, guess: null }
  const value = Object.fromEntries(Object.entries(kepts).map(([name, { kept }]) => [name, kept]))
  const guess = {
    value, text: [...Map.groupBy(names, (name) => kepts[name]!.kept)].map(([kept, those]) => asks(kept, those)).join(' '),
    reason: 'The name or the comment says so. Every answer and every limit then has the amounts in full, and nobody divides or multiplies them any more.',
  }
  return { kepts, guess }
}
/** The same field with it. The amount can have something behind its point now, also where the source keeps whole numbers. */
export function withKept<Of extends Drafted>(field: Of, said: KeptSaid | undefined): Of {
  if (said === undefined) return field
  const { enum: _, minimum: __, maximum: ___, examples: ____, ...rest } = field as Of & { enum?: unknown; minimum?: unknown; maximum?: unknown; examples?: unknown }
  return { ...rest, type: 'string', format: 'decimal', ...(said.currency !== undefined && { currency: said.currency }), ...(said.currency_field !== undefined && { currency_field: said.currency_field }), kept_in: said.kept } as unknown as Of
}
