/** That a mail to the same address came back, in words for whoever decides about the next one (docs/agents/came-back.md). Without a library: the pages of the Console load this at their start. */
export const CAME_BACK_CHECK = 'came back'
type Language = 'en' | 'de'
export const CAME_BACK_NAME: Readonly<Record<Language, string>> = { en: CAME_BACK_CHECK, de: 'Kam zurück' }

const WORDS: Readonly<Record<Language, string>> = {
  en: 'A mail to somebody who gets this came back on {day}: there is no such address. A person decides whether it goes there once more.',
  de: 'Eine E-Mail an eine Person, die das hier bekommt, kam am {day} zurück: Diese Adresse gibt es nicht. Ein Mensch entscheidet, ob es noch einmal dorthin geht.',
}
/** `day`: where the area is, as `2027-01-02`. */
export const cameBackWords = (day: string): string => WORDS.en.replace('{day}', day)

const [BEFORE, AFTER] = WORDS.en.split('{day}') as [string, string]
/** The same in the language of whoever reads it. What is another sentence stays as it is. */
export function cameBackIn(language: Language, reason: string): string {
  const day = reason.startsWith(BEFORE) && reason.endsWith(AFTER) ? /^\d{4}-\d{2}-\d{2}$/.exec(reason.slice(BEFORE.length, reason.length - AFTER.length))?.[0] : undefined
  return day === undefined ? reason : WORDS[language].replace('{day}', language === 'de' ? day.split('-').toReversed().join('.') : day)
}
