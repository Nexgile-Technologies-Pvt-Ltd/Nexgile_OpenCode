/**
 * The keys and secrets of a hosted Runtime for real work (RDY-6). In the database they stand in one value with the organisation's key, and, when the customer wants it, inside of that also with a key
 * of their own in their own cloud. Then nobody opens them without that key: when the customer takes it away, the Runtime is stopped (`steps.ts`).
 *
 * What the door and the machine say to each other is apart: it is new with each machine and opens nothing without one, and the door needs it for every request.
 */
import { createCipheriv, createDecipheriv, createHash, createHmac, randomBytes } from 'node:crypto'
import type { OrgTx } from '@nexgile/db'
import type { StudioHostedKey, StudioHostedKeyProvider } from '@nexgile/platform-client'
import { awsKmsKeys } from '../../../modules/keys/aws-kms.ts'
import { AzureKeyVaultKey } from '../../../modules/keys/azure-key-vault.ts'
import { GcpKmsKey, gcpMetadataTokens } from '../../../modules/keys/gcp-kms.ts'
import { isKmsKeyId } from '../../../modules/keys/kms-ids.ts'
import { okeWorkloadIdentity, OciVaultKey } from '../../../modules/keys/oci-vault.ts'
import { type KeyProvider, KeyUnavailableError } from '../../../modules/keys/provider.ts'
import { workloadIdentityCredentials } from '../../../modules/storage/azure-blob-store.ts'
import { packEncrypted, unpackEncrypted } from '../../../notifications/email-data.ts'
import type { KeyEnv } from '../keys.ts'
import type { Access } from './aws.ts'
import type { OwnKeysConfig } from './settings.ts'
import type { HostedSignIn } from './store.ts'

const SECRETS_LABEL = 'studio-hosted'
const DOOR_LABEL = 'studio-hosted-door'

export interface HostedSecrets {
  /** The machine works out the logins of its database from it, and the gateway shows a part of it. */
  seed: string
  /** The first one encrypts what is new in the Runtime. */
  keys: Array<{ id: string; key: string; at: string }>
  /** Of its bucket. Null: it has none (yet). */
  bucket: Access | null
  /** Of the customer's sign-in service. */
  signIn: string | null
  /** Those that the customer's settings name. */
  settings: Record<string, string>
  /** What the Runtime worked with last. When it cannot begin with something newer, this holds again. */
  good: { settings: string; signIn: HostedSignIn | null; signInSecret: string | null; secrets: Record<string, string> } | null
  /** Of its copies in the second place. It is not there until that place was made, and never on a computer without one. */
  copies?: HostedCopyKeys
}
export interface HostedCopyKeys {
  /** They seal the copies and open them, and lie nowhere near them. The first one is for what is new. */
  keys: Array<{ id: string; key: string }>
  /** Of the Runtime: writes and reads, and deletes nothing. Null: the place is a folder. */
  writer: Access | null
  /** Of a machine beside it: they only read, the copies and the files of now. */
  reader: Access | null
  filesReader: Access | null
}

const newKey = (at: Date): HostedSecrets['keys'][number] => ({ id: `k${at.getTime().toString(36)}${randomBytes(3).toString('hex')}`, key: randomBytes(32).toString('base64'), at: at.toISOString() })
export const newSecrets = (at: Date): HostedSecrets => ({ seed: randomBytes(32).toString('base64url'), keys: [newKey(at)], bucket: null, signIn: null, settings: {}, good: null })
export const newCopyKey = (at: Date): HostedCopyKeys['keys'][number] => (({ id, key }) => ({ id, key }))(newKey(at))
/** What is new gets another key, and so do the copies from now on; what is there stays readable with the ones of before. */
export const withNewKey = (secrets: HostedSecrets, at: Date): HostedSecrets => ({
  ...secrets, keys: [newKey(at), ...secrets.keys], ...(secrets.copies && { copies: { ...secrets.copies, keys: [newCopyKey(at), ...secrets.copies.keys] } }),
})

/** What the gateway shows when it asks for the addresses that are allowed. */
export const listKeyOf = ({ seed }: Pick<HostedSecrets, 'seed'>): string => createHmac('sha256', seed).update('nexgile hosted list').digest('base64url')
export const hashOf = (text: string): Uint8Array => createHash('sha256').update(text).digest()

// ── the customer's own key ───────────────────────────────────────────────────

/** The address of a vault with the name of the key in it: OCI's name of a key does not say where it is asked. */
const OCI_KEY = /^(https:\/\/[a-z0-9-]{1,100}-crypto\.kms\.[a-z0-9-]{3,40}\.oraclecloud\.com)\/(ocid1\.key\.oc[0-9]+\.[a-z0-9.-]{1,200})$/

export const isOwnKeyId = (provider: StudioHostedKeyProvider, id: string, isLocal: boolean): boolean => (provider === 'oci-vault' ? OCI_KEY.test(id) : isKmsKeyId(provider, id, isLocal))

/** The key as the platform uses it, with the platform's own login in that cloud: the customer lets this login use the key, and takes the right away again when they want. */
export function ownKey(config: OwnKeysConfig, provider: StudioHostedKeyProvider, id: string): KeyProvider {
  const { endpoint, azure, gcpMetadataHost } = config
  switch (provider) {
    case 'aws-kms':
      return awsKmsKeys([id], { endpoint })[0]!
    case 'gcp-kms':
      return new GcpKmsKey(id, { endpoint, tokens: gcpMetadataTokens(gcpMetadataHost) })
    case 'azure-key-vault':
      return new AzureKeyVaultKey(id, { credentials: workloadIdentityCredentials(azure!) })
    case 'oci-vault': {
      const [, address, key] = OCI_KEY.exec(id) ?? []
      return new OciVaultKey(key!, { cryptoEndpoint: endpoint ?? address!, credentials: okeWorkloadIdentity() })
    }
  }
}

/** A failure of the customer's key, and never of the platform's own. */
export class OwnKeyAway extends Error {
  override readonly name = 'OwnKeyAway'
  /** The customer took the right away, or the key itself, and not only nobody answered: that does not end by itself. */
  readonly isTaken: boolean
  readonly code: string
  constructor(err: KeyUnavailableError) {
    super("The customer's own key cannot be used", { cause: err })
    this.code = (err.code ?? err.reason).slice(0, 64)
    this.isTaken = err.reason === 'decrypt_failed' || (err.reason === 'provider_unavailable' && /AccessDenied|Disabled|NotFound|InvalidState|PendingDeletion|PERMISSION_DENIED|FAILED_PRECONDITION|NOT_FOUND|Forbidden|status_40[0134]|NotAuthorized/i.test(this.code))
  }
}
const asOwn = async <T>(work: Promise<T>): Promise<T> =>
  work.catch((err: unknown) => {
    throw err instanceof KeyUnavailableError ? new OwnKeyAway(err) : err
  })

export type OwnKeys = (key: Extract<StudioHostedKey, { kind: 'own' }>) => KeyProvider

/** The keys that customers may use here. One that is offered no more is as one that is away. */
export const ownKeysOf = (config: OwnKeysConfig | null): OwnKeys => ({ provider, id }) => {
  if (!config?.providers.includes(provider)) throw new OwnKeyAway(new KeyUnavailableError('provider_unavailable', id, 'not_offered'))
  return ownKey(config, provider, id)
}

// ── in the database ──────────────────────────────────────────────────────────

const aadOf = (orgId: string, id: string): string => `hosted-key:${orgId}:${id}`
const b64 = (bytes: Uint8Array): string => Buffer.from(bytes).toString('base64')
const bytesOf = (text: string): Uint8Array<ArrayBuffer> => new Uint8Array(Buffer.from(text, 'base64'))

interface Wrapped {
  v: 1
  kek: { kekId: string; ciphertext: string; iv: string; tag: string }
  iv: string
  tag: string
  data: string
}

async function wrap(own: KeyProvider, text: string, aad: string): Promise<Wrapped> {
  const [key, iv] = [randomBytes(32), randomBytes(12)]
  const cipher = createCipheriv('aes-256-gcm', key, iv).setAAD(Buffer.from(aad))
  const data = Buffer.concat([cipher.update(text, 'utf8'), cipher.final()])
  const kek = await asOwn(own.wrap(key, aad))
  return { v: 1, kek: { kekId: kek.kekId, ciphertext: b64(kek.ciphertext), iv: b64(kek.iv), tag: b64(kek.tag) }, iv: b64(iv), tag: b64(cipher.getAuthTag()), data: b64(data) }
}

async function unwrap(own: KeyProvider, { kek, iv, tag, data }: Wrapped, aad: string): Promise<string> {
  const key = await asOwn(own.unwrap({ kekId: kek.kekId, ciphertext: bytesOf(kek.ciphertext), iv: bytesOf(kek.iv), tag: bytesOf(kek.tag) }, aad))
  const cipher = createDecipheriv('aes-256-gcm', key, bytesOf(iv), { authTagLength: 16 }).setAAD(Buffer.from(aad)).setAuthTag(bytesOf(tag))
  return Buffer.concat([cipher.update(bytesOf(data)), cipher.final()]).toString('utf8')
}

export interface SecretsEnv extends KeyEnv {
  ownKeys: OwnKeys
}
/** Whose key it is. */
export type KeyKind = { kind: 'ours' } | { kind: 'own'; provider: StudioHostedKeyProvider; id: string }

export async function sealSecrets(env: SecretsEnv, tx: OrgTx, id: string, key: KeyKind, secrets: HostedSecrets): Promise<Uint8Array> {
  const text = JSON.stringify(secrets)
  const inner = key.kind === 'ours' ? text : JSON.stringify(await wrap(env.ownKeys(key), text, aadOf(tx.orgId, id)))
  return packEncrypted(await env.encryptForOrg(tx, { label: SECRETS_LABEL, id }, inner))
}

/** Throws an `OwnKeyAway` when the customer's key cannot be used. */
export async function openSecrets(env: SecretsEnv, tx: OrgTx, id: string, key: KeyKind, sealed: Uint8Array): Promise<HostedSecrets> {
  const inner = new TextDecoder().decode(await env.decryptForOrg(tx, { label: SECRETS_LABEL, id }, unpackEncrypted(sealed)))
  return JSON.parse(key.kind === 'ours' ? inner : await unwrap(env.ownKeys(key), JSON.parse(inner) as Wrapped, aadOf(tx.orgId, id))) as HostedSecrets
}

export const newDoorKey = (): string => randomBytes(32).toString('base64url')
/** One text with the key of the organisation, tied to its label and to the row that has it. */
export const sealSecret = async (env: KeyEnv, tx: OrgTx, label: string, id: string, secret: string): Promise<Uint8Array> => packEncrypted(await env.encryptForOrg(tx, { label, id }, secret))
export const openSecret = async (env: KeyEnv, tx: OrgTx, label: string, id: string, sealed: Uint8Array): Promise<string> => new TextDecoder().decode(await env.decryptForOrg(tx, { label, id }, unpackEncrypted(sealed)))
export const sealDoorKey = (env: KeyEnv, tx: OrgTx, machineId: string, key: string): Promise<Uint8Array> => sealSecret(env, tx, DOOR_LABEL, machineId, key)
export const openDoorKey = (env: KeyEnv, tx: OrgTx, machineId: string, sealed: Uint8Array): Promise<string> => openSecret(env, tx, DOOR_LABEL, machineId, sealed)
