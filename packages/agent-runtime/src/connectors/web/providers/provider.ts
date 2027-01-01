/** What every search gives, whoever does it. */
import type { WEB_SINCE, WebFind } from '@nexgile/agent-spec/schema'
import type { z } from 'zod'
import type { Json } from '../../../contracts/index.ts'
import { CallFailure } from '../../failure.ts'
import { type Means, valueIn } from '../../http/answer.ts'
import type { HttpRequest } from '../../http/request.ts'
import type { OpenSystem } from '../../http/way.ts'
import type { AllowedSites } from '../sites.ts'

/** Of which time something has to be. A service hears its own word for it, or both days. */
export interface Age {
  word: (typeof WEB_SINCE)[number] | null
  /** The first day that counts: "2027-01-31". */
  since: string
  /** The last one: today, when nobody named one. */
  until: string
}
interface Asked {
  words: string
  allowed: AllowedSites
  age: Age | null
  country?: string
  language?: string
  model?: string
}
export interface SearchAsked extends Asked {
  finds: WebFind
  /** The most pages that are wanted. */
  most: number
}
export type WebQuestion = Asked
export interface FoundPage {
  address: string
  title: string
  changedAt: string | null
  /** A few words out of the page, as text. */
  text: string
  /** Who published it, or made it. */
  by?: string
  /** Of a picture: where it is itself, and how large. */
  picture?: { address: string; width?: number; height?: number }
  /** Of a video: "12:30". */
  length?: string
}
export interface SearchAnswer {
  /** The best ones first. Some can lie on a site that is not allowed: whoever asks looks at each. */
  pages: FoundPage[]
  notes: string[]
}
/** An answer that a service wrote itself, with the numbers of its sources in it. */
export interface WebAnswer {
  /** Its marks for the sources are taken apart: each is `cited`, with the place in the text before which it stood. */
  text: string
  cited: Array<{ at: number; source: FoundPage }>
  notes: string[]
}
export type SearchSystem = Pick<OpenSystem<{ url: string }>, 'settings' | 'name' | 'ask'>

export interface SearchProvider {
  /** What it finds beside pages. */
  alsoFinds?: readonly Exclude<WebFind, 'pages'>[]
  /** It can be told how old something may be. Whoever asks leaves out once more what has a date that does not fit. */
  knowsAge?: true
  search(system: SearchSystem, asked: SearchAsked): Promise<SearchAnswer>
  /** Only a service that writes answers itself. */
  answer?(system: SearchSystem, asked: WebQuestion): Promise<WebAnswer>
  /** Whether it takes the key, for the test of a connection. It costs nothing, or as little as there is. */
  prove(system: SearchSystem, model: string | undefined): Promise<void>
}

const WHO = 'Nexgile-Agents'
export const get = (url: string): HttpRequest => ({ method: 'GET', url, headers: new Headers({ accept: 'application/json', 'user-agent': WHO }), body: null })
export const post = (url: string, body: object, headers: Record<string, string> = {}): HttpRequest => ({
  method: 'POST', url, headers: new Headers({ accept: 'application/json', 'content-type': 'application/json', 'user-agent': WHO, ...headers }), body: JSON.stringify(body),
})
export const baseOf = ({ settings }: SearchSystem): string => settings.url.replace(/\/+$/, '')

/** One question, and its answer in the form that the service has written down. */
export const askFor = <T>(system: SearchSystem, schema: z.ZodType<T>, request: HttpRequest, means: Means): Promise<T> =>
  system.ask(request, async (response) => {
    const { value } = await valueIn(response, system.name)
    const read = schema.safeParse(value)
    if (!read.success) throw new CallFailure('unusable', 'bad_answer', `${system.name} gave an answer in a form that its service has not written down.`)
    return read.data
  }, { means })

/** What stands under a name in the JSON of a refusal. */
export const inside = (value: Json | undefined, ...path: string[]): Json | undefined =>
  path.reduce<Json | undefined>((at, name) => (typeof at === 'object' && at !== null && !Array.isArray(at) && Object.hasOwn(at, name) ? at[name] : undefined), value)
export const wordsAt = (value: Json | undefined, ...path: string[]): string | null => {
  const found = inside(value, ...path)
  return typeof found === 'string' ? found : null
}

const SIGNS: Readonly<Record<string, string>> = { amp: '&', lt: '<', gt: '>', quot: '"', apos: "'", nbsp: ' ' }
/** The words of a short text, without what makes them bold. */
export const plain = (text: string): string =>
  text
    .replace(/<\/?(?:strong|b|em|i|mark|span)(?:\s[^<>]*)?>/gi, '')
    .replace(/&(?:#(\d{1,7})|#x([0-9a-f]{1,6})|([a-z]{2,6}));/gi, (sign, ten: string | undefined, sixteen: string | undefined, name: string | undefined) => {
      if (name !== undefined) return SIGNS[name.toLowerCase()] ?? sign
      const code = Number.parseInt(ten ?? sixteen!, ten === undefined ? 16 : 10)
      return code > 31 && code <= 0x10ffff && (code < 0xd800 || code > 0xdfff) ? String.fromCodePoint(code) : ' '
    })
    .replace(/\s+/g, ' ')
    .trim()

const DAY_MS = 86_400_000
/** The day so many days after another one, or before it. */
export const dayBeside = (day: string, days: number): string => new Date(Date.parse(`${day}T00:00:00Z`) + days * DAY_MS).toISOString().slice(0, 10)
