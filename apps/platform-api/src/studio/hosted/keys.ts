/** What the platform and the machine of a trial say to each other to be sure of one another: new for each machine, and in the database only with the organisation's key. */
import { randomBytes, timingSafeEqual } from 'node:crypto'
import type { OrgTx } from '@nexgile/db'
import { packEncrypted, unpackEncrypted, type DecryptForOrg, type EncryptForOrg } from '../../notifications/email-data.ts'

export const TRIAL_KEYS_LABEL = 'studio-trial'

export interface TrialKeys {
  /** The door shows it with every request: the machine answers nobody else. */
  door: string
  /** The machine shows it when it asks for a model. */
  models: string
  /** Connects its Runtime with Studio, once. Null: it is connected already. */
  code: string | null
}

export const newTrialKeys = (trialId: string, code: string | null): TrialKeys => ({ door: randomBytes(32).toString('base64url'), models: `ngt_${trialId}_${randomBytes(32).toString('base64url')}`, code })

/** The trial that a key for models names. Whether it is right is another question. */
export const trialOfModelsKey = (key: string): string | null => /^ngt_([\da-f]{8}(?:-[\da-f]{4}){3}-[\da-f]{12})_[\w-]{43}$/.exec(key)?.[1] ?? null

export interface KeyEnv {
  encryptForOrg: EncryptForOrg
  decryptForOrg: DecryptForOrg
}

export const sealKeys = async (env: KeyEnv, tx: OrgTx, machineId: string, keys: TrialKeys): Promise<Uint8Array> => packEncrypted(await env.encryptForOrg(tx, { label: TRIAL_KEYS_LABEL, id: machineId }, JSON.stringify(keys)))

export const openKeys = async (env: KeyEnv, tx: OrgTx, machineId: string, sealed: Uint8Array): Promise<TrialKeys> =>
  JSON.parse(new TextDecoder().decode(await env.decryptForOrg(tx, { label: TRIAL_KEYS_LABEL, id: machineId }, unpackEncrypted(sealed)))) as TrialKeys

export function isSameKey(said: string, key: string): boolean {
  const [a, b] = [Buffer.from(said), Buffer.from(key)]
  return a.length === b.length && timingSafeEqual(a, b)
}
