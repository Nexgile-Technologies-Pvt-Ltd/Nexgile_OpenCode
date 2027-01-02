/** A sentence with its signs as words, and the percents and amounts in it. */
const SIGN = String.raw`(?:\p{Sc}|(?<!\p{L})(?:EUR|USD|GBP|CHF|PLN|CZK|SEK|NOK|DKK|BRL|MXN|CAD|AUD)(?!\p{L}))`
const SIGN_FIRST = new RegExp(String.raw`${SIGN} ?(\d[\d.,'’]*)`, 'gu')
const SIGN_BEHIND = new RegExp(SIGN, 'gu')
/** Signs as words, and marks of emphasis as nothing: "**20 %** off" is "20 percent off", "€30" is "30 euro". */
export const inWords = (sentence: string): string =>
  sentence.replace(/%/gu, ' percent ').replace(SIGN_FIRST, ' $1 euro ').replace(SIGN_BEHIND, ' euro ').replace(/["“”„«»*_]/gu, ' ').replace(/\s+/gu, ' ').trim()

const PERCENT = /(\d+(?:[.,]\d+)?) ?-?(?:percent|procent|prozent|per cent|pour ?cent|por ?cien?to|por ?cento|per ?cento)/giu
const MONEY = /(\d[\d.,'’]*) (?:euros?|dollars?|pounds?|francs?|franken|dólares|pesos|reais|libras|złot\p{L}+|zł)(?!\p{L})/giu
const HALF = /(?<!\p{L})(?:half price|halben preis|moitié prix|mitad de precio|metà prezzo|halve prijs|metade do preço|pół ceny)(?!\p{L})/iu

/** The percents and the amounts of a sentence in which the signs are words already. */
export function numbersOf(words: string): { shares: number[]; amounts: number[] } {
  return {
    shares: [...[...words.matchAll(PERCENT)].map(([, one]) => numberOf(one!)), ...(HALF.test(words) ? [50] : [])],
    amounts: [...words.matchAll(MONEY)].map(([, one]) => numberOf(one!)).filter((one) => !Number.isNaN(one)),
  }
}

/** "1.234,50", "1,234.50", "1'234.50" and "30,00". */
export function numberOf(written: string): number {
  const digits = written.replace(/[.,'’]+$/u, '').replace(/['’]/gu, '')
  const cents = /[.,](\d{1,2})$/u.exec(digits)
  const whole = (cents ? digits.slice(0, cents.index) : digits).replace(/[.,]/gu, '')
  return Number(`${whole}.${cents?.[1] ?? '0'}`)
}
