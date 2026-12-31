/**
 * The package of one try of a search in the web (APP-4, #2149): a search for one kind of thing, or a question that the service answers itself. A person
 * tries it on the page that says where everything runs. As with an action of a ready connection (`of-connection.ts`), the limits of the connection, its list
 * of sites, the content checks and the record hold for it by themselves.
 */
import { type DataSchema, type ObjectData, WEB_FOUND, WEB_READS, WEB_SINCE, type WebFind } from '@nexgile/agent-spec/schema'
import { type CallToTry, readToTry } from './of-connection.ts'

/** What of it can be tried, as the page and the route call it. */
export const WEB_TRIES = ['pages', 'news', 'pictures', 'videos', 'answer'] as const satisfies readonly (WebFind | 'answer')[]
export type WebTry = (typeof WEB_TRIES)[number]
/** So many are enough to see what comes back. */
const ENTRIES = 5
const TITLES: Readonly<Record<WebTry, string>> = { pages: 'Search pages', news: 'Search the news', pictures: 'Search pictures', videos: 'Search videos', answer: 'Ask the web' }

const TEXT = { minLength: 1, maxLength: 400 } as const
const BESIDE = {
  country: { type: 'string', title: 'Country', description: 'Its two letters, such as "DE".', minLength: 2, maxLength: 2 },
  since: { type: 'string', title: 'Since when', enum: [...WEB_SINCE] },
} as const satisfies Record<string, DataSchema>
const inputOf = (name: 'words' | 'question', title: string): ObjectData => ({ type: 'object', properties: { [name]: { type: 'string', title, ...TEXT }, ...BESIDE }, required: [name] })
const GIVEN = { country: '${input.country}', since: '${input.since}' } as const

/** `connection`: its name in the area. */
export function packageOfWebTry(connection: string, tried: WebTry): CallToTry {
  const isQuestion = tried === 'answer'
  const input = isQuestion ? inputOf('question', 'The question') : inputOf('words', 'What is searched')
  const read = {
    id: tried, title: TITLES[tried], connection, input,
    call: isQuestion ? { ask_web: '${input.question}', ...GIVEN } : { search: '${input.words}', ...(tried !== 'pages' && { finds: tried }), ...GIVEN, limit: ENTRIES },
    output: isQuestion ? WEB_READS.ask_web.output : tried === 'pages' ? WEB_READS.search.output : WEB_FOUND[tried],
  }
  return readToTry(read, { [connection]: { kind: 'web', title: 'The web', access: 'itself' } })
}
