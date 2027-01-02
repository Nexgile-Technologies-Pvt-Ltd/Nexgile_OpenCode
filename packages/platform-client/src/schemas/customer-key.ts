/**
 * CTL-9 (#2389): the customer's own key for its data (docs/cloud/customer-keys.md). An organisation names a key in its own cloud account, and the keys with
 * which the platform encrypts that organisation's data lie under it. Who takes the key away, ends every access at once.
 *
 * The platform signs in to the customer's cloud with a token of its own, as the work of a workspace does (cloud-sign-ins.ts), with a subject that only this
 * organisation gets: `org:<name>:customer-key`. So there is no password of anybody to keep, and a key that another customer's rule guards says no.
 *
 * Browser-safe: zod only.
 */
import { z } from 'zod'
import { defineRoute } from '../define.ts'
import { CloudSettings, type SettingsOf, subjectPart } from './cloud-sign-ins.ts'
import { Id, Timestamp } from './common.ts'

export const KEY_CLOUDS = ['aws', 'google', 'azure'] as const
export type KeyCloud = (typeof KEY_CLOUDS)[number]

/** After so many minutes at the latest nothing of the organisation can be read, once its key refuses. */
export const CUSTOMER_KEY_MINUTES = 15
/** The name of the organisation in the sign-in to its own key. No work of a workspace gets this subject. */
export const customerKeySubject = (organization: string): string => `org:${subjectPart(organization)}:customer-key`

const named = <C extends KeyCloud>(cloud: C) => CloudSettings.options.find((one) => one.shape.cloud.value === cloud) as Extract<(typeof CloudSettings.options)[number], { shape: { cloud: z.ZodLiteral<C> } }>
const isThere = (text: string): boolean => text !== ''
const MISSING = { message: 'is missing' }

/** As in kms-ids.ts of the platform, whose own key is named the same way. */
const AWS_KEY = z.string().max(300).regex(/^arn:aws(?:-cn|-us-gov|-iso|-iso-[a-z])?:kms:[a-z]{2}(?:-[a-z]+)+-\d{1,2}:\d{12}:key\/(?:mrk-[0-9a-f]{32}|[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12})$/, {
  message: 'must be the ARN of a key, such as arn:aws:kms:eu-central-1:123456789012:key/1234abcd-12ab-34cd-56ef-1234567890ab',
})
const GOOGLE_KEY = z.string().max(400).regex(/^projects\/[a-z][a-z0-9-]{4,28}[a-z0-9]\/locations\/[a-z0-9-]{1,63}\/keyRings\/[A-Za-z0-9_-]{1,63}\/cryptoKeys\/[A-Za-z0-9_-]{1,63}$/, {
  message: 'must be the full name of a key, such as projects/acme-keys/locations/europe-west3/keyRings/nexgile/cryptoKeys/data',
})
const AZURE_KEY = z.string().max(300).regex(/^https:\/\/[a-z0-9-]{3,24}\.(?:vault\.azure\.net|vault\.azure\.cn|vault\.usgovcloudapi\.net|managedhsm\.azure\.net)\/keys\/[A-Za-z0-9-]{1,127}$/, {
  message: 'must be the address of a key without its version, such as https://acme.vault.azure.net/keys/nexgile',
})

export const CustomerKeySettings = z.discriminatedUnion('cloud', [
  z.strictObject({ cloud: z.literal('aws'), role: named('aws').shape.role.unwrap().refine(isThere, MISSING), key: AWS_KEY }),
  z.strictObject({ cloud: z.literal('google'), provider: named('google').shape.provider.unwrap().refine(isThere, MISSING), key: GOOGLE_KEY }),
  z.strictObject({ cloud: z.literal('azure'), tenant: named('azure').shape.tenant.unwrap().refine(isThere, MISSING), client: named('azure').shape.client.unwrap().refine(isThere, MISSING), key: AZURE_KEY }),
])
export type CustomerKeySettings = z.infer<typeof CustomerKeySettings>
export type KeySettingsOf<C extends KeyCloud> = Extract<CustomerKeySettings, { cloud: C }>

/** The same names as the sign-in of a workspace has them. */
export function signInOfKey(settings: CustomerKeySettings): SettingsOf<KeyCloud> {
  switch (settings.cloud) {
    case 'aws':
      return { cloud: 'aws', role: settings.role, region: settings.key.split(':')[3]! }
    case 'google':
      return { cloud: 'google', provider: settings.provider, account: '', project: '' }
    case 'azure':
      return { cloud: 'azure', tenant: settings.tenant, client: settings.client, subscription: '' }
  }
}

/**
 * What **Check** does, in this order, and stops at the first that fails: it signs in, makes sure that the cloud lets in nobody else who signs in through Nexgile,
 * wraps a key that was made for this, unwraps it, and sees that it opens for nothing else.
 */
export const KEY_CHECK_STEPS = ['sign_in', 'only_you', 'wrap', 'unwrap', 'bound'] as const
export type KeyCheckStep = (typeof KEY_CHECK_STEPS)[number]
/** What is wrong, as far as the platform can tell; the words of the cloud stand beside it. */
export const KEY_CHECK_FAULTS = ['not_public', 'sign_in_refused', 'lets_in_others', 'no_right', 'not_there', 'switched_off', 'too_many_calls', 'no_answer', 'other'] as const
export type KeyCheckFault = (typeof KEY_CHECK_FAULTS)[number]
export const KeyCheck = z.strictObject({
  at: Timestamp,
  /** The steps that went well. */
  did: z.array(z.enum(KEY_CHECK_STEPS)),
  /** Null: everything went well. */
  failed: z.strictObject({ step: z.enum(KEY_CHECK_STEPS), fault: z.enum(KEY_CHECK_FAULTS), said: z.string().max(1_000).nullable() }).nullable(),
  /** How long the whole check took. */
  ms: z.number().int().min(0),
})
export type KeyCheck = z.infer<typeof KeyCheck>

export const KEY_STATES = ['named', 'moving_in', 'in_use', 'moving_out'] as const
export type KeyState = (typeof KEY_STATES)[number]

/** A change-over: in, first what is encrypted in the database and then the files; out, the other way round. */
export const KeyMove = z.strictObject({
  way: z.enum(['in', 'out']),
  step: z.enum(['values', 'files']),
  /** Values of the database that are encrypted again. */
  values: z.number().int().min(0),
  files: z.number().int().min(0),
  filesOfAll: z.number().int().min(0),
  startedAt: Timestamp,
  /** It stopped and is tried again by itself. Null: it goes on. */
  stuck: z.strictObject({ since: Timestamp, why: z.enum(['key', 'storage', 'other']) }).nullable(),
})
export type KeyMove = z.infer<typeof KeyMove>

/** What lies under the key, in the order of the page. `why`: why it does not. */
export const KEY_KINDS = ['secrets', 'files', 'disks', 'texts', 'people', 'records', 'copies'] as const
export type KeyKind = (typeof KEY_KINDS)[number]
export const KEY_KIND_REASONS = ['provider', 'search', 'sign_in', 'proof', 'older'] as const
export const KeyKindLine = z.strictObject({ kind: z.enum(KEY_KINDS), isUnder: z.boolean(), why: z.enum(KEY_KIND_REASONS).nullable() })
export type KeyKindLine = z.infer<typeof KeyKindLine>

const Version = z.number().int().min(1).max(2_147_483_647)
const PersonName = z.strictObject({ id: Id, name: z.string().max(200) })

export const CustomerKey = z.strictObject({
  settings: CustomerKeySettings,
  state: z.enum(KEY_STATES),
  version: Version,
  /** Since when everything lies under it. */
  usedSince: Timestamp.nullable(),
  check: KeyCheck.nullable(),
  /** When the key last did what it was asked. */
  answeredAt: Timestamp.nullable(),
  trouble: z
    .strictObject({
      what: z.enum(['refused', 'no_answer']),
      since: Timestamp,
      said: z.string().max(1_000).nullable(),
      /** Nobody is let into the organisation any more. */
      isLocked: z.boolean(),
    })
    .nullable(),
  move: KeyMove.nullable(),
  updatedAt: Timestamp,
  updatedBy: PersonName.nullable(),
})
export type CustomerKey = z.infer<typeof CustomerKey>

export const CustomerKeyPage = z.strictObject({
  organizationId: Id,
  /** What a rule in the customer's cloud has to trust: the address of the platform, and the name of this organisation there. */
  issuer: z.string().max(2048),
  subject: z.string().max(127),
  /** False: the clouds cannot read the keys at this address, so nobody can sign in there (a developer's machine). */
  isPublic: z.boolean(),
  /** False: the switch is off, so no key can be named or put to use. One that is in use goes on. */
  isOffered: z.boolean(),
  key: CustomerKey.nullable(),
  kinds: z.array(KeyKindLine),
})
export type CustomerKeyPage = z.infer<typeof CustomerKeyPage>

export const SetCustomerKeyBody = z.strictObject({
  settings: CustomerKeySettings,
  /** Of the key that stands there now; null: there is none yet. */
  version: Version.nullable(),
})
export type SetCustomerKeyBody = z.infer<typeof SetCustomerKeyBody>

/** The details of a 403 `own_key_refused`. */
export const OwnKeyRefusedDetails = z.object({
  organisation: z.string(),
  reason: z.enum(['refused', 'no_answer']),
  since: Timestamp,
  /** Who may look at the key and check it. */
  maySee: z.boolean(),
})
export type OwnKeyRefusedDetails = z.infer<typeof OwnKeyRefusedDetails>

const PATH = '/api/v1/orgs/:orgId/customer-key'
const common = { params: z.strictObject({ orgId: Id }), response: CustomerKeyPage, auth: 'session', scope: 'org' } as const
const VersionBody = z.strictObject({ version: Version })

export const CUSTOMER_KEY_ROUTES = {
  'customerKey.get': defineRoute({ id: 'customerKey.get', method: 'GET', path: PATH, ...common }),
  /** Names the key, or another one; one that is in use is checked first, and then the data keys go from the one to the other. */
  'customerKey.set': defineRoute({ id: 'customerKey.set', method: 'PUT', path: PATH, body: SetCustomerKeyBody, ...common, idempotency: 'supported' }),
  'customerKey.remove': defineRoute({ id: 'customerKey.remove', method: 'DELETE', path: PATH, query: z.strictObject({ version: z.coerce.number().int().min(1) }), ...common, idempotency: 'supported' }),
  'customerKey.check': defineRoute({ id: 'customerKey.check', method: 'POST', path: `${PATH}/check`, body: VersionBody, ...common, idempotency: 'supported' }),
  /** Puts everything under the key. Goes on in the background. */
  'customerKey.use': defineRoute({ id: 'customerKey.use', method: 'POST', path: `${PATH}/use`, body: VersionBody, ...common, idempotency: 'supported' }),
  /** Brings everything back under the platform's own key. */
  'customerKey.return': defineRoute({ id: 'customerKey.return', method: 'POST', path: `${PATH}/return`, body: VersionBody, ...common, idempotency: 'supported' }),
}
