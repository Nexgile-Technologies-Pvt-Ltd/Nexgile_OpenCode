/**
 * The settings of the models: which connections a Runtime has, and which model each area uses for the roles that a
 * package names (`main`, `reserve`, `judge`). They hold the names of variables and files, never a key.
 *
 * `readModelSettings` gives all problems at once, each with the name of its field.
 */
import { z } from 'zod'
import { isDecimal } from './decimal.ts'
import type { ModelPrices } from './prices.ts'

const ID = /^[a-z0-9][a-z0-9-]{0,63}$/
const id = z.string().regex(ID, 'use small letters, digits and "-", at most 64 characters')

/** Where a key lies. A stored secret (GTW-7) becomes a third form. */
export type KeyPlace = { variable: string } | { file: string }
const keyPlace = z.union(
  [
    z.strictObject({ variable: z.string().regex(/^[A-Za-z_][A-Za-z0-9_]{0,199}$/, 'use the name of an environment variable') }),
    z.strictObject({ file: z.string().min(1).max(4096) }),
  ],
  { error: 'say where the key lies: { variable: NAME } or { file: /path }. Never write a key into the settings' },
)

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
  first_answer_within: seconds.default(120),
  next_piece_within: seconds.default(120),
}

const connection = z.discriminatedUnion(
  'kind',
  [
    z.strictObject({
      kind: z.literal('openai-compatible'),
      address,
      key: z.union([keyPlace, z.literal('none')], { error: 'use { variable: NAME }, { file: /path }, or none for a server that asks for no key' }),
      /** `chat` is /chat/completions, which every such server has. `responses` is /responses. */
      api: z.enum(['chat', 'responses']).default('chat'),
      ...common,
    }),
    z.strictObject({ kind: z.literal('anthropic'), address: address.default('https://api.anthropic.com'), key: keyPlace, ...common }),
    z.strictObject({ kind: z.literal('azure-openai'), address, key: keyPlace, api_version: z.string().min(1).max(40).default('v1'), ...common }),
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
          z.strictObject({ access_key_id: keyPlace, secret_access_key: keyPlace, session_token: keyPlace.optional() }),
        ],
        { error: 'use machine, { key: … } for a Bedrock key, or { access_key_id: …, secret_access_key: … }' },
      ),
      ...common,
    }),
    z.strictObject({
      kind: z.literal('google-vertex'),
      project: z.string().regex(/^[a-z][a-z0-9.:-]{3,99}$/, 'use the id of a Google Cloud project'),
      location: z.string().regex(/^[a-z]+(-[a-z]+\d+)?$/, 'use a Google Cloud location, such as europe-west4 or global'),
      address: address.optional(),
      access: z.union([z.literal('machine'), z.strictObject({ service_account: keyPlace })], {
        error: 'use machine, or { service_account: … } for the JSON key of a service account',
      }),
      ...common,
    }),
  ],
  { error: 'use one of the kinds openai-compatible, anthropic, azure-openai, amazon-bedrock and google-vertex' },
)
export type ConnectionSettings = z.output<typeof connection>
export type ConnectionKind = ConnectionSettings['kind']

const price = z.string({ error: 'write a price as text, such as "2.50"' }).refine(isDecimal, 'write a price such as "2.50"')
const rates = { input: price, output: price, cache_read: price.optional(), cache_write: price.optional() }
const prices = z.strictObject({
  ...rates,
  above: z.array(z.strictObject({ input_tokens: z.number().int().min(1), ...rates })).max(10).default([]),
})

const tokens = z.number().int().min(1).max(100_000_000)
const choice = z.strictObject({
  connection: id,
  /** The name that is sent to the vendor: a model, a deployment, an ARN. */
  model: z.string().min(1).max(2048).refine(text => !hasControlCharacter(text) && text.trim() === text, 'use a name without spaces around it'),
  /** The vendor's usual name, when `model` is a name of the customer's own: finds the start prices and the sizes. */
  known_as: z.string().min(1).max(200).optional(),
  /** In US dollars for one million tokens. Without it, the list that comes with the program gives a start. */
  prices: prices.optional(),
  context_tokens: tokens.optional(),
  max_output_tokens: tokens.optional(),
  thinking: z.enum(['off', 'low', 'medium', 'high']).default('off'),
})
export type ModelChoice = z.output<typeof choice>

const roles = z.record(id, choice)

const RATE = 'write what one unit is worth in US dollars as text, such as "1.08"'
const rate = z.string({ error: RATE }).regex(/^\d{1,6}(\.\d{1,9})?$/, RATE).refine(text => /[1-9]/.test(text), 'a currency is worth more than nothing')

const modelSettings = z
  .strictObject({
    /** What one unit of a currency is worth in US dollars. A package may name its budgets in the customer's currency, and prices are in dollars. */
    exchange_rates: z.record(z.string().regex(/^[A-Z]{3}$/, 'use the three letters of a currency, such as EUR').refine(name => name !== 'USD', 'prices are in US dollars already'), rate).default({}),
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
        }
      }
      const { main, reserve } = byRole
      if (main && reserve && main.connection === reserve.connection && main.model === reserve.model) {
        context.addIssue({
          code: 'custom',
          path: ['areas', area, 'reserve'],
          message: 'the reserve is the same model on the same connection as main, so it would be down at the same time',
        })
      }
    }
  })
export type ModelSettings = z.output<typeof modelSettings>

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
  ({ exchange_rates: rates }: Pick<ModelSettings, 'exchange_rates'>) =>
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
  const of = (from: { input: string; output: string; cache_read?: string | undefined; cache_write?: string | undefined }) => ({
    input: from.input,
    output: from.output,
    cacheRead: from.cache_read ?? from.input,
    cacheWrite: from.cache_write ?? from.input,
  })
  return { ...of(base), above: above.map(tier => ({ inputTokens: tier.input_tokens, ...of(tier) })), from: 'settings' }
}

function hasControlCharacter(text: string): boolean {
  for (let index = 0; index < text.length; index++) {
    const code = text.charCodeAt(index)
    if (code < 32 || code === 127) return true
  }
  return false
}
