/** EVR-5: how much of the app is translated, for the page of the languages. */
import { numberFormat } from '../format'

/** Never 100% while a text is missing. */
export function shareTranslated({ texts, translated }: { texts: number; translated: number }, locale: string): string {
  const share = texts === 0 ? 0 : Math.floor((translated / texts) * 1000) / 1000
  return numberFormat(locale, { style: 'percent', maximumFractionDigits: 1 }).format(share)
}
