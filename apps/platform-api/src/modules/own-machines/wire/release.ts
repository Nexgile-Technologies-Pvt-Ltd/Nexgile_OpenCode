/**
 * MCH-9 (#2334): what a version of the program for customers' machines is (`nexgile-machine`, apps/own-machine), and the signature over it. The program checks
 * it before it takes a new version of itself or another image for the runners; platform-api only passes it on, so whoever breaks into the platform cannot
 * give a machine a program of their own.
 *
 * A release is a text in JSON and an Ed25519 signature over that text, as it is. It names every file with its length and SHA-256, and the image of the runners by
 * its digest. The public keys that count stand in the program (`RELEASE_KEYS`); the private one is kept apart from everything that runs
 * (docs/cloud/own-machines.md, "Releasing a version").
 */
import { createPrivateKey, sign, verify } from 'node:crypto'
import { z } from 'zod'
import { publicKeyOf } from '../../../signed-link/signatures.ts'

/**
 * The keys with which a release may be signed, base64url. Empty until the first one is made (its steps stand on #2294): a program without a key, here or in its own
 * settings (`releaseKeys`), does not update itself and says so.
 */
export const RELEASE_KEYS: readonly string[] = []

const HEAD = 'nexgile-machine release 1\n'
const Sha256 = z.string().max(64).regex(/^[0-9a-f]{64}$/)
const Version = z.string().max(20).regex(/^\d{1,5}\.\d{1,5}\.\d{1,5}$/)
const File = z.object({ bytes: z.number().int().min(1).max(64 * 1024 ** 3), sha256: Sha256 })
export const RELEASE_FILE = /^nexgile-(?:machine|runner)-[a-z0-9.-]{1,50}$/

export const Release = z.object({
  version: Version,
  /** The protocol that this version speaks (wire/messages.ts). */
  protocol: z.number().int().min(1),
  publishedAt: z.iso.datetime(),
  /** By name: `nexgile-machine-linux-x64`. */
  files: z.record(z.string().regex(RELEASE_FILE), File),
  /** The image that runners start from, one for each kind of processor. */
  images: z.record(
    z.enum(['x64', 'arm64']),
    z.object({
      /** `name@sha256:…`, to pull from a registry; or the id of the image (`sha256:…`) in `archive`. */
      ref: z.string().max(512).regex(/^(?:[a-zA-Z0-9][a-zA-Z0-9._/:-]*@)?sha256:[0-9a-f]{64}$/),
      /** A file of this release that `docker load` reads; null: it is pulled. */
      archive: z.string().regex(RELEASE_FILE).nullable(),
    }).nullable(),
  ),
})
export type Release = z.infer<typeof Release>

export function readRelease(text: string): Release | null {
  try {
    const read = Release.safeParse(JSON.parse(text))
    return read.success ? read.data : null
  } catch {
    return null
  }
}

/** The release in `text`, when one of the keys signed it; null otherwise. */
export function signedRelease(text: string, signature: string, keys: readonly string[]): Release | null {
  const good = keys.some((key) => {
    try {
      return verify(null, Buffer.from(HEAD + text), publicKeyOf(key), Buffer.from(signature, 'base64url'))
    } catch {
      return false
    }
  })
  return good ? readRelease(text) : null
}

/** `privateKey`: PEM. Only `scripts/release.ts` of apps/own-machine and the tests call this. */
export const signRelease = (text: string, privateKey: string): string => sign(null, Buffer.from(HEAD + text), createPrivateKey(privateKey)).toString('base64url')

/** Negative when `a` is the older one. */
export function compareVersions(a: string, b: string): number {
  const [x, y] = [a.split('.').map(Number), b.split('.').map(Number)]
  for (let i = 0; i < 3; i++) if (x[i] !== y[i]) return (x[i] ?? 0) - (y[i] ?? 0)
  return 0
}
