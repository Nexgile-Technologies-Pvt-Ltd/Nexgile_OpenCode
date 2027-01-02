/**
 * What the machine of a hosted Runtime is told (RDY-6), and the first settings of the customer's part. `Spec` of apps/agent-runtime/src/hosted/settings.ts is the other end, and infra/tests/hosted-spec.test.ts
 * holds both together.
 */
import type { StudioHostedOrder } from '@nexgile/platform-client'
import type { Access } from './aws.ts'
import { bucketOf } from './buckets.ts'
import type { CopiesPlace } from './copies/place.ts'
import type { HostedCopyKeys, HostedSecrets } from './keys.ts'
import type { HostedRegion } from './settings.ts'
import type { FormerSignIn, HostedRow } from './store.ts'

/** What an OpenID Connect service is asked for when it did not say what it knows. */
const USUAL_SCOPES = ['openid', 'profile', 'email']

export interface HostedSpec {
  generation: number
  isPaused: boolean
  address: string
  seed: string
  encryptionKeys: Array<{ id: string; key: string }>
  bucket: HostedBucketAt | null
  signIn: { issuer: string; clientId: string; clientSecret: string | null; groupsClaim: string; scopes: string[]; trustAddresses: boolean; formerly: FormerSignIn[] | null } | null
  studio: { address: string; code: string | null; keys: Array<{ name: string; publicKey: string }> }
  settings: string
  secrets: Record<string, string>
  /** Where its copies lie, and the keys that open them (RDY-7). The first one seals what is new. Null: there are none. */
  copies: { place: HostedCopiesAt; keys: Array<{ id: string; key: string }> } | null
  /** What lies on the volume when the machine begins with it. `there`: a database, and when it is gone, the machine says so and makes no other one. */
  begin: HostedBegin
  /** `look` and `try`: a machine beside the one that works, with a database that was brought back. */
  use: 'work' | 'look' | 'try'
  /** Where the sign-in service sends people back, when it does not know the address of this machine. */
  signInBack: string | null
}
export interface HostedBucketAt {
  endpoint: string
  region: string
  name: string
  accessKeyId: string
  secretAccessKey: string
}
export type HostedCopiesAt = { bucket: HostedBucketAt } | { folder: string }
/** `id`: of the restore. `base`: the whole copy from which it begins. `point`: the one whose point it is, when that is a later one. */
export interface BeginCopy {
  id: string
  base: string
  point: string
  to: { kind: 'point' } | { kind: 'end' } | { kind: 'at'; at: string }
}
export type HostedBegin = { kind: 'new' } | { kind: 'there' } | ({ kind: 'copy' } & BeginCopy)

export interface SpecOf {
  address: string
  region: Pick<HostedRegion, 'buckets'>
  copies: CopiesPlace | null
  studioAddress: string
}
type OfRow = Pick<HostedRow, 'id' | 'generation' | 'signIn' | 'settings' | 'trusted' | 'begins' | 'databaseAt'>

/** What every machine of this Runtime is told, the one that works and those beside it. */
const shared = (row: OfRow, secrets: HostedSecrets, { address, studioAddress }: SpecOf) => ({
  address, seed: secrets.seed, encryptionKeys: secrets.keys.map(({ id, key }) => ({ id, key })),
  signIn: row.signIn && { issuer: row.signIn.issuer, clientId: row.signIn.clientId, clientSecret: secrets.signIn, groupsClaim: row.signIn.groupsClaim, scopes: row.signIn.scopes ?? USUAL_SCOPES, trustAddresses: row.signIn.trustAddresses ?? false, formerly: row.signIn.formerly ?? null },
  settings: row.settings, secrets: secrets.settings, studio: { address: studioAddress, code: null, keys: row.trusted },
})
const filesAt = ({ buckets }: SpecOf['region'], id: string, access: Access | null): HostedSpec['bucket'] => (buckets && access ? { endpoint: buckets.address, region: buckets.region, name: bucketOf(id), ...access } : null)

/** Of the Runtime itself. Its database is made once: when it is not there later, the machine says so and makes no empty one. */
export function specOf(row: OfRow, secrets: HostedSecrets, of: SpecOf & { isPaused: boolean; code: string | null }): HostedSpec {
  const { begins } = row
  const all = shared(row, secrets, of)
  return {
    ...all, generation: row.generation, isPaused: of.isPaused, bucket: filesAt(of.region, row.id, secrets.bucket), studio: { ...all.studio, code: of.code },
    copies: secrets.copies && of.copies ? { place: of.copies.at(row.id, secrets.copies.writer), keys: secrets.copies.keys } : null,
    begin: begins ? { kind: 'copy', ...begins } : { kind: row.databaseAt ? 'there' : 'new' }, use: 'work', signInBack: null,
  }
}

/** Of a machine beside it, with a copy (RDY-7). It reads the copies and the files of the Runtime, and changes neither. */
export const besideSpecOf = (row: OfRow, secrets: HostedSecrets & { copies: HostedCopyKeys }, of: SpecOf & { copies: CopiesPlace; use: 'look' | 'try'; begin: BeginCopy; signInBack: string | null }): HostedSpec => ({
  ...shared(row, secrets, of), generation: 1, isPaused: false, bucket: filesAt(of.region, row.id, secrets.copies.filesReader),
  copies: { place: of.copies.at(row.id, secrets.copies.reader), keys: secrets.copies.keys }, begin: { kind: 'copy', ...of.begin }, use: of.use, signInBack: of.signInBack,
})

/** Of those that the service says it knows, the ones that a Runtime uses: who somebody is, their groups, and to stay signed in for a day. */
export const scopesOf = (supported: readonly string[] | null): string[] => (supported === null ? USUAL_SCOPES : ['openid', ...['profile', 'email', 'groups', 'offline_access'].filter((one) => supported.includes(one))])

/** The parts of an area that need nothing beside it (`AREA_FEATURES` of apps/agent-runtime/src/features.ts), without `hosted`: that one is for trials, and offers made-up values at a start. */
export const HOSTED_FEATURES = ['alerts', 'answer_sources', 'budgets', 'channels', 'chat', 'connections', 'event_addresses', 'files', 'flows', 'knowledge', 'memory', 'models', 'organization_rules', 'programs', 'quality', 'questions', 'runs', 'schedules', 'settings', 'signs', 'tours', 'usage'] as const

/** `Süd: Service` is `sud-service`: it stands in addresses. */
export function areaIdOf(name: string): string {
  const id = name.normalize('NFKD').replace(/\p{M}/gu, '').replaceAll('ß', 'ss').toLowerCase().replace(/[^a-z0-9]+/g, '-').slice(0, 40).replace(/^[^a-z]+|-+$/g, '')
  return id === '' ? 'work' : id
}

/** Text in YAML as JSON writes it: every character is safe in it. */
const quoted = (text: string): string => JSON.stringify(text).replace(/[\u007f-\u009f\u2028\u2029\ufeff]/g, (one) => `\\u${one.charCodeAt(0).toString(16).padStart(4, '0')}`)
const inLine = (all: readonly string[]): string => `[${all.map(quoted).join(', ')}]`

export function firstSettings({ area, administrators: { groups, people } }: Pick<StudioHostedOrder, 'area' | 'administrators'>): string {
  const who = [...(groups.length > 0 ? [`groups: ${inLine(groups)}`] : []), ...(people.length > 0 ? [`people: ${inLine(people)}`] : [])].join(', ')
  return `# Your part of the settings of your Runtime. docs/agents/runtime.md says what else can stand here: more areas and
# roles, models, mail and channels. A secret has a name of its own here, such as { env: ERP_KEY }.
studio:
  # On its page "Studio", two administrators confirm a new key when your organisation signs its releases with another one.
  onPages: true
areas:
  ${areaIdOf(area.name)}:
    name: ${quoted(area.name)}
    timeZone: ${quoted(area.timeZone)}
    features: [${HOSTED_FEATURES.join(', ')}]
    roles:
      administrator: { ${who} }
      # They install and activate releases, and start and stop work. Put others here when these are not the same people.
      operator: { ${who} }
`
}
