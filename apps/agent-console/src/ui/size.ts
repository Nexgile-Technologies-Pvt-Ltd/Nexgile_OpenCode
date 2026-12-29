import type { Language } from '../i18n/index.ts'

/** `1.4 MB`, and `1,4 MB` in German: enough to see that it is the right file. */
export const sizeOf = (language: Language, bytes: number): string =>
  bytes < 1000 ? `${bytes} B` : bytes < 1_000_000 ? `${Math.round(bytes / 1000)} kB` : bytes < 1_000_000_000 ? `${tenths(language, bytes / 1_000_000)} MB` : `${tenths(language, bytes / 1_000_000_000)} GB`
const tenths = (language: Language, count: number): string => new Intl.NumberFormat(language, { minimumFractionDigits: 1, maximumFractionDigits: 1, useGrouping: false }).format(count)
