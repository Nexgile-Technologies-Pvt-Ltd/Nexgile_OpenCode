/**
 * What the company wants to have below each email of its agents: which company writes, where it has its seat, who leads it (docs/agents/below-emails.md). The law asks for it in letters
 * of a company, also when a program has written them. No model writes these words, and none can leave them out. An area that belongs to another company of the group has words of its own.
 */
import { z } from 'zod'
import { LanguageKey } from './fit.ts'
import { kindOfException } from './messages-to-one.ts'

export const BELOW_EMAILS_LIMITS = { least: 10, text: 2_000, lines: 30, languages: 20, except: 100 } as const
/** The text for every letter in a language that has none of its own. */
export const EVERY_LANGUAGE = 'any'

export interface BelowEmails {
  /** By the short name of the language, such as `de`. `any` is always there. */
  text: Readonly<Record<string, string>>
  /** Who gets an email without it, such as the people of the company itself: domains and addresses, in small letters. */
  except: readonly string[]
}

/** Only these count where two texts are compared: a mail program breaks lines and changes signs. */
const lettersOf = (text: string): string => text.normalize('NFKC').toLowerCase().replace(/[^\p{L}\p{N}]+/gu, '')
/** Each line without space at its end, and no more than one empty line between two. */
export const tidyBelow = (text: string): string => text.normalize('NFC').replace(/\r\n?/g, '\n').split('\n').map((line) => line.trimEnd()).join('\n').replace(/\n{3,}/g, '\n\n').replace(/^\n+|\n+$/g, '')
/** What is wrong with a text for it. Null: nothing. */
export function whyNotBelow(text: string): 'short' | 'long' | 'lines' | 'signs' | null {
  const tidy = tidyBelow(text)
  if (lettersOf(tidy).length < BELOW_EMAILS_LIMITS.least) return 'short'
  if (tidy.length > BELOW_EMAILS_LIMITS.text) return 'long'
  if (tidy.split('\n').length > BELOW_EMAILS_LIMITS.lines) return 'lines'
  // signs that nobody sees, or that turn the words around them
  return /[\p{Cc}\u061C\u200B\u200E\u200F\u202A-\u202E\u2060\u2066-\u2069\uFEFF]/u.test(tidy.replaceAll('\n', '')) ? 'signs' : null
}
const WHY = {
  short: `has fewer than ${BELOW_EMAILS_LIMITS.least} letters and digits: it says which company writes`, long: `has more than ${BELOW_EMAILS_LIMITS.text.toLocaleString('en-US')} characters`,
  lines: `has more than ${BELOW_EMAILS_LIMITS.lines} lines`, signs: 'has a sign that nobody sees',
} as const

const BelowText = z.string().superRefine((text, ctx) => {
  const why = whyNotBelow(text)
  if (why !== null) ctx.addIssue({ code: 'custom', message: WHY[why] })
})
const nameOf = (entry: string): string => entry.normalize('NFKC').trim().toLowerCase()
/** A telephone gets no email. */
export const isExceptBelow = (entry: string): boolean => ['domain', 'email'].includes(kindOfException(entry) ?? '')

export const BelowEmailsSchema = z.strictObject({
  /** One text for everybody, or one for each language: `de`, `en`, and `any` for all others. */
  text: z.preprocess((given) => (typeof given === 'string' ? { [EVERY_LANGUAGE]: given } : given), z.record(LanguageKey, BelowText)
    .refine((texts) => Object.hasOwn(texts, EVERY_LANGUAGE), { error: 'needs "any": what stands below an email in every other language', abort: true })
    .refine((texts) => Object.keys(texts).length <= BELOW_EMAILS_LIMITS.languages, `has more than ${BELOW_EMAILS_LIMITS.languages} languages`)),
  except: z.array(z.string().max(320, 'has more than 320 characters').refine(isExceptBelow, 'is no domain such as "acme.com" and no email address')).max(BELOW_EMAILS_LIMITS.except)
    .refine((list) => new Set(list.map(nameOf)).size === list.length, 'has the same one twice').optional(),
})
export const belowEmailsOf = ({ text, except = [] }: z.input<typeof BelowEmailsSchema>): BelowEmails => ({
  text: Object.fromEntries(Object.entries(typeof text === 'string' ? { [EVERY_LANGUAGE]: text } : (text as Record<string, string>)).map(([language, words]) => [language, tidyBelow(words)])), except: except.map(nameOf),
})
/** As a version or a settings file has it. */
export const writtenBelow = ({ text, except }: BelowEmails): { text: Record<string, string>; except?: string[] } => ({ text: { ...text }, ...(except.length > 0 && { except: [...except] }) })

/** `other` is written on top of `one`, such as the words of an area on those of the organisation: its words stand there, and only whom both leave out gets none. */
export function joinBelowEmails(one: BelowEmails | null, other: BelowEmails | null): BelowEmails | null {
  if (!one || !other) return one ?? other
  return { text: other.text, except: other.except.filter((entry) => one.except.includes(entry)) }
}
/** What `is` does less than `was`. Other words are no less. */
export function looserBelowEmails(was: BelowEmails | null, is: BelowEmails | null): Array<'all' | 'except'> {
  if (!was) return []
  if (!is) return ['all']
  return is.except.some((entry) => !was.except.includes(entry)) ? ['except'] : []
}
export const isSameBelowText = (a: BelowEmails, b: BelowEmails): boolean => {
  const [one, other] = [Object.entries(a.text), Object.entries(b.text)]
  return one.length === other.length && one.every(([language, words]) => b.text[language] === words)
}

/** The words for a letter in this language. Null: nobody can tell in which one it is. */
export const belowIn = ({ text }: Pick<BelowEmails, 'text'>, language: string | null): string => (language !== null && Object.hasOwn(text, language) ? text[language]! : text[EVERY_LANGUAGE]!)
/** Whoever has written the letter has put the same words there already. */
export const standsThere = (below: string, text: string): boolean => lettersOf(text).includes(lettersOf(below))
