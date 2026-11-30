/**
 * The platform's public signing keys (PLT-09 step 7): `GET /internal/v1/jwks.json` on the internal listener, read by
 * runners to verify the tokens the platform signs (runner access tokens, platform calls). Ed25519 keys only; a key is
 * listed from 24 hours before it signs until one hour after it stopped. Cacheable for 5 minutes.
 */
import { z } from 'zod'
import { defineRoute } from '../define.ts'

export const PublicSigningJwk = z.strictObject({
  kty: z.literal('OKP'),
  crv: z.literal('Ed25519'),
  /** The public key, base64url. */
  x: z.string().regex(/^[A-Za-z0-9_-]{43}$/),
  kid: z.string().regex(/^[A-Za-z0-9_-]{16,64}$/),
  alg: z.literal('EdDSA'),
  use: z.literal('sig'),
})

export const Jwks = z.strictObject({ keys: z.array(PublicSigningJwk).max(20) })

export type PublicSigningJwk = z.infer<typeof PublicSigningJwk>
export type Jwks = z.infer<typeof Jwks>

/** How long a JWKS answer may be cached, in seconds. */
export const JWKS_MAX_AGE_SECONDS = 300

export const KEY_ROUTES = {
  'keys.jwks': defineRoute({
    id: 'keys.jwks',
    method: 'GET',
    path: '/internal/v1/jwks.json',
    response: Jwks,
    auth: 'public',
    scope: 'none',
  }),
} as const
