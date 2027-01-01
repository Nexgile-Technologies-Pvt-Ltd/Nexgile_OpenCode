/** An index of a company that is only a list in this program, and the search that asks it. How each real store is asked is tested in `connectors/company-index`. */
import { valuesOf, wordsOf } from '@nexgile/agent-spec/documents'
import { systemClock } from '../../clock/index.ts'
import type { Json } from '../../contracts/index.ts'
import { madeUpModels, madeUpVectorModel, type MadeUpVectorsOptions } from '../../testing/index.ts'
import { madeUpMeaning } from '../../testing/made-up-vectors.ts'
import { OutsideSearch, type OutsideIndex, type OutsideSearchParts, QuestionVectors, type RightsIn, SecondReader, type SortingModel, tryIndex, type WithoutMeaning } from '../index.ts'
import { type Can, type Filter, IndexAway, type IndexField, type IndexFields, type IndexHit, type IndexLook, type IndexStore } from '../stores/index.ts'

const SIZE = 384
export const FIELDS: IndexFields = { text: 'content', title: 'title', address: 'url', rights: 'groups', date: 'changed', vector: 'vector' }
export type Values = Record<string, Json>
export const part = (id: string, content: string, more: Values = {}): { id: string; values: Values } => ({ id, values: { content, title: `Page ${id}`, url: `https://help.acme.test/${id}`, groups: ['staff'], changed: '2026-11-02T10:00:00Z', ...more } })
export const HELP = [
  part('refund', 'You get a refund within ten days.'),
  part('refund-staff', 'Only the desk may see how a refund is booked.', { groups: ['desk'] }),
  part('holiday', 'Each person has thirty days of leave.', { region: 'north' }),
  part('outage', 'After an outage, call the desk first.', { groups: ['staff', 'desk'], region: 'south' }),
  part('invoice', 'Invoice INV-2041 was paid in March.'),
]

const fits = (filter: Filter | null, values: Values): boolean => {
  if (filter === null) return true
  if ('all' in filter) return filter.all.every((one) => fits(one, values))
  if ('any' in filter) return filter.any.some((one) => fits(one, values))
  if ('not' in filter) return !fits(filter.not, values)
  const has = valuesOf(values[filter.field.name]) ?? []
  if ('in' in filter) return has.some((one) => filter.in.map(String).includes(one))
  return 'isThere' in filter ? has.length > 0 : false
}

export interface About {
  parts?: Array<{ id: string; values: Values }>
  fields?: IndexFields
  size?: number | null
  hidden?: string[]
  /** What the store says about its fields, in place of the usual ones. */
  look?: IndexField[]
  /** Fields of the index beside the usual ones. */
  also?: Record<string, IndexField['kind']>
  /** The index has none of these. */
  gone?: string[]
  isWhole?: boolean
  can?: Partial<Can>
  /** It takes the whole question, and puts what fits in this order. */
  order?: string[]
  /** What the look says beside its fields. */
  says?: Partial<IndexLook>
  /** The store does not say how near two vectors are in a way that is a cosine. */
  noNumbers?: boolean
  index?: Partial<OutsideIndex>
  model?: MadeUpVectorsOptions | null
  sorter?: SortingModel
  parts_?: Partial<OutsideSearchParts>
  /** Before each request to the store. */
  before?(what: string): Promise<void> | void
  /** Whatever the store gives back. */
  gives?(hits: IndexHit[]): IndexHit[]
}
/** An index, and the search that asks it. `asked`: each request that the store got. */
export function world(about: About = {}) {
  const asked: Array<{ what: string; filter?: Filter | null; words?: readonly string[]; most?: number; index?: string; question?: string; as?: string }> = []
  const told: { without: Array<[WithoutMeaning, string]>; strange: number[] } = { without: [], strange: [] }
  const models = madeUpModels(about.model === null ? null : madeUpVectorModel(about.model))
  models.sorter = about.sorter ?? null
  const state = { ...about, parts: about.parts ?? HELP }
  const fields = (): IndexField[] => {
    const usual = { filters: true, words: false, shows: true }
    const all: IndexField[] = [
      { name: 'content', kind: 'text', ...usual, words: true }, { name: 'title', kind: 'text', ...usual, words: true }, { name: 'url', kind: 'text', ...usual }, { name: 'groups', kind: 'texts', ...usual }, { name: 'changed', kind: 'day', ...usual }, { name: 'region', kind: 'text', ...usual }, ...Object.entries(state.also ?? {}).map(([name, kind]) => ({ name, kind, ...usual })),
      { name: 'vector', kind: 'vector', ...usual, size: state.size === undefined ? SIZE : state.size, measure: 'cosine' },
    ]
    return (state.look ?? all).filter(({ name }) => !state.gone?.includes(name)).map((one) => ({ ...one, shows: !state.hidden?.includes(one.name) }))
  }
  const come = async (what: string, more: object, hits: () => IndexHit[]): Promise<IndexHit[]> => {
    asked.push({ what, ...more })
    await state.before?.(what)
    const found = hits().map((hit) => ({ ...hit, values: Object.fromEntries(Object.entries(hit.values).filter(([name]) => !state.hidden?.includes(name))) }))
    return state.gives ? state.gives(found) : found
  }
  const store: IndexStore<unknown> = {
    title: 'Made-up Search',
    can: () => ({ ...(state.order ? { words: null, question: true as const } : { words: 'ranked' as const }), meaning: true, write: false, ...state.can }),
    async look(_, index) {
      asked.push({ what: 'look', index })
      await state.before?.('look')
      return { parts: state.parts.length, fields: fields(), isWhole: state.isWhole ?? true, ...state.says }
    },
    some: (_, { fields, also }, most) => come('some', {}, () => state.parts.slice(0, most).map(({ id, values }) => ({ id, likeness: null, values: Object.fromEntries(Object.entries(values).filter(([name]) => [...Object.values(fields), ...also].includes(name))) }))),
    byWords: (_, place, { words, filter, most }) => come('words', { words, filter, most }, () => {
      const count = ({ values }: { values: Values }): number => new Set(wordsOf(`${valuesOf(values[place.fields.text])?.join(' ')} ${String(values.title)}`).filter((one) => words.includes(one))).size
      return state.parts.filter((one) => fits(filter, one.values) && count(one) > 0).sort((a, b) => count(b) - count(a)).slice(0, most).map(({ id, values }) => ({ id, likeness: null, values }))
    }),
    byQuestion: (_, __, { question, filter, most }) => come('question', { question, filter }, () => state.order!.flatMap((id) => state.parts.filter((one) => one.id === id && fits(filter, one.values))).slice(0, most).map(({ id, values }) => ({ id, likeness: null, values, place: `Page ${id.length}` }))),
    byMeaning: (_, place, { vector, filter, most }) => come('meaning', { filter }, () =>
      state.parts.filter((one) => fits(filter, one.values)).map(({ id, values }) => ({ id, values, likeness: madeUpMeaning(String(values[place.fields.text]), vector.length).reduce((sum, n, i) => sum + n * vector[i]!, 0) })).sort((a, b) => b.likeness - a.likeness).slice(0, most).map((hit) => ({ ...hit, likeness: state.noNumbers ? null : hit.likeness }))),
    async one(_, __, id) {
      const [hit] = await come('one', {}, () => state.parts.filter((one) => one.id === id).map(({ id, values }) => ({ id, likeness: null, values })))
      return hit ?? null
    },
  }
  const index: OutsideIndex = {
    connection: 'index-help', title: 'Made-up Search', index: 'help', fields: about.fields ?? FIELDS, rights: { in: 'groups', everybody: null }, model: null, digest: 'first',
    async run({ timeoutMs, signal, as }, work) {
      if (as !== undefined) asked.push({ what: 'as', as })
      const ends = AbortSignal.any([AbortSignal.timeout(timeoutMs), ...(signal ? [signal] : [])])
      const stopped = new Promise<never>((_, reject) => ends.addEventListener('abort', () => reject(signal?.aborted ? (signal.reason as Error) : new IndexAway('too_slow', 'The index did not answer in time.', true)), { once: true }))
      return Promise.race([work(store, null, ends), stopped])
    },
    ...about.index,
  }
  const own: OutsideSearchParts = {
    clock: systemClock, models,
    readers: { groups: () => Promise.resolve([]), email: () => Promise.resolve(null), known: () => Promise.resolve(0) },
    questions: new QuestionVectors({ clock: systemClock, forVendor: (_, what) => Promise.resolve(what), withinMs: 3_000 }),
    second: new SecondReader({ clock: systemClock, models, forVendor: (_, what) => Promise.resolve(what) }),
    mayLeave: (_, value) => Promise.resolve(value),
    isHeld: () => Promise.resolve(false),
    onWithout: (_, why, details) => void told.without.push([why, details]),
    onStrange: (_, __, count) => void told.strange.push(count),
    ...about.parts_,
  }
  const search = new OutsideSearch(own)
  const ask = (question: string, more: Partial<Parameters<OutsideSearch['ask']>[1]> = {}) => search.ask(index, { areaId: 'support', question, by: 'both', limit: 5, reader: ['person:ann', 'role:reviewer'], ...more })
  /** Looks at the index as somebody does who connects it. */
  const tried = (given: { fields?: IndexFields | null; rights?: RightsIn | null; reader?: string[] } = {}) => {
    const { fields, ...rest } = index
    return tryIndex({ models, questions: own.questions, readers: own.readers, search }, 'support', rest, { fields, rights: null, ...given }, { withinMs: 2_000 })
  }
  return { search, index, ask, asked, told, state, models, tried }
}
export const names = ({ parts }: { parts: Array<{ of: { name: string } }> }): string[] => parts.map(({ of }) => of.name)
export const failure = async (work: Promise<unknown>): Promise<unknown> => work.then(() => 'It went well.', (error: unknown) => error)

/** Whoever may see it does not matter in most of these tests. */
export const OPEN: About = { index: { rights: null } }
