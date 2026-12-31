/**
 * The search of Brave, from its pages, read on 28 and 31 December 2026:
 *
 * - `GET /web/search` takes `q` with at most 600 characters and 75 words, `count` up to 20, `country`, `search_lang` and `text_decorations`. Each
 *   result has `title`, `url`, `description` and, when it is known, `page_age`: https://api-dashboard.search.brave.com/api-reference/web/search/post
 * - News, videos and pictures have searches of their own, whose `q` has at most 400 characters and 50 words (APP-4, #2149). `url` is always the page:
 *   https://api-dashboard.search.brave.com/api-reference/news/news_search/get, .../videos/video_search/get and .../images/image_search/get
 * - `freshness` is "pd", "pw", "pm", "py" or "2027-01-01to2027-01-31". The search for pictures has none.
 * - It knows some countries and languages, and refuses each other one with 422. `ALL` is every country.
 * - A publisher can forbid programs to use a page. Then there is its address alone, or nothing at all:
 *   https://api-dashboard.search.brave.com/documentation/resources/publisher-restrictions
 * - Sites stand in the question itself, `site:example.com OR site:example.org`, and `site:` takes along what lies below it:
 *   https://api-dashboard.search.brave.com/documentation/resources/search-operators. So many sites need several searches.
 * - A wrong key is 422 with `SUBSCRIPTION_TOKEN_INVALID`, too many questions in a second 429 with `RATE_LIMITED`, and a used up plan `QUOTA_LIMITED`.
 */
import { z } from 'zod'
import type { WebFind } from '@nexgile/agent-spec/schema'
import { DAY_USED_UP } from '../../../contracts/index.ts'
import { CallFailure } from '../../failure.ts'
import type { Means } from '../../http/answer.ts'
import { dateOf } from '../../../web-pages/index.ts'
import { plainNames } from '../sites.ts'
import { askFor, baseOf, type FoundPage, get, plain, type SearchAsked, type SearchProvider, type SearchSystem, wordsAt } from './provider.ts'

interface Limits { characters: number; words: number; count: number }
/** Of each search: where it is, and how much it takes. */
const SEARCH_FOR: Readonly<Record<WebFind, Limits & { path: string }>> = {
  pages: { path: '/web/search', characters: 600, words: 75, count: 20 },
  news: { path: '/news/search', characters: 400, words: 50, count: 50 },
  videos: { path: '/videos/search', characters: 400, words: 50, count: 50 },
  pictures: { path: '/images/search', characters: 400, words: 50, count: 200 },
}
/** For many sites. More would cost more than one question is worth. */
const MOST_SEARCHES = 5

const text = z.string().nullish()
const size = z.number().nullish()
const PageSchema = z.object({
  url: z.string(), title: text, description: text, page_age: text, source: text,
  profile: z.object({ name: text, long_name: text }).nullish(),
  video: z.object({ duration: text, creator: text, publisher: text }).nullish(),
  properties: z.object({ url: text, width: size, height: size }).nullish(),
})
const AnswerSchema = z.object({ web: z.object({ results: z.array(PageSchema).nullish() }).nullish() })
const FoundSchema = z.object({ results: z.array(PageSchema).nullish() })

/** The countries that it knows. */
const COUNTRIES = 'AR AU AT BE BR CA CL DK FI FR DE GR HK IN ID IT JP KR MY MX NL NZ NO CN PL PT PH RU SA ZA ES SE CH TW TR GB US'.split(' ')
const LANGUAGES = 'ar eu bn bg ca hr cs da nl en et fi fr gl de el gu he hi hu is it ja kn ko lv lt ms ml mr nb pl pa ro ru sr sk sl es sv ta te th tr uk vi'.split(' ')
/** What it writes otherwise than with the two letters of the standard. */
const WRITTEN: Readonly<Record<string, string>> = { zh: 'zh-hans', pt: 'pt-pt', no: 'nb' }
const AGES = { day: 'pd', week: 'pw', month: 'pm', year: 'py' } as const

const means: Means = (answer, status) => {
  const code = wordsAt(answer, 'error', 'code')
  const words = wordsAt(answer, 'error', 'detail')
  if (code === 'SUBSCRIPTION_TOKEN_INVALID') return { as: 401, words }
  if (code === 'QUOTA_LIMITED') return { as: DAY_USED_UP, words }
  return { as: status === 402 ? DAY_USED_UP : null, words }
}

const wordsIn = (question: string): number => question.split(/\s+/).filter((word) => word !== '').length
const fits = (question: string, { characters, words }: Omit<Limits, 'count'>): boolean => question.length <= characters && wordsIn(question) <= words

/** The questions that cover the sites, and how many sites are in none of them. */
export function questionsFor(words: string, sites: readonly string[] | null, never: readonly string[], most: Omit<Limits, 'count'> = SEARCH_FOR.pages): { questions: string[]; left: number } {
  const plainWords = words.replace(/\s+/g, ' ').trim()
  if (sites === null) {
    // what does not fit any more is taken out of the results
    let question = plainWords
    for (const name of plainNames(never)) if (fits(`${question} NOT site:${name}`, most)) question += ` NOT site:${name}`
    return { questions: [question], left: 0 }
  }
  const questions: string[] = []
  let left = 0
  for (const name of plainNames(sites)) {
    const last = questions.at(-1)
    if (last !== undefined && fits(`${last} OR site:${name}`, most)) questions[questions.length - 1] = `${last} OR site:${name}`
    else if (questions.length < MOST_SEARCHES && fits(`${plainWords} site:${name}`, most)) questions.push(`${plainWords} site:${name}`)
    else left++
  }
  return { questions, left }
}

type Wished = Pick<SearchAsked, 'finds' | 'most' | 'country' | 'language' | 'age'>

async function ask(system: SearchSystem, question: string, { finds, most, country, language, age }: Wished): Promise<FoundPage[]> {
  const { path, count } = SEARCH_FOR[finds]
  const inside = language && (WRITTEN[language] ?? (LANGUAGES.includes(language) ? language : undefined))
  const query = new URLSearchParams({
    q: question, count: String(Math.min(count, most)), ...(finds === 'pages' && { text_decorations: 'false' }),
    ...(country && { country: COUNTRIES.includes(country) ? country : 'ALL' }), ...(inside && { search_lang: inside }),
    ...(age && finds !== 'pictures' && { freshness: age.word ? AGES[age.word] : `${age.since}to${age.until}` }),
  })
  const request = get(`${baseOf(system)}${path}?${query}`)
  const results = finds === 'pages' ? (await askFor(system, AnswerSchema, request, means)).web?.results : (await askFor(system, FoundSchema, request, means)).results
  return (results ?? []).map(({ url, title, description, page_age, source, profile, video, properties }): FoundPage => {
    const by = finds === 'news' ? (profile?.long_name ?? profile?.name) : finds === 'videos' ? (video?.creator ?? video?.publisher) : finds === 'pictures' ? source : null
    return {
      address: url, title: plain(title ?? ''), changedAt: dateOf(page_age ?? undefined), text: plain(description ?? ''),
      ...(by && { by: plain(by) }), ...(finds === 'videos' && video?.duration && { length: plain(video.duration) }),
      ...(finds === 'pictures' && properties?.url && { picture: { address: properties.url, ...(properties.width && { width: properties.width }), ...(properties.height && { height: properties.height }) } }),
    }
  })
}

export const brave: SearchProvider = {
  alsoFinds: ['news', 'pictures', 'videos'],
  knowsAge: true,
  async search(system, asked) {
    const { words, finds, country, language, age, allowed: { sites, never } } = asked
    const most = SEARCH_FOR[finds]
    const { questions, left } = questionsFor(words, sites, never, most)
    if (questions.length === 0 || !fits(questions[0]!, most)) throw new CallFailure('refused', 'bad_input', `The search is too long. ${system.name} takes at most ${most.words} words, with the names of the sites. Search with a few words.`)
    const answers = await Promise.all(questions.map((question) => ask(system, question, asked)))
    // of several searches, the best page of each comes before the second one of any
    const longest = Math.max(...answers.map(({ length }) => length))
    const pages = Array.from({ length: longest }, (_, rank) => answers.flatMap((one) => (one[rank] ? [one[rank]] : []))).flat()
    return {
      pages,
      notes: [
        ...(left === 0 ? [] : [`${left} of the allowed sites did not fit into the search, so nothing was looked for there.`]),
        ...(country === undefined || COUNTRIES.includes(country) ? [] : [`Brave Search has no search for the country ${country}, so every country was searched.`]),
        ...(language === undefined || language in WRITTEN || LANGUAGES.includes(language) ? [] : [`Brave Search has no search in the language "${language}", so nothing was said about the language.`]),
        ...(age && finds === 'pictures' ? ['Nobody can say how old a picture is, so pictures of every age were looked for.'] : []),
      ],
    }
  },
  async prove(system) {
    await ask(system, 'opening hours', { finds: 'pages', most: 1, age: null })
  },
}
