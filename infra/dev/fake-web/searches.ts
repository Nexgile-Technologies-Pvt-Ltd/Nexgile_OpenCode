/**
 * The services that search the made-up web: each takes what the real one takes and refuses what it refuses. The documents were read on 28 December 2026.
 *
 * - Brave: https://api-dashboard.search.brave.com/api-reference/web/search/post and `documentation/resources/search-operators` there
 * - Tavily: https://docs.tavily.com/documentation/api-reference/endpoint/search
 * - Anthropic: https://platform.claude.com/docs/en/agents-and-tools/tool-use/web-search-tool and `server-tools` beside it
 * - OpenAI: https://developers.openai.com/api/docs/guides/tools-web-search
 */
import { json, type Listed, type WebAnswer, type WebRequest } from './core.ts'

export const SEARCH_NAMES = ['brave', 'tavily', 'anthropic', 'openai'] as const
export type SearchName = (typeof SEARCH_NAMES)[number]
export const HOSTS: Readonly<Record<SearchName, string>> = { brave: 'api.search.brave.com', tavily: 'api.tavily.com', anthropic: 'api.anthropic.com', openai: 'api.openai.com' }
/** Made up, and good for nothing else. */
export const KEYS: Readonly<Record<SearchName, string>> = { brave: 'made-up-key-of-brave', tavily: 'made-up-key-of-tavily', anthropic: 'made-up-key-of-anthropic', openai: 'made-up-key-of-openai' }
/** The "url" of a connection to each of them, behind the address of the made-up web. */
export const SEARCH_AT: Readonly<Record<SearchName, string>> = { brave: '/brave', tavily: '/tavily', anthropic: '/anthropic/v1', openai: '/openai/v1' }
export const MODELS = { anthropic: 'made-up-claude', openai: 'made-up-gpt' } as const

/** `used_up`: the plan has no more searches. `busy`: too many in this second. `away`: the service does not work. `inside`: the search in the model failed. */
export const SEARCH_FAULTS = ['busy', 'used_up', 'away', 'inside', 'paused'] as const
export type SearchFault = (typeof SEARCH_FAULTS)[number]

export interface Asked { service: SearchName; words: string; sites: string[]; never: string[] }

const STOP = new Set('the a an of in at on to for and or is are does do when what where how der die das und in am um wann wie'.split(' '))
const wordsOf = (text: string): string[] => text.toLowerCase().split(/[^\p{L}\p{N}.]+/u).map((word) => word.replace(/^\.+|\.+$/g, '')).filter((word) => word !== '' && !STOP.has(word))
const isBelow = (host: string, site: string): boolean => host === site || host.endsWith(`.${site}`)

/** The pages with the most of the words, the best one first. */
function found(pages: readonly Listed[], { words, sites, never }: Omit<Asked, 'service'>, most: number, language?: string): Listed[] {
  const wanted = [...new Set(wordsOf(words))]
  return pages
    .filter(({ address }) => (sites.length === 0 || sites.some((site) => isBelow(new URL(address).hostname, site))) && !never.some((site) => isBelow(new URL(address).hostname, site)))
    .map((page) => {
      const [title, text] = [wordsOf(page.title), wordsOf(page.text)]
      return { page, score: wanted.reduce((sum, word) => sum + (title.includes(word) ? 3 : 0) + (text.includes(word) ? 1 : 0), 0) + (language === page.language ? 0.5 : 0) }
    })
    .filter(({ score }) => score >= 1)
    .toSorted((a, b) => b.score - a.score || a.page.address.localeCompare(b.page.address))
    .slice(0, most)
    .map(({ page }) => page)
}

export interface Searches {
  answer(service: SearchName, request: WebRequest): WebAnswer
  asked: Asked[]
  order(service: SearchName, fault: SearchFault, times: number): void
  settle(): void
}

export function createSearches(pages: () => readonly Listed[]): Searches {
  const asked: Asked[] = []
  const faults = new Map<SearchName, { fault: SearchFault; times: number }>()
  const take = (service: SearchName): SearchFault | null => {
    const order = faults.get(service)
    if (!order) return null
    if (--order.times <= 0) faults.delete(service)
    return order.fault
  }
  const services: Record<SearchName, (request: WebRequest, fault: () => SearchFault | null) => WebAnswer> = { brave, tavily, anthropic, openai }

  function brave({ method, path, headers }: WebRequest, fault: () => SearchFault | null): WebAnswer {
    const { pathname, searchParams: query } = new URL(path, 'https://x')
    const no = (status: number, code: string, detail: string) => json(status, { type: 'ErrorResponse', error: { id: 'made-up', status, code, detail }, time: 1 })
    if (!pathname.endsWith('/web/search') || method !== 'GET') return no(404, 'NOT_FOUND', 'There is nothing at this address.')
    if (headers['x-subscription-token'] !== KEYS.brave) return no(422, 'SUBSCRIPTION_TOKEN_INVALID', 'The provided subscription token is invalid.')
    const now = fault()
    if (now === 'busy') return { ...no(429, 'RATE_LIMITED', 'Request rate limit exceeded for plan.'), headers: { 'content-type': 'application/json', 'x-ratelimit-reset': '1, 1000000' } }
    if (now === 'used_up') return no(429, 'QUOTA_LIMITED', 'The quota of this month is used up.')
    if (now === 'away') return { status: 503, headers: {}, body: '' }
    const q = query.get('q') ?? ''
    const count = Number(query.get('count') ?? 20)
    const wrong = q.trim() === '' ? 'q is missing' : q.length > 600 || q.split(/\s+/).length > 75 ? 'q is too long' : !Number.isInteger(count) || count < 1 || count > 20 ? 'count is 1 to 20'
      : query.has('country') && !/^(?:[A-Z]{2}|ALL)$/.test(query.get('country')!) ? 'country is not supported' : query.has('search_lang') && !/^[a-z]{2}(?:-[a-z]+)?$/.test(query.get('search_lang')!) ? 'search_lang is not supported' : null
    const unknown = [...query.keys()].find((name) => !['q', 'count', 'offset', 'country', 'search_lang', 'text_decorations', 'safesearch', 'freshness', 'extra_snippets'].includes(name))
    if (wrong || unknown) return no(422, 'VALIDATION', wrong ?? `${unknown} is not known`)
    const sites = [...q.matchAll(/(?<!NOT )site:(\S+)/g)].map(([, site]) => site!)
    const never = [...q.matchAll(/NOT site:(\S+)/g)].map(([, site]) => site!)
    const words = q.replace(/(?:OR |NOT )?site:\S+/g, ' ').replace(/\s+/g, ' ').trim()
    asked.push({ service: 'brave', words, sites, never })
    const results = found(pages(), { words, sites, never }, count, query.get('search_lang') ?? 'en')
    // bold words, unless nobody wants them, and signs as a page writes them
    const said = (text: string) => { const short = text.slice(0, 200).replace(/&/g, '&amp;').replace(/'/g, '&#x27;'); return query.get('text_decorations') === 'false' ? short : `<strong>${short}</strong>` }
    return json(200, { type: 'search', query: { original: q }, web: results.length === 0 ? undefined : { type: 'search', results: results.map(({ address, title, text, changed, language }) => ({ type: 'search_result', url: address, title, description: said(text), language, ...(changed && { age: changed.slice(0, 10), page_age: changed.slice(0, 19) }) })) } })
  }

  function tavily({ method, path, headers, body }: WebRequest, fault: () => SearchFault | null): WebAnswer {
    const no = (status: number, error: string, more: Record<string, string> = {}) => json(status, { detail: { error } }, more)
    if (method !== 'POST' || !path.endsWith('/search')) return no(404, 'Not found')
    if (headers.authorization !== `Bearer ${KEYS.tavily}`) return no(401, 'Unauthorized: missing or invalid API key.')
    const now = fault()
    if (now === 'busy') return no(429, 'Your request has been blocked due to excessive requests.', { 'retry-after': '1' })
    if (now === 'used_up') return no(432, "This request exceeds your plan's set usage limit.")
    if (now === 'away') return no(500, 'Internal Server Error')
    const { query, max_results: most = 5, include_domains: sites = [], exclude_domains: never = [], country, include_published_date: withDate = false, ...rest } = readJson(body)
    if (typeof query !== 'string' || query === '') return no(400, 'query is missing')
    if (query.length > 400) return no(400, 'Query is too long. Max query length is 400 characters.')
    if (!Number.isInteger(most) || most < 0 || most > 20) return no(400, 'max_results is 0 to 20')
    if (sites.length > 300 || never.length > 150) return no(400, 'too many domains')
    if (country !== undefined && !/^[a-z][a-z ]+$/.test(country)) return no(400, 'country is the name of a country in small letters')
    if (Object.keys(rest).length > 0) return no(400, `${Object.keys(rest)[0]} is not known`)
    asked.push({ service: 'tavily', words: query, sites, never })
    return json(200, { query, answer: null, images: [], results: found(pages(), { words: query, sites, never }, most).map(({ address, title, text, changed }, at) => ({ title, url: address, content: text.slice(0, 500), score: 1 - at / 10, ...(withDate && changed && { published_date: new Date(changed).toUTCString() }) })), response_time: '0.5' })
  }

  function anthropic({ method, path, headers, body }: WebRequest, fault: () => SearchFault | null): WebAnswer {
    const no = (status: number, type: string, message: string, more: Record<string, string> = {}) => json(status, { type: 'error', error: { type, message }, request_id: 'req_made_up' }, more)
    if (headers['x-api-key'] !== KEYS.anthropic) return no(401, 'authentication_error', 'invalid x-api-key')
    if (!/^\d{4}-\d\d-\d\d$/.test(headers['anthropic-version'] ?? '')) return no(400, 'invalid_request_error', 'anthropic-version: header is required')
    if (method === 'GET' && path.includes('/models/')) return path.endsWith(`/models/${MODELS.anthropic}`) ? json(200, { type: 'model', id: MODELS.anthropic }) : no(404, 'not_found_error', 'model: unknown')
    if (method !== 'POST' || !path.endsWith('/messages')) return no(404, 'not_found_error', 'Not Found')
    const now = fault()
    if (now === 'busy') return no(429, 'rate_limit_error', 'Too many requests.', { 'retry-after': '1' })
    if (now === 'used_up') return no(400, 'invalid_request_error', 'Your credit balance is too low to access the API.')
    if (now === 'away') return no(529, 'overloaded_error', 'Overloaded')
    const { model, max_tokens, messages, tools } = readJson(body)
    if (model !== MODELS.anthropic) return no(404, 'not_found_error', `model: ${model}`)
    if (!Number.isInteger(max_tokens)) return no(400, 'invalid_request_error', 'max_tokens: Field required')
    const [tool] = tools ?? []
    if (tool?.type !== 'web_search_20250305' || tool.name !== 'web_search') return no(400, 'invalid_request_error', 'tools.0: Input tag does not match')
    if (tool.allowed_domains && tool.blocked_domains) return no(400, 'invalid_request_error', 'tools.0: only one of allowed_domains and blocked_domains')
    for (const domain of [...(tool.allowed_domains ?? []), ...(tool.blocked_domains ?? [])]) if (/\*|:\/\//.test(domain.split('/')[0])) return no(400, 'invalid_request_error', `tools.0: ${domain} is no valid domain`)
    const isBack = messages.at(-1).role === 'assistant'
    const words = /<words>([\s\S]*?)<\/words>/.exec(messages[0].content)?.[1]?.trim() ?? messages[0].content
    if (now === 'paused' && !isBack) return json(200, { type: 'message', role: 'assistant', stop_reason: 'pause_turn', content: [{ type: 'server_tool_use', id: 'srvtoolu_1', name: 'web_search', input: { query: words } }] })
    const call = { type: 'server_tool_use', id: 'srvtoolu_1', name: 'web_search', input: { query: words } }
    if (now === 'inside') return json(200, { type: 'message', role: 'assistant', stop_reason: 'end_turn', content: [call, { type: 'web_search_tool_result', tool_use_id: 'srvtoolu_1', content: { type: 'web_search_tool_result_error', error_code: 'unavailable' } }, { type: 'text', text: 'The search did not work.' }] })
    asked.push({ service: 'anthropic', words, sites: tool.allowed_domains ?? [], never: tool.blocked_domains ?? [] })
    const results = found(pages(), asked.at(-1)!, 10)
    const day = (changed: string) => new Date(changed).toLocaleDateString('en-US', { timeZone: 'UTC', year: 'numeric', month: 'long', day: 'numeric' })
    return json(200, {
      type: 'message', role: 'assistant', stop_reason: 'end_turn', usage: { server_tool_use: { web_search_requests: 1 } },
      content: [
        ...(isBack ? [] : [call]),
        { type: 'web_search_tool_result', tool_use_id: 'srvtoolu_1', content: results.map(({ address, title, changed }) => ({ type: 'web_search_result', url: address, title, encrypted_content: 'Eq…', page_age: changed ? day(changed) : null })) },
        // the model names some of them only
        ...results.slice(0, 3).flatMap(({ address, title, text }) => [{ type: 'text', text: '- ' }, { type: 'text', text: `${title} says it.`, citations: [{ type: 'web_search_result_location', url: address, title, encrypted_index: 'Eo…', cited_text: text.slice(0, 150) }] }]),
      ],
    })
  }

  function openai({ method, path, headers, body }: WebRequest, fault: () => SearchFault | null): WebAnswer {
    const no = (status: number, code: string, message: string, more: Record<string, string> = {}) => json(status, { error: { message, type: 'invalid_request_error', param: null, code } }, more)
    if (headers.authorization !== `Bearer ${KEYS.openai}`) return no(401, 'invalid_api_key', 'Incorrect API key provided.')
    if (method === 'GET' && path.includes('/models/')) return path.endsWith(`/models/${MODELS.openai}`) ? json(200, { id: MODELS.openai, object: 'model' }) : no(404, 'model_not_found', 'The model does not exist.')
    if (method !== 'POST' || !path.endsWith('/responses')) return no(404, 'not_found', 'Invalid URL')
    const now = fault()
    if (now === 'busy') return no(429, 'rate_limit_exceeded', 'Rate limit reached.', { 'retry-after': '1' })
    if (now === 'used_up') return no(429, 'insufficient_quota', 'You exceeded your current quota.')
    if (now === 'away') return no(503, 'server_error', 'The server is overloaded.')
    const { model, input, tools, include = [], store } = readJson(body)
    if (model !== MODELS.openai) return no(404, 'model_not_found', 'The model does not exist.')
    const [tool] = tools ?? []
    if (tool?.type !== 'web_search') return no(400, 'invalid_value', 'Unsupported tool type')
    const { allowed_domains: sites = [], blocked_domains: never = [] } = tool.filters ?? {}
    if (sites.length > 100 || never.length > 100 || [...sites, ...never].some((one: string) => /\*|:\/\//.test(one))) return no(400, 'invalid_value', 'Invalid domain')
    if (store !== false) return no(400, 'invalid_value', 'A made-up service that nobody told not to keep the words')
    const words = /<words>([\s\S]*?)<\/words>/.exec(input)?.[1]?.trim() ?? input
    if (now === 'inside') return json(200, { object: 'response', status: 'completed', output: [{ type: 'message', role: 'assistant', content: [{ type: 'output_text', text: 'I know that by heart.', annotations: [] }] }] })
    asked.push({ service: 'openai', words, sites, never })
    const results = found(pages(), asked.at(-1)!, 10)
    let text = ''
    const annotations: object[] = []
    for (const { address, title, text: whole } of results.slice(0, 3)) {
      text += `- ${whole.slice(0, 120)} `
      const mark = `([${new URL(address).hostname}](${address}?utm_source=openai))`
      annotations.push({ type: 'url_citation', url: `${address}?utm_source=openai`, title, start_index: text.length, end_index: text.length + mark.length })
      text += `${mark}\n`
    }
    return json(200, {
      object: 'response', status: 'completed',
      output: [
        { type: 'web_search_call', id: 'ws_1', status: 'completed', action: { type: 'search', queries: [words], ...(include.includes('web_search_call.action.sources') && { sources: results.map(({ address }) => ({ type: 'url', url: address })) }) } },
        { type: 'message', role: 'assistant', status: 'completed', content: [{ type: 'output_text', text, annotations }] },
      ],
    })
  }

  return {
    asked,
    answer: (service, request) => services[service](request, () => take(service)),
    order: (service, fault, times) => void faults.set(service, { fault, times }),
    settle: () => faults.clear(),
  }
}

// eslint-disable-next-line @typescript-eslint/no-explicit-any
function readJson(body: string): Record<string, any> {
  try {
    return JSON.parse(body) as Record<string, unknown>
  } catch {
    return {}
  }
}
