/** What a person writes down about a model (`modelFacts.<name>`): the fields as they are typed, and the value that is saved. */
import type { ModelOfCatalogue } from './catalogue.ts'
import { pricesIn, type WrongPrices, writtenPrices } from './price.ts'
import { tokensIn } from './tokens.ts'

export type Said = 'unsaid' | 'yes' | 'no'
export interface FactsDraft {
  /** Only of a model that no list has. */
  connection: string
  model: string
  input: string
  output: string
  reads: string
  writes: string
  sees: Said
  tools: Said
  streams: Said
  ends: string
  instead: string
}
export type FactsProblem = 'model' | 'price' | 'limits' | 'ends' | 'nothing'
export interface FactsWrong {
  problem: FactsProblem
  /** What is wrong with the price, and in which of its fields. */
  prices?: WrongPrices
}

type Fields = Readonly<Record<string, unknown>>
/** What the fields of the form write. All else of an entry, such as the price of what comes from the cache, stays as it is. */
const OF_FORM = ['connection', 'model', 'prices', 'contextTokens', 'maxOutputTokens', 'sees', 'tools', 'streams', 'ends', 'instead'] as const
const saidOf = (value: unknown): Said => (value === true ? 'yes' : value === false ? 'no' : 'unsaid')
const textOf = (value: unknown): string => (typeof value === 'string' || typeof value === 'number' ? String(value) : '')

export function factsDraft(one: Pick<ModelOfCatalogue, 'connection' | 'model'> & { facts: { value: unknown } | null }): FactsDraft {
  const value = (one.facts?.value ?? {}) as Fields
  const prices = (value['prices'] ?? {}) as Fields
  return {
    connection: one.connection, model: one.model, ...writtenPrices({ input: textOf(prices['input']), output: textOf(prices['output']) }), reads: textOf(value['contextTokens']), writes: textOf(value['maxOutputTokens']),
    sees: saidOf(value['sees']), tools: saidOf(value['tools']), streams: saidOf(value['streams']), ends: textOf(value['ends']), instead: textOf(value['instead']),
  }
}

/** The value for the settings, or the first thing that is wrong with it. `before`: what is saved now. */
export function factsValue(draft: FactsDraft, before: unknown): { value: Fields } | FactsWrong {
  const model = draft.model.trim()
  const [contextTokens, maxOutputTokens] = [tokensIn(draft.reads), tokensIn(draft.writes)]
  if (model === '' || draft.connection === '') return { problem: 'model' }
  const saved = (before ?? {}) as Fields
  const old = (saved['prices'] ?? {}) as Fields
  const read = pricesIn(draft, { input: textOf(old['input']), output: textOf(old['output']) })
  if ('wrong' in read) return { problem: 'price', prices: read.wrong }
  const { prices } = read
  if (Number.isNaN(contextTokens) || Number.isNaN(maxOutputTokens)) return { problem: 'limits' }
  if (draft.ends !== '' && !/^\d{4}-\d{2}-\d{2}$/.test(draft.ends)) return { problem: 'ends' }
  const isSamePrice = prices !== null && old['input'] === prices.input && old['output'] === prices.output
  const instead = draft.instead.trim()
  const says = {
    ...Object.fromEntries(Object.entries(saved).filter(([name]) => !(OF_FORM as readonly string[]).includes(name))),
    ...(prices !== null && { prices: isSamePrice ? old : prices }), ...(contextTokens !== null && { contextTokens }), ...(maxOutputTokens !== null && { maxOutputTokens }),
    ...Object.fromEntries((['sees', 'tools', 'streams'] as const).flatMap((name) => (draft[name] === 'unsaid' ? [] : [[name, draft[name] === 'yes']]))),
    ...(draft.ends !== '' && { ends: draft.ends }), ...(instead !== '' && { instead }),
  }
  return Object.keys(says).length === 0 ? { problem: 'nothing' } : { value: { connection: draft.connection, model, ...says } }
}

/** A name for a new entry, made of the name of the model: nobody has to think of one. `taken`: those that an entry has, or had once. */
export function factsName(model: string, taken: ReadonlySet<string>): string {
  const plain = model.toLowerCase().normalize('NFKD').replaceAll(/[^a-z0-9]+/g, '-').replaceAll(/^-+|-+$/g, '').slice(0, 56).replace(/-+$/, '') || 'model'
  let name = plain
  for (let index = 2; taken.has(name); index += 1) name = `${plain}-${index}`
  return name
}
