/**
 * The search of Brave, from its pages, read on 28 December 2026:
 *
 * - `GET /web/search` takes `q` with at most 600 characters and 75 words, `count` up to 20, `country`, `search_lang` and `text_decorations`. Each
 *   result has `title`, `url`, `description` and, when it is known, `page_age`: https://api-dashboard.search.brave.com/api-reference/web/search/post
 * - Sites stand in the question itself, `site:example.com OR site:example.org`, and `site:` takes along what lies below it:
 *   https://api-dashboard.search.brave.com/documentation/resources/search-operators. So many sites need several searches.
 * - A wrong key is 422 with `SUBSCRIPTION_TOKEN_INVALID`, too many questions in a second 429 with `RATE_LIMITED`, and a used up plan `QUOTA_LIMITED`.
 */
import { z } from 'zod'
import { DAY_USED_UP } from '../../../contracts/index.ts'
import { CallFailure } from '../../failure.ts'
import type { Means } from '../../http/answer.ts'
import { dateOf } from '../../../web-pages/index.ts'
import { plainNames } from '../sites.ts'
import { askFor, baseOf, type FoundPage, get, plain, type SearchAsked, type SearchProvider, type SearchSystem, wordsAt } from './provider.ts'

const MOST_CHARACTERS = 600
const MOST_WORDS = 75
const MOST_COUNT = 20
/** For many sites. More would cost more than one question is worth. */
const MOST_SEARCHES = 5

const text = z.string().nullish()
const AnswerSchema = z.object({ web: z.object({ results: z.array(z.object({ url: z.string(), title: text, description: text, page_age: text })).nullish() }).nullish() })

const means: Means = (answer, status) => {
  const code = wordsAt(answer, 'error', 'code')
  const words = wordsAt(answer, 'error', 'detail')
  if (code === 'SUBSCRIPTION_TOKEN_INVALID') return { as: 401, words }
  if (code === 'QUOTA_LIMITED') return { as: DAY_USED_UP, words }
  return { as: status === 402 ? DAY_USED_UP : null, words }
}

const wordsIn = (question: string): number => question.split(/\s+/).filter((word) => word !== '').length
const fits = (question: string): boolean => question.length <= MOST_CHARACTERS && wordsIn(question) <= MOST_WORDS

/** The questions that cover the sites, and how many sites are in none of them. */
export function questionsFor(words: string, sites: readonly string[] | null, never: readonly string[]): { questions: string[]; left: number } {
  const plainWords = words.replace(/\s+/g, ' ').trim()
  if (sites === null) {
    // what does not fit any more is taken out of the results
    let question = plainWords
    for (const name of plainNames(never)) if (fits(`${question} NOT site:${name}`)) question += ` NOT site:${name}`
    return { questions: [question], left: 0 }
  }
  const questions: string[] = []
  let left = 0
  for (const name of plainNames(sites)) {
    const last = questions.at(-1)
    if (last !== undefined && fits(`${last} OR site:${name}`)) questions[questions.length - 1] = `${last} OR site:${name}`
    else if (questions.length < MOST_SEARCHES && fits(`${plainWords} site:${name}`)) questions.push(`${plainWords} site:${name}`)
    else left++
  }
  return { questions, left }
}

async function ask(system: SearchSystem, question: string, { most, country, language }: Pick<SearchAsked, 'most' | 'country' | 'language'>): Promise<FoundPage[]> {
  const query = new URLSearchParams({ q: question, count: String(Math.min(MOST_COUNT, most)), text_decorations: 'false', ...(country && { country }), ...(language && { search_lang: language }) })
  const { web } = await askFor(system, AnswerSchema, get(`${baseOf(system)}/web/search?${query}`), means)
  return (web?.results ?? []).map(({ url, title, description, page_age }) => ({ address: url, title: plain(title ?? ''), changedAt: dateOf(page_age ?? undefined), text: plain(description ?? '') }))
}

export const brave: SearchProvider = {
  async search(system, asked) {
    const { words, allowed: { sites, never } } = asked
    const { questions, left } = questionsFor(words, sites, never)
    if (questions.length === 0 || !fits(questions[0]!)) throw new CallFailure('refused', 'bad_input', `The search is too long. ${system.name} takes at most ${MOST_WORDS} words, with the names of the sites. Search with a few words.`)
    const answers = await Promise.all(questions.map((question) => ask(system, question, asked)))
    // of several searches, the best page of each comes before the second one of any
    const longest = Math.max(...answers.map(({ length }) => length))
    const pages = Array.from({ length: longest }, (_, rank) => answers.flatMap((one) => (one[rank] ? [one[rank]] : []))).flat()
    return { pages, notes: left === 0 ? [] : [`${left} of the allowed sites did not fit into the search, so nothing was looked for there.`] }
  },
  async prove(system) {
    await ask(system, 'opening hours', { most: 1 })
  },
}
