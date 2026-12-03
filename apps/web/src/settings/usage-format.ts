/**
 * The numbers of the usage and billing pages (WEB-18 steps 2 and 3), apart from React so they can be tested alone.
 * Other pages that show a meter, a plan limit or a price use these too (WEB-18 step 8 keeps the names).
 *
 * - `runner.seconds`: hours and minutes ("12 hr 5 min"; "45 sec" under a minute).
 * - `ai.cost_estimate_microusd`: US dollars ("$1.23"; "< $0.01" for less than a cent). The page adds "estimate".
 * - `storage.bytes`: MB under 1 GB, else GB, counted in 1024s, so PLT-11's default of 10 GiB reads "10 GB".
 * - Tokens, jobs, chat turns and members: whole numbers in the person's language.
 * - Plan limits by their key (`runner.seconds.monthly`, `storage.bytes.max`, …) in their meter's unit; a list
 *   (`runner.resource_classes`) joined; `quota.grace_percent` as a percent; null is "no limit" (the page's words).
 * - Prices: `Intl.NumberFormat` in the plan's currency, from `amountMinor` with the currency's own minor digits
 *   (USD 2, JPY 0, KWD 3).
 * - Meter levels: PLT-11 warns at 80% and 100% of a limit.
 */
import type { z } from 'zod'
import type { DisplayPrice } from '@nexgile/platform-client'

/** PLT-11's warning levels (`modules/usage/warnings.ts`): a meter is marked at 80% and at 100%. */
export const USAGE_WARNING_PERCENT = 80
export const USAGE_REACHED_PERCENT = 100

const KIB = 1024
const MIB = KIB * KIB
const GIB = MIB * KIB

/** The meter whose unit a plan limit counts in. */
export const LIMIT_METERS: Readonly<Record<string, string>> = {
  'runner.seconds.monthly': 'runner.seconds',
  'ai.cost_estimate_microusd.monthly': 'ai.cost_estimate_microusd',
  'storage.bytes.max': 'storage.bytes',
}

function numberFormat(locale: string, options: Intl.NumberFormatOptions): Intl.NumberFormat {
  try {
    return new Intl.NumberFormat(locale, options)
  } catch {
    return new Intl.NumberFormat('en', options)
  }
}

/** A whole number: "1,234". */
export function formatCount(value: number, locale: string): string {
  return numberFormat(locale, { maximumFractionDigits: 0 }).format(value)
}

function unit(value: number, name: string, locale: string, digits = 0): string {
  return numberFormat(locale, { style: 'unit', unit: name, unitDisplay: 'short', maximumFractionDigits: digits }).format(value)
}

/** Seconds as hours and minutes: "12 hr 5 min", "45 min", "30 sec", "0 min". */
export function formatDuration(seconds: number, locale: string): string {
  const whole = Math.max(0, Math.floor(seconds))
  if (whole > 0 && whole < 60) return unit(whole, 'second', locale)
  const hours = Math.floor(whole / 3600)
  const minutes = Math.floor((whole % 3600) / 60)
  if (hours === 0) return unit(minutes, 'minute', locale)
  return minutes === 0 ? unit(hours, 'hour', locale) : `${unit(hours, 'hour', locale)} ${unit(minutes, 'minute', locale)}`
}

/** Millionths of a US dollar as dollars: "$1.23", "< $0.01" for anything under a cent, "$0.00" for none. */
export function formatMicroUsd(micro: number, locale: string): string {
  const usd = numberFormat(locale, { style: 'currency', currency: 'USD' })
  if (micro > 0 && micro < 10_000) return `< ${usd.format(0.01)}`
  return usd.format(micro / 1_000_000)
}

/** Bytes as MB below 1 GB, else GB (1024-based): "512 MB", "1.5 GB". */
export function formatBytes(bytes: number, locale: string): string {
  if (bytes >= GIB) return unit(bytes / GIB, 'gigabyte', locale, bytes >= 100 * GIB ? 0 : 1)
  return unit(bytes / MIB, 'megabyte', locale, bytes > 0 && bytes < 10 * MIB ? 1 : 0)
}

/** A quantity of a PLT-11 meter in its unit. */
export function formatMeterValue(meter: string, value: number, locale: string): string {
  switch (meter) {
    case 'runner.seconds':
      return formatDuration(value, locale)
    case 'ai.cost_estimate_microusd':
      return formatMicroUsd(value, locale)
    case 'storage.bytes':
      return formatBytes(value, locale)
    default:
      return formatCount(value, locale)
  }
}

/** A plan limit's value in its unit, or null for "no limit". */
export function formatLimitValue(key: string, value: number | readonly string[] | null, locale: string): string | null {
  if (value === null) return null
  if (Array.isArray(value)) {
    try {
      return new Intl.ListFormat(locale, { style: 'short', type: 'conjunction' }).format(value)
    } catch {
      return value.join(', ')
    }
  }
  const n = value as number
  if (key === 'quota.grace_percent') return numberFormat(locale, { style: 'percent', maximumFractionDigits: 0 }).format(n / 100)
  const meter = LIMIT_METERS[key]
  return meter ? formatMeterValue(meter, n, locale) : formatCount(n, locale)
}

/** How far a meter is: below 80%, at least 80%, at least 100% of its limit; `none` without a limit. */
export function meterLevel(percent: number | null): 'none' | 'ok' | 'warning' | 'reached' {
  if (percent === null) return 'none'
  if (percent >= USAGE_REACHED_PERCENT) return 'reached'
  if (percent >= USAGE_WARNING_PERCENT) return 'warning'
  return 'ok'
}

/** The bar's filled width, 0 to 100. */
export function barWidth(percent: number | null): number {
  if (percent === null || !Number.isFinite(percent)) return 0
  return Math.min(100, Math.max(0, percent))
}

/** The digits after the decimal point of a currency's minor unit (USD 2, JPY 0, KWD 3). */
export function currencyDigits(currency: string): number {
  try {
    return new Intl.NumberFormat('en', { style: 'currency', currency }).resolvedOptions().maximumFractionDigits ?? 2
  } catch {
    return 2
  }
}

/** A plan's price without its interval ("$20.00", "¥2,000", "KWD 1.500"), or null for a currency Intl refuses. */
export function formatPrice(price: Pick<z.infer<typeof DisplayPrice>, 'amountMinor' | 'currency'>, locale: string): string | null {
  const digits = currencyDigits(price.currency)
  try {
    return new Intl.NumberFormat(locale, { style: 'currency', currency: price.currency, minimumFractionDigits: digits, maximumFractionDigits: digits }).format(price.amountMinor / 10 ** digits)
  } catch {
    try {
      return new Intl.NumberFormat('en', { style: 'currency', currency: price.currency, minimumFractionDigits: digits, maximumFractionDigits: digits }).format(price.amountMinor / 10 ** digits)
    } catch {
      return null
    }
  }
}

/** A UTC day (`YYYY-MM-DD`) in the person's language: "1 Dec 2026". */
export function formatDay(day: string, locale: string): string {
  const at = Date.parse(`${day}T00:00:00Z`)
  if (!Number.isFinite(at)) return day
  try {
    return new Intl.DateTimeFormat(locale, { dateStyle: 'medium', timeZone: 'UTC' }).format(at)
  } catch {
    return new Intl.DateTimeFormat('en', { dateStyle: 'medium', timeZone: 'UTC' }).format(at)
  }
}
