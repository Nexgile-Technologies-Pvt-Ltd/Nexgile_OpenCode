/** Keys, samples and files for the tests of this folder. */
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import type { ProtectWay } from '@nexgile/agent-spec/protect'
import type { FileBytes } from '../aes.ts'
import { type KeyRing, type Locking, madeUpKeyText, madeUpPublicText, readProtectKey, type Signing, utf8 } from '../index.ts'

export const NOW = new Date('2026-12-31T12:00:00Z')

/** The made-up keys of these names, under the first of them: the others are those of before. */
export async function ring(way: ProtectWay, ...names: string[]): Promise<KeyRing> {
  return { name: names[0]!, keys: await Promise.all(names.map((name) => readProtectKey(madeUpKeyText(name, way)))) }
}
/** The half that a partner has. */
export async function partner(way: ProtectWay, name: string): Promise<KeyRing> {
  return { name, keys: [await readProtectKey(await madeUpPublicText(name, way))] }
}

export async function locking(way: Locking['way'], more: Partial<Locking> = {}): Promise<Locking> {
  return { way, rings: [await ring(way, 'ours')], layout: null, boundTo: null, signer: null, now: NOW, ...more }
}
export async function signing(way: Signing['way'], more: Partial<Signing> = {}): Promise<Signing> {
  return { way, rings: [await ring(way, 'ours')], as: 'base64', now: NOW, ...more }
}

export const fileOf = (bytes: Uint8Array | string, name = 'salaries.csv', piece = 1000): FileBytes & { name: string } => {
  const all = typeof bytes === 'string' ? utf8(bytes) : bytes
  return {
    name, size: all.length,
    async *read(from, to) {
      for (let at = from; at < to; at += piece) yield all.subarray(at, Math.min(to, at + piece))
    },
  }
}

export interface Sample {
  id: string
  by: string
  does: 'decrypt' | 'check'
  way: ProtectWay
  key: string
  more?: { signer?: string; also?: string; as?: 'base64' | 'base64url' | 'hex'; order?: Array<'nonce' | 'text' | 'tag'>; boundTo?: string; isFile?: true; isLetter?: true; isMessage?: true }
  clear: string
  bytes: string[]
}
const read = JSON.parse(readFileSync(join(import.meta.dir, 'samples.json'), 'utf8')) as { keys: Record<string, string[]>; odd: Record<string, string[]>; samples: Sample[] }
export const bytesOf = (lines: readonly string[]): Uint8Array => new Uint8Array(Buffer.from(lines.join(''), 'base64'))
export const SAMPLES = read.samples
/** What gpg makes and nobody should take: old ways, and keys that are over. */
export const odd = (name: string): Uint8Array => bytesOf(read.odd[name]!)

/** The key of a sample: a made-up one, or one that gpg has made. */
export async function ringOf(name: string, way: ProtectWay): Promise<KeyRing> {
  const made = read.keys[name]
  if (!made) return ring(way, name)
  const { readPgpKey } = await import('../openpgp/keys.ts')
  const key = await readPgpKey(bytesOf(made))
  return { name, keys: [{ kind: 'openpgp', id: key.fingerprint.slice(-16), key }] }
}
