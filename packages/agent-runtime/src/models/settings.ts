/**
 * The settings of the models: which connections a Runtime has, and which model each area uses for the roles that a
 * package names (`main`, `reserve`, `judge`). They hold the names of variables and files, never a key.
 *
 * `readModelSettings` gives all problems at once, each with the name of its field.
 */
import { EMBEDDING_MODEL } from '@nexgile/text-vectors/model'
import { z } from 'zod'
import { isDecimal } from './decimal.ts'
import type { ModelPrices } from './prices.ts'
import { keyPlace } from '../secrets/places.ts'

export type { KeyPlace } from '../secrets/places.ts'

const ID = /^[a-z0-9][a-z0-9-]{0,63}$/
const id = z.string().regex(ID, 'use small letters, digits and "-", at most 64 characters')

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
const common = {
  /** Seconds until the first piece of an answer, and between two pieces. */
  firstAnswerWithin: seconds.default(120),
  nextPieceWithin: seconds.default(120),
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
/** Which model a role of an area has. */
export const modelChoice = z.strictObject({
  connection: id,
  /** The name that is sent to the vendor: a model, a deployment, an ARN. */
  model: z.string().min(1).max(2048).refine(text => !hasControlCharacter(text) && text.trim() === text, 'use a name without spaces around it'),
  /** The vendor's usual name, when `model` is a name of the customer's own: finds the start prices and the sizes. */
  knownAs: z.string().min(1).max(200).optional(),
  /** In US dollars for one million tokens. Without it, the list that comes with the program gives a start. */
  prices: prices.optional(),
  contextTokens: tokens.optional(),
  maxOutputTokens: tokens.optional(),
  thinking: z.enum(['off', 'low', 'medium', 'high']).default('off'),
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
        if (!Object.hasOwn(settings.connections, chosen.connection)) {
          context.addIssue({
            code: 'custom',
            path: ['areas', area, role, 'connection'],
            message: `there is no connection "${chosen.connection}"`,
          })
          continue
        }
        const problem = roleProblem(role, settings.connections[chosen.connection]!.kind, chosen)
        if (problem) context.addIssue({ code: 'custom', path: ['areas', area, role, problem.at], message: problem.message })
      }
      if (isSameReserve(byRole)) context.addIssue({ code: 'custom', path: ['areas', area, 'reserve'], message: SAME_RESERVE })
    }
  })
export type ModelSettings = z.output<typeof modelSettings>

/** Why this model cannot have this role: one that makes vectors writes no texts, and the other way round. */
export const roleProblem = (role: string, kind: ConnectionKind, chosen: ModelChoice): { at: string; message: string } | null => (role === EMBEDDING_ROLE ? embeddingProblem(kind, chosen) : writingProblem(kind, chosen))

function embeddingProblem(kind: ConnectionKind, { model, dimensions }: ModelChoice): { at: string; message: string } | null {
  if (kind === 'anthropic') return { at: 'connection', message: 'Anthropic has no model that makes vectors. Take the one on this machine (kind: on-this-machine), or a model of another connection' }
  if (kind !== 'on-this-machine') return null
  if (model !== EMBEDDING_MODEL.name) return { at: 'model', message: `the model that runs on this machine is "${EMBEDDING_MODEL.name}"` }
  return dimensions === undefined ? null : { at: 'dimensions', message: 'the model on this machine has vectors of one length' }
}

function writingProblem(kind: ConnectionKind, { dimensions }: ModelChoice): { at: string; message: string } | null {
  if (kind === 'on-this-machine') return { at: 'connection', message: `the model on this machine makes vectors and writes no texts: it is for the role "${EMBEDDING_ROLE}"` }
  return dimensions === undefined ? null : { at: 'dimensions', message: `is for the role "${EMBEDDING_ROLE}" alone` }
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
