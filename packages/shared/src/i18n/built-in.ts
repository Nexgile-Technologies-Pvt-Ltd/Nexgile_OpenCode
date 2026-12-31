/**
 * EVR-5: a text that is data, not code: what the app ships in its own files (a recipe, a skill, an entry of the directory) or what a
 * workspace says in English because it cannot know who reads it (the errors of the AI service). It is shown through `builtIn(text)`.
 *
 * In English the text itself is shown, always. In another language its translation is looked up by the text, so what a person wrote, and what has changed since
 * the last translation, is shown as it is written. `scripts/i18n/built-in-words.ts` collects the texts into en.json (docs/translations.md).
 */
import i18n from 'i18next'
import { shownLocale } from './shown-locale.ts'

export const BUILT_IN = 'builtIn.'

/** The key of a text: its first words, for whoever reads the file, and a mark of the whole text. */
export function builtInKey(text: string): string {
  let mark = 0x811c9dc5
  for (let at = 0; at < text.length; at++) mark = Math.imul(mark ^ text.charCodeAt(at), 0x01000193) >>> 0
  const words = text.toLowerCase().match(/[a-z0-9]+/g)?.slice(0, 5).join('-').slice(0, 40) ?? 'text'
  return `${BUILT_IN}${words}-${mark.toString(16).padStart(8, '0')}`
}

export function builtIn(text: string): string
export function builtIn(text: string | undefined): string | undefined
export function builtIn(text: string | undefined): string | undefined {
  if (!text || !shownLocale()) return text
  const key = builtInKey(text)
  return i18n.exists(key) ? i18n.t(key) : text
}

/** The same for a line that begins with a title: "Service Unavailable: The AI service …". Each part on its own; what a provider said itself stays. */
export function builtInLine(line: string): string {
  const whole = builtIn(line)
  const at = line.indexOf(': ')
  return whole !== line || at < 0 ? whole : `${builtIn(line.slice(0, at))}: ${builtIn(line.slice(at + 2))}`
}
