/**
 * SRC-10 (#913): who this relay is: the id that pairing gave it, and its private key. The key is made here and stays in one file,
 * which only the account of the relay may read (`0600`; on Windows install.ps1 closes the folder). Whoever has the file is the
 * relay, so a copy of it is not kept anywhere; a new code makes a new key.
 */
import { createPrivateKey, generateKeyPairSync, sign, type KeyObject } from 'node:crypto'
import { chmodSync, mkdirSync, readFileSync, renameSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { z } from 'zod'

export interface Identity {
  relayId: string
  /** The address it was paired at: the key is of no use anywhere else. */
  server: string
  /** The name of the connection. */
  name: string
  key: KeyObject
}

const KeyFile = z.object({ relayId: z.uuid(), server: z.string(), name: z.string(), privateKey: z.string() })
const fileIn = (state: string) => join(state, 'relay-key.json')

export function newKey(): { publicKey: string; key: KeyObject } {
  const { publicKey, privateKey } = generateKeyPairSync('ed25519')
  // the last 32 bytes of the DER form are the key itself
  return { publicKey: publicKey.export({ format: 'der', type: 'spki' }).subarray(-32).toString('base64url'), key: privateKey }
}

/** Null: it was not paired yet. Throws when the file is there and is not one of ours. */
export function readIdentity(state: string): Identity | null {
  let text: string
  try {
    text = readFileSync(fileIn(state), 'utf8')
  } catch (err) {
    if ((err as NodeJS.ErrnoException).code === 'ENOENT') return null
    throw err
  }
  const { privateKey, ...rest } = KeyFile.parse(JSON.parse(text))
  return { ...rest, key: createPrivateKey({ key: Buffer.from(privateKey, 'base64'), format: 'der', type: 'pkcs8' }) }
}

export function writeIdentity(state: string, identity: Identity): void {
  mkdirSync(state, { recursive: true, mode: 0o700 })
  const { key, ...rest } = identity
  const beside = `${fileIn(state)}.new`
  writeFileSync(beside, `${JSON.stringify({ ...rest, privateKey: key.export({ format: 'der', type: 'pkcs8' }).toString('base64') }, null, 2)}\n`, { mode: 0o600 })
  chmodSync(beside, 0o600)
  renameSync(beside, fileIn(state))
}

export const signedWith = (key: KeyObject, text: string): string => sign(null, Buffer.from(text), key).toString('base64url')
