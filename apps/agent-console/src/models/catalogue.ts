/** The catalogue of models (MDL-4): what a person asks of a model, which ones have it, and what stands beside each. What the area does not know is never taken for a no. */
import { startOf } from '@nexgile/agent-spec/cut'
import { lookedFor } from '@nexgile/agent-spec/signs'
import type { Answer } from '../api/client.ts'
import { tokensIn } from './tokens.ts'

export type Catalogue = Answer<'models.catalogue'>
export type ModelOfCatalogue = Catalogue['models'][number]
export type ConnectionOfCatalogue = Catalogue['connections'][number]
export type AgentToChooseFor = Catalogue['agents'][number]
export type ResultOfModel = ModelOfCatalogue['results'][number]
export type Numbers = ResultOfModel['numbers']
type PriceNow = NonNullable<ModelOfCatalogue['price']>

export const CAN = ['tools', 'pictures', 'streams'] as const
export type Can = (typeof CAN)[number]
/** What stands beside a model. Nobody asks for the last one: an answer in a shape is asked for again until it fits. */
export const SHOWN = [...CAN, 'shape'] as const
export const SORTS = ['usual', 'price', 'reads', 'tests'] as const
export type SortBy = (typeof SORTS)[number]
export const MOST_COMPARED = 4

/** As it stands in the address and in the fields, so nothing that somebody typed is lost. */
export const NOTHING_ASKED = { search: '', agent: '', connection: '', price: '', reads: '', tools: '', pictures: '', streams: '', kind: '', sort: '' }
export type Asked = Record<keyof typeof NOTHING_ASKED, string>
export function askedIn(query: URLSearchParams): Asked {
  return Object.fromEntries(Object.keys(NOTHING_ASKED).map((name) => [name, startOf(query.get(name) ?? '', 200)])) as Asked
}

/** `azure-eu/large`. The name of a connection has no slash, and the one of a model can have some. */
export const placeOf = ({ connection, model }: { connection: string; model: string }): string => `${connection}/${model}`
export const byPlace = (models: readonly ModelOfCatalogue[], place: string): ModelOfCatalogue | null => models.find((one) => placeOf(one) === place) ?? null
/** The models that the address names, each once and at most as many as stand beside each other. */
export const pickedIn = (query: URLSearchParams): string[] => [...new Set(query.getAll('with'))].slice(0, MOST_COMPARED)

/** The address of a page of the catalogue, without what nobody asked. */
export function queryOf(asked: Partial<Asked>, picked: readonly string[] = [], more: Readonly<Record<string, string>> = {}): string {
  const query = new URLSearchParams([...Object.entries({ ...asked, ...more }).filter(([, value]) => value !== ''), ...picked.map((place) => ['with', place])])
  return query.size === 0 ? '' : `?${query.toString()}`
}

export const agentKey = ({ package: name, id }: { package: string; id: string }): string => `${name}/${id}`

export interface ShownPrice {
  /** Null: nobody has said it, and no agent works with it. */
  price: PriceNow | null
  /** The roles in which it costs that. Empty: in no role, or the same in all of them. */
  roles: string[]
}
/** What it costs where it works now, which is what the page of cost computes with. A role can have a price of its own, so there can be several. */
export function pricesOf({ usedIn, price }: Pick<ModelOfCatalogue, 'usedIn' | 'price'>): [ShownPrice, ...ShownPrice[]] {
  const groups = [...Map.groupBy(usedIn, ({ price: one }) => JSON.stringify(one && [one.input, one.output])).values()]
  const [first, ...others] = groups.map((some) => ({ price: some.find(({ price: one }) => one?.changed)?.price ?? some[0]!.price, roles: [...new Set(some.map(({ role }) => role))] }))
  if (!first) return [{ price, roles: [] }]
  return others.length === 0 ? [{ ...first, roles: [] }] : [first, ...others]
}

/** `2.50`, `2,50` and `1.000`: what one million tokens may cost. Null: nothing stands there. NaN: that is no amount. */
export function amountIn(text: string): number | null {
  const said = text.trim().replace(',', '.')
  return said === '' ? null : /^\d{1,9}(?:\.\d{1,9})?$/.test(said) ? Number(said) : NaN
}

/** `open`: somebody has to say or to test it first. */
export type Fits = 'yes' | 'no' | 'open'
type Wants = { asked: Asked; words: readonly string[]; most: number | null; least: number | null; agent: AgentToChooseFor | null; connections: ReadonlyMap<string, ConnectionOfCatalogue> }

/** What stands apart from the models that write. */
export const KINDS = ['search', 'pictures'] as const
export const kindOf = ({ writes }: ModelOfCatalogue): string => (writes === 'writes' ? '' : writes === 'pictures' ? 'pictures' : 'search')
const of = (known: boolean | null): Fits => (known === null ? 'open' : known ? 'yes' : 'no')

function fits(one: ModelOfCatalogue, { asked, words, most, least, agent, connections }: Wants): Fits {
  const labels = connections.get(one.connection)?.labels ?? []
  if (kindOf(one) !== asked.kind || (asked.connection !== '' && one.connection !== asked.connection)) return 'no'
  if (words.length > 0) {
    const text = lookedFor([one.model, one.knownAs, one.title, one.connection, ...labels, ...one.usedIn.map(({ role }) => role)].join(' '))
    if (!words.every((word) => text.includes(word))) return 'no'
  }
  const answers: Fits[] = CAN.filter((can) => asked[can] !== '' || (can === 'tools' && agent?.tools)).map((can) => of(one[can]?.yes ?? null))
  if (agent) answers.push(of(agent.labels.every((label) => labels.includes(label))))
  if (least !== null) answers.push(of(one.reads === null ? null : one.reads >= least))
  if (most !== null) answers.push(...pricesOf(one).map(({ price }) => of(price && Number(price.input) <= most)))
  return answers.includes('no') ? 'no' : answers.includes('open') ? 'open' : 'yes'
}

export interface FoundModels {
  models: ModelOfCatalogue[]
  /** They may fit: nobody has said it yet. */
  open: ModelOfCatalogue[]
}
/** Those that have what was asked, in the order that was asked. A number that is none asks nothing. */
export function foundIn({ models, agents, connections }: Pick<Catalogue, 'models' | 'agents' | 'connections'>, asked: Asked): FoundModels {
  const [most, least] = [amountIn(asked.price), readsIn(asked.reads)]
  const agent = agents.find((one) => agentKey(one) === asked.agent) ?? null
  const wants: Wants = {
    asked, agent, connections: new Map(connections.map((one) => [one.name, one])), words: lookedFor(asked.search).split(/\s+/).filter((word) => word !== ''),
    most: Number.isNaN(most) ? null : most, least: Number.isNaN(least) ? null : least,
  }
  const groups = Map.groupBy(models, (one) => fits(one, wants))
  const sort = sorted(SORTS.find((one) => one === asked.sort) ?? 'usual', agent)
  return { models: sort(groups.get('yes') ?? []), open: sort(groups.get('open') ?? []) }
}

/** What a model has to read at least. */
export const readsIn = (text: string): number | null => tokensIn(text, 0)

/** What the tests say about a model: of one agent, or of the newest tests of every package. */
export function testsOf(one: Pick<ModelOfCatalogue, 'headline' | 'results'>, agent: AgentToChooseFor | null): { tests: number; right: number } | null {
  if (!agent) return one.headline
  const { numbers } = one.results.find((result) => result.package === agent.package && result.agents.some(({ id }) => id === agent.id))?.agents.find(({ id }) => id === agent.id) ?? {}
  return numbers && numbers.tests > 0 ? numbers : null
}

/** What nobody knows comes last, whatever the order is. */
function sorted(by: SortBy, agent: AgentToChooseFor | null): (models: ModelOfCatalogue[]) => ModelOfCatalogue[] {
  if (by === 'usual') return (models) => models
  const valueOf = (one: ModelOfCatalogue): number | null => {
    if (by === 'reads') return one.reads === null ? null : -one.reads
    if (by === 'price') {
      const known = pricesOf(one).flatMap(({ price }) => (price ? [Number(price.input) + Number(price.output)] : []))
      return known.length === 0 ? null : Math.min(...known)
    }
    const tests = testsOf(one, agent)
    return tests && -(tests.right / tests.tests)
  }
  return (models) => models.map((one) => ({ one, value: valueOf(one) })).toSorted((a, b) => (a.value === null ? 1 : 0) - (b.value === null ? 1 : 0) || (a.value ?? 0) - (b.value ?? 0)).map(({ one }) => one)
}

/** Why nobody can give it a role here. Null: they can. */
export type WhyNot = 'not_allowed' | 'lacks' | 'search' | 'pictures'
export const whyNot = ({ notAllowed, lacks, writes }: Pick<ModelOfCatalogue, 'notAllowed' | 'lacks' | 'writes'>): WhyNot | null =>
  notAllowed ? 'not_allowed' : lacks.length > 0 ? 'lacks' : writes === 'pictures' ? 'pictures' : writes !== 'writes' ? 'search' : null

/** In use, and its vendor switches it off soon or has done so. The next one first. */
export const endingIn = ({ models }: Pick<Catalogue, 'models'>): ModelOfCatalogue[] =>
  models.filter(({ usedIn, ends }) => usedIn.length > 0 && ends !== null && ends.state !== 'later').toSorted((a, b) => (a.ends!.day < b.ends!.day ? -1 : a.ends!.day > b.ends!.day ? 1 : 0))

/** The newest result of each package, with what the tests of its agents said. */
export interface TestedPackage {
  package: string
  title: string
  /** By the place of the model. */
  results: ReadonlyMap<string, ResultOfModel>
  agents: Array<{ id: string; title: string }>
}
export function comparedPackages(models: readonly ModelOfCatalogue[]): TestedPackage[] {
  const found = new Map<string, { package: string; title: string; results: Map<string, ResultOfModel>; agents: Map<string, string> }>()
  for (const one of models) for (const result of one.results) {
    const known = found.get(result.package) ?? { package: result.package, title: result.title, results: new Map(), agents: new Map() }
    found.set(result.package, known)
    // the newest comes first
    if (known.results.has(placeOf(one))) continue
    known.results.set(placeOf(one), result)
    for (const { id, title } of result.agents) if (!known.agents.has(id)) known.agents.set(id, title)
  }
  return [...found.values()].map(({ agents, ...rest }) => ({ ...rest, agents: [...agents].map(([id, title]) => ({ id, title })) }))
}

/** Of the catalogue, below the page of the models. */
export const CATALOGUE = 'choose'
/** An answer can have thousands of models in it, and prices change once in a while. */
export const EVERY_CATALOGUE_MS = 60_000
