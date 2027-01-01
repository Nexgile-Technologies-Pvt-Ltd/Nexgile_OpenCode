/**
 * EVR-5: what a program can say about a translation (docs/translations.md). `scripts/i18n/translate.ts` asks it before it keeps a text, and
 * `bun run lint:i18n:translations` asks it for every text of every language. A text that it refuses is not shown: the page shows English.
 *
 * It holds a translation to its English text: the same variables, tags, addresses, commands and numbers, and nothing that is not in the English text and could do
 * something on a page (a tag, an address, a character that turns the direction of the line).
 */
import terms from './terms.json' with { type: 'json' }
import type { TranslatedLanguage } from './app-languages.ts'
import { KEY_CONTEXTS } from './contexts.ts'

const PLURAL = /_(zero|one|two|few|many|other)$/
export const pluralOf = (key: string): string | null => PLURAL.exec(key)?.[1] ?? null
export const withoutPlural = (key: string): string => key.replace(PLURAL, '')

/** The plural forms that i18next asks for in this language. */
export function pluralForms(language: string): string[] {
  return [...new Intl.PluralRules(language).resolvedOptions().pluralCategories].sort((a, b) => ORDER.indexOf(a) - ORDER.indexOf(b))
}
const ORDER: readonly string[] = ['zero', 'one', 'two', 'few', 'many', 'other']

const all = (text: string, pattern: RegExp): string[] => (text.match(pattern) ?? []).map((found) => found.replace(/\s+/g, ' ')).sort()
const VARIABLES = /\{\{[^{}]*\}\}/g
const BRACES = /(?<!\{)\{[^{}]*\}(?!\})/g
const TAGS = /<\/?[A-Za-z0-9][^<>]*>/g
const ADDRESSES = /\b[a-z][a-z0-9+.-]*:\/\/(?=[a-z0-9.[{*])[^\s<>")\u0080-\uffff]*[^\s<>")\u0080-\uffff.,;:!?]|\b[\w.+-]+@[\w-]+(?:\.[\w-]+)+|(?<![\w./-])(?:[a-z0-9-]+\.)+(?:com|org|net|dev|io|ai|app|test|internal|local)\b/gi
const CODE = /`[^`]+`/g
/** `/memory`, `--force`: what somebody types. */
const COMMANDS = /(?<![\w./<>-])(?:\/[a-z][a-z-]{2,}|--[a-z][a-z-]+)(?![\w/-]|\.\w)/g
const ROLE = /^(?:Owner|Admin|Editor|Viewer)s?$/
/** "Skill (der)", "mesmo(a)": how the list of terms says the gender of a word. */
const NOTE_ON_A_WORD = /\((?:der|die|das|le|la|el|il|lo|as?|os?|e|m|f)\)/
/** Digits of one number, with what separates its thousands and its decimals. */
const NUMBERS = /\d+(?:[.,\u00a0\u202f’' ]\d{3})*(?:[.,]\d+)?/g
const INVISIBLE = /[\u0000-\u0009\u000b-\u001f\u007f-\u009f\u00ad\u061c\u200b-\u200f\u2028-\u202e\u2060-\u206f\ufeff]/
/** "Meetings in Google Meet" may be the same in another language; a sentence with one of these is not. */
const ONLY_ENGLISH = /(?<![\w'’])(?:the|of|and|to|is|are|was|your|you|with|for|this|that|from|not|its|be|has|have)(?![\w'’])/i
const digitsOf = (text: string): string[] => all(text.replace(VARIABLES, ' ').replace(ADDRESSES, ' '), NUMBERS).map((number) => number.replace(/\D/g, '')).sort()

const same = (one: readonly string[], other: readonly string[]): boolean => one.length === other.length && one.every((item, at) => item === other[at])
/** How a text ends: a sentence, a question, a label that a value follows, or nothing. */
function endOf(text: string): string {
  if (/\.\.\.$/.test(text.trimEnd())) return '…'
  const last = text.trimEnd().replace(/[”"’»“）)」』]+$/, '').trimEnd().slice(-1)
  if (last === '.' || last === '。') return '.'
  if (last === '?' || last === '？') return '?'
  if (last === ':' || last === '：') return ':'
  if (last === '…') return '…'
  return ''
}

export interface TranslationToCheck {
  key: string
  english: string
  text: unknown
  language: TranslatedLanguage
  /** For a plural form: its English forms. One of them may leave the number out ("One file"). */
  forms?: readonly string[]
}

/** What is wrong with this translation, in words for whoever translates it. Empty: nothing that a program sees. */
export function problemsOf({ key, english, text, language, forms = [] }: TranslationToCheck): string[] {
  if (typeof text !== 'string' || text.trim() === '') return ['There is no text.']
  const problems: string[] = []
  const wanted = all(english, VARIABLES)
  const has = all(text, VARIABLES)
  if (!same(wanted, has)) {
    // a plural form may name the number, or leave it out, where one of the English forms does
    const isForm = pluralOf(key) !== null && forms.some((form) => same(all(form, VARIABLES), has))
    if (!isForm) problems.push(`The variables must be ${wanted.join(' ') || 'none'}, each as often as in English. It has ${has.join(' ') || 'none'}.`)
  }
  const kept: Array<[string, RegExp]> = [['tags', TAGS], ['words in braces', BRACES], ['addresses', ADDRESSES], ['code', CODE], ['commands', COMMANDS]]
  for (const [name, pattern] of kept) {
    // a command may be named once more or less
    const [inEnglish, inText] = [all(english, pattern), all(text, pattern)].map((found) => (pattern === COMMANDS ? [...new Set(found)] : found)) as [string[], string[]]
    if (!same(inEnglish, inText)) problems.push(`The ${name} must stay as they are: ${inEnglish.join(' ') || 'there are none'}. It has ${inText.join(' ') || 'none'}.`)
  }
  if (!same(digitsOf(english), digitsOf(text))) {
    const isForm = pluralOf(key) !== null && forms.some((form) => same(digitsOf(form), digitsOf(text)))
    // "One of 3" may be "1 von 3", and a language without articles writes "1"
    const more = digitsOf(text).filter((number) => !digitsOf(english).includes(number))
    const lost = digitsOf(english).filter((number) => !digitsOf(text).includes(number))
    if (!isForm && (lost.length > 0 || more.some((number) => Number(number) > 12))) problems.push(`The numbers must be ${digitsOf(english).join(', ') || 'none'}. It has ${digitsOf(text).join(', ') || 'none'}.`)
  }
  if (INVISIBLE.test(text)) problems.push('It has a character that nobody sees.')
  if ((english.match(/\n/g)?.length ?? 0) !== (text.match(/\n/g)?.length ?? 0)) problems.push('It must have as many lines as the English text.')
  if (/^\s/.test(english) !== /^\s/.test(text) || /\s$/.test(english) !== /\s$/.test(text)) problems.push('A space at the beginning or at the end must stay.')
  // "{{count}} Std." is no sentence
  const shortened = endOf(english) === '' && /(?:^|[\s\u00a0(/])[^\s.]{1,5}\.$/.test(text.trim())
  if (endOf(english) !== endOf(text) && !shortened) problems.push(`It must end as the English text does (${endOf(english) || 'without a mark'}).`)
  for (const term of terms.stay) if (isIn(english, term) && !isIn(text, term)) problems.push(`"${term}" stays English.`)
  // the page must not say another role than the one that somebody has
  if (/role/i.test(key) && ROLE.test(english) && text !== english) problems.push(`The name of a role stays as it is: ${english}.`)
  if (NOTE_ON_A_WORD.test(text) && !/\([a-z]+\)/i.test(english)) problems.push('It has a note for translators in brackets, such as "(der)".')
  if (english.trim() === text.trim() && ONLY_ENGLISH.test(english.replace(VARIABLES, ' ').replace(ADDRESSES, ' '))) problems.push('It is still English.')
  if (['ja', 'ko', 'zh-Hans'].includes(language) && words(english) >= 4 && !/[\u3040-\u30ff\u3400-\u9fff\uac00-\ud7af]/.test(text)) problems.push('It is not written in this language.')
  return problems
}

/** The name of a product as it is written, another term in any form (`Pull-Requests`, `branches`). */
function isIn(text: string, term: string): boolean {
  if (/^[A-Z]/.test(term)) return new RegExp(`\\b${term}`).test(text)
  return new RegExp(`(?<![a-z])${term.replace(' ', '[ -]')}`, 'i').test(text.replace(VARIABLES, ' '))
}
const words = (text: string): number => (text.replace(VARIABLES, ' ').replace(CODE, ' ').replace(TAGS, ' ').replace(ADDRESSES, ' ').match(/[A-Za-z]{2,}/g) ?? []).length

/**
 * The texts of a language that a page may show: those of `messages` whose English text is still there and that `problemsOf` finds nothing in. The builds take these,
 * so a text with a wrong variable is never shown, whoever wrote it.
 */
export function goodTranslations(english: Readonly<Record<string, string>>, messages: Readonly<Record<string, string>>, language: TranslatedLanguage): { good: Record<string, string>; problems: Array<{ key: string; problems: string[] }> } {
  const good: Record<string, string> = {}
  const problems: Array<{ key: string; problems: string[] }> = []
  for (const [key, text] of Object.entries(messages)) {
    const found = englishOf(english, key)
    const wrong = found === null ? ['There is no such English text any more.'] : problemsOf({ key, english: found.english, text, language, forms: found.forms })
    if (wrong.length === 0) good[key] = text
    else problems.push({ key, problems: wrong })
  }
  return { good, problems }
}

/** The English text that a key stands for. A form that English does not have (`_many`) stands for `_other`. */
export function englishOf(english: Readonly<Record<string, string>>, key: string): { english: string; forms: string[] } | null {
  const form = pluralOf(key)
  if (form === null) return key in english ? { english: english[key]!, forms: [] } : null
  const base = withoutPlural(key)
  const [one, other] = [english[`${base}_one`], english[`${base}_other`]]
  // `reason.too_many` is no plural
  if (one === undefined || other === undefined) return key in english ? { english: english[key]!, forms: [] } : null
  return { english: form === 'zero' && english[key] !== undefined ? english[key] : form === 'one' ? one : other, forms: [one, other, ...(english[`${base}_zero`] !== undefined ? [english[`${base}_zero`]!] : [])] }
}

/**
 * The texts of a language that a page may show. A sentence that has another wording for some place (`<key>_personalSpace`) and lacks it in this language gets the English
 * one there: i18next would take the language's own first wording, which says something else.
 */
export function shownTexts(english: Readonly<Record<string, string>>, messages: Readonly<Record<string, string>>, language: TranslatedLanguage): Record<string, string> {
  const { good } = goodTranslations(english, messages, language)
  for (const [key, text] of Object.entries(english)) {
    if (key in good) continue
    const context = KEY_CONTEXTS.find((name) => withoutPlural(key).endsWith(`_${name}`))
    if (!context) continue
    const base = withoutPlural(key).slice(0, -context.length - 1)
    if (base in good || `${base}_other` in good) good[key] = text
  }
  return good
}
