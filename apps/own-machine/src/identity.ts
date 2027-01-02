/**
 * MCH-9 (#2334): who this machine is: the id that pairing gave it, its certificate and its private key. The key is made here and stays in one file that only
 * root may read. Whoever has the file is the machine, so a copy of it is not kept anywhere: a second program with it is refused, and the page says so.
 *
 * A certificate lasts 30 days and is renewed over the connection. The key for the next one is written down before it is asked for, and the one before
 * stays until the new one was used once, so the power may fail at any moment.
 */
import { createPrivateKey, createPublicKey, generateKeyPairSync, sign, type KeyObject } from 'node:crypto'
import { chmodSync, closeSync, fsyncSync, mkdirSync, openSync, readFileSync, renameSync, rmSync, writeSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { z } from 'zod'
import { Problem } from './settings.ts'

const Certificate = z.object({ id: z.uuid(), expiresAt: z.iso.datetime(), privateKey: z.string() })
const IdentityFile = z.object({
  machineId: z.uuid(),
  /** The address at which Nexgile knows it. Another one in the settings counts once it was let in there. */
  server: z.url(),
  name: z.string(),
  organisation: z.string(),
  certificate: Certificate,
  /** The one before, until this one was used. */
  before: Certificate.nullable(),
  /** The key for the certificate that is being asked for. */
  next: z.object({ privateKey: z.string() }).nullable(),
})
export type Identity = z.infer<typeof IdentityFile>
export type Certificate = z.infer<typeof Certificate>

export const identityFile = (folder: string) => join(folder, 'machine.json')

export interface NewKey {
  publicKey: string
  privateKey: string
}

export function newKey(): NewKey {
  const { publicKey, privateKey } = generateKeyPairSync('ed25519')
  return { publicKey: publicPart(publicKey), privateKey: privateKey.export({ format: 'der', type: 'pkcs8' }).toString('base64') }
}

// the last 32 bytes of the DER form are the key itself
const publicPart = (key: KeyObject): string => key.export({ format: 'der', type: 'spki' }).subarray(-32).toString('base64url')
const privateOf = (base64: string): KeyObject => createPrivateKey({ key: Buffer.from(base64, 'base64'), format: 'der', type: 'pkcs8' })

export const publicKeyFor = (privateKey: string): string => publicPart(createPublicKey(privateOf(privateKey)))

export const signedWith = (privateKey: string, text: string): string => sign(null, Buffer.from(text), privateOf(privateKey)).toString('base64url')

/** Null: it was not paired yet. Throws when the file is there and is not one of ours. */
export function readIdentity(folder: string): Identity | null {
  let text: string
  try {
    text = readFileSync(identityFile(folder), 'utf8')
  } catch (err) {
    if ((err as NodeJS.ErrnoException).code === 'ENOENT') return null
    throw err
  }
  return IdentityFile.parse(JSON.parse(text))
}

export const writeIdentity = (folder: string, identity: Identity): void => writeWhole(identityFile(folder), `${JSON.stringify(identity, null, 2)}\n`)

/** Before a key is used, which works once: a machine whose folder keeps nothing would be one more in the list that never comes. */
export function mayKeep(folder: string): void {
  const probe = join(folder, 'probe')
  try {
    writeWhole(probe, '')
    rmSync(probe)
  } catch (err) {
    const [user, group] = [process.getuid?.(), process.getgid?.()]
    const what = user === undefined
      ? 'It has to be a folder on a disk of this machine in which the administrators and the system may write.'
      : `It has to belong to the user ${user} that runs this program: install -d -m 700 -o ${user} -g ${group} ${folder}`
    throw new Problem(`${folder} keeps nothing (${(err as NodeJS.ErrnoException).code ?? 'error'}). ${what}`)
  }
}

/** The whole file or none of it, also when the power fails. For root only. */
export function writeWhole(path: string, text: string, mode = 0o600): void {
  mkdirSync(dirname(path), { recursive: true, mode: 0o700 })
  const beside = `${path}.new`
  const file = openSync(beside, 'w', mode)
  try {
    writeSync(file, text)
    fsyncSync(file)
  } finally {
    closeSync(file)
  }
  chmodSync(beside, mode)
  for (let tries = 0; ; tries++) {
    try {
      return renameSync(beside, path)
    } catch (err) {
      // Windows, while another program reads the one that is there
      if (process.platform !== 'win32' || tries === 50) throw err
      Bun.sleepSync(20)
    }
  }
}
