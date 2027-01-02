import type { Texts } from '../i18n/index.ts'

/** `“Chat” and “Channels”` */
export const inQuotes = (texts: Texts, words: readonly string[], type: Intl.ListFormatType = 'conjunction'): string =>
  new Intl.ListFormat(texts.language, { type }).format(words.map((word) => texts.t('runs.quoted', { text: word })))
