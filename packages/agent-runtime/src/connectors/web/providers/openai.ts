/**
 * The search of OpenAI, a tool that one of its models uses on its side. From its page, read on 28 December 2026:
 * https://developers.openai.com/api/docs/guides/tools-web-search
 *
 * - `filters` takes up to 100 `allowed_domains` or `blocked_domains`, without "https://" and with what lies below a name.
 * - The pages that the model names stand in `url_citation` with `url`, `title` and the place in its text; all that it saw in `action.sources`, which
 *   come only when `include` asks for them. So the short text of a page is a sentence of the model, and no word of the page.
 */
import { z } from 'zod'
import { DAY_USED_UP } from '../../../contracts/index.ts'
import { CallFailure } from '../../failure.ts'
import type { Means } from '../../http/answer.ts'
import { plainNames } from '../sites.ts'
import { orderFor } from './order.ts'
import { askFor, baseOf, type FoundPage, get, plain, post, type SearchProvider, wordsAt } from './provider.ts'

const MOST_NAMES = 100

const text = z.string().nullish()
const CitationSchema = z.object({ type: z.literal('url_citation'), url: z.string(), title: text, start_index: z.int(), end_index: z.int() })
const AnswerSchema = z.object({
  output: z.array(z.looseObject({
    type: z.string(),
    action: z.looseObject({ sources: z.array(z.looseObject({ url: text })).nullish() }).nullish(),
    content: z.array(z.looseObject({ type: z.string(), text, annotations: z.array(z.unknown()).nullish() })).nullish(),
  })),
})

const means: Means = (answer) => ({ as: wordsAt(answer, 'error', 'code') === 'insufficient_quota' ? DAY_USED_UP : null, words: wordsAt(answer, 'error', 'message') })

/** It writes its own name behind each address. */
function without(address: string): string {
  const at = URL.parse(address)
  if (at?.searchParams.get('utm_source') !== 'openai') return address
  at.searchParams.delete('utm_source')
  return at.href
}

/** The line of the text in which a citation stands, without what stands there for the source. */
function sentenceAt(whole: string, cited: ReadonlyArray<{ start_index: number; end_index: number }>, at: number): string {
  const begin = whole.lastIndexOf('\n', Math.max(0, at - 1)) + 1
  const next = whole.indexOf('\n', at)
  const end = next === -1 ? whole.length : next
  let line = ''
  let from = begin
  for (const { start_index: first, end_index: last } of cited.filter(({ start_index: first }) => first >= begin && first < end).toSorted((a, b) => a.start_index - b.start_index)) {
    const mark = whole.slice(first, last)
    // some of them cover the sentence itself, and not only the mark behind it
    if (/^\(?\[|^【/.test(mark)) {
      line += whole.slice(from, first)
      from = Math.max(from, last)
    }
  }
  return plain((line + whole.slice(from, end)).replace(/^\s*(?:[-*•]|\d+[.)])\s+/, '').replace(/\*\*/g, '')).replace(/(?<!\s)\s+([.,;])/g, '$1')
}

export const openai: SearchProvider = {
  async search(system, { words, allowed: { sites, never }, most, country, model }) {
    const names = plainNames(sites ?? never).slice(0, MOST_NAMES)
    const filters = names.length === 0 ? null : sites === null ? { blocked_domains: names } : { allowed_domains: names }
    const { output } = await askFor(system, AnswerSchema, post(`${baseOf(system)}/responses`, {
      model, input: orderFor(words, most), store: false, include: ['web_search_call.action.sources'],
      tools: [{ type: 'web_search', ...(filters && { filters }), ...(country && { user_location: { type: 'approximate', country } }) }],
    }), means)
    if (!output.some(({ type }) => type === 'web_search_call')) throw new CallFailure('unusable', 'bad_answer', `The model of ${system.name} did not search.`)
    const pages = new Map<string, FoundPage>()
    for (const { text: whole, annotations } of output.flatMap(({ content }) => content ?? [])) {
      const cited = (annotations ?? []).flatMap((one) => CitationSchema.safeParse(one).data ?? [])
      for (const { url, title, start_index: at } of cited) {
        const address = without(url)
        if (!pages.has(address)) pages.set(address, { address, title: plain(title ?? ''), changedAt: null, text: sentenceAt(whole ?? '', cited, at) })
      }
    }
    for (const { url } of output.flatMap(({ action }) => action?.sources ?? [])) {
      const address = url ? without(url) : null
      if (address !== null && !pages.has(address)) pages.set(address, { address, title: '', changedAt: null, text: '' })
    }
    return { pages: [...pages.values()], notes: pages.size === 0 ? [] : ['The short texts were written by the model that searched, so read a page before you rely on it.'] }
  },
  async prove(system, model) {
    await askFor(system, z.unknown(), get(`${baseOf(system)}/models/${encodeURIComponent(model ?? '')}`), means)
  },
}
