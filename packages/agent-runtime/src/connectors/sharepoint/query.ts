/**
 * From a question to a query of SharePoint (KQL). Only the words of the question go into it: a sign or an operator of the language that a
 * model or a document has written stays out, so a question can never widen the search.
 *
 * https://learn.microsoft.com/en-us/sharepoint/dev/general-development/keyword-query-language-kql-syntax-reference (page of 27 September
 * 2025, read on 25 December 2026): operators are written in capital letters, words next to each other are joined with AND, and a query that a program
 * makes has at most 4,096 characters.
 */
import { wordsOf } from '../../documents/index.ts'

const MOST_WORDS = 24
const MOST_LETTERS = 60

/** The words that are searched, each once and in small letters. */
export function searchWords(question: string): string[] {
  const words = wordsOf(question).flatMap((word) => word.match(/[\p{L}\p{M}\p{N}]+/gu) ?? [])
  return [...new Set(words)].slice(0, MOST_WORDS).map((word) => [...word].slice(0, MOST_LETTERS).join(''))
}

/** `all`: every word has to be there. `any`: one of them is enough. */
export function queryOf(words: readonly string[], how: 'all' | 'any', sites: readonly string[]): string {
  const places = sites.map((site) => `path:"${readable(site)}"`).join(' OR ')
  return `(${words.join(how === 'all' ? ' ' : ' OR ')}) AND (${places})`
}

/** The search knows an address as people read it: with a space, and not with "%20". */
function readable(site: string): string {
  const address = site.replace(/\/+$/, '')
  try {
    return decodeURIComponent(address)
  } catch {
    return address
  }
}
