/**
 * The search of Tavily, from its page, read on 28 December 2026: https://docs.tavily.com/documentation/api-reference/endpoint/search
 *
 * - `POST /search` takes `query`, `max_results` up to 20, `include_domains` (at most 300), `exclude_domains` (150) and `country` with its English name.
 *   Each result has `title`, `url`, `content` and, when it is asked for and known, `published_date`.
 * - 429 comes with `Retry-After`; 432 and 433 say that the plan is used up. A refusal has its words in `detail.error`.
 */
import { z } from 'zod'
import { DAY_USED_UP } from '../../../contracts/index.ts'
import type { Means } from '../../http/answer.ts'
import { dateOf } from '../../../web-pages/index.ts'
import { plainNames } from '../sites.ts'
import { askFor, baseOf, plain, post, type SearchProvider, wordsAt } from './provider.ts'

const MOST_RESULTS = 20
const MOST_NEVER = 150

const text = z.string().nullish()
const AnswerSchema = z.object({ results: z.array(z.object({ url: z.string(), title: text, content: text, published_date: text })) })

const means: Means = (answer, status) => ({ as: status === 432 || status === 433 ? DAY_USED_UP : null, words: wordsAt(answer, 'detail', 'error') })
/** `germany` for "DE". */
const nameOf = (country: string): string | undefined => new Intl.DisplayNames('en', { type: 'region', fallback: 'none' }).of(country)?.toLowerCase()

export const tavily: SearchProvider = {
  async search(system, { words, allowed: { sites, never }, most, country }) {
    const named = country === undefined ? undefined : nameOf(country)
    const { results } = await askFor(system, AnswerSchema, post(`${baseOf(system)}/search`, {
      query: words, max_results: Math.min(MOST_RESULTS, most), include_published_date: true,
      ...(sites !== null && { include_domains: plainNames(sites) }), ...(never.length > 0 && { exclude_domains: plainNames(never).slice(0, MOST_NEVER) }), ...(named !== undefined && { country: named }),
    }), means)
    return { pages: results.map(({ url, title, content, published_date }) => ({ address: url, title: plain(title ?? ''), changedAt: dateOf(published_date ?? undefined), text: plain(content ?? '') })), notes: [] }
  },
  async prove(system) {
    await askFor(system, AnswerSchema, post(`${baseOf(system)}/search`, { query: 'opening hours', max_results: 1 }), means)
  },
}
