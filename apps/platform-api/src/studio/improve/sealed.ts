/** Texts of this folder that the database holds encrypted, each with a word of its own, so that one cannot take the place of another. */
import type { OrgTx } from '@nexgile/db'
import { packEncrypted, unpackEncrypted, type DecryptForOrg, type EncryptForOrg } from '../../notifications/email-data.ts'

export async function seal(env: { encryptForOrg: EncryptForOrg }, tx: OrgTx, label: string, id: string, value: unknown): Promise<Uint8Array> {
  return packEncrypted(await env.encryptForOrg(tx, { label, id }, JSON.stringify(value)))
}
export async function open<T>(env: { decryptForOrg: DecryptForOrg }, tx: OrgTx, label: string, id: string, value: Uint8Array): Promise<T> {
  return JSON.parse(new TextDecoder().decode(await env.decryptForOrg(tx, { label, id }, unpackEncrypted(new Uint8Array(value))))) as T
}
