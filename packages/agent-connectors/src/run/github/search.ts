/**
 * The search in code and in commits. It knows the main branch only, and is some minutes behind.
 *
 * Read on 30 December 2026: https://docs.github.com/en/rest/search/search, https://docs.github.com/en/search-github/searching-on-github/searching-code and
 * https://docs.github.com/en/search-github/searching-on-github/searching-commits.
 */
import { BadInput } from '../../calls/fill.ts'
import { isObject, type Json, type JsonObject } from '../../json.ts'
import { isText } from '../common.ts'
import type { AppFunction, FunctionParts } from '../index.ts'
import { commitFrom } from './branches.ts'
import { type Asks, list, PAGE, pagesOf, personFor, since } from './common.ts'
import { MOST_FOUND, quoted, whereIn, wordsIn } from './issues.ts'

/** "The query can't be longer than 256 characters (not including operators or qualifiers)" */
const MOST_WORDS = 256

function questionOf(input: JsonObject, more: readonly string[]): string {
  const words = isText(input.words) ? wordsIn(input.words) : []
  if (words.length === 0) throw new BadInput('"words" has to have a word with a letter or a digit in it: GitHub looks for nothing else.')
  if (words.join(' ').length > MOST_WORDS) throw new BadInput(`"words" has at most ${MOST_WORDS} characters for this search.`)
  const { repos, owner } = whereIn(input)
  // several of them widen this search, unlike the one for issues
  return [...words, ...repos.map((one) => `repo:${one}`), ...owner, ...more].join(' ')
}
async function search({ ask, note, limit }: Asks & Pick<FunctionParts, 'note' | 'limit'>, path: string, question: string, headers?: Record<string, string>): Promise<{ all: JsonObject[]; isCut: boolean }> {
  let [total, isCut] = [0, false]
  const most = Math.min(limit + 1, MOST_FOUND)
  const all = await pagesOf((page) => ask({ method: 'GET', path, query: { q: '${input.question}', per_page: PAGE, page }, ...(headers && { headers }) }, { question }), { most }, (value) => {
    const answer = value as { total_count: number; incomplete_results: boolean; items: JsonObject[] }
    total = answer.total_count
    isCut ||= answer.incomplete_results
    return answer.items
  })
  if (isCut) note('GitHub did not finish the search in its time, so there may be more. Ask for less at once.')
  return { all: all.slice(0, limit + 1), isCut: all.length <= limit && total > all.length && all.length >= MOST_FOUND }
}
const repoOfOne = (one: JsonObject): Json => (one.repository as JsonObject).full_name!

/** `README.md`, `.ts`, `src/run`: what stands behind the name of a condition. */
const plain = (value: string, field: string): string => (/\s/.test(value.trim()) ? quoted(value, field) : value.trim().replaceAll('"', ''))
/** The address of a file found has the commit in which it stands so. */
const commitIn = (link: Json | undefined): string | null => /\/blob\/([0-9a-f]{40})\//.exec(String(link ?? ''))?.[1] ?? null
const findCode: AppFunction = async (parts) => {
  const { input } = parts
  const question = questionOf(input, [
    ...(isText(input.folder) ? [`path:${plain(input.folder.replace(/^\/|\/$/g, ''), 'folder')}`] : []), ...(isText(input.file) ? [`filename:${plain(input.file, 'file')}`] : []),
    ...(isText(input.ending) ? [`extension:${plain(input.ending.replace(/^\./, ''), 'ending')}`] : []), ...(isText(input.language) ? [`language:${plain(input.language, 'language')}`] : []),
  ])
  const { all, isCut } = await search(parts, '/search/code', question, { Accept: 'application/vnd.github.text-match+json' })
  return {
    found: all.map((one) => ({ repo: repoOfOne(one), path: one.path!, commit: commitIn(one.html_url), parts: list<JsonObject>(one.text_matches).flatMap(({ fragment, property }) => (property === 'content' && isText(fragment) ? [fragment] : [])), link: one.html_url! })),
    ...(isCut && { more: true }),
  }
}
const findCommits: AppFunction = async (parts) => {
  const { input } = parts
  const question = questionOf(input, [
    ...(isText(input.author) ? [`author:${personFor(input.author, 'author')}`] : []), ...(isText(input.from) ? [`committer-date:>=${since(input.from, 'from')}`] : []), ...(isText(input.until) ? [`committer-date:<=${since(input.until, 'until')}`] : []),
  ])
  const { all, isCut } = await search(parts, '/search/commits', question)
  return { found: all.filter((one) => isObject(one.commit)).map((one) => ({ repo: repoOfOne(one), ...commitFrom(one) })), ...(isCut && { more: true }) }
}

export const SEARCH: Readonly<Record<string, AppFunction>> = { 'find-code': findCode, 'find-commits': findCommits }
