/**
 * The fake GitHub App's key and the App JWT (OPS-01 step 5): an RS256 JWT whose `iss` is the App
 * id or its client id (GitHub accepts either), `exp` at most 10 minutes ahead, signed with the
 * App's private key (`<data>/fake-github/app-key.pem`, made on first start).
 */
import { createPrivateKey, createPublicKey, createSign, createVerify, generateKeyPairSync, type KeyObject } from 'node:crypto'
import { chmodSync, existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { dirname } from 'node:path'

/** The App's private key in PEM (PKCS#1, as GitHub hands it out), created when the file is missing. */
export function ensureAppKey(file: string): string {
  if (existsSync(file)) return readFileSync(file, 'utf8')
  mkdirSync(dirname(file), { recursive: true })
  const { privateKey } = generateKeyPairSync('rsa', { modulusLength: 2048 })
  const pem = privateKey.export({ type: 'pkcs1', format: 'pem' }).toString()
  writeFileSync(file, pem, { mode: 0o600 })
  chmodSync(file, 0o600)
  return pem
}

const b64url = (data: Buffer | string) => Buffer.from(data).toString('base64url')

/** An App JWT as an App backend makes one (tests and the webhook helper use it). */
export function signAppJwt(privateKeyPem: string, claims: { iss: string | number; iat?: number; exp?: number }, nowSeconds = Math.floor(Date.now() / 1000)): string {
  const header = b64url(JSON.stringify({ alg: 'RS256', typ: 'JWT' }))
  const payload = b64url(JSON.stringify({ iat: claims.iat ?? nowSeconds - 60, exp: claims.exp ?? nowSeconds + 540, iss: claims.iss }))
  const signer = createSign('RSA-SHA256')
  signer.update(`${header}.${payload}`)
  return `${header}.${payload}.${signer.sign(createPrivateKey(privateKeyPem)).toString('base64url')}`
}

export type JwtCheck = { ok: true } | { ok: false; message: string }

/** GitHub allows this much clock drift on `iat` and `exp`. */
const DRIFT_SECONDS = 60

/**
 * Checks an App JWT the way GitHub does, with GitHub's messages: RS256, signed by the App's key,
 * `iss` the App id or client id, `exp` in the future and at most 10 minutes ahead, `iat` not in
 * the future.
 */
export function verifyAppJwt(token: string, publicKey: KeyObject, app: { id: number; clientId: string }, nowSeconds = Math.floor(Date.now() / 1000)): JwtCheck {
  const parts = token.split('.')
  if (parts.length !== 3) return { ok: false, message: 'A JSON web token could not be decoded' }
  let header: { alg?: string }
  let claims: { iss?: unknown; exp?: unknown; iat?: unknown }
  try {
    header = JSON.parse(Buffer.from(parts[0]!, 'base64url').toString('utf8'))
    claims = JSON.parse(Buffer.from(parts[1]!, 'base64url').toString('utf8'))
  } catch {
    return { ok: false, message: 'A JSON web token could not be decoded' }
  }
  if (header.alg !== 'RS256') return { ok: false, message: 'A JSON web token could not be decoded' }
  const verifier = createVerify('RSA-SHA256')
  verifier.update(`${parts[0]}.${parts[1]}`)
  if (!verifier.verify(publicKey, Buffer.from(parts[2]!, 'base64url'))) {
    return { ok: false, message: 'A JSON web token could not be decoded' }
  }
  const iss = claims.iss
  if (String(iss) !== String(app.id) && iss !== app.clientId) return { ok: false, message: "'Issuer' claim ('iss') must be an Integer" }
  if (typeof claims.exp !== 'number') return { ok: false, message: "'Expiration time' claim ('exp') must be a numeric value representing the future time at which the assertion expires" }
  if (claims.exp <= nowSeconds - DRIFT_SECONDS) return { ok: false, message: "'Expiration time' claim ('exp') must be a numeric value representing the future time at which the assertion expires" }
  if (claims.exp > nowSeconds + 600 + DRIFT_SECONDS) return { ok: false, message: "'Expiration time' claim ('exp') is too far in the future" }
  if (typeof claims.iat === 'number' && claims.iat > nowSeconds + DRIFT_SECONDS) return { ok: false, message: "'Issued at' claim ('iat') must be an Integer representing the time that the assertion was issued" }
  return { ok: true }
}

export function publicKeyOf(privateKeyPem: string): KeyObject {
  return createPublicKey(createPrivateKey(privateKeyPem))
}
