/**
 * Whether a text is in the language of whoever reads it (docs/agents/their-language.md): the answer to a customer who wrote in Polish comes in German, or a
 * word in Chinese stands in the middle of it. A program tells it, and where it is not sure it says nothing.
 */
import { type AgentLanguages, WRITTEN_LANGUAGES, type WrittenLanguage } from '../schema/agent-languages.ts'
import { splitMail } from '../mail-text/index.ts'
import { isSameLanguage, withoutQuotes, writtenIn } from './language.ts'

export { beginsLike, isSameLanguage, writtenIn } from './language.ts'
export { strayLettersIn, type StrayLetters } from './letters.ts'
export { type Around, customersIn, languagesOf, type Theirs, theirsIn, wayTo } from './theirs.ts'

const wordsIn = (text: string): number => text.match(/\p{L}+/gu)?.length ?? 0
/** A text with fewer words is a title, a name or a yes. */
const LEAST_WORDS = 6
const isIn = (language: string, all: readonly string[]): boolean => all.some((one) => isSameLanguage(one, language))

/** In which language it has to be for somebody who writes in one of `theirs`: in theirs, where the agent may write it, and else in the one for everybody else. Empty: nobody can tell. */
export function languagesFor(theirs: readonly string[], languages: AgentLanguages | undefined): string[] {
  if (languages === undefined) return [...theirs]
  const both = theirs.filter((one) => isIn(one, languages.only))
  // whoever writes in two languages, and the agent in one of them
  return both.length > 0 ? both : theirs.length > 0 ? [languages.others ?? languages.only[0]!] : []
}

/**
 * The language of a text that is in none of `wanted`. Null: it is in one of them, also when it only holds a part in it, such as a letter in two languages,
 * or nobody can tell.
 */
export function otherLanguageOf(text: string, wanted: readonly string[]): string | null {
  if (wanted.length === 0) return null
  const own = withoutQuotes(splitMail(text).text)
  if (wordsIn(own) < LEAST_WORDS && !/[\p{sc=Han}\p{sc=Hiragana}\p{sc=Katakana}\p{sc=Hangul}\p{sc=Thai}]{8}/u.test(own)) return null
  const whole = writtenIn(own)
  if (whole === null || isIn(whole, wanted)) return null
  const parts = partsOf(own).map(writtenIn)
  return parts.some((one) => one !== null && isIn(one, wanted)) ? null : whole
}
const partsOf = (text: string): string[] => text.split(/\n[ \t]*\n/u).filter((part) => part.trim() !== '')

/**
 * In which languages an answer to a person can be. `said`: what they have written in the conversation, the newest last. The newest message that says enough
 * counts. When it holds a part that is too short to tell, such as "bitte kürzer:" above an English text, what they wrote before counts too.
 */
export function languagesOfTalk(said: readonly string[]): string[] {
  const all = new Set<string>()
  for (const text of said.toReversed()) {
    const own = withoutQuotes(splitMail(text).text)
    const parts = partsOf(own).map((part) => ({ part, is: writtenIn(part) }))
    const found = new Set([writtenIn(own), ...parts.map(({ is }) => is)].filter((one) => one !== null))
    for (const one of found) all.add(one)
    if (found.size === 1 && parts.every(({ is, part }) => is !== null || wordsIn(part) === 0)) break
  }
  return [...all]
}

const NAMES = new Map<string, string[]>()
/** How a language is called in the languages in which somebody can name it here, without its ending: "polnisch", "polsk", "polish". */
function namesOf(language: string, spoken: readonly string[]): string[] {
  const key = [language, ...spoken].join()
  const kept = NAMES.get(key)
  if (kept) return kept
  const names = [...new Set([...spoken, 'en', language])].flatMap((one) => {
    try {
      const name = new Intl.DisplayNames([one], { type: 'language', fallback: 'none' }).of(language)?.toLowerCase()
      return name === undefined || name.length < 2 ? [] : [/^[\p{sc=Latin}\p{sc=Cyrillic}\p{sc=Greek}]+$/u.test(name) ? name.slice(0, Math.max(4, name.length - 3)) : name]
    } catch {
      return []
    }
  })
  if (NAMES.size < 1_000) NAMES.set(key, names)
  return names
}
const names = (text: string, language: string, spoken: readonly string[]): boolean => {
  const small = text.toLowerCase()
  return namesOf(language, spoken).some((name) => new RegExp(`(?<!\\p{L})${name.replace(/[.*+?^${}()|[\]\\]/gu, '\\$&')}`, 'u').test(small))
}
/** In which languages a short sentence can name one, beside its own. */
const SPOKEN = ['de', 'fr', 'es', 'it', 'nl', 'pl']
/** "Translate it into French." Then an answer in French is right. */
export const asksForLanguage = (said: readonly string[], language: string): boolean => said.some((text) => names(text, language, [...new Set([...languagesOfTalk([text]), ...SPOKEN])]))

/** What speaks of an answer, in the languages in which instructions are written most. */
const ANSWERS = /(?<!\p{L})(?:answer|reply|respond|write|speak|communicat|antwort|schreib|sprich|sprech|formulier|verfass|répond|écri|rédige|respond|contest|escrib|rispond|scriv|antwoord|schrijf|odpowiada|odpowiedz|pisz)/iu
/** "Always answer in German." "Our guide is in German" says nothing about the answer. */
export function instructionsName(instructions: string, language: string): boolean {
  return instructions.split(/(?<=[.!?:;])\s+|\n/u).some((sentence) => ANSWERS.test(sentence) && names(sentence, language, SPOKEN))
}

/** "Only when they write in German", "the language of the letter": then the instructions have a rule of their own, and no fixed language. */
const DEPENDS = /(?<!\p{L})(?:if|when|whoever|unless|otherwise|else|whose|same|languages?\s+(?:of|in|that|which|they)|translat\w*|wenn|falls|wer|sofern|sonst|der\s+(?:gleichen\s+)?sprache|übersetz\w*)(?!\p{L})/iu
const HOW = '(?:(?:plain|simple|easy|clear|formal|polite|friendly|good|correct|einfachem|klarem|höflichem|gutem)\\s+(?:and\\s+|und\\s+)?){0,3}'
let fixed: { said: RegExp; byName: ReadonlyMap<string, WrittenLanguage> } | null = null
function fixedLanguages() {
  if (fixed) return fixed
  const byName = new Map(WRITTEN_LANGUAGES.flatMap((one) => (['en', 'de'] as const).map((spoken) => [nameOfLanguage(one, spoken).toLowerCase(), one] as const)))
  const name = `(?:${[...byName.keys()].join('|')})`
  return (fixed = { said: new RegExp(`(?<!\\p{L})(?:in|auf)\\s+${HOW}(${name}(?:(?:\\s*,\\s*|\\s*/\\s*|\\s+(?:and|or|und|oder)\\s+)(?:in\\s+|auf\\s+)?${name})*)(?!\\p{L})`, 'giu'), byName })
}
/** The languages that the instructions of an agent name for all of its answers: "Always answer in German", "Write in English or German only". */
export function languagesAskedFor(instructions: string): WrittenLanguage[] {
  const { said, byName } = fixedLanguages()
  const named = instructions.split(/(?<=[.!?;])\s+|\n/u).filter((sentence) => ANSWERS.test(sentence) && !DEPENDS.test(sentence)).flatMap((sentence) => [...sentence.matchAll(said)].flatMap(([, list]) => list!.toLowerCase().split(/[\s,/]+/u)))
  return [...new Set(named.flatMap((word) => byName.get(word) ?? []))]
}

/** As people call it: `Polish`. */
export function nameOfLanguage(language: string, inLanguage = 'en'): string {
  try {
    return new Intl.DisplayNames([inLanguage], { type: 'language' }).of(language) ?? language
  } catch {
    return language
  }
}
