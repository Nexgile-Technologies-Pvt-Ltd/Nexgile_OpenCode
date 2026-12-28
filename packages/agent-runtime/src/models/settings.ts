/**
 * The settings of the models: which connections a Runtime has, and which model each area uses for the roles that a
 * package names (`main`, `reserve`, `judge`), with those that step in when it does not answer. They hold the names of
 * variables and files, never a key.
 *
 * `readModelSettings` gives all problems at once, each with the name of its field.
 */
import type { ReportValues } from '@nexgile/agent-spec/test-report'
import { EMBEDDING_MODEL } from '@nexgile/text-vectors/model'
import { z } from 'zod'
import { isDecimal } from './decimal.ts'
import type { ModelPrices } from './prices.ts'
import { keyPlace } from '../secrets/places.ts'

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

const connection = z.discriminatedUnion(
  'kind',
  [
    z.strictObject({
      kind: z.literal('openai-compatible'),
      address,
      key: z.union([keyPlace, z.literal('none')], { error: 'use { env: NAME }, { file: /path }, or none for a server that asks for no key' }),
      /** `chat` is /chat/completions, which every such server has. `responses` is /responses. */
      api: z.enum(['chat', 'responses']).default('chat'),
      ...common,
    }),
    z.strictObject({ kind: z.literal('anthropic'), address: address.default('https://api.anthropic.com'), key: keyPlace, ...common }),
    z.strictObject({ kind: z.literal('azure-openai'), address, key: keyPlace, apiVersion: z.string().min(1).max(40).default('v1'), ...common }),
    z.strictObject({
      kind: z.literal('amazon-bedrock'),
      region: z.string().regex(/^[a-z]{2}(-[a-z]+)+-\d$/, 'use the name of an AWS region, such as eu-central-1'),
      /** Only for a private endpoint; else the region says it. */
      address: address.optional(),
      /** `machine`: what the machine has already, such as the role of its container. Nothing is stored. */
      access: z.union(
        [
          z.literal('machine'),
          z.strictObject({ key: keyPlace }),
          z.strictObject({ accessKeyId: keyPlace, secretAccessKey: keyPlace, sessionToken: keyPlace.optional() }),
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
      access: z.union([z.literal('machine'), z.strictObject({ serviceAccount: keyPlace })], {
        error: 'use machine, or { serviceAccount: … } for the JSON key of a service account',
      }),
      ...common,
    }),
    /** The model for the search by meaning that comes with the Runtime (docs/agents/search.md). It writes no texts, and nothing leaves the machine. */
    z.strictObject({
      kind: z.literal('on-this-machine'),
      /** Where its files are. In the image that is built with them: /app/models/granite. */
      folder: z.string().min(1).max(4096),
      /** Processes that read documents side by side, each on one processor. Without it, as many as there is room for, at most 4. */
      processes: z.number().int().min(1).max(64).optional(),
      labels,
    }),
  ],
  { error: 'use one of the kinds openai-compatible, anthropic, azure-openai, amazon-bedrock, google-vertex and on-this-machine' },
)
export type ConnectionSettings = z.output<typeof connection>
export type ConnectionKind = ConnectionSettings['kind']
/** A connection to models that write texts. */
export type WritingConnection = Exclude<ConnectionSettings, { kind: 'on-this-machine' }>

/** The role of the model that makes vectors for the search by meaning. */
export const EMBEDDING_ROLE = 'embedding'

const price = z.string({ error: 'write a price as text, such as "2.50"' }).refine(isDecimal, 'write a price such as "2.50"')
const rates = { input: price, output: price, cacheRead: price.optional(), cacheWrite: price.optional() }
const prices = z.strictObject({
  ...rates,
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

/** Which model a role of an area has. */
export const modelChoice = z.strictObject({
  ...whichModel,
  thinking: z.enum(['off', 'low', 'medium', 'high']).default('off'),
  temperature: temperature.optional(),
  topP: topP.optional(),
  /** What an agent may ask for in its package in place of the two above. Without it, whatever its model takes. */
  agentsMaySet: z.strictObject({ temperature: range(temperature).optional(), topP: range(topP).optional() }).optional(),
  /** The models that step in, in their order. They get the same thinking, temperature and top-p. */
  next: z.array(nextModel).min(1, 'is empty').max(MOST_NEXT_MODELS, `has more than ${MOST_NEXT_MODELS} models`).optional(),
  /** A model without a first word after so many seconds is too slow. */
  slowAfter: z.number().int().min(1).max(600).optional(),
  /** For the role `embedding`: how many numbers a vector has. Without it, as many as the model gives by itself. */
  dimensions: z.number().int().min(64).max(3072).optional(),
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
    /** Area, then role. */
    areas: z.record(id, roles),
  })
  .superRefine((settings, context) => {
    for (const [area, byRole] of Object.entries(settings.areas)) {
      for (const [role, chosen] of Object.entries(byRole)) {
        for (const { path, message } of choiceProblems(role, settings.connections, chosen)) context.addIssue({ code: 'custom', path: ['areas', area, role, ...path], message })
      }
      if (isSameReserve(byRole)) context.addIssue({ code: 'custom', path: ['areas', area, 'reserve'], message: SAME_RESERVE })
    }
  })
export type ModelSettings = z.output<typeof modelSettings>

interface ChoiceProblem {
  path: Array<string | number>
  message: string
}

/** What is wrong with the models of a role beside the form of each field. `noConnection` says it for whoever does not see the settings file. */
export function choiceProblems(role: string, connections: ModelSettings['connections'], chosen: ModelChoice, noConnection = (name: string): string => `there is no connection "${name}"`): ChoiceProblem[] {
  const kindOf = (name: string): ConnectionKind | null => (Object.hasOwn(connections, name) ? connections[name]!.kind : null)
  const first = kindOf(chosen.connection)
  if (first === null) return [{ path: ['connection'], message: noConnection(chosen.connection) }]
  const problem = roleProblem(role, first, chosen)
  if (problem) return [{ path: [problem.at], message: problem.message }]
  const { next = [] } = chosen
  if (chosen.slowAfter !== undefined && next.length === 0) return [{ path: ['slowAfter'], message: 'says when the next model steps in, and "next" names none' }]
  const problems: ChoiceProblem[] = []
  const seen = new Set([JSON.stringify([chosen.connection, chosen.model])])
  for (const [index, one] of next.entries()) {
    const kind = kindOf(one.connection)
    const name = JSON.stringify([one.connection, one.model])
    if (kind === null) problems.push({ path: ['next', index, 'connection'], message: noConnection(one.connection) })
    else {
      const wrong = writingProblem(kind, { ...chosen, ...one, dimensions: undefined })
      if (wrong) problems.push({ path: wrong.at === 'connection' ? ['next', index, 'connection'] : [wrong.at], message: wrong.at === 'connection' ? wrong.message : `${wrong.message}. The connection "${one.connection}" of "next" is one of them` })
    }
    if (seen.has(name)) problems.push({ path: ['next', index], message: 'is a model that stands before it already, so both would be down at the same time' })
    seen.add(name)
  }
  return problems
}

/** Why this model cannot have this role: one that makes vectors writes no texts, and the other way round. */
export const roleProblem = (role: string, kind: ConnectionKind, chosen: ModelChoice): { at: string; message: string } | null => (role === EMBEDDING_ROLE ? embeddingProblem(kind, chosen) : writingProblem(kind, chosen))

/** What only a model that writes has. */
const OF_WRITING = ['temperature', 'topP', 'agentsMaySet', 'next', 'slowAfter'] as const

function embeddingProblem(kind: ConnectionKind, chosen: ModelChoice): { at: string; message: string } | null {
  const { model, dimensions } = chosen
  if (kind === 'anthropic') return { at: 'connection', message: 'Anthropic has no model that makes vectors. Take the one on this machine (kind: on-this-machine), or a model of another connection' }
  const other = OF_WRITING.find(name => chosen[name] !== undefined)
  // the vectors of two models cannot be compared, so none can step in for another one
  if (other) return { at: other, message: `is for models that write texts, and not for the role "${EMBEDDING_ROLE}"` }
  if (kind !== 'on-this-machine') return null
  if (model !== EMBEDDING_MODEL.name) return { at: 'model', message: `the model that runs on this machine is "${EMBEDDING_MODEL.name}"` }
  return dimensions === undefined ? null : { at: 'dimensions', message: 'the model on this machine has vectors of one length' }
}

function writingProblem(kind: ConnectionKind, { dimensions, temperature: value }: Pick<ModelChoice, 'dimensions' | 'temperature'>): { at: string; message: string } | null {
  if (kind === 'on-this-machine') return { at: 'connection', message: `the model on this machine makes vectors and writes no texts: it is for the role "${EMBEDDING_ROLE}"` }
  // beyond 2 no kind takes it, and its form says so already
  if (value !== undefined && value > mostTemperature(kind) && value <= 2) return { at: 'temperature', message: `is more than ${mostTemperature(kind)}, the most that a connection of the kind ${kind} takes` }
  return dimensions === undefined ? null : { at: 'dimensions', message: `is for the role "${EMBEDDING_ROLE}" alone` }
}

/** Anthropic and Amazon Bedrock take 0 to 1, the others 0 to 2. */
export const mostTemperature = (kind: ConnectionKind): number => (kind === 'anthropic' || kind === 'amazon-bedrock' ? 1 : 2)

/** What only an area with the part `models` has: a list of models, and temperature and top-p. */
export const PART_MODELS = ['next', 'slowAfter', 'temperature', 'topP', 'agentsMaySet'] as const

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
  return [chosen, ...(chosen.next ?? [])].flatMap(({ connection: name }, at) => {
    const lacks = Object.hasOwn(connections, name) ? lacksLabels(connections[name]!, asked) : []
    return lacks.length === 0 ? [] : [{ path: at === 0 ? ['connection'] : ['next', at - 1, 'connection'], message: `is "${name}", which lacks ${labelsInWords(lacks)}. Each model of this area needs ${asked.length === 1 ? 'it' : 'them'} ("modelLabels")` }]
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
  const { above, ...base } = chosen.prices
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
