/** A time as a package writes it, `90d`, in words. Alone in a file: a page that shows one needs none of the texts that say what a release changes. */
import type { Texts } from '../i18n/index.ts'

const UNITS: Readonly<Record<string, string>> = { s: 'second', m: 'minute', h: 'hour', d: 'day' }

/** Null: it is no such time. */
export function durationText({ language }: Texts, value: string): string | null {
  const [, count, unit] = /^(\d{1,9})([smhd])$/.exec(value) ?? []
  return count && unit ? new Intl.NumberFormat(language === 'en' ? 'en-GB' : 'de-DE', { style: 'unit', unit: UNITS[unit]!, unitDisplay: 'long' }).format(Number(count)) : null
}
