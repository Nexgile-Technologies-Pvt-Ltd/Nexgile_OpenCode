/**
 * The settings of the models: which connections a Runtime has, and which model each area uses for the roles that a
 * package names (`main`, `reserve`, `judge`), with those that step in when it does not answer. They hold the names of
 * variables and files, never a key.
 *
 * `readModelSettings` gives all problems at once, each with the name of its field.
 */
import { isMaker, MAKER_IDS, makerAt, type MakerId, makerOf } from '@nexgile/agent-spec/model-makers'
import type { ReportValues } from '@nexgile/agent-spec/test-report'
import { EMBEDDING_MODEL, RANKING_MODEL } from '@nexgile/text-vectors/model'
import { z } from 'zod'
import { isDecimal } from './decimal.ts'
import type { ModelPrices } from './prices.ts'
import type { JsonObject } from '../contracts/index.ts'
import { azureAccessWith, type KeptPlace, keyPlace, type KeyPlace, type NamedPlace, namedPlace, type PlaceOf, secretAddress } from '../secrets/places.ts'

export type { KeyPlace } from '../secrets/places.ts'

const ID = /^[a-z0-9][a-z0-9-]{0,63}$/
const id = z.string().regex(ID, 'use small letters, digits and "-", at most 64 characters')

const isWithoutTwice = (list: readonly string[]): boolean => new Set(list).size === list.length

const address = z.string().max(2000).superRefine((text, context) => {
  let url: URL
  try {
    url = new URL(text)
  } catch {
    context.addIssue({ code: 'custom', message: 'use a full address, such as https://models.example.com/v1' })
    return
  }
  if (url.protocol !== 'https:' && url.protocol !== 'http:') {
    context.addIssue({ code: 'custom', message: 'use an address that begins with https:// or http://' })
  }
  if (url.username !== '' || url.password !== '') {
    context.addIssue({ code: 'custom', message: 'take the name and the password out of the address and use "key"' })
  }
  if (url.search !== '' || url.hash !== '') {
    context.addIssue({ code: 'custom', message: 'use an address without "?" and "#"' })
  }
})

const seconds = z.number().int().min(1).max(3600)
/** What holds for all that is sent there, in the customer's own words: where it is worked on and under which contract, such as `eu`. */
export const labelsOfModels = z.array(id).max(20).refine(isWithoutTwice, 'has the same label twice')
const labels = labelsOfModels.default([])
const common = {
  /** Seconds until the first piece of an answer, and between two pieces. */
  firstAnswerWithin: seconds.default(120),
  nextPieceWithin: seconds.default(120),
  labels,
}

/** The makers that are ready to choose and answer in the form of OpenAI (BLD-1). */
const LIKE_OPENAI = MAKER_IDS.filter((id): id is Exclude<MakerId, 'google-gemini'> => makerOf(id).kind === 'openai-compatible')
const maker = z.enum(LIKE_OPENAI, { error: ({ input }) => (input === 'google-gemini' ? 'has a kind of its own: write kind: google-gemini' : `use one of ${LIKE_OPENAI.join(', ')}, or leave it out for any other server`) })
const usualAddress = (id: MakerId): string => makerOf(id).addresses.find(({ address }) => address !== null)!.address!

const connectionWith = (place: PlaceOf, isOfArea: boolean) => z.discriminatedUnion(
  'kind',
  [
    z
      .strictObject({
        kind: z.literal('openai-compatible'),
        /** Whose models these are. Then its address is known, how it is asked, and what its answers mean. Without it, the address says so where it can. */
        maker: maker.optional(),
        address: address.optional(),
        key: z.union([place('key'), z.literal('none')], { error: `use { env: NAME }, { file: /path }${isOfArea ? ', stored' : ''}, or none for a server that asks for no key` }),
        /** `chat` is /chat/completions, which every such server has. `responses` is /responses. */
        api: z.enum(['chat', 'responses']).optional(),
        ...common,
      })
      .superRefine(({ maker, address }, context) => {
        if (maker === undefined && address === undefined) context.addIssue({ code: 'custom', path: ['address'], message: 'is missing: write the address of the server, or "maker" for one of the makers that are ready to choose' })
        const whose = address === undefined ? null : makerAt(address)
        if (maker !== undefined && whose !== null && whose.maker !== maker) context.addIssue({ code: 'custom', path: ['maker'], message: `is "${maker}", and the address is that of ${makerOf(whose.maker).name}` })
      })
      .transform(({ maker, address, api, ...rest }) => ({
        ...rest,
        ...(maker !== undefined && { maker }),
        address: address ?? (maker === undefined ? '' : usualAddress(maker)),
        api: api ?? (maker === undefined ? 'chat' as const : makerOf(maker).api ?? 'chat' as const),
      })),
    /** Google's models with a key of Google AI Studio (BLD-1). Those in a project of Google Cloud are `google-vertex`. */
    z.strictObject({ kind: z.literal('google-gemini'), address: address.default(usualAddress('google-gemini')), key: place('key'), ...common }),
    z.strictObject({ kind: z.literal('anthropic'), address: address.default('https://api.anthropic.com'), key: place('key'), ...common }),
    z
      .strictObject({
        kind: z.literal('azure-openai'),
        address,
        /** One of the two. With `access` no key is stored: the program signs in as who it is in Azure. */
        key: place('key').optional(),
        access: azureAccessWith(place).optional(),
        /** Where it signs in and which service the token is for. Without them, the address of the resource says in which cloud of Azure it is. */
        signInAddress: secretAddress('https://login.microsoftonline.com').optional(),
        audience: secretAddress('https://cognitiveservices.azure.com').optional(),
        /** `responses` is the way to OpenAI's models, `chat` to those that have no other, and `messages` to Claude in Azure. */
        api: z.enum(['responses', 'chat', 'messages']).optional(),
        apiVersion: z.string().min(1).max(40).default('v1'),
        ...common,
      })
      .superRefine(({ key, access, signInAddress, audience, api = 'responses', apiVersion, address }, context) => {
        const wrong = (at: string, message: string) => context.addIssue({ code: 'custom', path: [at], message })
        if (key === undefined && access === undefined) wrong('key', 'is missing: write "key", or "access" for a sign-in without a key, such as access: machine')
        if (key !== undefined && access !== undefined) wrong('access', 'stands beside "key". Take one of the two')
        if (access === undefined && signInAddress !== undefined) wrong('signInAddress', 'is for a connection with "access"')
        if (access === undefined && audience !== undefined) wrong('audience', 'is for a connection with "access"')
        if (access !== undefined && !secretAddress('').safeParse(address).success) wrong('address', 'has to begin with https://, because a token goes there')
        if (api !== 'responses' && apiVersion !== 'v1') wrong('apiVersion', `is for the way "responses". With "${api}" leave it out`)
      }),
    z.strictObject({
      kind: z.literal('amazon-bedrock'),
      region: z.string().regex(/^[a-z]{2}(-[a-z]+)+-\d$/, 'use the name of an AWS region, such as eu-central-1'),
      /** Only for a private endpoint; else the region says it. */
      address: address.optional(),
      /** `machine`: what the machine has already, such as the role of its container. Nothing is stored. */
      access: z.union(
        [
          z.literal('machine'),
          z.strictObject({ key: place('key') }),
          z.strictObject({ accessKeyId: place('accessKeyId'), secretAccessKey: place('secretAccessKey'), sessionToken: place('sessionToken').optional() }),
        ],
        { error: 'use machine, { key: … } for a Bedrock key, or { accessKeyId: …, secretAccessKey: … }' },
      ),
      ...common,
    }),
    z.strictObject({
      kind: z.literal('google-vertex'),
      project: z.string().regex(/^[a-z][a-z0-9.:-]{3,99}$/, 'use the id of a Google Cloud project'),
      location: z.string().regex(/^[a-z]+(-[a-z]+\d+)?$/, 'use a Google Cloud location, such as europe-west4 or global'),
      address: address.optional(),
      access: z.union([z.literal('machine'), z.strictObject({ serviceAccount: place('serviceAccount') })], {
        error: 'use machine, or { serviceAccount: … } for the JSON key of a service account',
      }),
      ...common,
    }),
    /** The models for the search in documents that come with the Runtime (docs/agents/search.md). They write no texts, and nothing leaves the machine. */
    z.strictObject({
      kind: z.literal('on-this-machine'),
      /**
       * Where the files of the model that makes vectors are. In the image that is built with them: /app/models/granite. The one that sorts has its
       * files in a folder beside this one, with its own name.
       */
      folder: z.string().min(1).max(4096),
      /** Processes that read documents side by side, each on one processor. Without it, as many as there is room for, at most 4. */
      processes: z.number().int().min(1).max(64).optional(),
      labels,
    }),
  ],
  { error: 'use one of the kinds openai-compatible, google-gemini, anthropic, azure-openai, amazon-bedrock, google-vertex and on-this-machine' },
)
const connection = connectionWith(() => keyPlace, false)
export type ConnectionSettings = z.output<typeof connection>

const STORED = 'stored'
const NOWHERE = { area: '', kept: '' }
const NOBODYS = { area: '', by: '' }
/**
 * The same for one area alone, whose administrators save it on a page. Where it says `stored`, one of them gives the value to the Runtime. Which area
 * and which connection it is stands around it (`ofArea`). `named`: one of the area's named secrets, which others share (TOL-1).
 */
export const areaConnection = connectionWith(
  part =>
    z
      .union([z.literal(STORED), ...keyPlace.options, namedPlace], { error: 'is a secret, so it does not stand here: write stored when an administrator of the area gives it to the Runtime, { env: NAME }, { file: /path } or { named: NAME } for a secret of the area' })
      .transform((place): KeyPlace => (place === STORED ? { ...NOWHERE, part } : 'named' in place ? { ...NOBODYS, named: place.named } : place)),
  true,
)

/** Every secret in it, with its place in the value. */
export function keysIn(connection: ConnectionSettings): Array<{ path: string[]; place: KeyPlace }> {
  const look = (value: unknown, path: string[]): Array<{ path: string[]; place: KeyPlace }> => {
    if (typeof value !== 'object' || value === null || Array.isArray(value)) return []
    if ('env' in value || 'file' in value || 'kept' in value || 'named' in value) return [{ path, place: value as KeyPlace }]
    return Object.entries(value).flatMap(([name, inner]) => look(inner, [...path, name]))
  }
  return look(connection, [])
}

const replaced = (value: unknown, by: (place: KeptPlace | NamedPlace) => unknown): unknown => {
  if (typeof value !== 'object' || value === null || Array.isArray(value)) return value
  if ('kept' in value || 'named' in value) return by(value as KeptPlace | NamedPlace)
  return Object.fromEntries(Object.entries(value).map(([name, inner]) => [name, replaced(inner, by)]))
}
/** Says whose secrets those are that are `stored` or a named one of the area. */
export const ofArea = (connection: ConnectionSettings, area: string, name: string): ConnectionSettings =>
  replaced(connection, (place): KeptPlace | NamedPlace => ('named' in place ? { area, named: place.named, by: name } : { area, kept: name, part: place.part })) as ConnectionSettings
/** As it is written, without whose they are. */
export const writtenOf = (connection: ConnectionSettings): JsonObject => replaced(connection, (place) => ('named' in place ? { named: place.named } : STORED)) as JsonObject
export type ConnectionKind = ConnectionSettings['kind']
/** A connection to models that write texts. */
export type WritingConnection = Exclude<ConnectionSettings, { kind: 'on-this-machine' }>
/** The kinds in which a maker that is ready to choose is asked. */
export type MakerConnection = Extract<ConnectionSettings, { kind: 'openai-compatible' | 'google-gemini' }>

/** The role of the model that makes vectors for the search by meaning. */
export const EMBEDDING_ROLE = 'embedding'
/** The role of the model that reads the best parts of a search once more, with the question, and says how well each answers it (KBS-4). */
export const SORTING_ROLE = 'search-sorting'
/** The role of the model that drafts an answer to search with (KBS-4). Without one, `main` does it. */
export const DRAFT_ROLE = 'search-draft'
/** What an area can have a model for although no agent of a package has the role. Neither of the first two writes a text. */
export const isRoleOfSearch = (role: string): boolean => role === EMBEDDING_ROLE || role === SORTING_ROLE
/** The role of the model that makes pictures for agents (FIL-6). A model with this role and without `pictures` writes texts, as that of any other role. */
export const PICTURE_ROLE = 'picture'
export const makesPictures = (role: string, choice: Pick<ModelChoice, 'pictures'> | null | undefined): boolean => role === PICTURE_ROLE && choice?.pictures !== undefined
/** Whether an agent, a step or a question can get its answers from the model of this role. */
export const writesTexts = (role: string, choice: Pick<ModelChoice, 'pictures'> | null | undefined): boolean => !isRoleOfSearch(role) && !makesPictures(role, choice)

/**
 * How a model on Google Vertex is asked: Google's own as `gemini`, and those of other makers each in the form of their maker, or as most of them,
 * in that of OpenAI's chat. A model without a maker is Google's, and so is one that the customer has trained there (`endpoints/…`).
 */
export type VertexForm = 'gemini' | 'messages' | 'raw_chat' | 'chat'
export function vertexModel(model: string): { form: VertexForm; maker: string; name: string } {
  const [, maker, name] = /^(?:projects\/[^/]+\/locations\/[^/]+\/)?publishers\/([^/]+)\/models\/(.+)$/.exec(model) ?? /^(?!projects\/|publishers\/|endpoints\/)([^/]+)\/(.+)$/.exec(model) ?? []
  if (maker === undefined || maker === 'google') return { form: 'gemini', maker: 'google', name: name ?? model }
  return { form: maker === 'anthropic' ? 'messages' : maker === 'mistralai' || maker === 'ai21' ? 'raw_chat' : 'chat', maker, name: name! }
}

/** Whose models answer at a connection, where that is one of the makers that are ready to choose. The address says it, and `maker` beside one that nobody knows. */
export function makerFor(connection: ConnectionSettings): MakerId | null {
  if (connection.kind === 'google-gemini') return 'google-gemini'
  if (connection.kind !== 'openai-compatible') return null
  return makerAt(connection.address)?.maker ?? (isMaker(connection.maker) ? connection.maker : null)
}

/** It is Claude, wherever it runs: one form for the requests, and the same limits. */
export const isClaude = (connection: Pick<ConnectionSettings, 'kind'> & { api?: string | undefined }, model: string): boolean =>
  connection.kind === 'anthropic' || (connection.kind === 'azure-openai' && connection.api === 'messages') || (connection.kind === 'google-vertex' && vertexModel(model).form === 'messages') || (connection.kind === 'amazon-bedrock' && /anthropic|claude/i.test(model))

/** Why an area without the part `models` cannot use this model: a way to it that came with that part. Null: it was always there. */
export function newWay(connection: ConnectionSettings, model: string): string | null {
  if (connection.kind === 'google-gemini') return 'is of the kind "google-gemini"'
  if (connection.kind === 'openai-compatible' && connection.maker !== undefined) return `names its maker, "${connection.maker}"`
  if (connection.kind === 'azure-openai' && connection.access !== undefined) return 'has a sign-in without a key'
  if (connection.kind === 'azure-openai' && connection.api !== undefined && connection.api !== 'responses') return `has the way "${connection.api}"`
  return connection.kind === 'google-vertex' && vertexModel(model).form !== 'gemini' ? 'leads to a model of another maker than Google' : null
}

const price = z.string({ error: 'write a price as text, such as "2.50"' }).refine(isDecimal, 'write a price such as "2.50"')
const rates = { input: price, output: price, cacheRead: price.optional(), cacheWrite: price.optional() }
const prices = z.strictObject({
  ...rates,
  /** For a thousand searches, where a model that sorts is paid for each of them. */
  searches: price.optional(),
  above: z.array(z.strictObject({ inputTokens: z.number().int().min(1), ...rates })).max(10).default([]),
})

const tokens = z.number().int().min(1).max(100_000_000)
/** What says which model it is, and what it costs and can. */
const whichModel = {
  connection: id,
  /** The name that is sent to the vendor: a model, a deployment, an ARN. */
  model: z.string().min(1).max(2048).refine(text => !hasControlCharacter(text) && text.trim() === text, 'use a name without spaces around it'),
  /** The vendor's usual name, when `model` is a name of the customer's own: finds the start prices and the sizes. */
  knownAs: z.string().min(1).max(200).optional(),
  /** In US dollars for one million tokens. Without it, the list that comes with the program gives a start. */
  prices: prices.optional(),
  contextTokens: tokens.optional(),
  maxOutputTokens: tokens.optional(),
  /** It takes pictures. Without it, the list that comes with the program says so, and for a model that is not there: no. */
  sees: z.boolean().optional(),
  /** The most tokens that its vendor counts for one picture, for the check of a budget. Without it, the highest number that vendors name. */
  pictureTokens: tokens.optional(),
}

/** Why the next model of a list steps in: those before it do not answer, their first word takes too long, or their vendor takes no more requests. */
export const STEP_IN_REASONS = ['away', 'slow', 'limit'] as const
export type StepInReason = (typeof STEP_IN_REASONS)[number]
/** With the first model of a role, a list has at most ten. */
export const MOST_NEXT_MODELS = 9
/** A model without a first word after so many seconds is too slow, when the settings say no other number. */
export const SLOW_AFTER_SECONDS = 30

const nextModel = z.strictObject({
  ...whichModel,
  /** For which of the reasons it steps in. Never because an answer is bad. */
  when: z.array(z.enum(STEP_IN_REASONS)).min(1, 'names no reason').refine(isWithoutTwice, 'names a reason twice').default([...STEP_IN_REASONS]),
})
export type NextModel = z.output<typeof nextModel>

/** How freely a model chooses its next word. No vendor takes more than 2. */
const temperature = z.number().min(0).max(2)
/** From how much of all likely words it chooses: 0.9 leaves out the least likely ones. */
const topP = z.number().min(0).max(1)
const range = (value: z.ZodNumber) => z.strictObject({ from: value, to: value }).refine(({ from, to }) => from <= to, 'begins above its end')

/** So sure the small model has to be that a request is easy or hard. */
export const SURE_FROM = 0.8
/** Of 100 tests, an agent may answer so many fewer right before its easy requests stay with the model of the role. */
export const MAY_FALL = 1
const LEVEL_MODELS = ['easy', 'hard', 'decides'] as const
export type LevelModel = (typeof LEVEL_MODELS)[number]

/** Requests go to a model by how hard they are (MDL-3). The model of the role itself is the one for everything that is not easy, and not hard. */
const levelsOfRole = z.strictObject({
  on: z.boolean().default(true),
  easy: z.strictObject(whichModel),
  /** For the hardest requests. Without it, they go to the model of the role. */
  hard: z.strictObject(whichModel).optional(),
  /** Says how hard a request is, when no rule does. Without it, the model for easy requests says it. */
  decides: z.strictObject(whichModel).optional(),
  sureFrom: z.number().min(0.5).max(1).default(SURE_FROM),
  mayFall: z.number().min(0).max(100).default(MAY_FALL),
  /** Agents whose requests all stay with the model of the role. */
  notFor: z.array(id).min(1, 'is empty').max(1_000).refine(isWithoutTwice, 'names an agent twice').optional(),
})
export type RoleLevels = z.output<typeof levelsOfRole>

/** So many pictures an agent can ask for at once. */
export const MOST_PICTURES_AT_ONCE = 4
export const PICTURE_QUALITIES = ['low', 'medium', 'high'] as const
/** Only for the role `picture`: what one picture costs, and how it is made. */
const picturesOfRole = z.strictObject({
  /** In US dollars, for one picture. The dearest one that this model makes with this quality: it counts for each picture, before and after it is made. */
  price,
  /** Without it, whatever the vendor takes by itself. */
  quality: z.enum(PICTURE_QUALITIES).optional(),
  mostAtOnce: z.number().int().min(1).max(MOST_PICTURES_AT_ONCE).default(MOST_PICTURES_AT_ONCE),
})
export type PicturesOfRole = z.output<typeof picturesOfRole>

/** Which model a role of an area has. */
export const modelChoice = z.strictObject({
  ...whichModel,
  thinking: z.enum(['off', 'low', 'medium', 'high']).default('off'),
  temperature: temperature.optional(),
  topP: topP.optional(),
  /** What the model thinks before it answers is kept with the run, as a text of its case. Without it, only how many tokens it was (SEE-1). */
  keepsThinking: z.boolean().optional(),
  /** What an agent may ask for in its package in place of the two above. Without it, whatever its model takes. */
  agentsMaySet: z.strictObject({ temperature: range(temperature).optional(), topP: range(topP).optional() }).optional(),
  /** The models that step in, in their order. They get the same thinking, temperature and top-p. */
  next: z.array(nextModel).min(1, 'is empty').max(MOST_NEXT_MODELS, `has more than ${MOST_NEXT_MODELS} models`).optional(),
  /** A model without a first word after so many seconds is too slow. */
  slowAfter: z.number().int().min(1).max(600).optional(),
  /** The models of easy and hard requests. They get the same thinking, temperature and top-p. */
  levels: levelsOfRole.optional(),
  /** For the role `embedding`: how many numbers a vector has. Without it, as many as the model gives by itself. */
  dimensions: z.number().int().min(64).max(3072).optional(),
  /** For the role `picture`: this model makes pictures, and writes no texts. */
  pictures: picturesOfRole.optional(),
})
export type ModelChoice = z.output<typeof modelChoice>

const roles = z.record(id, modelChoice)

export const SAME_RESERVE = 'the reserve is the same model on the same connection as main, so it would be down at the same time'
export const isSameReserve = ({ main, reserve }: Readonly<Record<string, ModelChoice>>): boolean =>
  main !== undefined && reserve !== undefined && main.connection === reserve.connection && main.model === reserve.model

const RATE = 'write what one unit is worth in US dollars as text, such as "1.08"'
const rate = z.string({ error: RATE }).regex(/^\d{1,6}(\.\d{1,9})?$/, RATE).refine(text => /[1-9]/.test(text), 'a currency is worth more than nothing')

export const modelSettings = z
  .strictObject({
    /** What one unit of a currency is worth in US dollars. A package may name its budgets in the customer's currency, and prices are in dollars. */
    exchangeRates: z.record(z.string().regex(/^[A-Z]{3}$/, 'use the three letters of a currency, such as EUR').refine(name => name !== 'USD', 'prices are in US dollars already'), rate).default({}),
    connections: z.record(id, connection),
    /** Area, then name: the connections that one area has alone, beside those above. */
    areaConnections: z
      .record(id, z.record(id, areaConnection))
      .transform(byArea => Object.fromEntries(Object.entries(byArea).map(([area, all]) => [area, Object.fromEntries(Object.entries(all).map(([name, one]) => [name, ofArea(one, area, name)]))])))
      .optional(),
    /** Area, then role. */
    areas: z.record(id, roles),
  })
  .superRefine((settings, context) => {
    for (const [area, all] of Object.entries(settings.areaConnections ?? {})) {
      for (const name of Object.keys(all)) if (Object.hasOwn(settings.connections, name)) context.addIssue({ code: 'custom', path: ['areaConnections', area, name], message: 'has the name of one of "models.connections", which every area has' })
    }
    for (const [area, byRole] of Object.entries(settings.areas)) {
      const connections = connectionsIn(settings, area)
      for (const [role, chosen] of Object.entries(byRole)) {
        for (const { path, message } of choiceProblems(role, connections, chosen)) context.addIssue({ code: 'custom', path: ['areas', area, role, ...path], message })
      }
      if (isSameReserve(byRole)) context.addIssue({ code: 'custom', path: ['areas', area, 'reserve'], message: SAME_RESERVE })
    }
  })
export type ModelSettings = z.output<typeof modelSettings>

/** All that the settings file names for an area. What its administrators have saved on a page comes on top. */
export const connectionsIn = ({ connections, areaConnections }: Pick<ModelSettings, 'connections' | 'areaConnections'>, area: string): ModelSettings['connections'] =>
  areaConnections && Object.hasOwn(areaConnections, area) ? { ...connections, ...areaConnections[area] } : connections

interface ChoiceProblem {
  path: Array<string | number>
  message: string
}

/** What is wrong with the models of a role beside the form of each field. `noConnection` says it for whoever does not see the settings file. */
export function choiceProblems(role: string, connections: ModelSettings['connections'], chosen: ModelChoice, noConnection = (name: string): string => `there is no connection "${name}"`): ChoiceProblem[] {
  const named = (name: string): ConnectionSettings | null => (Object.hasOwn(connections, name) ? connections[name]! : null)
  const first = named(chosen.connection)
  if (first === null) return [{ path: ['connection'], message: noConnection(chosen.connection) }]
  const problem = roleProblem(role, first, chosen)
  if (problem) return [{ path: problem.at.split('.'), message: problem.message }]
  const { next = [] } = chosen
  if (chosen.slowAfter !== undefined && next.length === 0) return [{ path: ['slowAfter'], message: 'says when the next model steps in, and "next" names none' }]
  const problems: ChoiceProblem[] = []
  const seen = new Set([JSON.stringify([chosen.connection, chosen.model])])
  for (const [index, one] of next.entries()) {
    const connection = named(one.connection)
    const name = JSON.stringify([one.connection, one.model])
    if (connection === null) problems.push({ path: ['next', index, 'connection'], message: noConnection(one.connection) })
    else {
      const wrong = writingProblem(connection, { ...chosen, ...one, dimensions: undefined })
      if (wrong) problems.push({ path: wrong.at === 'connection' ? ['next', index, 'connection'] : [wrong.at], message: wrong.at === 'connection' ? wrong.message : `${wrong.message}. The connection "${one.connection}" of "next" is one of them` })
    }
    if (seen.has(name)) problems.push({ path: ['next', index], message: 'is a model that stands before it already, so both would be down at the same time' })
    seen.add(name)
  }
  return [...problems, ...levelProblems(connections, chosen, noConnection)]
}

/** Each model of the levels that is named, with its name in the settings. */
export const modelsOfLevels = (levels: RoleLevels): Array<[LevelModel, NonNullable<RoleLevels[LevelModel]>]> =>
  LEVEL_MODELS.flatMap(name => (levels[name] ? [[name, levels[name]] satisfies [LevelModel, NonNullable<RoleLevels[LevelModel]>]] : []))

function levelProblems(connections: ModelSettings['connections'], chosen: ModelChoice, noConnection: (name: string) => string): ChoiceProblem[] {
  const { levels } = chosen
  if (!levels) return []
  return modelsOfLevels(levels).flatMap(([level, one]): ChoiceProblem[] => {
    if (!Object.hasOwn(connections, one.connection)) return [{ path: ['levels', level, 'connection'], message: noConnection(one.connection) }]
    if (level !== 'decides' && one.connection === chosen.connection && one.model === chosen.model) return [{ path: ['levels', level], message: 'is the model of the role itself' }]
    const wrong = writingProblem(connections[one.connection]!, { ...chosen, ...one, dimensions: undefined })
    if (!wrong) return []
    return [wrong.at === 'connection' ? { path: ['levels', level, 'connection'], message: wrong.message } : { path: [wrong.at], message: `${wrong.message}. The connection "${one.connection}" of "levels" is one of them` }]
  })
}

/** Why this model cannot have this role: one that makes vectors or sorts writes no texts, and the other way round. */
export const roleProblem = (role: string, connection: ConnectionSettings, chosen: ModelChoice): { at: string; message: string } | null =>
  chosen.pictures !== undefined ? pictureProblem(role, connection, chosen, chosen.pictures)
  : role !== SORTING_ROLE && chosen.prices?.searches !== undefined ? { at: 'prices.searches', message: `is for the role "${SORTING_ROLE}" alone` }
  : role === EMBEDDING_ROLE ? embeddingProblem(connection, chosen) : role === SORTING_ROLE ? sortingProblem(connection, chosen) : writingProblem(connection, chosen)

/** What only a model that writes has. */
const OF_WRITING = ['temperature', 'topP', 'keepsThinking', 'agentsMaySet', 'next', 'slowAfter', 'levels'] as const

function embeddingProblem(connection: ConnectionSettings, chosen: ModelChoice): { at: string; message: string } | null {
  const { model, dimensions } = chosen
  const { kind } = connection
  if (isClaude(connection, model) && kind !== 'amazon-bedrock') return { at: 'connection', message: 'Anthropic has no model that makes vectors. Take the one on this machine (kind: on-this-machine), or a model of another connection' }
  if (kind === 'google-gemini') return { at: 'connection', message: 'has only models that write texts here. For vectors take the one on this machine (kind: on-this-machine), or a model of another connection' }
  const other = OF_WRITING.find(name => chosen[name] !== undefined)
  // the vectors of two models cannot be compared, so none can step in for another one
  if (other) return { at: other, message: `is for models that write texts, and not for the role "${EMBEDDING_ROLE}"` }
  if (kind !== 'on-this-machine') return null
  if (model !== EMBEDDING_MODEL.name) return { at: 'model', message: `the model that runs on this machine is "${EMBEDDING_MODEL.name}"` }
  return dimensions === undefined ? null : { at: 'dimensions', message: 'the model on this machine has vectors of one length' }
}

/** The kinds of connections that have a model that sorts: `../search/vendor-sorting.ts` says how each is asked. */
const SORTING_KINDS: readonly ConnectionKind[] = ['on-this-machine', 'openai-compatible', 'amazon-bedrock']

function sortingProblem(connection: ConnectionSettings, chosen: ModelChoice): { at: string; message: string } | null {
  const { kind } = connection
  if (!SORTING_KINDS.includes(kind) || isClaude(connection, chosen.model)) {
    return { at: 'connection', message: 'has no model that sorts what a search has found. Take the one on this machine (kind: on-this-machine), one on a server of your own (kind: openai-compatible), or one in Amazon Bedrock' }
  }
  const other = ([...OF_WRITING, 'dimensions'] as const).find(name => chosen[name] !== undefined)
  if (other) return { at: other, message: `is not for the role "${SORTING_ROLE}": its model writes no texts and makes no vectors` }
  return kind === 'on-this-machine' && chosen.model !== RANKING_MODEL.name ? { at: 'model', message: `the model on this machine that sorts is "${RANKING_MODEL.name}"` } : null
}

/** The kinds of connections that have a model that makes pictures: `../pictures/vendors.ts` says how each is asked. */
const PICTURE_KINDS: readonly ConnectionKind[] = ['openai-compatible', 'google-vertex']

function pictureProblem(role: string, connection: ConnectionSettings, chosen: ModelChoice, { quality }: PicturesOfRole): { at: string; message: string } | null {
  if (role !== PICTURE_ROLE) return { at: 'pictures', message: `is for the role "${PICTURE_ROLE}" alone` }
  if (!PICTURE_KINDS.includes(connection.kind)) return { at: 'connection', message: 'has no model that makes pictures. Take one of OpenAI, or of a server that makes them in the same way (kind: openai-compatible), or one of Google (kind: google-vertex)' }
  if (connection.kind === 'google-vertex' && vertexModel(chosen.model).form !== 'gemini') return { at: 'model', message: 'is of another maker than Google. On Google Vertex, a model of Google makes the pictures, such as gemini-3.1-flash-image' }
  const other = ([...OF_WRITING, 'dimensions', 'contextTokens', 'maxOutputTokens', 'sees', 'pictureTokens'] as const).find(name => chosen[name] !== undefined)
  if (other) return { at: other, message: 'is for models that write texts, and this one makes pictures' }
  if (chosen.thinking !== 'off') return { at: 'thinking', message: 'is for models that write texts, and this one makes pictures' }
  if (chosen.prices) return { at: 'prices', message: 'is for tokens. What one picture costs stands in "pictures", as "price"' }
  return quality !== undefined && connection.kind === 'google-vertex' ? { at: 'pictures.quality', message: 'is for the models of OpenAI. Those of Google have none' } : null
}

function writingProblem(connection: ConnectionSettings, { model, dimensions, temperature: value }: Pick<ModelChoice, 'model' | 'dimensions' | 'temperature'>): { at: string; message: string } | null {
  const { kind } = connection
  const most = mostTemperature(connection, model)
  if (kind === 'on-this-machine') return { at: 'connection', message: `the models on this machine write no texts: they are for the roles "${EMBEDDING_ROLE}" and "${SORTING_ROLE}"` }
  // beyond 2 no kind takes it, and its form says so already
  if (value !== undefined && value > most && value <= 2) return { at: 'temperature', message: `is more than ${most}, the most that ${kind === 'anthropic' || kind === 'amazon-bedrock' ? `a connection of the kind ${kind}` : most === 1 && isClaude(connection, model) ? 'Claude' : makerOf(makerFor(connection)!).name} takes` }
  return dimensions === undefined ? null : { at: 'dimensions', message: `is for the role "${EMBEDDING_ROLE}" alone` }
}

/** The highest temperature that these take. The other makers take 0 to 2. */
const LESS_TEMPERATURE: Partial<Record<MakerId, number>> = { cohere: 1, mistral: 1.5 }
/** Claude and Amazon Bedrock take 0 to 1. */
export function mostTemperature(connection: ConnectionSettings, model: string): number {
  const maker = makerFor(connection)
  return connection.kind === 'amazon-bedrock' || isClaude(connection, model) ? 1 : ((maker && LESS_TEMPERATURE[maker]) ?? 2)
}

/** What only an area with the part `models` has: a list of models, those of easy and hard requests, and temperature and top-p. */
const PART_MODELS = ['next', 'slowAfter', 'temperature', 'topP', 'keepsThinking', 'agentsMaySet', 'levels'] as const

/**
 * The first thing of this role that came with the part `models`, for an area that has it off. `isFile`: a model of another maker at Google passed the
 * start of an older Runtime too, so it does not stop one now, and the call says it.
 */
export function partOfRole(connections: ModelSettings['connections'], chosen: ModelChoice, { isFile = false } = {}): ChoiceProblem | null {
  const field = PART_MODELS.find(name => chosen[name] !== undefined)
  if (field) return { path: [field], message: 'is a new part of the models' }
  const connection = Object.hasOwn(connections, chosen.connection) ? connections[chosen.connection]! : null
  const way = connection && !(isFile && connection.kind === 'google-vertex') ? newWay(connection, chosen.model) : null
  return way === null ? null : { path: ['connection'], message: `is "${chosen.connection}", which ${way}, a new part of the models` }
}

/** The labels that this connection lacks of those that are asked for. What stays on this machine goes to nobody, so it needs none. */
export const lacksLabels = ({ kind, labels: has }: Pick<ConnectionSettings, 'kind' | 'labels'>, asked: readonly string[] = []): string[] => (kind === 'on-this-machine' ? [] : asked.filter(label => !has.includes(label)))
export const labelsInWords = (labels: readonly string[]): string => `the label${labels.length === 1 ? '' : 's'} ${labels.map(label => `"${label}"`).join(', ')}`

/**
 * What the model of a role lacks of these labels. The first one of a list has to have them all: it does the work, and the tests of a release run
 * with it. The others only step in, and one that lacks a label is left out.
 */
export const lacksInRole = (connections: ModelSettings['connections'], { connection: name }: Pick<ModelChoice, 'connection'>, asked: readonly string[]): string[] =>
  Object.hasOwn(connections, name) ? lacksLabels(connections[name]!, asked) : [...asked]

/** With which values a model of this role works, as a test report names them: a change of one of them asks for new tests. */
export const reportValuesOf = ({ thinking, temperature, topP, agentsMaySet }: Pick<ModelChoice, 'thinking' | 'temperature' | 'topP' | 'agentsMaySet'>): ReportValues => ({
  thinking,
  ...(temperature !== undefined && { temperature }),
  ...(topP !== undefined && { top_p: topP }),
  ...(agentsMaySet && { agents_may_set: { ...(agentsMaySet.temperature && { temperature: agentsMaySet.temperature }), ...(agentsMaySet.topP && { top_p: agentsMaySet.topP }) } }),
})

/** The models of a role whose connections lack a label that the area asks for. */
export function labelProblems(connections: ModelSettings['connections'], chosen: ModelChoice, asked: readonly string[]): ChoiceProblem[] {
  const all: Array<{ name: string; path: ChoiceProblem['path'] }> = [
    { name: chosen.connection, path: ['connection'] },
    ...(chosen.next ?? []).map(({ connection: name }, at) => ({ name, path: ['next', at, 'connection'] })),
    ...(chosen.levels ? modelsOfLevels(chosen.levels).map(([level, { connection: name }]) => ({ name, path: ['levels', level, 'connection'] })) : []),
  ]
  return all.flatMap(({ name, path }) => {
    const lacks = Object.hasOwn(connections, name) ? lacksLabels(connections[name]!, asked) : []
    return lacks.length === 0 ? [] : [{ path, message: `is "${name}", which lacks ${labelsInWords(lacks)}. Each model of this area needs ${asked.length === 1 ? 'it' : 'them'} ("modelLabels")` }]
  })
}

export interface SettingsProblem {
  /** Such as `models.areas.finance.main.model`. */
  field: string
  message: string
}

export type SettingsReading = { ok: true; settings: ModelSettings } | { ok: false; problems: SettingsProblem[] }

export function readModelSettings(value: unknown, under = 'models'): SettingsReading {
  const result = modelSettings.safeParse(value, { reportInput: true })
  if (result.success) return { ok: true, settings: result.data }
  return { ok: false, problems: result.error.issues.flatMap(issue => problemsOf(issue, under)) }
}

/** What one unit of a currency is worth in US dollars, or null when nobody wrote it down. For `agentRequests` of the agent step. */
export const dollarsFor =
  ({ exchangeRates: rates }: Pick<ModelSettings, 'exchangeRates'>) =>
  (currency: string): string | null =>
    Object.hasOwn(rates, currency) ? rates[currency]! : null

/**
 * An unknown field is named itself, and not only the object that holds it. The issue must come from a reading with
 * `reportInput`, else a wrong value looks like a missing one. The value itself is never in the message.
 */
export function problemsOf(issue: z.core.$ZodIssue, under: string): SettingsProblem[] {
  const field = [under, ...issue.path.map(String)].join('.')
  if (issue.code === 'unrecognized_keys') {
    return issue.keys.map(key => ({ field: `${field}.${key}`, message: 'there is no such field' }))
  }
  if (issue.code === 'invalid_type' && issue.input === undefined && !issue.message.includes('{')) {
    return [{ field, message: 'is missing' }]
  }
  return [{ field, message: issue.message }]
}

/** The prices that the customer wrote down. A cached token without a price of its own costs as much as any other. */
export function ownPrices(chosen: ModelChoice): ModelPrices | null {
  if (!chosen.prices) return null
  const { above, searches: _, ...base } = chosen.prices
  const of = (from: { input: string; output: string; cacheRead?: string | undefined; cacheWrite?: string | undefined }) => ({
    input: from.input,
    output: from.output,
    cacheRead: from.cacheRead ?? from.input,
    cacheWrite: from.cacheWrite ?? from.input,
  })
  return { ...of(base), above: above.map(tier => ({ inputTokens: tier.inputTokens, ...of(tier) })), from: 'settings' }
}

function hasControlCharacter(text: string): boolean {
  for (let index = 0; index < text.length; index++) {
    const code = text.charCodeAt(index)
    if (code < 32 || code === 127) return true
  }
  return false
}
