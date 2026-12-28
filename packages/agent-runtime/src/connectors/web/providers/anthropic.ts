/**
 * The search of Anthropic, a tool that one of its models uses on its side. From its pages, read on 28 December 2026:
 * https://platform.claude.com/docs/en/agents-and-tools/tool-use/web-search-tool and, for the sites, `server-tools` beside it.
 *
 * - `allowed_domains` or `blocked_domains`, never both, without "*." and with what lies below a name.
 * - The results stand in `web_search_tool_result` with `url`, `title` and `page_age`. Their text comes encrypted, for the model alone; what can be read
 *   is `cited_text` of a citation. So the model is asked to name each page in one sentence.
 * - A search that failed is an answer with 200 and an `error_code` inside. `pause_turn`: the same is sent back, and it goes on.
 */
import { z } from 'zod'
import { DAY_USED_UP, type Json, SYSTEM_AWAY, TOO_MANY_CALLS } from '../../../contracts/index.ts'
import { CallFailure } from '../../failure.ts'
import type { Means } from '../../http/answer.ts'
import { dateOf } from '../../../web-pages/index.ts'
import { plainNames } from '../sites.ts'
import { orderFor } from './order.ts'
import { askFor, baseOf, type FoundPage, get, plain, post, type SearchProvider, wordsAt } from './provider.ts'

const HEADERS = { 'anthropic-version': '2023-06-01' }
const TOOL = 'web_search_20250305'
const MOST_TURNS = 3

const text = z.string().nullish()
const ResultSchema = z.object({ type: z.literal('web_search_result'), url: z.string(), title: text, page_age: text })
const FailedSchema = z.object({ type: z.literal('web_search_tool_result_error'), error_code: z.string() })
const BlockSchema = z.union([
  z.object({ type: z.literal('web_search_tool_result'), content: z.union([z.array(ResultSchema), FailedSchema]) }),
  z.object({ type: z.literal('text'), citations: z.array(z.object({ url: text, cited_text: text })).nullish() }),
  z.object({ type: z.string() }),
])
const AnswerSchema = z.object({ stop_reason: text, content: z.array(z.looseObject({ type: z.string() })) })

const means: Means = (answer, status) => {
  const words = wordsAt(answer, 'error', 'message')
  // the account has no money left: nothing brings it back but its owner
  if (status === 400 && /credit balance/i.test(words ?? '')) return { as: DAY_USED_UP, words }
  return { as: status === 529 ? 503 : null, words }
}

const FAILED: Readonly<Record<string, (system: string) => CallFailure>> = {
  too_many_requests: (system) => new CallFailure('refused', TOO_MANY_CALLS, `${system} takes no more searches for now.`, true),
  unavailable: (system) => new CallFailure('not_known', SYSTEM_AWAY, `The search of ${system} is away.`, true),
  query_too_long: (system) => new CallFailure('refused', 'bad_input', `The search is too long for ${system}. Search with a few words.`),
}

export const anthropic: SearchProvider = {
  async search(system, { words, allowed: { sites, never }, most, country, model }) {
    const tool = {
      type: TOOL, name: 'web_search', max_uses: 1,
      ...(sites !== null ? { allowed_domains: plainNames(sites) } : never.length > 0 ? { blocked_domains: plainNames(never) } : {}), ...(country && { user_location: { type: 'approximate', country } }),
    }
    const messages: Array<{ role: 'user' | 'assistant'; content: Json }> = [{ role: 'user', content: orderFor(words, most) }]
    const found = new Map<string, FoundPage>()
    let failed: string | null = null
    let hasSearched = false
    for (let turn = 1; turn <= MOST_TURNS; turn++) {
      const { stop_reason, content } = await askFor(system, AnswerSchema, post(`${baseOf(system)}/messages`, { model, max_tokens: 2_000, tools: [tool], messages }, HEADERS), means)
      for (const one of content) {
        const block = BlockSchema.parse(one)
        if ('content' in block) {
          if (!Array.isArray(block.content)) failed ??= block.content.error_code
          else {
            hasSearched = true
            for (const { url, title, page_age } of block.content) if (!found.has(url)) found.set(url, { address: url, title: plain(title ?? ''), changedAt: dateOf(page_age ?? undefined), text: '' })
          }
        } else if ('citations' in block) {
          for (const { url, cited_text } of block.citations ?? []) {
            const page = url ? found.get(url) : undefined
            const said = plain(cited_text ?? '')
            if (page && said !== '' && !page.text.includes(said)) page.text = page.text === '' ? said : `${page.text} … ${said}`
          }
        }
      }
      if (stop_reason !== 'pause_turn') break
      messages.push({ role: 'assistant', content: content as unknown as Json })
    }
    if (!hasSearched) throw (FAILED[failed ?? ''] ?? ((name: string) => new CallFailure('unusable', 'bad_answer', failed === null ? `The model of ${name} did not search.` : `The search of ${name} failed, and it does not say why in words that are known here.`)))(system.name)
    // what the model has named fits best
    const pages = [...found.values()]
    return { pages: [...pages.filter(({ text: said }) => said !== ''), ...pages.filter(({ text: said }) => said === '')], notes: [] }
  },
  async prove(system, model) {
    await askFor(system, z.unknown(), { ...get(`${baseOf(system)}/models/${encodeURIComponent(model ?? '')}`), headers: new Headers({ accept: 'application/json', 'user-agent': 'Nexgile-Agents', ...HEADERS }) }, means)
  },
}
