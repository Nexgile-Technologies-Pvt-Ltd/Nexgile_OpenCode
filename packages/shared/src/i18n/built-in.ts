/**
 * EVR-5: a text that is data, not code: what the app ships in its own files (a recipe, a skill, an entry of the directory) or what a
 * workspace says in English because it cannot know who reads it (the errors of the AI service). It is shown through `builtIn(text)`.
 *
 * In English the text itself is shown, always. In another language its translation is looked up by the text, so what a person wrote, and what has changed since
 * the last translation, is shown as it is written. `scripts/i18n/built-in-words.ts` collects the texts into en.json (docs/translations.md).
 */
import i18n, { type i18n as I18n } from 'i18next'
import { ERROR_SENTENCES } from '../agent/error-sentences.ts'
import { shownLocale } from './shown-locale.ts'

export const BUILT_IN = 'builtIn.'
/**
 * Where a text is shown, as its key says it: in the shared app (''), or on pages of the web app that stand without that app, which load only the words of their own
 * area (`apps/web/build/locale-split.ts`).
 */
export const BUILT_IN_AREAS = ['', 'settings.', 'cowork.'] as const
export type BuiltInArea = (typeof BUILT_IN_AREAS)[number]

/** The key of a text: its first words, for whoever reads the file, and a mark of the whole text. */
export function builtInKey(text: string, area: BuiltInArea = ''): string {
  let mark = 0x811c9dc5
  for (let at = 0; at < text.length; at++) mark = Math.imul(mark ^ text.charCodeAt(at), 0x01000193) >>> 0
  const words = text.toLowerCase().match(/[a-z0-9]+/g)?.slice(0, 5).join('-').slice(0, 40) ?? 'text'
  return `${BUILT_IN}${area}${words}-${mark.toString(16).padStart(8, '0')}`
}

const keyOf = (text: string, page: Pick<I18n, 'exists'> = i18n): string | undefined => BUILT_IN_AREAS.map((area) => builtInKey(text, area)).find((key) => page.exists(key))
/** The same as `builtIn` with the words of a page (its `i18n`), for a text that reads otherwise in a personal space, in English too. */
export function builtInOn(page: Pick<I18n, 'exists' | 't'>, text: string, options: { context?: string | undefined } = {}): string {
  const key = keyOf(text, page)
  return key ? page.t(key, options) : text
}

export function builtIn(text: string): string
export function builtIn(text: string | undefined): string | undefined
export function builtIn(text: string | undefined): string | undefined {
  if (!text || !shownLocale()) return text
  return builtInOn(i18n, text)
}

/** The sentences with something in them that changes, as patterns: "Its process ended unexpectedly (code 1)." */
const PATTERNS = Object.values(ERROR_SENTENCES).filter((text) => text.includes('{{')).map((text) => ({
  key: builtInKey(text),
  names: [...text.matchAll(/\{\{(\w+)\}\}/g)].map((match) => match[1]!),
  pattern: new RegExp(`^${text.split(/\{\{\w+\}\}/).map((part) => part.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')).join('(.*?)')}$`),
}))

type Say = (key: string, values?: Record<string, unknown>) => string

/** The text of a page for a text that is known, or null. */
function known(text: string, say: Say): string | null {
  const key = keyOf(text)
  if (key) return say(key)
  for (const { key, names, pattern } of PATTERNS) {
    const values = pattern.exec(text)?.slice(1)
    if (values && i18n.exists(key)) return say(key, Object.fromEntries(names.map((name, at) => [name, values[at]])))
  }
  return null
}

/** Several sentences, each that is known in the other language; the others stay. The longest run that is known goes first. */
function sentences(text: string, say: Say): string {
  const parts = text.replace(/([.!?]) (?=[A-Z])/g, '$1\0').split('\0')
  const said: string[] = []
  for (let from = 0; from < parts.length;) {
    let to = parts.length
    let shown: string | null = null
    for (; to > from; to--) if ((shown = known(parts.slice(from, to).join(' '), say)) !== null) break
    said.push(shown ?? parts[from]!)
    from = shown === null ? from + 1 : to
  }
  // Japanese and Chinese have no space behind their full stop
  return said.reduce((line, next) => (line.endsWith('。') ? line + next : `${line} ${next}`))
}

/**
 * The same for a line that is put together: several sentences ("The provider rejected … Your organisation shares …"), with or without a title
 * before them ("Service Unavailable: The AI service …"). Each part on its own; what a provider said itself stays. `say` is the `t` of the page, which words
 * a sentence for a personal space (`ERROR_SENTENCES_PERSONAL`), in English too.
 */
export function builtInLine(line: string, say: Say): string {
  if (!line) return line
  const whole = known(line, say)
  if (whole !== null) return whole
  const at = line.indexOf(': ')
  if (at < 0) return sentences(line, say)
  const [title, rest] = [line.slice(0, at), line.slice(at + 2)]
  const [shownTitle, shownRest] = [known(title, say), known(rest, say)]
  return shownTitle === null && shownRest === null ? sentences(line, say) : `${shownTitle ?? title}: ${shownRest ?? sentences(rest, say)}`
}
