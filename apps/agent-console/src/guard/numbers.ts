/** The address of guardrails as a service, and how its numbers are written, also for a page that shows nothing else of it. */
import type { Texts } from '../i18n/index.ts'
import { areaPath } from '../state/address.ts'

export const guardPath = (area: string, ...parts: string[]): string => areaPath(area, 'programs', 'guard', ...parts)
export const msIn = (language: Texts['language'], ms: number): string => new Intl.NumberFormat(language, { style: 'unit', unit: 'millisecond', maximumFractionDigits: 0 }).format(ms)
export const countIn = (language: Texts['language'], count: number): string => new Intl.NumberFormat(language).format(count)
