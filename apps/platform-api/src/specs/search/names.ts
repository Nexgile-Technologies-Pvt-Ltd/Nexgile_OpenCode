/**
 * SPC-14: whether what was typed is the name of something. Every typed word has to stand in the name, each from the beginning
 * of a word on, so a word may still be half typed ("winter rel" is "Winter release"). Accents are read as in the texts
 * (`text-search/accents.ts`): "groesse", "grosse" and "Größe" are one word.
 */
import type { OrgTx, SqlFragment } from '@nexgile/db'
import { PLAIN_LETTERS } from '@nexgile/spec-model/plain-letters'
import { letterWays, withUmlauts } from '../../text-search/accents.ts'
import { hasRuns } from '../../text-search/words.ts'

/** Fewer letters stand in too many names to mean one of them; of a script written without spaces, two are a word. */
const NAME_CHARS = 3

export const plainName = (text: string): string => text.normalize('NFC').trim().replace(/^["“”]+|(?<!["“”])["“”]+$/g, '').replace(/\s+/g, ' ').trim().toLowerCase()

/** Whether `typed` (a `plainName`) is long enough to look for a name with it. */
export const canBeName = (typed: string): boolean => [...typed].length >= (hasRuns(typed) ? NAME_CHARS - 1 : NAME_CHARS)

const NO_SPACES = /[\p{Script=Han}\p{Script=Hiragana}\p{Script=Katakana}\p{Script=Thai}]/u

function stands(word: string, own: string): boolean {
  for (let at = own.indexOf(word); at >= 0; at = own.indexOf(word, at + 1)) {
    const before = [...own.slice(Math.max(0, at - 2), at)].at(-1) ?? ''
    if (!/[\p{L}\p{N}]/u.test(before) || NO_SPACES.test(before)) return true
  }
  return false
}

/** Whether every typed word stands in the name, each from the beginning of a word on (anywhere in a script without spaces). */
export function namesSpec(name: string, typed: string): boolean {
  if (typed === '') return false
  const own = letterWays(plainName(name))
  return typed.split(' ').every((word) => letterWays(word).some((way) => own.some((o) => stands(way, o))))
}

/** Whether the name is what was typed, and nothing more. */
export const isName = (name: string, typed: string): boolean => {
  const own = letterWays(plainName(name))
  return typed !== '' && letterWays(typed).some((way) => own.includes(way))
}

const array = (values: readonly string[]): string => `{${values.map((v) => `"${v.replace(/["\\]/g, (c) => `\\${c}`)}"`).join(',')}}`
const like = (ways: readonly string[]): string => array([...new Set(ways)].map((way) => `%${way.replace(/[\\%_]/g, (c) => `\\${c}`)}%`))

const SPELLED = Object.entries(PLAIN_LETTERS)
const ONE_LETTER = SPELLED.filter(([, plain]) => plain.length === 1)
const TWO_LETTERS = SPELLED.filter(([, plain]) => plain.length > 1)
/** The marks of the languages of Europe and of Vietnamese, as Unicode takes them off their letters. */
const MARKS = '\u0300\u0301\u0302\u0303\u0304\u0306\u0307\u0308\u0309\u030a\u030b\u030c\u031b\u0323\u0326\u0327\u0328'

/**
 * What the database offers to `namesSpec`: the names that hold every typed word anywhere. A name with other letters than those
 * of English is also read without its accents, where "uebersicht" is asked as "ubersicht"; the others are not, since that
 * takes longer and there can be many (200,000 names of one kind are read in a tenth of a second).
 */
export function mayHold(tx: OrgTx, name: SqlFragment, typed: string): SqlFragment {
  // a letter without a counterpart in the second list is taken away
  const plain = TWO_LETTERS.reduce(
    (sql, [letter, two]) => tx.fragment`replace(${sql}, ${letter}, ${two})`,
    tx.fragment`translate(normalize(lower(${name}), NFD), ${ONE_LETTER.map(([letter]) => letter).join('') + MARKS}, ${ONE_LETTER.map(([, one]) => one).join('')})`,
  )
  const both = (conditions: SqlFragment[]) => conditions.reduce((all, one) => tx.fragment`${all} and ${one}`)
  const words = [...new Set(typed.split(' '))]
  const asWritten = both(words.map((word) => tx.fragment`${name} ilike any(${like(letterWays(word))}::text[])`))
  const inPlainLetters = both(words.map((word) => tx.fragment`${plain} like any(${like([...letterWays(word), ...letterWays(withUmlauts(word))])}::text[])`))
  return tx.fragment`((${asWritten}) or (octet_length(${name}) <> length(${name}) and ${inPlainLetters}))`
}
