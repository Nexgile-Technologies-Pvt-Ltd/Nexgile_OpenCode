/**
 * The project key of the New project form (SPC-16 step 4): suggested from the name as the person types (the first
 * letters of its words, upper case, 2 to 6 characters: "Nexgile Checkout" gives `NC`), until they change the key
 * themselves. SPC-01's pattern (`SPEC_PROJECT_KEY_PATTERN`) decides what a key may be; the server refuses anything
 * else with 422 `invalid_key`, letters that the app uses in every project (`TC-1` is a test case) with 422
 * `key_reserved`, and a key in use with 409 `key_taken`.
 */
import { isOwnLetters, SPEC_OWN_LETTERS, SPEC_PROJECT_KEY_PATTERN, type SpecOwnLetters } from '@nexgile/platform-client'
import { plainLetters } from '@nexgile/spec-model/plain-letters'

export const KEY_MIN = 2
export const KEY_MAX = 6

/** The name's words in A–Z and 0–9: accents dropped (É → E), anything else separates words. */
function words(name: string): string[] {
  return plainLetters(name)
    .toUpperCase()
    .split(/[^A-Z0-9]+/)
    .filter(Boolean)
}

/**
 * The suggested key for `name`, or '' when the name gives none (no Latin letter, or one letter only). The words before
 * the first one that starts with a letter are skipped, since a key starts with a letter ("2026 roadmap" gives `RO`).
 * One word gives its first three characters ("Payments" gives `PAY`); a short one all of them ("QA"). Letters of the app give way to
 * the next ones of the name: "Ticket Center" gives `TIC` and not `TC`, "Bugs" gives `BUGS`.
 */
export function suggestProjectKey(name: string): string {
  const all = words(name)
  const start = all.findIndex(word => /^[A-Z]/.test(word))
  if (start < 0) return ''
  const used = all.slice(start)
  const initials = used.map(word => word[0]!).join('').slice(0, KEY_MAX)
  const key = initials.length >= KEY_MIN ? initials : used[0]!.slice(0, 3)
  if (!SPEC_PROJECT_KEY_PATTERN.test(key)) return ''
  return isOwnLetters(key) ? instead(key, used) : key
}

/** More letters of one of the words, the first one that has more: `ORP` for "Order Portal"; a number behind it when they are all short ("T C" gives `TC2`). */
function instead(key: SpecOwnLetters, used: readonly string[]): string {
  const isOne = used.length === 1
  const longer = used.map((_, at) => used.map((word, i) => word.slice(0, isOne ? key.length + 1 : i === at ? 2 : 1)).join('').slice(0, KEY_MAX))
  return longer.find((one) => one !== key && !isOwnLetters(one)) ?? `${key}2`
}

/** What the key field holds after the person typed: upper case, without spaces, at most 6 characters; the wide letters of an input method as plain ones. */
export function normaliseKeyInput(text: string): string {
  return text.normalize('NFKC').toUpperCase().replace(/\s+/g, '').slice(0, KEY_MAX)
}

export type KeyFault = 'required' | 'invalid' | 'own'

/** Why a key cannot be sent, or undefined when it can. */
export function keyFault(key: string): KeyFault | undefined {
  if (key === '') return 'required'
  if (!SPEC_PROJECT_KEY_PATTERN.test(key)) return 'invalid'
  return isOwnLetters(key) ? 'own' : undefined
}

/** What each of these letters stands for, as a sentence that asks for other ones. */
const OWN_LETTERS_WORDS: Readonly<Record<(typeof SPEC_OWN_LETTERS)[SpecOwnLetters], string>> = {
  test_case: 'specs.project.errors.keyOfTestCases',
  test_bug: 'specs.project.errors.keyOfBugs',
  feedback_item: 'specs.project.errors.keyOfFeedback',
  feedback_theme: 'specs.project.errors.keyOfThemes',
  change_request: 'specs.project.errors.keyOfChangeRequests',
  open_point: 'specs.project.errors.keyOfOpenPoints',
  goal: 'specs.project.errors.keyOfGoals',
}

/** Why no project gets this key, for letters that the app uses itself; null for every other key. */
export const ownLettersWords = (key: string): { key: string; values: { key: string } } | null =>
  isOwnLetters(key) ? { key: OWN_LETTERS_WORDS[SPEC_OWN_LETTERS[key]], values: { key } } : null

/**
 * The key field's state: it follows the name until the person edits the key; a key emptied by the person follows the
 * name again from the next change of the name (it is not filled back at once, which would fight their typing).
 */
export interface KeyField {
  value: string
  /** The person typed the key (the name no longer changes it). */
  edited: boolean
}

export function keyAfterNameChange(field: KeyField, name: string): KeyField {
  return field.edited ? field : { value: suggestProjectKey(name), edited: false }
}

export function keyAfterKeyInput(text: string): KeyField {
  const value = normaliseKeyInput(text)
  return { value, edited: value !== '' }
}
