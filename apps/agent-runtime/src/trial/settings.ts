/**
 * The settings of the Runtime of a trial (HST-1, docs/agents/trial-runtime.md). Nobody writes them: each trial gets these, and nothing on a page changes them.
 *
 * - **No system of a company**: every connection leads to a made-up system in the same machine, and one that has none there is left out. The new parts with which a page could add another one are off,
 *   nobody is administrator, and `network.only` refuses every host but Studio's, whatever a package or a setting says.
 * - **The strictest content rules**: a model reads no name, no address and no number of a person, and what looks like a hidden order waits for somebody.
 * - **What a release needs**: whoever sends one to the trial (releases.ts) needs nobody who sets something up. Its roles of people are everybody's here, and its models are those that there are.
 * - **Models only within the limit**: the calls go to Studio's address with a key of this machine alone. The limit is held there, and no key of a maker is here.
 */
import { CONTENT_HARMS, ORDER_MARKS, PERSONAL_SHAPES } from '@nexgile/agent-spec/content'
import { CONTENT_PLACES } from '@nexgile/agent-spec/content-rules'

export const TRIAL_AREA = 'trial'
/** The groups that the sign-in of a trial knows: everybody who may open it, and those who look after the Runtimes of the organisation. */
export const PEOPLE = 'people'
export const LEADS = 'leads'
/** Where Studio answers for the makers of the models. */
export const MODELS_PATH = '/api/v1/studio-trial-models'
/** The names of variables that only this program sets, for itself. */
export const ENV = { database: 'TRIAL_DATABASE_URL', owner: 'TRIAL_DATABASE_OWNER_URL', encryption: 'TRIAL_ENCRYPTION_KEY', client: 'TRIAL_SIGN_IN_SECRET', models: 'TRIAL_MODELS_KEY' } as const
export const CLIENT_ID = 'trial'

/** What the platform tells of a model: `main=claude-sonnet-5-6:2:10`, with what a million tokens cost in and out. */
export function modelsOf(text: string): Array<{ role: string; model: string; input: string; output: string }> {
  return text.split(',').map((one) => {
    const [, role, model, input, output] = /^([a-z0-9-]+)=(.+):([\d.]+):([\d.]+)$/.exec(one) ?? []
    if (!role || !model || !input || !output) throw new Error('NEXGILE_TRIAL_MODELS cannot be read')
    return { role, model, input, output }
  })
}

const all = <Name extends string, Value>(names: readonly Name[], value: Value) => Object.fromEntries(names.map((name) => [name, value])) as Record<Name, Value>

/** A person is hidden before a model reads of them, and comes back only for the made-up system. Numbers of an account or a passport do not even go there by themselves. */
export const STRICT_CONTENT = {
  places: {
    ...all(CONTENT_PLACES.filter((place) => place !== 'to_system'), { ...all(PERSONAL_SHAPES, 'hide'), secret: 'hide' }),
    to_system: { ...all(['card', 'iban', 'passport', 'national_id', 'tax_id', 'health_id', 'us_ssn', 'driving_licence'], 'ask'), secret: 'refuse' },
  },
  marks: all(ORDER_MARKS, 'approval'),
  outsideCheckFails: 'refuse',
  harm: { away: 'wait', places: { ...all(['input', 'from_outside'], all(CONTENT_HARMS, { medium: 'ask' })), to_system: all(CONTENT_HARMS, { low: 'ask', high: 'refuse' }) } },
} as const

export interface TrialPlace {
  /** Where people open it, `https://<label>.trials.example.com`. */
  address: string
  /** On this machine. */
  port: number
  studio: string
  models: string
}

/** What the releases need that were sent to this trial. */
export interface TrialHolds {
  /** Of the organisation: whose releases are taken. */
  keys: ReadonlyArray<{ name: string; publicKey: string }>
  /** To the made-up systems, by name. */
  connections: Readonly<Record<string, object>>
  /** Those that no made-up system stands behind. */
  leftOut: readonly string[]
  /** Of people, as the packages name them. */
  roles: readonly string[]
  /** Roles of models. */
  models: readonly string[]
  /** Parts of the Runtime. */
  features: readonly string[]
}

const FEATURES = ['chat', 'files', 'flows', 'hosted', 'runs']

/** The text of the settings file: JSON is YAML too. */
export function trialSettings({ address, port, studio, models }: TrialPlace, holds: TrialHolds): string {
  const known = modelsOf(models)
  const main = known.find(({ role }) => role === 'main') ?? known[0]!
  // a role that the platform has no model for is done by the usual one, except the reserve: the same model would be away at the same time, and the Runtime takes no such settings
  const roles = new Map([...holds.models.filter((role) => role !== 'reserve').map((role) => [role, main] as const), ...known.map((one) => [one.role, one] as const)])
  return JSON.stringify({
    address,
    listen: `127.0.0.1:${port}`,
    database: { url: { env: ENV.database }, ownerUrl: { env: ENV.owner } },
    objects: { folder: './objects' },
    encryptionKeys: [{ id: 'trial-1', key: { env: ENV.encryption } }],
    signIn: { issuer: `${address}/.nexgile/sign-in`, clientId: CLIENT_ID, clientSecret: { env: ENV.client } },
    network: { only: [new URL(studio).host, '127.0.0.1'], noProxy: ['127.0.0.1', 'localhost'] },
    models: {
      exchangeRates: { EUR: '1.10', GBP: '1.30', CHF: '1.15' },
      connections: { nexgile: { kind: 'anthropic', address: `${studio}${MODELS_PATH}`, key: { env: ENV.models } } },
      areas: { [TRIAL_AREA]: Object.fromEntries([...roles].map(([role, { model, input, output }]) => [role, { connection: 'nexgile', model, prices: { input, output } }])) },
    },
    studio: { address: studio, orders: ['releases', 'try'] },
    ...(holds.keys.length > 0 && { releases: { keys: holds.keys } }),
    areas: {
      [TRIAL_AREA]: {
        name: 'Trial',
        timeZone: 'Europe/Berlin',
        forTests: true,
        features: [...new Set([...FEATURES, ...holds.features])].sort(),
        content: STRICT_CONTENT,
        connections: holds.connections,
        connectionsLeftOut: holds.leftOut,
        roles: {
          ...Object.fromEntries(holds.roles.map((role) => [role, { groups: [PEOPLE] }])),
          // a group that the sign-in never names
          administrator: { groups: ['nobody'] },
          operator: { groups: [LEADS] },
          builder: { groups: [PEOPLE] },
          approver: { groups: [PEOPLE] },
          auditor: { groups: [PEOPLE] },
        },
      },
    },
  }, null, 2)
}
