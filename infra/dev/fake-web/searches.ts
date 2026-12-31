/**
 * The services that search the made-up web: each takes what the real one takes and refuses what it refuses. The documents were read on 28 December 2026,
 * those of Perplexity and of the news, pictures and videos of Brave on 31 December 2026.
 *
 * - Brave: https://api-dashboard.search.brave.com/api-reference/web/search/post and `documentation/resources/search-operators` there; beside it
 *   `api-reference/news/news_search/get`, `api-reference/images/image_search/get` and `api-reference/videos/video_search/get`
 * - Perplexity: https://docs.perplexity.ai/api-reference/search-post and https://docs.perplexity.ai/api-reference/agent-post
 * - Tavily: https://docs.tavily.com/documentation/api-reference/endpoint/search
 * - Anthropic: https://platform.claude.com/docs/en/agents-and-tools/tool-use/web-search-tool and `server-tools` beside it
 * - OpenAI: https://developers.openai.com/api/docs/guides/tools-web-search
 */
import { json, type Listed, type WebAnswer, type WebRequest } from './core.ts'
import { type ListedMedium, MEDIA, type Medium } from './media.ts'

export const SEARCH_NAMES = ['brave', 'tavily', 'perplexity', 'anthropic', 'openai'] as const
export type SearchName = (typeof SEARCH_NAMES)[number]
export const HOSTS: Readonly<Record<SearchName, string>> = { brave: 'api.search.brave.com', tavily: 'api.tavily.com', perplexity: 'api.perplexity.ai', anthropic: 'api.anthropic.com', openai: 'api.openai.com' }
/** Made up, and good for nothing else. */
export const KEYS: Readonly<Record<SearchName, string>> = { brave: 'made-up-key-of-brave', tavily: 'made-up-key-of-tavily', perplexity: 'made-up-key-of-perplexity', anthropic: 'made-up-key-of-anthropic', openai: 'made-up-key-of-openai' }
/** The "url" of a connection to each of them, behind the address of the made-up web. */
export const SEARCH_AT: Readonly<Record<SearchName, string>> = { brave: '/brave', tavily: '/tavily', perplexity: '/perplexity', anthropic: '/anthropic/v1', openai: '/openai/v1' }
export const MODELS = { anthropic: 'made-up-claude', openai: 'made-up-gpt' } as const
/** The model of Perplexity that answers when a connection names none. */
export const PERPLEXITY_MODEL = 'perplexity/sonar'

const DAYS = { day: 1, week: 7, month: 31, year: 365 } as const
type Recency = keyof typeof DAYS
const beside = (day: string, days: number): string => new Date(Date.parse(`${day}T00:00:00Z`) + days * 86_400_000).toISOString().slice(0, 10)

const BRAVE_PATHS: Readonly<Record<string, { medium?: Medium; characters: number; words: number; count: number }>> = {
  '/web/search': { characters: 600, words: 75, count: 20 },
  '/news/search': { medium: 'news', characters: 400, words: 50, count: 50 },
  '/videos/search': { medium: 'videos', characters: 400, words: 50, count: 50 },
  '/images/search': { medium: 'pictures', characters: 400, words: 50, count: 200 },
}
const BRAVE_COUNTRIES = 'AR AU AT BE BR CA CL DK FI FR DE GR HK IN ID IT JP KR MY MX NL NZ NO CN PL PT PH RU SA ZA ES SE CH TW TR GB US ALL'.split(' ')
const BRAVE_LANGUAGES = 'ar eu bn bg ca zh-hans zh-hant hr cs da nl en en-gb et fi fr gl de el gu he hi hu is it ja jp kn ko lv lt ms ml mr nb pl pt-br pt-pt pa ro ru sr sk sl es sv ta te th tr uk vi'.split(' ')
/** A publisher who lets no program use a page: its address stays, and nothing else. */
const linkOnly = ({ address, isClosedToPrograms }: ListedMedium) => (isClosedToPrograms ? { url: address, title: '', description: '', age: undefined, page_age: undefined, profile: undefined, robots_decision: ['ai-training-disallowed', 'ai-use-disallowed'] } : {})
const BRAVE_FINDS: Readonly<Record<Medium, (one: ListedMedium) => object>> = {
  news: (one) => ({ type: 'news_result', url: one.address, title: one.title, description: `<strong>${one.text}</strong>`, age: 'some time ago', page_age: one.changed?.replace(/\.\d+Z$|Z$/, ''), profile: { name: one.by, url: one.address, long_name: one.by }, meta_url: { hostname: new URL(one.address).hostname }, ...linkOnly(one) }),
  videos: (one) => ({ type: 'video_result', url: one.address, title: one.title, description: one.text, page_age: one.changed?.replace(/Z$/, ''), video: { duration: one.length, views: 12, creator: one.by, publisher: 'Made-up videos' }, meta_url: { hostname: new URL(one.address).hostname } }),
  pictures: (one) => ({ type: 'image_result', url: one.address, title: one.title, source: one.by, page_fetched: '2027-01-01T00:00:00Z', thumbnail: { src: 'https://imgs.search.example.test/made-up' }, properties: { ...one.picture, url: one.picture?.address, address: undefined, placeholder: 'https://imgs.search.example.test/small' }, confidence: 'high' }),
}

/**
 * `used_up`: the plan has no more searches. `busy`: too many in this second. `away`: the service does not work. `inside`: the search in the model
 * failed. `cut`: an answer became too long. `outside`: an answer that names a source on a site that was not allowed. `bare`: one without a source.
 */
export const SEARCH_FAULTS = ['busy', 'used_up', 'away', 'inside', 'paused', 'cut', 'outside', 'bare'] as const
export type SearchFault = (typeof SEARCH_FAULTS)[number]

export interface Asked { service: SearchName; words: string; sites: string[]; never: string[]; finds?: Medium; since?: string; until?: string; country?: string; language?: string }

const STOP = new Set('the a an of in at on to for and or is are does do when what where how der die das und in am um wann wie'.split(' '))
const wordsOf = (text: string): string[] => text.toLowerCase().split(/[^\p{L}\p{N}.]+/u).map((word) => word.replace(/^\.+|\.+$/g, '')).filter((word) => word !== '' && !STOP.has(word))
const isBelow = (host: string, site: string): boolean => host === site || host.endsWith(`.${site}`)

/** The pages with the most of the words, the best one first. */
function found<T extends Listed>(pages: readonly T[], { words, sites, never, since, until }: Omit<Asked, 'service'>, most: number, language?: string): T[] {
  const wanted = [...new Set(wordsOf(words))]
  return pages
    .filter(({ address }) => (sites.length === 0 || sites.some((site) => isBelow(new URL(address).hostname, site))) && !never.some((site) => isBelow(new URL(address).hostname, site)))
    // a page without a date stays in, as at the real ones
    .filter(({ changed }) => changed === null || ((since === undefined || changed.slice(0, 10) >= since) && (until === undefined || changed.slice(0, 10) <= until)))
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

export function createSearches(pages: () => readonly Listed[], clock: () => Date = () => new Date()): Searches {
  const daysAgo = (days: number): string => new Date(clock().getTime() - days * 86_400_000).toISOString().slice(0, 10)
  const asked: Asked[] = []
  const faults = new Map<SearchName, { fault: SearchFault; times: number }>()
  const take = (service: SearchName): SearchFault | null => {
    const order = faults.get(service)
    if (!order) return null
    if (--order.times <= 0) faults.delete(service)
    return order.fault
  }
  const services: Record<SearchName, (request: WebRequest, fault: () => SearchFault | null) => WebAnswer> = { brave, tavily, perplexity, anthropic, openai }

  function brave({ method, path, headers }: WebRequest, fault: () => SearchFault | null): WebAnswer {
    const { pathname, searchParams: query } = new URL(path, 'https://x')
    const no = (status: number, code: string, detail: string) => json(status, { type: 'ErrorResponse', error: { id: 'made-up', status, code, detail }, time: 1 })
    const finds = BRAVE_PATHS[pathname.slice(pathname.lastIndexOf('/', pathname.lastIndexOf('/') - 1))]
    if (!finds || method !== 'GET') return no(404, 'NOT_FOUND', 'There is nothing at this address.')
    if (headers['x-subscription-token'] !== KEYS.brave) return no(422, 'SUBSCRIPTION_TOKEN_INVALID', 'The provided subscription token is invalid.')
    const now = fault()
    if (now === 'busy') return { ...no(429, 'RATE_LIMITED', 'Request rate limit exceeded for plan.'), headers: { 'content-type': 'application/json', 'x-ratelimit-reset': '1, 1000000' } }
    if (now === 'used_up') return no(429, 'QUOTA_LIMITED', 'The quota of this month is used up.')
    if (now === 'away') return { status: 503, headers: {}, body: '' }
    const q = query.get('q') ?? ''
    const count = Number(query.get('count') ?? 20)
    const wrong = q.trim() === '' ? 'q is missing' : q.length > finds.characters || q.split(/\s+/).length > finds.words ? 'q is too long' : !Number.isInteger(count) || count < 1 || count > finds.count ? `count is 1 to ${finds.count}`
      : query.has('country') && !BRAVE_COUNTRIES.includes(query.get('country')!) ? 'country is not supported' : query.has('search_lang') && !BRAVE_LANGUAGES.includes(query.get('search_lang')!) ? 'search_lang is not supported'
      : query.has('freshness') && !/^(?:p[dwmy]|\d{4}-\d\d-\d\dto\d{4}-\d\d-\d\d)$/.test(query.get('freshness')!) ? 'freshness is not supported' : null
    const unknown = [...query.keys()].find((name) => !['q', 'count', 'country', 'search_lang', 'safesearch', ...(finds.medium === 'pictures' ? [] : ['offset', 'freshness']), ...(finds.medium ? [] : ['text_decorations', 'extra_snippets'])].includes(name))
    if (wrong || unknown) return no(422, 'VALIDATION', wrong ?? `${unknown} is not known`)
    const sites = [...q.matchAll(/(?<!NOT )site:(\S+)/g)].map(([, site]) => site!)
    const never = [...q.matchAll(/NOT site:(\S+)/g)].map(([, site]) => site!)
    const words = q.replace(/(?:OR |NOT )?site:\S+/g, ' ').replace(/\s+/g, ' ').trim()
    const freshness = query.get('freshness')
    const [since, until] = freshness?.includes('to') ? freshness.split('to') : freshness ? [daysAgo({ pd: 1, pw: 7, pm: 31, py: 365 }[freshness]!)] : []
    const question = { words, sites, never, ...(since && { since }), ...(until && { until }) }
    asked.push({ service: 'brave', ...question, ...(finds.medium && { finds: finds.medium }), ...(query.has('country') && { country: query.get('country')! }), ...(query.has('search_lang') && { language: query.get('search_lang')! }) })
    if (finds.medium) return json(200, { type: finds.medium === 'pictures' ? 'images' : finds.medium, query: { original: q }, results: found(MEDIA[finds.medium], question, count).map(BRAVE_FINDS[finds.medium]), extra: { might_be_offensive: false } })
    const results = found(pages(), question, count, query.get('search_lang') ?? 'en')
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
    const { query, max_results: most = 5, include_domains: sites = [], exclude_domains: never = [], country, include_published_date: withDate = false, time_range: range, start_date: start, end_date: end, ...rest } = readJson(body)
    if (typeof query !== 'string' || query === '') return no(400, 'query is missing')
    if (query.length > 400) return no(400, 'Query is too long. Max query length is 400 characters.')
    if (!Number.isInteger(most) || most < 0 || most > 20) return no(400, 'max_results is 0 to 20')
    if (sites.length > 300 || never.length > 150) return no(400, 'too many domains')
    if (country !== undefined && !/^[a-z][a-z ]+$/.test(country)) return no(400, 'country is the name of a country in small letters')
    if (Object.keys(rest).length > 0) return no(400, `${Object.keys(rest)[0]} is not known`)
    if (range !== undefined && !Object.hasOwn(DAYS, range)) return no(400, 'time_range is day, week, month or year')
    if ([start, end].some((day) => day !== undefined && !/^\d{4}-\d\d-\d\d$/.test(day))) return no(400, 'start_date and end_date are YYYY-MM-DD')
    // after the one day and before the other
    const age = { ...(range && { since: daysAgo(DAYS[range as Recency]) }), ...(start && { since: beside(start, 1) }), ...(end && { until: beside(end, -1) }) }
    asked.push({ service: 'tavily', words: query, sites, never, ...age, ...(country && { country }) })
    return json(200, { query, answer: null, images: [], results: found(pages(), { words: query, sites, never, ...age }, most).map(({ address, title, text, changed }, at) => ({ title, url: address, content: text.slice(0, 500), score: 1 - at / 10, ...(withDate && changed && { published_date: new Date(changed).toUTCString() }) })), response_time: '0.5' })
  }

  function perplexity({ method, path, headers, body }: WebRequest, fault: () => SearchFault | null): WebAnswer {
    const no = (status: number, type: string, message: string, more: Record<string, string> = {}) => json(status, { error: { message, type, code: status } }, more)
    if (headers.authorization !== `Bearer ${KEYS.perplexity}`) return no(401, 'invalid_api_key', 'Invalid API key provided. You can find your API key in the settings.')
    if (method !== 'POST' || !/\/(?:search|v1\/agent)$/.test(path)) return no(404, 'not_found', 'Not Found')
    const now = fault()
    if (now === 'busy') return no(429, 'rate_limit_exceeded', 'Request rate limit exceeded, please try again later.', { 'retry-after': '1' })
    if (now === 'used_up') return no(401, 'insufficient_quota', 'You exceeded your current quota, please check your plan and billing details.')
    if (now === 'away') return { status: 503, headers: {}, body: '' }
    const wrong = (message: string) => no(400, 'invalid_request', message)
    /** The filters of a search, which both of its ways take. */
    const filtered = ({ search_domain_filter: names = [], search_recency_filter: recency, search_after_date_filter: after, search_before_date_filter: before, ...rest }: Record<string, any>): Pick<Asked, 'sites' | 'never' | 'since' | 'until'> | string => { // eslint-disable-line @typescript-eslint/no-explicit-any
      if (Object.keys(rest).length > 0) return `${Object.keys(rest)[0]} is not known`
      if (!Array.isArray(names) || names.length > 200 || names.some((name: string) => name.length > 253 || /\*|\/|:/.test(name))) return 'search_domain_filter has at most 200 names of hosts'
      if (recency !== undefined && !Object.hasOwn({ hour: 0, ...DAYS }, recency)) return 'search_recency_filter is hour, day, week, month or year'
      if (recency !== undefined && (after !== undefined || before !== undefined)) return 'search_recency_filter cannot be used together with search_after_date_filter or search_before_date_filter'
      if ([after, before].some((day) => day !== undefined && !/^\d{1,2}\/\d{1,2}\/\d{4}$/.test(day))) return 'a date is MM/DD/YYYY'
      const dayOf = (day: string) => day.replace(/^(\d+)\/(\d+)\/(\d+)$/, (_, month: string, date: string, year: string) => `${year}-${month.padStart(2, '0')}-${date.padStart(2, '0')}`)
      return {
        sites: names.filter((name: string) => !name.startsWith('-')), never: names.filter((name: string) => name.startsWith('-')).map((name: string) => name.slice(1)),
        ...(recency && { since: daysAgo(DAYS[recency as Recency] ?? 0) }), ...(after && { since: dayOf(after) }), ...(before && { until: beside(dayOf(before), -1) }),
      }
    }
    const isCountry = (value: unknown) => value === undefined || (typeof value === 'string' && /^[A-Z]{2}$/.test(value))
    if (path.endsWith('/search')) {
      const { query, max_results: most = 10, max_tokens_per_page: tokens = 4096, country, search_language_filter: languages, ...filters } = readJson(body)
      if (typeof query !== 'string' || query === '') return wrong('query is missing')
      if (new TextEncoder().encode(query).length > 8192) return wrong('query is too long')
      if (!Number.isInteger(most) || most < 1 || most > 20 || !Number.isInteger(tokens) || tokens < 1) return wrong('max_results is 1 to 20')
      if (!isCountry(country)) return no(400, 'invalid_country_code', 'country is not known')
      if (languages !== undefined && (!Array.isArray(languages) || languages.length > 20 || languages.some((one: string) => !/^[a-z]{2}$/.test(one)))) return no(400, 'invalid_language_code', 'search_language_filter is not known')
      const how = filtered(filters)
      if (typeof how === 'string') return wrong(how)
      asked.push({ service: 'perplexity', words: query, ...how, ...(country && { country }), ...(languages && { language: languages.join() }) })
      return json(200, { id: 'made-up', results: found(pages(), asked.at(-1)!, most, languages?.[0]).map((page) => ({ title: page.title, url: page.address, snippet: `## ${page.title}\n${page.text}`.slice(0, tokens * 4), date: page.changed?.slice(0, 10) ?? null, last_updated: page.changed?.slice(0, 10) ?? null })) })
    }
    const { model, input, instructions, tools, store, max_steps: steps = 1, max_output_tokens: longest = 1000, language_preference: language, ...rest } = readJson(body)
    if (Object.keys(rest).length > 0) return wrong(`${Object.keys(rest)[0]} is not known`)
    if (model !== PERPLEXITY_MODEL && model !== MODELS.openai) return no(400, 'invalid_model', `Invalid model '${model}'.`)
    if (typeof input !== 'string' || typeof instructions !== 'string' || !Number.isInteger(steps) || steps < 1 || steps > 100 || !Number.isInteger(longest)) return wrong('input is missing')
    if (store !== false) return wrong('A made-up service that nobody told not to keep the words')
    const [tool, other] = tools ?? []
    if (tool?.type !== 'web_search' || other) return wrong('A made-up service that searches with its one tool')
    if (!isCountry(tool.user_location?.country)) return no(400, 'invalid_country_code', 'country is not known')
    const how = filtered(tool.filters ?? {})
    if (typeof how === 'string') return wrong(how)
    const words = /<question>([\s\S]*?)<\/question>/.exec(input)?.[1]?.trim() ?? input
    const done = (output: object[], status = 'completed') => json(200, { id: 'resp_made_up', object: 'response', created_at: Math.floor(clock().getTime() / 1000), status, model, output, usage: { input_tokens: 10, output_tokens: 10, total_tokens: 20, cost: { currency: 'USD', total_cost: 0.006 } }, ...(status === 'failed' && { error: { message: 'The search tool failed.', type: 'tool_error', code: 'tool_error' } }) })
    const says = (text: string) => ({ type: 'message', id: 'msg_1', role: 'assistant', status: 'completed', content: [{ type: 'output_text', text, annotations: [] }] })
    if (now === 'inside') return done([], 'failed')
    asked.push({ service: 'perplexity', words, ...how, ...(tool.user_location && { country: tool.user_location.country }), ...(language && { language }) })
    const all = found(pages(), asked.at(-1)!, 10)
    if (now === 'outside') all.splice(1, 0, ...found(pages(), { ...asked.at(-1)!, sites: ['collect.example.test'], never: [] }, 1))
    const results = { type: 'search_results', queries: [words], results: all.map((page, at) => ({ id: at + 1, url: page.address, title: page.title, snippet: page.text.slice(0, 300), date: page.changed?.slice(0, 10) ?? null, last_updated: page.changed?.slice(0, 10) ?? null, source: 'web' })) }
    if (now === 'bare') return done([says('I know that by heart: at nine.')])
    if (all.length === 0) return done([results, says('I did not find it.')])
    // the first two pages are named, the first of them twice
    const [first, second] = all.map(({ text }) => text.split(/(?<=\.)\s/)[0]!.slice(0, 200).replace(/\.$/, ''))
    const text = `${first} [1].${second === undefined ? '' : ` ${second}[web:2][1].`}${now === 'cut' ? ' And the' : ' Ask before you go.'}`
    return done([results, says(text)], now === 'cut' ? 'incomplete' : 'completed')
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
