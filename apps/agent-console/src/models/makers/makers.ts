/**
 * The page on which somebody adds a maker of models (BLD-1, #2200): what they have typed, what the rules of the organisation say about it, and which model is asked
 * first. Who the makers are stands in `packages/agent-spec/src/model-makers`.
 */
import { type AddressId, type Can, type DataPlace, forbiddenOf, makerAt, type MakerId, type MakerOfRules, makerOf, whoGets } from '@nexgile/agent-spec/model-makers'
import type { Answer } from '../../api/client.ts'
import type { TextKey } from '../../i18n/index.ts'
import type { ModelOfCatalogue } from '../catalogue.ts'
import type { ModelsOfArea, OneModel } from '../draft.ts'
import { type Draft, labelsIn, type PartName, usualAddress } from '../provider.ts'

export type LookedAt = Answer<'models.look_at_maker'>
export type ModelOfMaker = LookedAt['models'][number]
export type Line = Answer<'models.try_model'>['lines'][number]
type Rules = ModelsOfArea['rules']

export interface MakerCard {
  makers: readonly [MakerId, ...MakerId[]]
  how: TextKey
}
/** In the order of the page. Those that work in the same way share a card. */
export const CARDS: readonly MakerCard[] = [
  { makers: ['google-gemini'], how: 'models.makers.how.key' },
  { makers: ['deepseek'], how: 'models.makers.how.key' },
  { makers: ['groq'], how: 'models.makers.how.key' },
  { makers: ['hugging-face'], how: 'models.makers.how.endpoint' },
  { makers: ['nvidia-nim'], how: 'models.makers.how.server' },
  { makers: ['xai'], how: 'models.makers.how.key' },
  { makers: ['openai', 'mistral', 'cohere'], how: 'models.makers.how.key' },
  { makers: ['openrouter', 'together'], how: 'models.makers.how.many' },
]
export const cardOf = (maker: MakerId): MakerCard => CARDS.find(({ makers }) => makers.includes(maker))!
export const namesOf = (makers: readonly MakerId[]): string => makers.map((one) => makerOf(one).name).join(', ')

/** What somebody has typed for a maker, without the key. */
export interface Typed {
  /** As it stands in the field. For a server of one's own it is empty at first. */
  address: string
  /** Only a server of one's own can ask for none. */
  hasNoKey: boolean
  /** Null: the one that the page proposes. */
  name: string | null
  labels: string
}
export const begin = (maker: MakerId): Typed => ({ address: usualAddress(maker), hasNoKey: false, name: null, labels: '' })

/** Where it runs. Null: at an address that the maker does not name and that is no server of one's own, such as a program in front of it. */
export function placeNow(maker: MakerId, { address }: Pick<Typed, 'address'>): AddressId | null {
  const { addresses } = makerOf(maker)
  const text = address.trim().replace(/\/+$/, '')
  const known = addresses.find((one) => one.address === text)
  if (known) return known.id
  const found = makerAt(text)
  if (found?.maker === maker && addresses.some(({ id }) => id === found.id)) return found.id
  return addresses.some(({ id }) => id === 'own') ? 'own' : null
}
/** The address that stands in the field when somebody chooses a place. */
export const addressAt = (maker: MakerId, place: AddressId): string => makerOf(maker).addresses.find(({ id }) => id === place)?.address ?? ''

export function draftFor(maker: MakerId, typed: Typed): Draft {
  const { kind } = makerOf(maker)
  const [address, labels] = [typed.address.trim(), typed.labels.trim()]
  return { kind, way: typed.hasNoKey && placeNow(maker, typed) === 'own' ? 'none' : 'key', ...(kind === 'openai-compatible' && { maker }), fields: { ...(address !== '' && { address }), ...(labels !== '' && { labels }) } }
}
export const keyParts = (draft: Pick<Draft, 'way'>): PartName[] => (draft.way === 'key' ? ['key'] : [])

/** `groq`, and `groq-2` where there is one with that name. */
export function nameFor(maker: MakerId, taken: readonly string[]): string {
  if (!taken.includes(maker)) return maker
  for (let number = 2; ; number++) if (!taken.includes(`${maker}-${number}`)) return `${maker}-${number}`
}
export const namesTaken = ({ connections, newOnes }: Pick<ModelsOfArea, 'connections' | 'newOnes'>): string[] => [...connections, ...newOnes].map(({ name }) => name)

export interface Forbidden {
  /** Those that the rules ask for. Only the settings file gives a connection a label that they count. */
  labels: string[]
  makers: MakerOfRules[]
  places: DataPlace[]
}
/** What the rules of the organisation have against this maker at this address. The Runtime holds to them whatever the page says: this says it before somebody types a key. */
export function forbiddenAt(rules: Rules, draft: Pick<Draft, 'kind' | 'maker' | 'fields'>, maker: MakerId): Forbidden | null {
  if (!rules) return null
  const { maker: its, places } = whoGets({ kind: draft.kind, address: draft.fields.address ?? (placeNow(maker, { address: '' }) === 'own' ? '' : usualAddress(maker)), maker })
  const found = forbiddenOf(rules, { makers: its === null ? [] : [its], places }) ?? { makers: [], places: [] }
  return rules.labels.length + found.makers.length + found.places.length === 0 ? null : { labels: [...rules.labels], ...found }
}
/** Not one of its addresses is allowed. Then its card says so. */
export const isForbidden = (rules: Rules, maker: MakerId): boolean =>
  makerOf(maker).addresses.every(({ address }) => forbiddenAt(rules, { ...draftFor(maker, { ...begin(maker), address: address ?? '' }) }, maker) !== null)

/** What a maker can do with nearly every model, those with the same answer together: `Tools, text in pieces: yes`. */
export function groupsOf({ tools, pictures, pieces }: { tools: Can; pictures: Can; pieces: Can }): Array<{ what: Array<'tools' | 'pictures' | 'pieces'>; can: Can }> {
  const all = { tools, pictures, pieces }
  return [...Map.groupBy(['tools', 'pictures', 'pieces'] as const, (one) => all[one])].map(([can, what]) => ({ what, can }))
}

const hasEnded = ({ ends }: Pick<ModelOfMaker, 'ends'>, today: string): boolean => ends !== null && ends < today
/** Which model answers for all of them: one that this Runtime knows, that calls tools, and that costs the least. Null: there is none that may be asked. */
export function firstToTest(models: readonly ModelOfMaker[], today: string): ModelOfMaker | null {
  const open = models.filter((one) => one.notAllowed === null && !hasEnded(one, today))
  const rank = ({ isKnown, tools, onlyTries }: ModelOfMaker): number => (isKnown ? 0 : 4) + (tools === true ? 0 : tools === null ? 1 : 2) + (onlyTries ? 0.5 : 0)
  const costs = ({ price }: ModelOfMaker): number => (price ? Number(price.input) + Number(price.output) : Infinity)
  return open.toSorted((a, b) => rank(a) - rank(b) || (costs(a) === costs(b) ? 0 : costs(a) - costs(b)))[0] ?? null
}

/**
 * What a role has to know of a model beside its name: what this Runtime does not know by itself, and the price where the maker says another one today. An agent
 * works only with a model whose price is known.
 */
export function valuesFor({ now, isKnown, reads, answers, pictures }: ModelOfMaker): Partial<Pick<OneModel, 'prices' | 'contextTokens' | 'maxOutputTokens' | 'sees'>> {
  const { above = [], ...rates } = now ?? {}
  return {
    ...(now && { prices: { ...(rates as Omit<typeof now, 'above'>), ...(above.length > 0 && { above }) } }),
    ...(!isKnown && { ...(reads !== null && { contextTokens: reads }), ...(answers !== null && { maxOutputTokens: answers }), ...(pictures !== null && { sees: { pictures } }) }),
  } as Partial<OneModel>
}

/** A model that somebody has typed, because the list does not have it. */
export const typedModel = (model: string): ModelOfMaker => ({ model, title: null, reads: null, answers: null, tools: null, shape: null, pictures: null, price: null, now: null, ends: null, onlyTries: false, isKnown: false, notAllowed: null })

/** In the form of the catalogue, for one that the catalogue does not have: a maker has more models than our list. */
export function asOfCatalogue(one: ModelOfMaker, connection: string, today: string, lacks: string[]): ModelOfCatalogue {
  const known = (yes: boolean | null) => (yes === null ? null : { yes, from: 'list' as const })
  return {
    connection, model: one.model, knownAs: null, title: one.title, writes: 'writes', price: one.price && { input: one.price.input, output: one.price.output, from: 'list', changed: null }, perPicture: null, listed: null,
    source: one.price?.source ?? null, onlyTries: one.onlyTries, reads: one.reads, answers: one.answers, tools: known(one.tools), shape: known(one.shape), pictures: known(one.pictures), streams: null, profile: null,
    ends: one.ends === null ? null : { day: one.ends, isFixed: true, instead: null, from: 'list', state: hasEnded(one, today) ? 'over' : 'soon' }, usedIn: [], before: null, notAllowed: one.notAllowed, lacks, facts: null, headline: null, results: [],
  }
}

/** `5 of 5`, and else what is missing. */
export function resultOf(lines: readonly Pick<Line, 'question' | 'state'>[]): { good: number; count: number; missing: Line['question'][] } {
  const missing = lines.filter(({ state }) => state !== 'yes').map(({ question }) => question)
  return { good: lines.length - missing.length, count: lines.length, missing }
}

/** The words of a search, each of them somewhere in the name. */
export function foundIn(models: readonly ModelOfMaker[], search: string): ModelOfMaker[] {
  const words = search.toLowerCase().split(/\s+/).filter((word) => word !== '')
  return words.length === 0 ? [...models] : models.filter(({ model, title }) => words.every((word) => `${model} ${title ?? ''}`.toLowerCase().includes(word)))
}

/** The day and the page from which our prices of these models are, as most of them have it. Null: we have none. */
export function mostlyFrom(models: readonly ModelOfMaker[]): { day: string; page: string } | null {
  const groups = Map.groupBy(models.flatMap(({ price }) => price?.source ?? []), ({ day, page }) => JSON.stringify([day, page]))
  return [...groups.values()].toSorted((a, b) => b.length - a.length)[0]?.[0] ?? null
}

/** Whether a change of this person with this reason is there. An answer can get lost on the way. */
export function savedAs({ connections, newOnes }: Pick<ModelsOfArea, 'connections' | 'newOnes'>, name: string, me: string, reason: string): 'waits' | 'changed' | null {
  const isMine = (one: { by: { id: string }; reason: string } | null | undefined): boolean => one?.by.id === me && one.reason === reason
  if (isMine(newOnes.find((one) => one.name === name))) return 'waits'
  return isMine(connections.find((one) => one.name === name)?.change) ? 'changed' : null
}
export const lacksOf = (area: readonly string[], connection: readonly string[]): string[] => area.filter((label) => !connection.includes(label))
export { labelsIn }
