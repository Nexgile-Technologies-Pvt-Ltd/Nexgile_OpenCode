/**
 * Which texts are too weak for an agent to choose by. A program says it, without a model: "gets obj" says nothing that `GET /v2/obj/{id}` does not say, and
 * nobody knows what `x1` holds.
 */
import type { EntryContent } from '../entry/index.ts'
import { singular, wordsOf } from '../from-openapi/words.ts'
import { fieldsOf, textsOf } from './texts.ts'

/** They say nothing about which call it is. */
const EMPTY = new Set([
  // English
  ...'a an the and or of for to in on by with from at as is are be this that these those it its all any one some given specified via api endpoint method call service request response route operation returns return returned get gets getting fetch fetches retrieve retrieves read reads list lists show shows load loads give gives obtain object objects obj data item items record records entity entities resource resources info information detail details thing things result results value values'.split(' '),
  // German
  ...'der die das den dem des ein eine einen einem einer eines und oder von für mit zu zum zur im in am an auf aus bei nach ist sind wird werden alle liefert liefern gibt zurück holt hole lädt lade liest lies zeigt zeige ruft ab abrufen lesen laden liste listet daten objekt objekte eintrag einträge datensatz datensätze element elemente ressource info informationen details ergebnis wert werte'.split(' '),
])

/** Short forms that stand in many files, and that have a vowel. Those without one (`qty`, `st`, `cfg`) are found by that. */
const SHORT = new Set('acc acct addr amt attr calc cat cust desc doc emp ext inv loc misc num obj ord org para pos prod proj qty ref req sal seq stat sup temp tmp tot usr val ver'.split(' '))
/** They have no vowel, or look like a short form, and everybody knows them. */
const KNOWN = new Set('api bic bzw css csv dns eur gbp gmbh gps hr html http https iban id ids id. json jwt kg km ltd mb mm mrs ms mwst nr nr. pdf png sms sql ssh ssl tls tv ui url urls usd uuid vat vs xml zip'.split(' '))

export const isShortForm = (word: string): boolean => !KNOWN.has(word) && (SHORT.has(word) || /^[a-z]{1,2}\d{1,3}$/.test(word) || (/^[a-z]{1,5}$/.test(word) && !/[aeiouy]/.test(word)) || /^[a-hj-z]$/.test(word))

/** The words that say something, each one once and in its simplest form. */
export function wordsThatSay(text: string): string[] {
  return [...new Set(wordsOf(text).filter((word) => !EMPTY.has(word)).map(singular).filter((word) => !EMPTY.has(word) && !/^v?\d+$/.test(word)))]
}

/**
 * `no_text`: nobody has written when to use it, and its title says no more than its name. `says_little`: fewer than three words that say something.
 * `short_forms`: a word such as "ord" or "st" that nobody explains. `fields`: an input that a call needs, and nobody says what it is.
 */
export const WEAK = ['no_text', 'says_little', 'short_forms', 'fields'] as const
export type Weak = (typeof WEAK)[number]

const LEAST_WORDS = 3
/** An input that says neither by its name nor by its text what belongs into it. */
export function isUnclearField(name: string, text: string | null): boolean {
  const said = text === null ? [] : wordsThatSay(text).filter((word) => !isShortForm(word))
  if (said.length >= 2) return false
  const own = wordsOf(name)
  if (own.some(isShortForm)) return !said.some((word) => !own.map(singular).includes(word))
  return own.length === 0
}

export function weakIn(content: EntryContent): Weak[] {
  const { title, when, fields } = textsOf(content)
  const said = wordsThatSay(`${title}\n${when ?? ''}`)
  const found: Weak[] = []
  if (when === null && !hasOwnTitle(content, title)) found.push('no_text')
  else if (said.length < LEAST_WORDS) found.push('says_little')
  if (said.some(isShortForm)) found.push('short_forms')
  if (fieldsOf(content).some(({ place, name, needed }) => needed && isUnclearField(name, fields[place] ?? null))) found.push('fields')
  return found
}

/** Whether somebody wrote the title, and no program made it out of the name of the call. */
function hasOwnTitle(content: EntryContent, title: string): boolean {
  const known = new Set(wordsThatSay(`${content.id} ${placeOf(content)}`))
  return wordsThatSay(title).filter((word) => !known.has(word)).length > 0
}

/** `GET /v2/ord/{id}/st`: where the call stands in its file, or what it is called over there. */
export function placeOf({ source, call, id }: EntryContent): string {
  const first = Array.isArray(source) ? source[0] : source
  if (typeof first?.place === 'string') return first.place
  if (typeof call === 'object' && call !== null) {
    const { method, path, tool } = call as Record<string, unknown>
    if (typeof path === 'string') return `${typeof method === 'string' ? method : 'POST'} ${path}`
    if (typeof tool === 'string') return tool
  }
  return id
}
