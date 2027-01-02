/**
 * What the Runtime says to whoever decides when something would go out, and somebody whom it is about has died (docs/agents/somebody-has-died.md). The record
 * and programs have the English words, and a page says the same in its language.
 */
export const DIED_CHECK = 'somebody has died'
type Language = 'en' | 'de'
export const DIED_NAME: Readonly<Record<Language, string>> = { en: DIED_CHECK, de: 'Jemand ist verstorben' }

const LETTER: Readonly<Record<Language, string>> = {
  en: 'A letter behind this says that somebody has died. Read to whom it goes and what it says before it goes out.',
  de: 'Ein Brief, um den es hier geht, sagt, dass jemand verstorben ist. Lesen Sie, an wen es geht und was darin steht, bevor es hinausgeht.',
}
const RECORD: Readonly<Record<Language, string>> = {
  en: 'The data of whoever gets this says that they have died (field "{field}"). Say no when it goes out to them.',
  de: 'In den Daten der Person, an die das geht, steht, dass sie verstorben ist (Feld „{field}“). Sagen Sie Nein, wenn es an sie geht.',
}

/** `field`: where a system says it. Null: a letter does. */
export const diedWords = (field: string | null): string => (field === null ? LETTER.en : RECORD.en.replace('{field}', () => field))
/** What `diedWords` has said, for a page in this language. */
export function diedIn(language: Language, reason: string): string {
  if (reason === LETTER.en) return LETTER[language]
  const [before, after] = RECORD.en.split('{field}') as [string, string]
  return reason.startsWith(before) && reason.endsWith(after) && reason.length > before.length + after.length ? RECORD[language].replace('{field}', () => reason.slice(before.length, reason.length - after.length)) : reason
}
