import type { Texts } from '../i18n/index.ts'

/** `USD 0.018`: up to four places, because one call often costs less than a cent, and more for an amount that would be nothing with four. */
export const dollarsIn = (language: Texts['language'], usd: string): string =>
  new Intl.NumberFormat(language === 'en' ? 'en-GB' : 'de-DE', { style: 'currency', currency: 'USD', currencyDisplay: 'code', minimumFractionDigits: 2, maximumFractionDigits: Number(usd) > 0 && Number(usd) < 0.0001 ? 6 : 4 }).format(Number(usd))
