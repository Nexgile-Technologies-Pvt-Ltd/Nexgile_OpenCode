/**
 * Signed URLs of the `memory` and `fs` drivers (PLT-17 step 3): `<public URL>/api/v1/dev/objects/<token>`, answered by
 * the development-only route of this module. The token is the request it allows (method, bucket, key, expiry, content
 * type, and the length of an upload or the download name) with an HMAC-SHA256 of it under a key made when the store
 * starts, so a changed token, an expired one or a request that does not match it is refused (403) as the S3 service
 * refuses a signed request. Never used in staging or production (the config refuses those drivers there).
 */
import { createHmac, randomBytes, timingSafeEqual } from 'node:crypto'
import type { BucketName } from './object-store.ts'

export const DEV_OBJECTS_PATH = '/api/v1/dev/objects/'

export interface DevGrant {
  /** Method. */
  m: 'GET' | 'PUT'
  b: BucketName
  k: string
  /** Expiry, epoch ms. */
  e: number
  /** Content type: bound for a PUT, answered for a GET. */
  t: string
  /** PUT: the bytes the upload must have. */
  n?: number
  /** GET: Content-Disposition. */
  d?: string
  /** GET: version. */
  v?: string
}

export class DevSigner {
  private readonly key: Buffer

  constructor(
    private readonly baseUrl: string,
    private readonly now: () => number = Date.now,
    key?: Uint8Array,
  ) {
    this.key = Buffer.from(key ?? randomBytes(32))
  }

  private mac(payload: string): string {
    return createHmac('sha256', this.key).update(payload).digest('base64url')
  }

  sign(grant: Omit<DevGrant, 'e'>, expiresInSeconds: number): string {
    const payload = Buffer.from(JSON.stringify({ ...grant, e: this.now() + expiresInSeconds * 1000 })).toString('base64url')
    return `${this.baseUrl.replace(/\/+$/, '')}${DEV_OBJECTS_PATH}${payload}.${this.mac(payload)}`
  }

  /** The grant of a token, or why it is refused (never which part of the signature failed). */
  verify(token: string, method: string): { grant: DevGrant } | { refused: 'invalid' | 'expired' | 'method' } {
    const m = /^([A-Za-z0-9_-]{1,8192})\.([A-Za-z0-9_-]{43})$/.exec(token)
    if (!m) return { refused: 'invalid' }
    const expected = Buffer.from(this.mac(m[1]!))
    const given = Buffer.from(m[2]!)
    if (expected.length !== given.length || !timingSafeEqual(expected, given)) return { refused: 'invalid' }
    let grant: DevGrant
    try {
      grant = JSON.parse(Buffer.from(m[1]!, 'base64url').toString('utf8')) as DevGrant
    } catch {
      return { refused: 'invalid' }
    }
    if (grant.m !== method.toUpperCase()) return { refused: 'method' }
    if (!(grant.e > this.now())) return { refused: 'expired' }
    return { grant }
  }
}

/** The token of a development signed URL (the last path segment). */
export function devToken(url: string): string {
  const path = new URL(url).pathname
  return path.startsWith(DEV_OBJECTS_PATH) ? path.slice(DEV_OBJECTS_PATH.length) : ''
}
