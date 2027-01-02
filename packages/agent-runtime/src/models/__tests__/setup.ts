/** A model client on made-up vendors, for the tests of this folder. */
import { generateKeyPairSync } from 'node:crypto'
import type { Clock, ModelRequest, Stop, StopQuestion } from '../../contracts/index.ts'
import type { MadeUpVendors } from '../../testing/vendors.ts'
import { createModelClient, readModelSettings, type ModelClientParts, type ModelNotice, type ModelSettings } from '../index.ts'
import { localSecrets } from '../../secrets/local.ts'

/** Every made-up key holds this text. No output may. */
export const MARKER = 'MARKER-5f1e9c'

export const KINDS = ['chat', 'responses', 'anthropic', 'azure', 'azure-token', 'azure-chat', 'azure-claude', 'bedrock', 'bedrock-keys', 'vertex', 'vertex-claude', 'vertex-mistral', 'vertex-llama'] as const
export type Kind = (typeof KINDS)[number]

/** At Google, the maker of a model stands in its name, and says which form its requests have. */
export const modelAt = (kind: string, name = 'made-up-1'): string => {
  const maker = { 'vertex-claude': 'anthropic', 'vertex-mistral': 'mistralai', 'vertex-llama': 'meta' }[kind]
  return maker === undefined ? name : `${maker}/${name}`
}
export const isClaudeKind = (kind: string): boolean => kind === 'anthropic' || kind.endsWith('-claude')

const googleKey = generateKeyPairSync('rsa', { modulusLength: 2048, privateKeyEncoding: { type: 'pkcs8', format: 'pem' }, publicKeyEncoding: { type: 'spki', format: 'pem' } })

/** The second line of the made-up private key, which no way of writing line feeds changes. */
export const KEY_LINE = googleKey.privateKey.split('\n')[2]!

export function madeUpEnv(vendors: MadeUpVendors): Record<string, string> {
  return {
    CHAT_KEY: `sk-${MARKER}-chat`,
    CLAUDE_KEY: `sk-ant-${MARKER}-claude`,
    AZURE_KEY: `${MARKER}-azure`,
    AZURE_SECRET: `${MARKER}-client`,
    BEDROCK_KEY: `${MARKER}-bedrock`,
    AWS_ID: `AKIA${MARKER}`,
    AWS_SECRET: `${MARKER}/aws+secret=`,
    GOOGLE_ACCOUNT: JSON.stringify({
      client_email: 'runtime@example.test',
      private_key_id: `${MARKER}-id`,
      private_key: googleKey.privateKey,
      token_uri: `${vendors.address}/token`,
    }),
  }
}

export function connections(vendors: MadeUpVendors): Record<Kind, Record<string, unknown>> {
  const { address } = vendors
  const google = { kind: 'google-vertex', project: 'made-up-project', location: 'europe-west4', address, access: { serviceAccount: { env: 'GOOGLE_ACCOUNT' } } }
  return {
    chat: { kind: 'openai-compatible', address: `${address}/v1`, key: { env: 'CHAT_KEY' } },
    responses: { kind: 'openai-compatible', address: `${address}/v1`, api: 'responses', key: { env: 'CHAT_KEY' } },
    anthropic: { kind: 'anthropic', address, key: { env: 'CLAUDE_KEY' } },
    azure: { kind: 'azure-openai', address: `${address}/openai/v1`, key: { env: 'AZURE_KEY' } },
    'azure-token': { kind: 'azure-openai', address, access: { tenant: 'made-up-tenant', clientId: 'made-up-client', secret: { env: 'AZURE_SECRET' } }, signInAddress: `${address}/token` },
    'azure-chat': { kind: 'azure-openai', address, api: 'chat', key: { env: 'AZURE_KEY' } },
    'azure-claude': { kind: 'azure-openai', address: `${address}/anthropic`, api: 'messages', key: { env: 'AZURE_KEY' } },
    bedrock: { kind: 'amazon-bedrock', region: 'eu-central-1', address, access: { key: { env: 'BEDROCK_KEY' } } },
    'bedrock-keys': { kind: 'amazon-bedrock', region: 'eu-central-1', address, access: { accessKeyId: { env: 'AWS_ID' }, secretAccessKey: { env: 'AWS_SECRET' } } },
    vertex: google,
    'vertex-claude': google,
    'vertex-mistral': google,
    'vertex-llama': google,
  }
}

export const PRICES = { input: '3.00', output: '15.00', cacheRead: '0.30', cacheWrite: '3.75' }

export function settingsOf(vendors: MadeUpVendors, roles: Record<string, Record<string, unknown>>, more: Record<string, Record<string, unknown>> = {}): ModelSettings {
  const all: Record<string, Record<string, unknown>> = { ...connections(vendors), ...more }
  const used = Object.fromEntries(Object.values(roles).map(role => [role.connection as string, all[role.connection as string]]))
  const reading = readModelSettings({ connections: used, areas: { finance: roles } })
  if (!reading.ok) throw new Error(JSON.stringify(reading.problems))
  return reading.settings
}

/** A clock that does not wait: it notes how long somebody wanted to. */
export function quickClock(start = Date.parse('2027-01-31T09:30:00.000Z')): Clock & { waits: number[] } {
  let now = start
  const waits: number[] = []
  return {
    waits,
    now: () => new Date(now),
    async waitUntil(time, signal) {
      signal?.throwIfAborted()
      waits.push(time.getTime() - now)
      now = Math.max(now, time.getTime())
    },
  }
}

export interface Made {
  client: ReturnType<typeof createModelClient>
  notices: ModelNotice[]
  clock: ReturnType<typeof quickClock>
  env: Record<string, string>
}

export function makeClient(
  vendors: MadeUpVendors,
  settings: ModelSettings | (() => ModelSettings),
  more: { counts?: ModelClientParts['counts']; reserveTested?: ModelClientParts['reserveTested']; levelsTested?: ModelClientParts['levelsTested']; stop?: (question: StopQuestion) => Stop | null } & Partial<Pick<ModelClientParts, 'isOver' | 'secrets' | 'network' | 'tell' | 'stops' | 'states' | 'azure' | 'hasNewWays' | 'measures' | 'refuses' | 'classes' | 'staysAtItsAddress'>> & { clock?: ReturnType<typeof quickClock> } = {},
): Made {
  const notices: ModelNotice[] = []
  const clock = more.clock ?? quickClock()
  const env = madeUpEnv(vendors)
  const client = createModelClient({
    settings: typeof settings === 'function' ? settings : () => settings,
    secrets: more.secrets ?? localSecrets(env),
    network: more.network ?? { fetch: (input, init) => fetch(input, init), secrets: [] },
    reserveTested: more.reserveTested ?? (async () => false),
    ...(more.levelsTested && { levelsTested: more.levelsTested }),
    stops: more.stops ?? { covering: async question => more.stop?.(question) ?? null },
    tell: more.tell ?? (async notice => void notices.push(notice)),
    clock,
    random: () => 0.5,
    ...(more.isOver && { isOver: more.isOver }),
    ...(more.counts && { counts: more.counts }),
    ...(more.states && { states: more.states }),
    ...(more.azure && { azure: more.azure }),
    ...(more.hasNewWays && { hasNewWays: more.hasNewWays }),
    ...(more.measures && { measures: more.measures }),
    ...(more.refuses && { refuses: more.refuses }),
    ...(more.classes && { classes: more.classes }),
    ...(more.staysAtItsAddress && { staysAtItsAddress: more.staysAtItsAddress }),
  })
  return { client, notices, clock, env }
}

export const request = (more: Partial<ModelRequest> = {}): ModelRequest => ({
  areaId: 'finance',
  releaseDigest: 'sha256:made-up',
  role: 'main',
  instructions: 'You answer in one sentence.',
  messages: [{ role: 'user', text: 'Say hello.' }],
  tools: [],
  maxOutputTokens: 1_000,
  ...more,
})

export const REFUND_TOOL: ModelRequest['tools'][number] = {
  name: 'get-invoice',
  description: 'Reads one invoice.',
  input: { type: 'object', properties: { invoiceId: { type: 'string' } }, required: ['invoiceId'] },
}
