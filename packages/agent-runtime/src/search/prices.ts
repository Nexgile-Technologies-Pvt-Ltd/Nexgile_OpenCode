/**
 * What the two models of a search cost: the one that makes vectors wants money for each token that it reads, and the one that sorts for each search. The
 * customer's own price comes first. Without one, this list gives a start, as `../models/price-list.ts` does for the models that write, which has none of these.
 *
 * Read on 2 January 2027:
 * - OpenAI: https://developers.openai.com/api/docs/pricing ("Embeddings")
 * - Azure: https://prices.azure.com/api/retail/prices, of a "Global" deployment. "Data Zone" and "Regional" cost up to a third more
 * - Google Vertex: https://cloud.google.com/vertex-ai/generative-ai/pricing. Its older models count letters and not tokens
 * - Amazon Bedrock: the price list of AWS for programs (`scripts/bedrock-prices.ts` says where it is), each region with its own
 * - What one search is: https://cohere.com/pricing and https://aws.amazon.com/bedrock/pricing
 */
import type { Decimal } from '../contracts/index.ts'
import { wayOf } from '../models/by-maker.ts'
import { perMillion, sum } from '../models/decimal.ts'
import { profileOf, vendorHost } from '../models/end-of-life.ts'
import type { PriceSource } from '../models/maker-prices.ts'
import { type ConnectionKind, type ConnectionSettings, makerFor, type ModelChoice } from '../models/settings.ts'
import { nameOf } from './vendor-calls.ts'

const DAY = '2027-01-02'
/** For people: who says what a model of this list costs. */
const PAGES: Partial<Record<ConnectionKind, string>> = {
  'openai-compatible': 'https://developers.openai.com/api/docs/pricing', 'azure-openai': 'https://azure.microsoft.com/en-us/pricing/details/azure-openai/',
  'google-vertex': 'https://cloud.google.com/vertex-ai/generative-ai/pricing', 'amazon-bedrock': 'https://aws.amazon.com/bedrock/pricing/',
}

/** US dollars. Only one of them is not 0 in the list, and a customer can write two. */
export interface SearchPrices {
  /** For a million tokens that are read. */
  input: Decimal
  /** For a thousand searches. Null: it is no model that sorts, or it costs only what it reads. */
  searches: Decimal | null
  /** For a million letters that are read, in place of tokens. */
  letters?: Decimal
  from: 'settings' | 'list'
}

/** What one call has used. */
export interface SearchUse {
  tokens: number
  letters?: number
  searches?: number
}

const AT_OPENAI: Readonly<Record<string, Decimal>> = { 'text-embedding-3-large': '0.13', 'text-embedding-3-small': '0.02', 'text-embedding-ada-002': '0.1' }
const IN_AZURE: Readonly<Record<string, Decimal>> = { ...AT_OPENAI, 'embed-v-4-0': '0.12', 'embed-v4.0': '0.12' }
const AT_GOOGLE: Readonly<Record<string, Decimal>> = { 'gemini-embedding-001': '0.15', 'gemini-embedding-2': '0.2' }
const LETTERS_AT_GOOGLE: Readonly<Record<string, Decimal>> = { 'text-embedding-004': '0.025', 'text-embedding-005': '0.025', 'text-multilingual-embedding-002': '0.025' }
/** Cohere costs the same in every region. A model of Amazon has a price in each: in Frankfurt and São Paulo ten times as much as in the US. */
const IN_BEDROCK: Readonly<Record<string, Decimal | Readonly<Record<string, Decimal>>>> = {
  'cohere.embed-english-v3': '0.1', 'cohere.embed-multilingual-v3': '0.1', 'cohere.embed-v4:0': '0.12',
  'amazon.titan-embed-text-v1': { 'us-east-1': '0.1', 'us-west-2': '0.1', 'eu-west-1': '0.1', 'ap-south-1': '0.12', 'ap-northeast-1': '0.2', 'eu-central-1': '0.2' },
  'amazon.titan-embed-text-v2:0': {
    'us-east-1': '0.02', 'us-east-2': '0.02', 'us-west-2': '0.02', 'eu-north-1': '0.021', 'eu-south-2': '0.021', 'eu-south-1': '0.023', 'ap-south-1': '0.024', 'us-west-1': '0.024',
    'ap-northeast-2': '0.024592', 'ap-southeast-2': '0.026004', 'eu-west-1': '0.026004', 'ap-northeast-3': '0.027', 'ap-south-2': '0.027', 'eu-central-2': '0.027', 'ap-southeast-1': '0.028',
    'ap-northeast-1': '0.029', 'eu-west-3': '0.03', 'us-gov-east-1': '0.03', 'ca-central-1': '0.1', 'eu-west-2': '0.1', 'us-gov-west-1': '0.11', 'eu-central-1': '0.2', 'sa-east-1': '0.2',
  },
}
const SORTS_IN_BEDROCK: Readonly<Record<string, Decimal>> = { 'cohere.rerank-v3-5:0': '2', 'amazon.rerank-v1:0': '1' }

const own = <T>(list: Readonly<Record<string, T>>, name: string): T | null => (Object.hasOwn(list, name) ? list[name]! : null)

/** For the page "Models": what the two lists say about the model of a role of the search. */
export function pricesOfSearch(connection: ConnectionSettings, choice: Pick<ModelChoice, 'model' | 'knownAs' | 'prices'>): { prices: SearchPrices | null; listed: SearchPrices | null; source: PriceSource | null } {
  const listed = listedSearchPrices(connection, choice)
  return { prices: searchPrices(connection, choice), listed, source: listed && { day: DAY, page: PAGES[connection.kind]! } }
}

/** Null: nobody has said what it costs. */
export function searchPrices(connection: ConnectionSettings, choice: Pick<ModelChoice, 'model' | 'knownAs' | 'prices'>): SearchPrices | null {
  if (choice.prices) return { input: choice.prices.input, searches: choice.prices.searches ?? null, from: 'settings' }
  return listedSearchPrices(connection, choice)
}

export function listedSearchPrices(connection: ConnectionSettings, choice: Pick<ModelChoice, 'model' | 'knownAs'>): SearchPrices | null {
  const name = nameOf(choice)
  const reads = (input: Decimal | null): SearchPrices | null => (input === null ? null : { input, searches: null, from: 'list' })
  switch (connection.kind) {
    case 'openai-compatible':
      return vendorHost(URL.parse(connection.address)?.host ?? null) === 'api.openai.com' ? reads(own(AT_OPENAI, name)) : null
    case 'azure-openai':
      return reads(own(IN_AZURE, name))
    case 'google-vertex': {
      const letters = own(LETTERS_AT_GOOGLE, name)
      return letters ? { input: '0', letters, searches: null, from: 'list' } : reads(own(AT_GOOGLE, name.replace(/-(preview|exp)(-[\d-]+)?$/, '')))
    }
    case 'amazon-bedrock': {
      const profile = profileOf(name)
      const model = (profile === null ? name : name.slice(profile.length + 1)).replace(/^.*\/(?=(amazon|cohere)\.)/, '')
      const searches = own(SORTS_IN_BEDROCK, model)
      if (searches) return { input: '0', searches, from: 'list' }
      const listed = own(IN_BEDROCK, model)
      return reads(listed === null || typeof listed === 'string' ? listed : own(listed, connection.region))
    }
    default:
      return null
  }
}

/** Null: nobody has said what this model costs. */
export const costOfSearch = (prices: SearchPrices | null, { tokens, letters = 0, searches = 0 }: SearchUse): Decimal | null =>
  prices && sum([perMillion(prices.input, tokens), perMillion(prices.letters ?? '0', letters), perMillion(prices.searches ?? '0', searches * 1_000)])

/** What the vendor itself says that it has charged. Only some do. */
export const chargedFor = (connection: ConnectionSettings, usage: unknown): Decimal | null => wayOf(makerFor(connection))?.billedBy?.(usage) ?? null

/** Those that Google counts: every sign but the spaces. */
export const lettersOf = (texts: readonly string[]): number => texts.reduce((count, text) => count + [...text.replaceAll(/\s+/gu, '')].length, 0)

/** Real texts have three to four bytes in a token. */
const BYTES_OF_A_TOKEN = 3
export const tokensAbout = (text: string): number => Math.ceil(Buffer.byteLength(text, 'utf8') / BYTES_OF_A_TOKEN)

const TOKENS_OF_A_TEXT = 500
const TEXTS_OF_A_SEARCH = 100
/** How many searches a question is for the bill when its vendor does not say it: a long text counts as several, and a hundred are one search. */
export const searchesOf = (question: string, texts: readonly string[]): number => {
  const asked = tokensAbout(question)
  return Math.max(1, Math.ceil(texts.reduce((count, text) => count + Math.ceil((asked + tokensAbout(text)) / TOKENS_OF_A_TEXT), 0) / TEXTS_OF_A_SEARCH))
}
