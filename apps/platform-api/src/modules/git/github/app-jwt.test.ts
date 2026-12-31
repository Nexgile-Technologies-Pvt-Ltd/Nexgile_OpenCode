/**
 * PLT-05 step 5: the App JWT. RS256 with the App's key, `iat` 60 s in the past, `exp` 9 minutes ahead (GitHub allows
 * at most 10), `iss` the client id; one JWT is reused until it has less than a minute left.
 */
import { describe, expect, test } from 'bun:test'
import { generateKeyPairSync } from 'node:crypto'
import { decodeProtectedHeader, importSPKI, jwtVerify } from 'jose'
import { APP_JWT_BACKDATE_SECONDS, APP_JWT_LIFETIME_SECONDS, AppJwtSigner, appJwtClaims } from './app-jwt.ts'

const { privateKey, publicKey } = generateKeyPairSync('rsa', { modulusLength: 2048 })
const PEM = privateKey.export({ type: 'pkcs1', format: 'pem' }).toString()
const PKCS8 = privateKey.export({ type: 'pkcs8', format: 'pem' }).toString()
const SPKI = publicKey.export({ type: 'spki', format: 'pem' }).toString()
const CLIENT_ID = 'Iv1.0123456789abcdef'
const T0 = Date.UTC(2026, 10, 29, 12, 0, 0)

describe('appJwtClaims', () => {
  test('iat 60 s back, exp 9 minutes ahead (under GitHub\'s 10), iss the client id', () => {
    const now = Math.floor(T0 / 1000)
    expect(appJwtClaims(CLIENT_ID, now)).toEqual({ iat: now - 60, exp: now + 540, iss: CLIENT_ID })
    expect(APP_JWT_BACKDATE_SECONDS).toBe(60)
    expect(APP_JWT_LIFETIME_SECONDS).toBeLessThan(600)
    // the whole window GitHub sees (exp - iat) stays within 10 minutes plus the backdate
    expect(APP_JWT_LIFETIME_SECONDS + APP_JWT_BACKDATE_SECONDS).toBeLessThanOrEqual(600)
  })
})

describe('AppJwtSigner', () => {
  test('signs RS256 with the App key (PKCS#1, as GitHub downloads it, or PKCS#8); the public key verifies it', async () => {
    for (const pem of [PEM, PKCS8]) {
      const now = T0
      const signer = new AppJwtSigner(pem, CLIENT_ID, () => now)
      const jwt = await signer.jwt()
      expect(decodeProtectedHeader(jwt)).toEqual({ alg: 'RS256', typ: 'JWT' })
      const { payload } = await jwtVerify(jwt, await importSPKI(SPKI, 'RS256'), { currentDate: new Date(T0), issuer: CLIENT_ID })
      expect(payload).toEqual({ iat: T0 / 1000 - 60, exp: T0 / 1000 + 540, iss: CLIENT_ID })
    }
  })

  test('a JWT is reused while it has more than a minute left, then replaced', async () => {
    let now = T0
    const signer = new AppJwtSigner(PEM, CLIENT_ID, () => now)
    const first = await signer.jwt()
    now += 7 * 60_000
    expect(await signer.jwt()).toBe(first)
    now += 59_000 // 8 min 59 s: 1 s more than a minute left
    expect(await signer.jwt()).toBe(first)
    now += 1_000 // exactly a minute left: replaced
    const second = await signer.jwt()
    expect(second).not.toBe(first)
    const { payload } = await jwtVerify(second, await importSPKI(SPKI, 'RS256'), { currentDate: new Date(now) })
    expect(payload.iat).toBe(Math.floor(now / 1000) - 60)
  })

  test('a clock that goes back gets a new JWT rather than one whose iat is in the future', async () => {
    let now = T0
    const signer = new AppJwtSigner(PEM, CLIENT_ID, () => now)
    const first = await signer.jwt()
    now = T0 + 5 * 60_000
    const later = await signer.jwt()
    expect(later).toBe(first)
    now = T0 + 30_000 // 30 s back from the signing time is within the 60 s backdate: reused
    expect(await signer.jwt()).toBe(first)
    now = T0 - 5 * 60_000 // 5 minutes before it was signed: its iat (T0 - 60 s) would be in the future
    const back = await signer.jwt()
    expect(back).not.toBe(first)
    const { payload } = await jwtVerify(back, await importSPKI(SPKI, 'RS256'), { currentDate: new Date(now) })
    expect(payload.iat! * 1000).toBeLessThanOrEqual(now)
  })

  test('a clock of ours that is wrong: another JWT by GitHub\'s time, no third one, and again by our own once it is right', async () => {
    const github = T0
    const readable = async (jwt: string) => jwtVerify(jwt, await importSPKI(SPKI, 'RS256'), { currentDate: new Date(github), issuer: CLIENT_ID }).then(({ payload }) => payload.iat! * 1000 <= github, () => false)
    for (const wrongBy of [10 * 60_000, -15 * 60_000]) {
      let now = github + wrongBy
      const signer = new AppJwtSigner(PEM, CLIENT_ID, () => now)
      const refused = await signer.auth()
      expect(await readable(refused.jwt)).toBe(false)
      const second = (await refused.again(github))!
      expect(await readable(second)).toBe(true)
      // the next requests use GitHub's time at once, and a refusal that says the same time is about something else
      const next = await signer.auth()
      expect(next.jwt).toBe(second)
      expect(await next.again(github + 20_000)).toBeNull()
      expect(await next.again(Number.NaN)).toBeNull()
      now = github
      const back = await signer.auth()
      expect(await readable(back.jwt)).toBe(false)
      expect(await readable((await back.again(github))!)).toBe(true)
      expect((await jwtVerify((await signer.auth()).jwt, await importSPKI(SPKI, 'RS256'), { currentDate: new Date(github) })).payload.iat).toBe(github / 1000 - 60)
    }
  })

  test('a key that is not a private key fails at construction, not at the first call', () => {
    expect(() => new AppJwtSigner(SPKI, CLIENT_ID)).toThrow()
    expect(() => new AppJwtSigner('not a key', CLIENT_ID)).toThrow()
  })
})
